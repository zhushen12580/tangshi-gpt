// 采样：温度、五绝格式约束、格式校验，以及生成记录列表

export interface TokenIds {
  bos: number;
  comma: number;
  period: number;
}

export interface SampleRecord {
  step: number;
  valLoss: number | null;
  temperature: number;
  constrained: boolean;
  manual: boolean;
  text: string;
  formatOk: boolean;
  theme?: string; // 下面三个只在「立即生成」填了主题或藏头时才有；旧存档里没有
  acrostic?: string;
  related?: string[];
}

export const MAX_SAMPLES = 200;
const POEM_LEN = 24;
const WUJUE_RE = /^([一-鿿]{5}，[一-鿿]{5}。){2}$/u;

export function isWujue(text: string): boolean {
  return WUJUE_RE.test(text);
}

/** 返回屏蔽后的新 logits：<s> 永远屏蔽；约束时第 5、17 位只能是「，」，第 11、23 位只能是「。」，其他位置不能是标点 */
export function maskLogits(logits: Float32Array, pos: number, ids: TokenIds, constrain: boolean): Float32Array {
  const out = Float32Array.from(logits);
  out[ids.bos] = -Infinity;
  if (!constrain) return out;
  if (pos % 6 === 5) {
    out.fill(-Infinity);
    out[pos % 12 === 5 ? ids.comma : ids.period] = 0; // 只剩一个有限值，抽中它的概率就是 1
  } else {
    out[ids.comma] = -Infinity;
    out[ids.period] = -Infinity;
  }
  return out;
}

/** logits 除以温度，减去最大值再 softmax（温度很低时也不会溢出成 NaN），按累积概率抽一个下标 */
export function sampleFromLogits(logits: Float32Array, temperature: number, rng: () => number = Math.random): number {
  const scaled = Array.from(logits, (x) => x / temperature);
  const max = scaled.reduce((a, b) => Math.max(a, b), -Infinity);
  const probs = scaled.map((x) => Math.exp(x - max)); // -Infinity 变成 0
  let r = rng() * probs.reduce((a, b) => a + b, 0);
  let last = 0;
  for (let i = 0; i < probs.length; i++) {
    if (probs[i] === 0) continue;
    last = i;
    r -= probs[i];
    if (r < 0) return i;
  }
  return last; // 浮点误差让 r 没减到负数时，取最后一个概率不为 0 的下标
}

/**
 * forced 指定了这一位就只留那个字；否则把 bias 加上去（被屏蔽的 -Infinity 加多少还是 -Infinity）。
 * 已经写过的字、藏头要固定的字都不再加分：固定加分会让常见的字满篇重复（「秋秋秋」），用过一次就够了
 */
function steer(logits: Float32Array, seq: number[], bias?: Float32Array, forced?: Map<number, number>): Float32Array {
  const id = forced?.get(seq.length - 1);
  if (id !== undefined) return logits.map((_, i) => (i === id ? 0 : -Infinity));
  if (!bias) return logits;
  const used = new Set([...seq, ...(forced?.values() ?? [])]);
  return logits.map((x, i) => (used.has(i) ? x : x + bias[i]));
}

/** 从 [<s>] 开始自回归生成 24 个 id（不含 <s>）；bias 是主题加分，forced 是藏头（位置 → 字） */
export async function samplePoem(
  nextLogits: (ids: number[]) => Promise<Float32Array>,
  ids: TokenIds,
  opts: { temperature: number; constrain: boolean; rng?: () => number; bias?: Float32Array; forced?: Map<number, number> },
): Promise<number[]> {
  let seq = [ids.bos];
  for (let pos = 0; pos < POEM_LEN; pos++) {
    const logits = steer(maskLogits(await nextLogits(seq), pos, ids, opts.constrain), seq, opts.bias, opts.forced);
    seq = [...seq, sampleFromLogits(logits, opts.temperature, opts.rng)];
    await new Promise((r) => setTimeout(r, 0)); // 每个字之后让出主线程：CPU 后端一首诗要几秒，期间点击也要能响应
  }
  return seq.slice(1);
}

const isFirstAuto = (r: SampleRecord) => r.step === 0 && !r.manual;

/** 新记录放最前面，最多 MAX_SAMPLES 条；超出时丢掉最旧的一条，但第 0 步的自动记录（“从乱码到唐诗”的起点）永远保留 */
export function pushSample(list: SampleRecord[], rec: SampleRecord): SampleRecord[] {
  const next = [rec, ...list];
  if (next.length <= MAX_SAMPLES) return next;
  let drop = next.length - 1;
  while (drop > 0 && isFirstAuto(next[drop])) drop--;
  return next.filter((_, i) => i !== drop);
}

/** 验证 loss 为 null：手动记录是还没有验证点（—），自动记录是这个里程碑的验证 loss 还在算 */
export function formatMeta(r: SampleRecord): string {
  const val = r.valLoss !== null ? r.valLoss.toFixed(3) : r.manual ? '—' : '计算中…';
  const prompt = `${r.theme ? ` · 主题 ${r.theme}` : ''}${r.acrostic ? ` · 藏头 ${r.acrostic}` : ''}`;
  return `第 ${r.step} 步 · 验证 loss ${val} · ${r.manual ? '手动' : '自动'} · 温度 ${r.temperature.toFixed(1)} · ${r.constrained ? '约束' : '自由'}${prompt}`;
}

/** 去掉标点后每 5 个字一行（五绝是 4 行） */
export const poemLines = (text: string): string[] => {
  const chars = [...text.replace(/[，。]/g, '')];
  return Array.from({ length: Math.ceil(chars.length / 5) }, (_, i) => chars.slice(i * 5, i * 5 + 5).join(''));
};

/** 训练集里所有的行：生成的诗哪一行是抄的，一查就知道 */
export const trainLineSet = (poems: string[]): Set<string> => new Set(poems.flatMap(poemLines));

/** 每一行是否原样出现在训练集里 */
export const copiedLines = (text: string, lines: Set<string>): boolean[] => poemLines(text).map((line) => lines.has(line));
