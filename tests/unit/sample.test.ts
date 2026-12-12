import { expect, test, vi } from 'vitest';
import {
  copiedLines,
  formatMeta,
  isWujue,
  maskLogits,
  MAX_SAMPLES,
  poemLines,
  pushSample,
  sampleFromLogits,
  samplePoem,
  trainLineSet,
  type SampleRecord,
  type TokenIds,
} from '../../src/sample';
import { mulberry32 } from '../../src/rng';

// 伪造的字表：id 0–6 是普通字，7 = <s>，8 = 「，」，9 = 「。」
const IDS: TokenIds = { bos: 7, comma: 8, period: 9 };
const V = 10;

test('isWujue：标准五绝为真，标点对调或少一个字为假', () => {
  expect(isWujue('白日依山尽，黄河入海流。欲穷千里目，更上一层楼。')).toBe(true);
  expect(isWujue('白日依山尽。黄河入海流，欲穷千里目。更上一层楼，')).toBe(false);
  expect(isWujue('白日依山尽，黄河入海流。欲穷千里目，更上一层。')).toBe(false);
});

test('maskLogits：不改原数组；<s> 永远屏蔽；约束时标点位只留对应标点、其他位置屏蔽标点', () => {
  const logits = new Float32Array(V).fill(1);
  const at = (pos: number, constrain: boolean) => maskLogits(logits, pos, IDS, constrain);

  const p5 = at(5, true);
  expect([...logits]).toEqual(new Array(V).fill(1));
  expect(p5[IDS.bos]).toBe(-Infinity);
  expect([...p5].map((x, i) => (Number.isFinite(x) ? i : -1)).filter((i) => i >= 0)).toEqual([IDS.comma]);
  expect([...at(11, true)].map((x, i) => (Number.isFinite(x) ? i : -1)).filter((i) => i >= 0)).toEqual([IDS.period]);

  const p0 = at(0, true);
  expect(p0[IDS.comma]).toBe(-Infinity);
  expect(p0[IDS.period]).toBe(-Infinity);
  expect(p0[0]).toBe(1);

  const free = at(5, false);
  expect([...free].filter((x) => x === -Infinity)).toHaveLength(1);
  expect(free[IDS.bos]).toBe(-Infinity);
});

test('sampleFromLogits：温度 0.1 配极大 logits 不出 NaN；-Infinity 不会被抽到；下标总在范围内', () => {
  expect(sampleFromLogits(new Float32Array([1000, 0, -1000]), 0.1, () => 0.5)).toBe(0);
  expect(sampleFromLogits(new Float32Array([0, 0, -Infinity]), 1, () => 0.99)).toBe(1);
  const rng = mulberry32(3);
  for (let k = 0; k < 200; k++) {
    const logits = new Float32Array([5, -Infinity, 1e4, 0]);
    const i = sampleFromLogits(logits, 0.1 + (k % 15) / 10, rng);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(i).toBeLessThan(4);
    expect(i).not.toBe(1);
  }
  expect(sampleFromLogits(new Float32Array([0, 0]), 1, () => 0.999999999)).toBe(1);
});

test('samplePoem：约束时 5/11/17/23 位依次是「，。，。」，其他位置没有标点', async () => {
  const seen: number[][] = [];
  const uniform = async (ids: number[]) => {
    seen.push(ids);
    return new Float32Array(V);
  };
  const ids = await samplePoem(uniform, IDS, { temperature: 0.8, constrain: true, rng: mulberry32(7) });
  expect(ids).toHaveLength(24);
  expect(seen[0]).toEqual([IDS.bos]);
  expect(seen[23]).toHaveLength(24);
  ids.forEach((id, pos) => {
    if (pos % 6 === 5) expect(id).toBe(pos % 12 === 5 ? IDS.comma : IDS.period);
    else expect([IDS.comma, IDS.period, IDS.bos]).not.toContain(id);
  });
});

test('samplePoem：每写一个字让出一次主线程（CPU 后端一首诗要算好几秒，期间点击也要能响应）', async () => {
  let calls = 0;
  const counting = async () => {
    calls++;
    return new Float32Array(V);
  };
  let callsWhenTimerFired = -1;
  setTimeout(() => (callsWhenTimerFired = calls), 0);
  const timers = vi.spyOn(globalThis, 'setTimeout');
  try {
    await samplePoem(counting, IDS, { temperature: 1, constrain: false, rng: mulberry32(1) });
    expect(timers).toHaveBeenCalledTimes(24); // 每个字之后一次
  } finally {
    timers.mockRestore();
  }
  expect(calls).toBe(24);
  expect(callsWhenTimerFired).toBeGreaterThanOrEqual(0); // 真的让出去了：samplePoem 还没写完，别的宏任务就已经执行
  expect(callsWhenTimerFired).toBeLessThan(24);
});

test('samplePoem：不约束、logits 偏向「。」时，第 0 位就是「。」', async () => {
  const biased = async () => {
    const l = new Float32Array(V);
    l[IDS.period] = 50;
    l[IDS.bos] = 100; // <s> 再大也不会被抽到
    return l;
  };
  const ids = await samplePoem(biased, IDS, { temperature: 1, constrain: false, rng: mulberry32(1) });
  expect(ids[0]).toBe(IDS.period);
});

const flat = async () => new Float32Array(V);

