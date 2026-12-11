// 各分镜共用的小工具，挂在 window.EX 上。数据来自 data.js（npm run build:explainer-video 生成）
(() => {
  const D = window.EXPLAINER;
  const SVG = 'http://www.w3.org/2000/svg';

  /**
   * 一个 composition 的本地时间：hosts[id] 由构建脚本按分镜时间排出，和 index.html 的 data-start 一致。
   * say(s, k, f)：第 s 个分镜第 k 条字幕的旁白念到 f（0–1）处的时刻，按时长比例估
   */
  function host(id) {
    const h = D.hosts[id];
    const scene = (s) => D.timeline.scenes[s];
    const flat = (s, k) => D.timeline.scenes.slice(0, s).reduce((n, x) => n + x.captions.length, 0) + k;
    return {
      duration: h.duration,
      start: (s) => scene(s).start - h.start,
      end: (s) => scene(s).end - h.start,
      cap: (s, k) => scene(s).captions[k].start - h.start,
      capEnd: (s, k) => scene(s).captions[k].end - h.start,
      say: (s, k, f) => scene(s).captions[k].start - h.start + D.voice.lead + f * D.voice.seconds[flat(s, k)],
    };
  }

  /** 建一个元素：el('div', { class: 'x' }, parent, '文字') */
  function el(tag, attrs, parent, text) {
    const svg = ['svg', 'path', 'line', 'circle', 'rect', 'g', 'text', 'polyline'].includes(tag);
    const node = svg ? document.createElementNS(SVG, tag) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }

  /** 固定的伪随机（mulberry32），同一个种子每次一样 */
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 墨迹洇开：从模糊、略大、透明落定 */
  function ink(tl, target, at, duration = 0.45) {
    tl.fromTo(target, { opacity: 0, scale: 1.08, filter: 'blur(10px)' },
      { opacity: 1, scale: 1, filter: 'blur(0px)', duration, ease: 'expo.out' }, at);
  }

  /** 盖章：从大一圈、稍斜处压下来，再回一点点 */
  function stamp(tl, target, at, rotation = -4) {
    tl.fromTo(target, { opacity: 0, scale: 1.6, rotation: rotation - 8 },
      { opacity: 1, scale: 1, rotation, duration: 0.2, ease: 'power4.in' }, at);
    tl.fromTo(target, { scale: 1 }, { scale: 1.03, duration: 0.08, ease: 'power2.out', yoyo: true, repeat: 1, immediateRender: false }, at + 0.2);
  }

  /** 退场：糊掉、淡出。同一元素前面已有入场的 fromTo，所以 immediateRender: false，免得建时间线时就被设成起点 */
  function exit(tl, target, at, duration = 0.25) {
    tl.fromTo(target, { opacity: 1, filter: 'blur(0px)' },
      { opacity: 0, filter: 'blur(8px)', duration, ease: 'power2.in', immediateRender: false }, at);
  }

  /** 数字滚动：onUpdate 里按 format 写进 node。同一个 node 可以接着滚好几段，所以不提前渲染起点 */
  function count(tl, node, from, to, at, duration, format) {
    const state = { v: from };
    if (!node.textContent) node.textContent = format(from);
    tl.fromTo(state, { v: from },
      { v: to, duration, ease: 'power2.out', immediateRender: false, onUpdate: () => { node.textContent = format(state.v); } }, at);
  }

  const f2 = (x) => x.toFixed(2);
  const thousands = (n) => Math.round(n).toLocaleString('en-US');

  window.EX = { D, host, el, rng, ink, stamp, exit, count, f2, thousands };
})();
