// 从 chinese-poetry 的固定 commit 重新生成 public/data/poems.json、wuyan.json 和 NOTICE.txt。
// 用法：npm run build:data
// CHINESE_POETRY_BASE 可改成镜像 URL（http/https 开头）或本地 clone 目录。
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as OpenCC from 'opencc-js';

const COMMIT = 'b8594f81a89752241442f2ce267d6f66f96704ee';
const DEFAULT_BASE = `https://raw.githubusercontent.com/chinese-poetry/chinese-poetry/${COMMIT}/`;
// 全唐诗目录里同时放着唐诗和宋诗，每个文件 1000 首
const SOURCES = [
  { dynasty: 'tang', paths: Array.from({ length: 58 }, (_, i) => `全唐诗/poet.tang.${i * 1000}.json`) },
  { dynasty: 'song', paths: Array.from({ length: 255 }, (_, i) => `全唐诗/poet.song.${i * 1000}.json`) },
];
const CONCURRENCY = 8; // 同时下载的文件数
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = join(ROOT, 'public', 'data');

export const POEM_RE = /^([一-鿿]{5}，[一-鿿]{5}。){2}$/u;
/** 一段 = 两联四句，和一首五绝同样的 24 个字符 */
export const WINDOW_RE = POEM_RE;
const WINDOW_LEN = 24;
const ALL_FIVE_RE = /^([一-鿿]{5}，[一-鿿]{5}。)+$/u; // 整首诗都是「五字，五字。」
/** 大数据集：封顶段数、验证集最多段数、字的最少出现次数、宋诗洗牌的种子 */
export const WUYAN_LIMITS = { cap: 100_000, valMax: 1_000, minCount: 10 };
export const WUYAN_SEED = 2024;

/** 和 src/rng.ts 的 mulberry32 相同；Node 直接跑这个脚本，不能 import TS */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 拼接 paragraphs → 严格五绝 → 繁转简 → 再校验 → 去重，保持源顺序。
 * @param {Array<Array<{paragraphs: string[]}>>} files
 * @param {(s: string) => string} convert
 * @returns {string[]}
 */
export function selectPoems(files, convert) {
  const poems = new Set();
  for (const file of files) {
    for (const { paragraphs } of file) {
      const raw = Array.isArray(paragraphs) ? paragraphs.join('') : '';
      if (!POEM_RE.test(raw)) continue;
      const poem = convert(raw);
      if (POEM_RE.test(poem)) poems.add(poem);
    }
  }
  return [...poems];
}

/**
 * 整首都是五言句的诗按 24 字不重叠切段：先切再繁转简，转换后仍要是合格的段；按文本去重保留第一次。
 * poem 是跨所有来源的诗序号（不合格的诗也占号），同一首诗的段按它切分训练/验证集。
 * @param {Array<{dynasty: 'tang' | 'song', files: Array<Array<{paragraphs: string[]}>>}>} sources
 * @param {(s: string) => string} convert
 * @returns {Array<{text: string, poem: number, dynasty: 'tang' | 'song'}>}
 */
export function selectWindows(sources, convert) {
  const seen = new Set();
  const windows = [];
  let poem = 0;
  for (const { dynasty, files } of sources) {
    for (const file of files) {
      for (const { paragraphs } of file) {
        const raw = Array.isArray(paragraphs) ? paragraphs.join('') : '';
        if (ALL_FIVE_RE.test(raw)) {
          for (let i = 0; i + WINDOW_LEN <= raw.length; i += WINDOW_LEN) {
            const text = convert(raw.slice(i, i + WINDOW_LEN));
            if (!WINDOW_RE.test(text) || seen.has(text)) continue;
            seen.add(text);
            windows.push({ text, poem, dynasty });
          }
        }
        poem++;
      }
    }
  }
  return windows;
}

/** Fisher-Yates 洗牌，返回新数组 */
function shuffle(items, rng) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * 唐诗的段全要，宋诗的段洗牌后补到 cap；诗序号 % 20 == 0 的段进验证集，最多 valMax 段（多出的丢弃，不进训练集）；
 * 最后去掉含「出现次数 < minCount 的字」的段，反复到稳定（先丢多出的验证段，字数才不会被丢掉的段撑高）。
 * @param {Array<{text: string, poem: number, dynasty: 'tang' | 'song'}>} windows
 * @param {() => number} rng
 * @param {{cap: number, valMax: number, minCount: number}} limits
 * @returns {{train: string[], val: string[], tang: number, song: number}}
 */
