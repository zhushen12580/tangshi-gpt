import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { computeBaselines } from '../../src/baselines';
import { createDataset } from '../../src/data';

// 伪造字表：0–3 是字，4 = 「，」，5 = 「。」，6 = <s>
const V = 7;
const BOS = 6;
/** 按五绝格式排 24 个 id：标点位放 4/5，其他位置由 at(k) 给出（k 是第几个字，0–19） */
const seq = (at: (k: number) => number): number[] => {
  const out: number[] = [];
  let k = 0;
  for (let pos = 0; pos < 24; pos++) out.push(pos % 6 === 5 ? (pos % 12 === 5 ? 4 : 5) : at(k++));
  return out;
};

test('瞎蒙 = ln V；三条基线按固定顺序返回', () => {
  const b = computeBaselines([seq(() => 0)], [seq(() => 0)], V, BOS);
  expect(b.map((x) => x.label)).toEqual(['瞎蒙', '字频', '前一字']);
  expect(b[0].value).toBe(Math.log(V));
});

test('字频：加 0.5 平滑的 unigram，标点位按规则记 0', () => {
  // 训练 3 首全是字 0：n0 = 60，N = 72；验证同样的诗，20 个字位 + 4 个标点位（记 0）
  const train = [seq(() => 0), seq(() => 0), seq(() => 0)];
  const [, uni] = computeBaselines(train, [seq(() => 0)], V, BOS);
  expect(uni.value).toBeCloseTo((20 * -Math.log((60 + 0.5) / (72 + 0.5 * V))) / 24, 10);
});

test('验证集里有训练集没见过的字时，字频和前一字基线仍是有限值', () => {
  const [, uni, bi] = computeBaselines([seq(() => 0)], [seq(() => 3)], V, BOS);
  expect(Number.isFinite(uni.value) && uni.value > 0).toBe(true);
  expect(Number.isFinite(bi.value) && bi.value > 0).toBe(true);
});

test('前一字：每个字之后总是跟固定的下一个字时，bigram 基线明显低于 unigram', () => {
  const cyclic = (start: number) => seq((k) => (start + k) % 4);
  const train = [cyclic(0), cyclic(1), cyclic(2), cyclic(3)];
  const [, uni, bi] = computeBaselines(train, [cyclic(2)], V, BOS);
  expect(bi.value).toBeLessThan(uni.value / 2);
});

test('真实 poems.json：瞎蒙 8.19、字频 6.01、前一字 5.54', () => {
  const ds = createDataset(JSON.parse(readFileSync('public/data/poems.json', 'utf8')));
  const [guess, uni, bi] = computeBaselines(ds.train, ds.val, ds.vocab.length, ds.bosId);
  expect(guess.value).toBeCloseTo(8.19, 2);
  expect(uni.value).toBeCloseTo(6.01, 2);
  expect(bi.value).toBeCloseTo(5.54, 2);
});

test('真实 wuyan.json（8.6 万段，230 万 token）在 1.5 秒内算完', () => {
  const ds = createDataset(JSON.parse(readFileSync('public/data/wuyan.json', 'utf8')));
  const t0 = performance.now();
  const b = computeBaselines(ds.train, ds.val, ds.vocab.length, ds.bosId);
  const ms = performance.now() - t0;
  console.log(`wuyan.json 基线用时 ${ms.toFixed(0)} ms：${b.map((x) => `${x.label} ${x.value.toFixed(2)}`).join(' · ')}`);
  expect(ms).toBeLessThan(1500);
  expect(b[2].value).toBeLessThan(b[1].value);
});
