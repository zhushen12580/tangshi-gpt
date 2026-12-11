import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { createDataset } from '../../src/data';
import { findAnswer, formatPercent, softmax, topK, validatePrefix } from '../../src/probs';

test('softmax：和为 1，-Infinity 的项为 0，温度低时最大项更突出', () => {
  const p = softmax(new Float32Array([1, 2, -Infinity, 0]));
  expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  expect(p[2]).toBe(0);
  expect(p[1]).toBeGreaterThan(p[0]);
  const sharp = softmax(new Float32Array([1, 2, -Infinity, 0]), 0.5);
  expect(sharp[1]).toBeGreaterThan(p[1]);
  expect(softmax(new Float32Array([1000, 0]))[0]).toBeCloseTo(1, 10); // 先减最大值，不溢出
});

test('topK：按概率降序取前 k 个，概率为 0 的不算', () => {
  const vocab = ['甲', '乙', '丙', '丁'];
  expect(topK([0.1, 0.6, 0, 0.3], vocab, 3)).toEqual([{ char: '乙', p: 0.6 }, { char: '丁', p: 0.3 }, { char: '甲', p: 0.1 }]);
  expect(topK([0.1, 0.6, 0, 0.3], vocab, 10)).toHaveLength(3);
});

test('formatPercent：≥ 10% 写整数百分数，否则两位有效数字', () => {
  expect(formatPercent(0.49)).toBe('49%');
  expect(formatPercent(0.0036)).toBe('0.36%');
  expect(formatPercent(0.1)).toBe('10%');
});

test('findAnswer：第一首以前文开头且更长的诗的下一个字；没有就是 null', () => {
  const poems = ['春眠不觉晓，处处闻啼鸟。夜来风雨声，花落知多少。', '白日依山尽，黄河入海流。欲穷千里目，更上一层楼。'];
  expect(findAnswer(poems, '白日依山尽，黄')).toBe('河');
  expect(findAnswer(poems, '白日依山尽')).toBe('，');
  expect(findAnswer(poems, '床前明月光')).toBeNull();
  expect(findAnswer(poems, poems[0])).toBeNull();
});

const { stoi } = createDataset(JSON.parse(readFileSync('public/data/poems.json', 'utf8')));

test('validatePrefix：去掉空白；空串、字表外的字、超过 23 个字符各报各的错', () => {
  expect(validatePrefix(' 白日依山尽，黄 ', stoi, 24)).toEqual({ ok: true, prefix: '白日依山尽，黄' });
  expect(validatePrefix('  ', stoi, 24)).toEqual({ ok: false, error: '请输入前文' });
  expect(validatePrefix('白日ok<s>', stoi, 24)).toEqual({ ok: false, error: '以下字符不在字表中：o、k、<、s、>' });
  expect(validatePrefix('白日依山尽，黄河入海流。欲穷千里目，更上一层楼。', stoi, 24)).toEqual({
    ok: false, error: '前文最多 23 个字符（当前 24 个）',
  });
});