test('samplePoem：forced 的位置就是指定的字，其他位置照常约束', async () => {
  const forced = new Map([[0, 1], [6, 2], [12, 3], [18, 4]]);
  const ids = await samplePoem(flat, IDS, { temperature: 0.8, constrain: true, rng: mulberry32(7), forced });
  expect([ids[0], ids[6], ids[12], ids[18]]).toEqual([1, 2, 3, 4]);
  expect([ids[5], ids[11], ids[17], ids[23]]).toEqual([IDS.comma, IDS.period, IDS.comma, IDS.period]);
});

test('samplePoem：bias 加到 logits 上；forced 优先于 bias；被屏蔽的标点加分也抽不到', async () => {
  const bias = new Float32Array(V);
  bias[5] = 1000;
  bias[IDS.comma] = 1000;
  const ids = await samplePoem(flat, IDS, { temperature: 1, constrain: true, rng: mulberry32(3), bias, forced: new Map([[0, 1]]) });
  expect(ids[0]).toBe(1);
  expect(ids[1]).toBe(5);
  ids.forEach((id, pos) => pos % 6 !== 5 && expect(id).not.toBe(IDS.comma));
});

test('samplePoem：加分的字用过一次就不再加分（免得「秋秋秋」）；forced 写进去的字也算用过', async () => {
  // 5、6 本身几乎抽不到（logit −50），只有加分时才会被抽中：用过之后不再加分，就不会再出现
  const rare = async () => Float32Array.from({ length: V }, (_, i) => (i === 5 || i === 6 ? -50 : 0));
  const bias = new Float32Array(V);
  bias[5] = 1000;
  bias[6] = 1000;
  const ids = await samplePoem(rare, IDS, { temperature: 1, constrain: true, rng: mulberry32(3), bias, forced: new Map([[0, 6]]) });
  expect(ids[1]).toBe(5);
  expect(ids.filter((id) => id === 5)).toHaveLength(1);
  expect(ids.filter((id) => id === 6)).toHaveLength(1);
});

test('samplePoem：藏头后面才固定的字，前面也不加分（主题「秋」+ 藏头「春夏秋冬」只出现一个秋）', async () => {
  const rare = async () => Float32Array.from({ length: V }, (_, i) => (i === 6 ? -50 : 0));
  const bias = new Float32Array(V);
  bias[6] = 1000;
  const ids = await samplePoem(rare, IDS, { temperature: 1, constrain: true, rng: mulberry32(3), bias, forced: new Map([[12, 6]]) });
  expect(ids[12]).toBe(6);
  expect(ids.filter((id) => id === 6)).toHaveLength(1);
});

const rec = (step: number, manual = false): SampleRecord => ({
  step,
  valLoss: 5.4321,
  temperature: 0.8,
  constrained: true,
  manual,
  text: '白日依山尽，黄河入海流。欲穷千里目，更上一层楼。',
  formatOk: true,
});

test('pushSample：新的在最前面；超过 200 条先丢最旧的，但第 0 步的自动记录永远保留；不改入参', () => {
  let list = pushSample([], rec(0));
  for (let i = 1; i <= 250; i++) {
    const before = list;
    const len = before.length;
    list = pushSample(before, rec(i * 50, i % 3 === 0));
    expect(before).toHaveLength(len);
  }
  expect(list).toHaveLength(MAX_SAMPLES);
  expect(list[0].step).toBe(250 * 50);
  expect(list.at(-1)).toEqual(rec(0));
  expect(list.at(-2)!.step).toBe(52 * 50); // 第 1–51 条被丢掉
});

test('formatMeta：步数、验证 loss、自动/手动、温度、约束/自由', () => {
  expect(formatMeta(rec(50))).toBe('第 50 步 · 验证 loss 5.432 · 自动 · 温度 0.8 · 约束');
  expect(formatMeta({ ...rec(0, true), valLoss: null })).toBe('第 0 步 · 验证 loss — · 手动 · 温度 0.8 · 约束');
  // 自动记录先写诗、后算验证 loss：算完之前标「计算中…」
  expect(formatMeta({ ...rec(0), valLoss: null })).toBe('第 0 步 · 验证 loss 计算中… · 自动 · 温度 0.8 · 约束');
  expect(formatMeta({ ...rec(100), temperature: 1.5, constrained: false })).toBe(
    '第 100 步 · 验证 loss 5.432 · 自动 · 温度 1.5 · 自由',
  );
});

test('formatMeta：有主题、藏头时接在后面；没有就和原来一样', () => {
  expect(formatMeta({ ...rec(0, true), theme: '酒', acrostic: '春夏秋冬' })).toBe(
    '第 0 步 · 验证 loss 5.432 · 手动 · 温度 0.8 · 约束 · 主题 酒 · 藏头 春夏秋冬',
  );
  expect(formatMeta({ ...rec(0, true), theme: '酒' })).toBe('第 0 步 · 验证 loss 5.432 · 手动 · 温度 0.8 · 约束 · 主题 酒');
});

test('poemLines、trainLineSet、copiedLines：按 5 字一行判断哪些行抄自训练集', () => {
  const poem = '白日依山尽，黄河入海流。欲穷千里目，更上一层楼。';
  expect(poemLines(poem)).toEqual(['白日依山尽', '黄河入海流', '欲穷千里目', '更上一层楼']);
  const lines = trainLineSet([poem, '春眠不觉晓，处处闻啼鸟。夜来风雨声，花落知多少。']);
  expect(lines.size).toBe(8);
  expect(copiedLines(poem, lines)).toEqual([true, true, true, true]);
  expect(copiedLines('白日依山尽，黄河入海流。欲穷千里目，更上一层梯。', lines)).toEqual([true, true, true, false]);
  expect(copiedLines('床前明月光，疑是地上霜。举头望明月，低头思故乡。', lines)).toEqual([false, false, false, false]);
});
