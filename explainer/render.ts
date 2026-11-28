// 把 trace.json 逐帧画出来，用 WebCodecs（H.264）+ mediabunny 编码成 MP4。
// 只在开发服务器上由 scripts/build-explainer.mjs 打开，结果放到 window.__video

import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, canEncodeAudio } from 'mediabunny';
import { HEIGHT, WIDTH, drawFrame } from './scenes';
import { FPS, buildTimeline, transcript, type Timeline, type Trace } from './timeline';

const BITRATE = 280_000; // Leave room for narration under the 4 MiB limit.
const AUDIO_ENCODING = { codec: 'aac', bitrate: 48_000 } as const;
const SAMPLE_RATE = 24_000;

interface RenderResult { mp4: string; duration: number; transcript: string; scenes: { id: number; name: string; mid: number }[] }

const project = fetch('trace.json').then(async (response) => {
  const trace: Trace = await response.json();
  return { trace, timeline: buildTimeline(trace) };
});

declare global {
  interface Window {
    __narration: () => Promise<string[]>;
    __render: (clips: string[]) => void;
    __video?: RenderResult | { error: string }; // record.ts 已经用了 __result
    __still?: (time: number) => string; // --stills 用：画出某一时间点，返回 PNG 的 data URL
  }
}

const base64 = (buf: ArrayBuffer) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve((reader.result as string).slice((reader.result as string).indexOf(',') + 1));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(new Blob([buf]));
});

async function narration(timeline: Timeline, clips: string[]): Promise<AudioBuffer> {
  const captions = timeline.scenes.flatMap((scene) => scene.captions);
  if (clips.length !== captions.length) throw new Error('Narration and captions do not match.');
  const context = new OfflineAudioContext(1, Math.round(timeline.duration * SAMPLE_RATE), SAMPLE_RATE);
  const buffers = await Promise.all(clips.map((clip) =>
    context.decodeAudioData(Uint8Array.from(atob(clip), (byte) => byte.charCodeAt(0)).buffer),
  ));
  captions.forEach(({ start, end }, index) => {
    const source = context.createBufferSource();
    source.buffer = buffers[index];
    // Fit each line into its caption so speech never overlaps the next line.
    source.playbackRate.value = Math.max(1, buffers[index].duration / (end - start - 0.12));
    source.connect(context.destination);
    source.start(start + 0.06);
  });
  return context.startRendering();
}

async function render(clips: string[]): Promise<RenderResult> {
  const { trace, timeline: tl } = await project;
  const audio = await narration(tl, clips);
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT });
  const g = canvas.getContext('2d')!;

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: BITRATE });
  if (!await canEncodeAudio('aac', { ...AUDIO_ENCODING, sampleRate: SAMPLE_RATE, numberOfChannels: 1 })) {
    registerAacEncoder();
  }
  const voice = new AudioBufferSource(AUDIO_ENCODING);
  output.addVideoTrack(source, { frameRate: FPS });
  output.addAudioTrack(voice, { languageCode: 'zho' });
  await output.start();
  await voice.add(audio);
  voice.close();
  const frames = Math.round(tl.duration * FPS);
  for (let i = 0; i < frames; i++) {
    drawFrame(g, trace, tl, i / FPS);
    await source.add(i / FPS, 1 / FPS);
    if (i % (10 * FPS) === 0) console.log(`第 ${i / FPS} 秒 / ${tl.duration.toFixed(1)} 秒`);
  }
  await output.finalize();

  window.__still = (time) => {
    drawFrame(g, trace, tl, time);
    return canvas.toDataURL('image/png');
  };
  return {
    mp4: await base64(output.target.buffer!),
    duration: frames / FPS,
    transcript: transcript(trace),
    scenes: tl.scenes.map((s) => ({ id: s.id, name: s.name, mid: (s.start + s.end) / 2 })),
  };
}

window.__narration = async () => (await project).timeline.scenes.flatMap((scene) => scene.captions.map(({ text }) =>
  text.replace(/，亲手训练一次：https?:\/\/\S+/, '，亲手训练一次。')
    .replace(/<s>（开头记号）/g, '开头记号')
    .replace(/扣分 loss = −ln\(概率\) ≈ /g, '扣分约为')
    .replace(/loss ≈ ln \d+ ≈ /g, '扣分约为')
    .replace(/loss/g, '扣分')
    .replace(/≈/g, '大约')
    .replace(/WebGPU|WebGL/g, '显卡加速')
    .replace(/（\d+）/g, ''),
));

window.__render = (clips) => {
  void render(clips).then(
    (result) => (window.__video = result),
    (err) => (window.__video = { error: err instanceof Error ? err.message : String(err) }),
  );
};
