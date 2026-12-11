// 原理视频的生成脚本，不在 CI 里跑。
// 用法：npm run build:explainer-trace [-- --backend=<名字>]
//   需要有 GPU 加速的机器。在 Vite 开发服务器（5174）上打开 explainer/record.html，录一次 1500 步的真实训练，
//   写 explainer/trace.json。--backend 原样拼到录制页的 ?backend=，用来人工验证 CPU 下的失败路径。
//   页面在 Playwright 的 Chromium 里跑；channel: 'chromium' 是新 headless，能用上真实 GPU。
// 用法：npm run build:explainer-video [-- --prepare]
//   把 trace.json 做成 HyperFrames 项目 explainer/video/ 要的 data.js、index.html、音轨和字体，
//   再用 HyperFrames 渲染成 public/explainer.mp4，并写文字版 public/explainer.txt。
//   --prepare 只准备项目、不渲染：之后可以在 explainer/video/ 里 npx hyperframes@<版本> preview / snapshot。
//   音轨和字体由 scripts/explainer-assets.py 生成，Python 环境见 scripts/explainer-requirements.txt。
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 5174;
const RECORD_TIMEOUT = 60 * 60_000; // WebGPU 约 7 步/秒，1500 步加 31 次里程碑约 5 分钟；软件 WebGL 要半小时以上
const LABEL = { webgpu: 'WebGPU', webgl: 'WebGL' };
const VIDEO = join(ROOT, 'explainer', 'video');
const HYPERFRAMES = 'hyperframes@0.10.33';
const PYTHON = process.env.EXPLAINER_PYTHON ?? 'python';
const VOICE = process.env.EXPLAINER_VOICE ?? 'zf_001'; // Kokoro v1.1-zh 的音色
const SPEED = 1.15; // Kokoro 的旁白语速
const CLIPS = join(VIDEO, '.cache', 'voice'); // 逐条的旁白
const CRF = 31; // 为延长的片长和混音留出空间，保持 4 MiB 的上限
const MAX_BYTES = 4 * 1024 * 1024; // 同 tests/unit/timeline.test.ts
const EXIT = 0.3; // 上一个分镜退场的秒数，和下一个分镜的入场重叠
// composition → 它画的分镜（timeline 里的 id）；「loss 下降」和「训练 loss 与验证 loss」是同一张图接着画
const HOSTS = [['title', [0]], ['guess', [1]], ['answer', [2]], ['params', [3]], ['chart', [4, 5]],
  ['temperature', [6]], ['attention', [7]], ['ending', [8]]];
const FFMPEG = process.env.HYPERFRAMES_FFMPEG_PATH ?? 'ffmpeg';
// 子进程的环境：不给 HyperFrames 发统计、不查更新；Python 按 UTF-8 读写（中文提示写进日志文件时不受系统代码页影响）
const ENV = { HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1', DO_NOT_TRACK: '1', PYTHONUTF8: '1' };

/** 启动开发服务器和浏览器，打开 explainer 下的页面交给 fn；结束时（包括出错时）都关掉 */
async function withPage(path, fn) {
  const server = await createServer({ root: ROOT, server: { port: PORT, strictPort: true } });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ channel: 'chromium' });
    const page = await browser.newPage();
    page.on('console', (msg) => console.log(msg.text()));
    page.on('pageerror', (err) => console.error(err));
    await page.goto(`http://localhost:${PORT}/explainer/${path}`);
    return await fn(page);
  } finally {
    await browser?.close();
    await server.close();
  }
}

async function recordTrace(args) {
  const backend = args.find((a) => a.startsWith('--backend='))?.slice('--backend='.length);
  const result = await withPage(`record.html${backend === undefined ? '' : `?backend=${backend}`}`, async (page) => {
    await page.waitForFunction(() => window.__result, null, { timeout: RECORD_TIMEOUT, polling: 1000 });
    return page.evaluate(() => window.__result);
  });
  // 页面只在 traceErrors 为空时才给 trace；出错或验证 loss 没有回升时不写文件，原来的 trace.json 保持不变
  if (!result.trace) throw new Error(result.error);
  const { meta, best } = result.trace;
  await writeFile(join(ROOT, 'explainer', 'trace.json'), JSON.stringify(result.trace) + '\n');
  console.log(`录制完成：${meta.steps} 步，后端 ${LABEL[meta.backend]}，验证 loss 最低在第 ${best.step} 步`);
}

