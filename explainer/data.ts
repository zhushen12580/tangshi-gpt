// 原理视频的数据：把 trace.json 算成旁白的念法、视频页面（explainer/video/）的数据和文字版。
// 只在开发服务器上由 scripts/build-explainer.mjs 打开：先取 __narration() 去合成旁白，再拿旁白时长调 __project()

import trace from './trace.json';
import { TRANSITION, VOICE_LEAD, narration, transcript, videoData, type Trace, type Voice } from './timeline';

declare global {
  interface Window {
    __narration?: () => string[];
    __project?: (voice: Voice) => unknown;
  }
}

window.__narration = () => narration(trace as Trace);
window.__project = (voice) => ({
  data: videoData(trace as Trace, voice),
  transcript: transcript(trace as Trace),
  transition: TRANSITION,
  voiceLead: VOICE_LEAD,
});