export function buildWuyan(windows, rng, limits = WUYAN_LIMITS) {
  const isVal = (w) => w.poem % 20 === 0;
  const tang = windows.filter((w) => w.dynasty === 'tang');
  const song = shuffle(windows.filter((w) => w.dynasty === 'song'), rng);
  let valSeen = 0;
  let selected = [...tang, ...song].slice(0, limits.cap).filter((w) => !isVal(w) || valSeen++ < limits.valMax);
  for (;;) {
    const counts = new Map();
    for (const { text } of selected) for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1);
    const kept = selected.filter(({ text }) => [...text].every((c) => counts.get(c) >= limits.minCount));
    if (kept.length === selected.length) break;
    selected = kept;
  }
  const val = selected.filter(isVal);
  const train = selected.filter((w) => !isVal(w));
  const count = (dynasty) => [...train, ...val].filter((w) => w.dynasty === dynasty).length;
  return { train: train.map((w) => w.text), val: val.map((w) => w.text), tang: count('tang'), song: count('song') };
}

async function readSource(base, path) {
  if (!/^https?:\/\//.test(base)) return readFile(join(base, path), 'utf8');
  const url = new URL(path.split('/').map(encodeURIComponent).join('/'), base.endsWith('/') ? base : `${base}/`);
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastError = err;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw lastError;
}

function parsePoemFile(text) {
  const value = JSON.parse(text);
  if (!Array.isArray(value)) throw new Error('不是 JSON 数组');
  return value;
}

/** 最多 CONCURRENCY 个并行，返回和 Promise.allSettled 一样的结果数组；有一个失败就不再开始新的下载 */
async function readAll(base, paths) {
  const results = new Array(paths.length);
  let next = 0;
  let failed = false;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < paths.length && !failed) {
      const i = next++;
      results[i] = await readSource(base, paths[i])
        .then((text) => ({ status: 'fulfilled', value: paths[i] === 'LICENSE' ? text : parsePoemFile(text) }))
        .catch((reason) => ((failed = true), { status: 'rejected', reason }));
    }
  }));
  return results;
}

async function main() {
  const base = process.env.CHINESE_POETRY_BASE || DEFAULT_BASE;
  const paths = [...SOURCES.flatMap((s) => s.paths), 'LICENSE'];
  const results = await readAll(base, paths);
  const failures = results.flatMap((r, i) =>
    r?.status === 'rejected' ? [`下载失败：${paths[i]}（${r.reason?.cause?.message ?? r.reason?.message ?? r.reason}）`] : [],
  );
  if (failures.length > 0) throw new Error([...failures.slice(0, 5), ...(failures.length > 5 ? [`…共 ${failures.length} 个`] : [])].join('\n'));

  const files = results.slice(0, -1).map((r) => r.value);
  const license = results.at(-1).value.replace(/\r\n/g, '\n').trimEnd();
  const convert = OpenCC.Converter({ from: 't', to: 'cn' });
  const sources = SOURCES.map((s, k) => ({
    dynasty: s.dynasty,
    files: files.slice(SOURCES.slice(0, k).reduce((n, x) => n + x.paths.length, 0)).slice(0, s.paths.length),
  }));
  const poems = selectPoems(sources[0].files, convert);
  const wuyan = buildWuyan(selectWindows(sources, convert), mulberry32(WUYAN_SEED));
  const everyWindow = new Set([...wuyan.train, ...wuyan.val]);

  const presetsFile = join(ROOT, 'src', 'presets.json');
  if (existsSync(presetsFile)) {
    const presets = JSON.parse(await readFile(presetsFile, 'utf8'));
    for (const [name, has] of [['poems.json', (p) => poems.includes(p)], ['wuyan.json', (p) => everyWindow.has(p)]]) {
      const missing = presets.filter(({ poem }) => !has(poem));
      if (missing.length > 0) throw new Error(`预设诗不在 ${name} 中：${missing.map((p) => p.title).join('、')}`);
    }
  }

  const data = { source: 'chinese-poetry/chinese-poetry 全唐诗', commit: COMMIT, license: 'MIT', count: poems.length, poems };
  const large = {
    source: 'chinese-poetry/chinese-poetry 全唐诗、全宋诗', commit: COMMIT, license: 'MIT',
    count: wuyan.train.length + wuyan.val.length, tang: wuyan.tang, song: wuyan.song, train: wuyan.train, val: wuyan.val,
  };
  // 开头的 BOM 让浏览器按 UTF-8 解码：很多静态服务器（含 vite dev/preview）返回的 text/plain 不带 charset
  const notice =
    `﻿数据来源：chinese-poetry/chinese-poetry（https://github.com/chinese-poetry/chinese-poetry），commit ${COMMIT}，` +
    `经 opencc-js 繁转简。poems.json 只保留格式严格的五言绝句；wuyan.json 是全唐诗、全宋诗里每句五字的诗按四句切成的段。\n\n${license}\n`;
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(join(OUT_DIR, 'poems.json'), `${JSON.stringify(data)}\n`);
  await writeFile(join(OUT_DIR, 'wuyan.json'), `${JSON.stringify(large)}\n`);
  await writeFile(join(OUT_DIR, 'NOTICE.txt'), notice);
  const vocab = new Set([...everyWindow].join('')).size;
  console.log(`写入 poems.json ${poems.length} 首；wuyan.json ${large.count} 段（唐 ${large.tang} + 宋 ${large.song}），字表 ${vocab} 字，验证集 ${wuyan.val.length} 段`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