/** 跑一个命令，stdin 写 input，返回 stdout；非 0 退出时报错 */
function run(command, args, { input, cwd = ROOT, shell = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, shell, env: { ...process.env, ...ENV }, stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => (out += d));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${command} ${args.join(' ')} 退出码 ${code}`))));
    child.stdin.end(input ?? '');
  });
}

const python = async (task, job) => JSON.parse(await run(PYTHON, [join(ROOT, 'scripts', 'explainer-assets.py'), task], { input: JSON.stringify(job) }));

/**
 * 在开发服务器上打开 explainer/data.html（见 explainer/data.ts）：取每条字幕的念法，逐条合成旁白，
 * 再按旁白时长排出视频数据和文字版。念法和秒数（voice）等视频渲染成功后才写进 explainer/voice.json
 */
const loadProject = () => withPage('data.html', async (page) => {
  await page.waitForFunction(() => window.__project, null, { timeout: 60_000 });
  const lines = await page.evaluate(() => window.__narration());
  const seconds = await python('voice', { lines, voice: VOICE, speed: SPEED, dir: CLIPS });
  const voice = { voice: VOICE, speed: SPEED, lines: lines.map((text, i) => ({ text, seconds: seconds[i] })) };
  return { ...(await page.evaluate((v) => window.__project(v), voice)), voice };
});

/** 每个 composition 在整片上的时段：提前 transition 秒入场，晚 EXIT 秒退场；首尾贴着整片 */
function hostsOf({ scenes, duration }, transition) {
  const round = (x) => Math.round(x * 1e4) / 1e4;
  const hosts = Object.fromEntries(HOSTS.map(([id, ids]) => {
    const [first, last] = [scenes[ids[0]], scenes[ids.at(-1)]];
    const start = first.id === 0 ? 0 : first.start - transition;
    const end = last.id === scenes.length - 1 ? duration : last.end + EXIT;
    return [id, { start: round(start), duration: round(end - start) }];
  }));
  return { ...hosts, captions: { start: 0, duration: round(duration) } };
}

/** 根 composition：纸面、各分镜、字幕层和混好的音轨。相邻分镜在过渡时重叠，Studio 里分两条轨 */
const indexHtml = (hosts, duration) => `<!doctype html>
<!-- 由 scripts/build-explainer.mjs 生成，改动会被覆盖 -->
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <link rel="stylesheet" href="style.css" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <script src="data.js"></script>
    <script src="lib.js"></script>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${duration}" data-width="1920" data-height="1080">
      <div id="paper"></div>
${Object.entries(hosts).map(([id, h], i) => {
    const captions = id === 'captions';
    return `      <div id="${id}" data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${h.start}" data-duration="${h.duration}" data-track-index="${captions ? 3 : 1 + (i % 2)}" data-track-kind="${captions ? 'captions' : 'graphics'}" data-width="1920" data-height="1080"></div>`;
  }).join('\n')}
      <audio id="mix" src="assets/mix.wav" data-start="0" data-duration="${duration}" data-track-index="4" data-volume="1"></audio>
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`;

/** 写好 explainer/video/ 里生成的文件：data.js、index.html、音轨、字体 */
async function prepare() {
  await mkdir(join(VIDEO, 'assets', 'fonts'), { recursive: true });
  const { data, transcript, transition, voiceLead, voice } = await loadProject();
  const { duration, scenes } = data.timeline;
  const hosts = hostsOf(data.timeline, transition);
  await writeFile(join(VIDEO, 'data.js'), `window.EXPLAINER = ${JSON.stringify({ ...data, hosts })};\n`);
  await writeFile(join(VIDEO, 'index.html'), indexHtml(hosts, Math.round(duration * 1e4) / 1e4));
  const starts = scenes.flatMap((s) => s.captions.map((c) => c.start + voiceLead));
  await python('mix', { dir: CLIPS, starts, duration, out: join(VIDEO, 'assets', 'mix.wav') });
  console.log(`时间线：${duration.toFixed(1)} 秒，${starts.length} 条旁白`);

  const sources = ['data.js', 'index.html', 'lib.js', ...(await readdir(join(VIDEO, 'compositions'))).map((f) => `compositions/${f}`)];
  const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
  const text = [...new Set((await Promise.all(sources.map((f) => readFile(join(VIDEO, f), 'utf8')))).join('') + ascii)].join('');
  for (const f of await python('fonts', { text, dir: join(VIDEO, 'assets', 'fonts') })) console.log(`字体 ${f.file}：${(f.bytes / 1024).toFixed(0)} KiB`);
  return { transcript, duration, voice };
}

async function renderVideo(args) {
  const { transcript, duration, voice } = await prepare();
  if (args.includes('--prepare')) return;
  const final = join(VIDEO, 'renders', 'final.mp4');
  await run('npx', ['--yes', HYPERFRAMES, 'render', '--output', 'renders/explainer.mp4', '--crf', String(CRF), '--quiet'], { cwd: VIDEO, shell: true });
  // 直接用 WAV 混音编码单声道 AAC，复制渲染好的画面，把 moov 放在开头
  await run(FFMPEG, ['-v', 'error', '-y', '-i', join(VIDEO, 'renders', 'explainer.mp4'), '-i', join(VIDEO, 'assets', 'mix.wav'),
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
    '-c:a', 'aac', '-b:a', '64k', '-ac', '1', '-movflags', '+faststart', final]);
  const { size } = await stat(final);
  if (size > MAX_BYTES) throw new Error(`视频 ${(size / 1024 / 1024).toFixed(2)} MiB，超过 ${MAX_BYTES / 1024 / 1024} MiB：调高 CRF`);
  // 视频、文字版和旁白时长一起换：单测按 voice.json 核对的就是这一版视频的时间线
  await rename(final, join(ROOT, 'public', 'explainer.mp4'));
  await writeFile(join(ROOT, 'public', 'explainer.txt'), '﻿' + transcript); // BOM：记事本等按 UTF-8 打开，原因同 NOTICE.txt
  await writeFile(join(ROOT, 'explainer', 'voice.json'), JSON.stringify(voice, null, 2) + '\n');
  console.log(`渲染完成：时长 ${duration.toFixed(1)} 秒，大小 ${(size / 1024 / 1024).toFixed(2)} MiB（${size} 字节）`);
}

const COMMANDS = { trace: recordTrace, video: renderVideo };
const [command, ...args] = process.argv.slice(2);
try {
  if (!COMMANDS[command]) throw new Error('用法：node scripts/build-explainer.mjs trace [--backend=<名字>] | video [--prepare]');
  await COMMANDS[command](args);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
