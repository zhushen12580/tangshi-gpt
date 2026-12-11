import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { POEM_RE, WINDOW_RE } from '../../scripts/build-dataset.mjs';
import presets from '../../src/presets.json';

const COMMIT = 'b8594f81a89752241442f2ce267d6f66f96704ee';
const data = JSON.parse(readFileSync('public/data/poems.json', 'utf8'));
const poems: string[] = data.poems;

test('每首诗都是格式严格的五绝，没有重复', () => {
  expect(poems.filter((p) => !POEM_RE.test(p))).toEqual([]);
  expect(new Set(poems).size).toBe(poems.length);
});

test('首数 ≥ 3000 且等于 count，commit 为固定值', () => {
  expect(poems.length).toBeGreaterThanOrEqual(3000);
  expect(data.count).toBe(poems.length);
  expect(data.commit).toBe(COMMIT);
  expect(data.license).toBe('MIT');
});

test('4 首预设诗都在数据集中，每个字都在字表中', () => {
  expect(presets.map((p) => p.title)).toEqual(['登鹳雀楼', '春晓', '相思', '鹿柴']);
  const chars = new Set(poems.join(''));
  for (const { poem } of presets) {
    expect(poems).toContain(poem);
    expect([...poem].filter((c) => !chars.has(c))).toEqual([]);
  }
});

test('NOTICE.txt 以 BOM 开头（服务器不带 charset 时浏览器也按 UTF-8 解码），含 commit 号、两份数据和 MIT 许可全文', () => {
  const notice = readFileSync('public/data/NOTICE.txt', 'utf8');
  expect(notice.startsWith('﻿数据来源')).toBe(true);
  expect(notice).toContain(COMMIT);
  expect(notice).toContain('全宋诗');
  expect(notice).toContain('Permission is hereby granted');
});

describe('wuyan.json（唐宋五言切段）', () => {
  const large = JSON.parse(readFileSync('public/data/wuyan.json', 'utf8'));
  const all: string[] = [...large.train, ...large.val];

  test('每段都是五绝格式，训练集和验证集合起来没有重复', () => {
    expect(all.filter((p) => !WINDOW_RE.test(p))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
  });

  test('count、tang + song、验证集上限、commit 和许可', () => {
    expect(large.count).toBe(all.length);
    expect(large.tang + large.song).toBe(large.count);
    expect(large.train.length).toBeGreaterThanOrEqual(50_000);
    expect(large.val.length).toBeLessThanOrEqual(1000);
    expect(large.val.length).toBeGreaterThanOrEqual(900);
    expect(large.commit).toBe(COMMIT);
    expect(large.license).toBe('MIT');
  });

  test('4 首预设诗都在里面', () => {
    const set = new Set(all);
    for (const { poem } of presets) expect(set.has(poem)).toBe(true);
  });

  test('每个字都出现 ≥ 10 次（生僻字所在的段已去掉）', () => {
    const counts = new Map<string, number>();
    for (const c of all.join('')) counts.set(c, (counts.get(c) ?? 0) + 1);
    expect(Math.min(...counts.values())).toBeGreaterThanOrEqual(10);
    expect(counts.size).toBeLessThan(6000);
  });
});
