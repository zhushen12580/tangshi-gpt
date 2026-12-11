// 猜下一个字：logits → 概率分布 → 前 k 个候选；前文校验和「标准答案」查找。页面的概率面板和视频录制共用

export interface Candidate {
  char: string;
  p: number;
}

/** softmax(logits / 温度)，先减最大值（不溢出）；被屏蔽（-Infinity）的字概率为 0 */
export function softmax(logits: Float32Array, temperature = 1): number[] {
  const scaled = Array.from(logits, (x) => x / temperature);
  const max = scaled.reduce((a, b) => Math.max(a, b), -Infinity);
  const e = scaled.map((x) => Math.exp(x - max));
  const total = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / total);
}

/** 概率最高的 k 个字（概率为 0 的不算），降序 */
export function topK(probs: number[], vocab: string[], k: number): Candidate[] {
  return probs.map((p, i) => ({ char: vocab[i], p })).filter((c) => c.p > 0).sort((a, b) => b.p - a.p).slice(0, k);
}

/** 概率 ≥ 10% 写整数百分数，否则两位有效数字 */
export const formatPercent = (p: number): string => (p >= 0.1 ? `${Math.round(p * 100)}%` : `${(p * 100).toPrecision(2)}%`);

/** 第一首以前文开头且比它长的诗，它的下一个字就是「标准答案」；没有这样的诗返回 null */
export function findAnswer(poems: string[], prefix: string): string | null {
  const poem = poems.find((p) => p.length > prefix.length && p.startsWith(prefix));
  return poem === null || poem === undefined ? null : [...poem][[...prefix].length];
}

/** 前文：去掉空白 → 不能为空 → 报字表外的字（去重、按出现顺序）→ 最多 ctx − 1 个字符 */
export function validatePrefix(
  raw: string,
  stoi: Map<string, number>,
  ctx: number,
): { ok: true; prefix: string } | { ok: false; error: string } {
  const chars = [...raw.replace(/\s/gu, '')];
  if (chars.length === 0) return { ok: false, error: '请输入前文' };
  const unknown = [...new Set(chars.filter((c) => !stoi.has(c)))];
  if (unknown.length) return { ok: false, error: `以下字符不在字表中：${unknown.join('、')}` };
  if (chars.length > ctx - 1) return { ok: false, error: `前文最多 ${ctx - 1} 个字符（当前 ${chars.length} 个）` };
  return { ok: true, prefix: chars.join('') };
}
