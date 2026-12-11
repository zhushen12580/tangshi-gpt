import { expect, test } from 'vitest';
import { mulberry32, seedFromSearch } from '../../src/rng';

test('mulberry32：同一种子序列相同，和搬家前的实现一致', () => {
  const r = mulberry32(1);
  expect(r()).toBeCloseTo(0.6270739405881613, 15);
  expect(r()).toBeCloseTo(0.002735721180215478, 15);
  const a = mulberry32(42);
  const b = mulberry32(42);
  expect([a(), a(), a()]).toEqual([b(), b(), b()]);
});

test('seedFromSearch：?seed= 是 0 或正整数时返回数字，否则 null', () => {
  expect(seedFromSearch('?seed=42')).toBe(42);
  expect(seedFromSearch('?backend=webgl&seed=0')).toBe(0);
  expect(seedFromSearch('?seed=abc')).toBeNull();
  expect(seedFromSearch('?seed=-1')).toBeNull();
  expect(seedFromSearch('?seed=1.5')).toBeNull();
  expect(seedFromSearch('?seed=')).toBeNull();
  expect(seedFromSearch('')).toBeNull();
});
