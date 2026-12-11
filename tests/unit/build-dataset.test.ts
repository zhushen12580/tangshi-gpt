import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import * as OpenCC from 'opencc-js';
import { describe, expect, test } from 'vitest';
import { buildWuyan, selectPoems, selectWindows } from '../../scripts/build-dataset.mjs';
import { mulberry32 } from '../../src/rng';

const t2cn = OpenCC.Converter({ from: 't', to: 'cn' });
const poem = (...paragraphs: string[]) => ({ paragraphs });

describe('selectPoems', () => {
  test('繁体合格五绝转成简体', () => {
    const files = [[poem('白日依山盡，黃河入海流。', '欲窮千里目，更上一層樓。')]];
    expect(selectPoems(files, t2cn)).toEqual(['白日依山尽，黄河入海流。欲穷千里目，更上一层楼。']);
  });

  test('过滤七言、带「？」、三句的诗', () => {
    const files = [
      [
        poem('朝辭白帝彩雲間，千里江陵一日還。', '兩岸猿聲啼不住，輕舟已過萬重山。'),
        poem('君自故鄉來，應知故鄉事？', '來日綺窗前，寒梅著花未？'),
        poem('春眠不覺曉，處處聞啼鳥。', '夜來風雨聲，'),
      ],
    ];
    expect(selectPoems(files, t2cn)).toEqual([]);
  });

  test('转简体后相同的诗只保留第一首，并保持源顺序', () => {
    const files = [
      [poem('紅豆生南國，春來發幾枝。', '願君多采擷，此物最相思。')],
      [
        poem('白日依山盡，黃河入海流。', '欲窮千里目，更上一層樓。'),
        poem('白日依山尽，黄河入海流。', '欲穷千里目，更上一层楼。'),
      ],
      [poem('空山不見人，但聞人語響。', '返景入深林，復照青苔上。')],
    ];
    expect(selectPoems(files, t2cn)).toEqual([
      '红豆生南国，春来发几枝。愿君多采撷，此物最相思。',
      '白日依山尽，黄河入海流。欲穷千里目，更上一层楼。',
      '空山不见人，但闻人语响。返景入深林，复照青苔上。',
    ]);
  });
});

// 杜甫《春望》，八句五言；切成两段
const CHUNWANG = poem('國破山河在，城春草木深。', '感時花濺淚，恨別鳥驚心。', '烽火連三月，家書抵萬金。', '白頭搔更短，渾欲不勝簪。');
const CHUNWANG_1 = '国破山河在，城春草木深。感时花溅泪，恨别鸟惊心。';
const CHUNWANG_2 = '烽火连三月，家书抵万金。白头搔更短，浑欲不胜簪。';

describe('selectWindows', () => {
  test('八句五言切成两段，poem 相同，dynasty 跟着来源；繁体转简体', () => {
    const windows = selectWindows([{ dynasty: 'tang', files: [[CHUNWANG]] }], t2cn);
    expect(windows).toEqual([
      { text: CHUNWANG_1, poem: 0, dynasty: 'tang' },
      { text: CHUNWANG_2, poem: 0, dynasty: 'tang' },
    ]);
  });

  test('六句只出一段；混有七言句的诗不出段；不合格的诗也占 poem 序号', () => {
    const six = poem('國破山河在，城春草木深。', '感時花濺淚，恨別鳥驚心。', '烽火連三月，家書抵萬金。');
    const mixed = poem('國破山河在，城春草木深。', '朝辭白帝彩雲間，千里江陵一日還。');
    const windows = selectWindows([{ dynasty: 'song', files: [[mixed, six]] }], t2cn);
    expect(windows).toEqual([{ text: CHUNWANG_1, poem: 1, dynasty: 'song' }]);
  });

  test('跨文件、跨朝代重复的段只留第一个', () => {
    const windows = selectWindows([
      { dynasty: 'tang', files: [[CHUNWANG], [CHUNWANG]] },
      { dynasty: 'song', files: [[CHUNWANG]] },
    ], t2cn);
    expect(windows.map((w) => w.poem)).toEqual([0, 0]);
    expect(windows.every((w) => w.dynasty === 'tang')).toBe(true);
  });
});

/** 合成 60 段：poem 0–59 各一段，前 40 段唐、后 20 段宋；开头两个字是序号的十位和个位，文本互不相同，每个字都出现很多次 */
const CHARS = [...'一二三四五六七八九十'];
const synthetic = () => Array.from({ length: 60 }, (_, i) => ({
  text: `${CHARS[Math.floor(i / 10)]}${CHARS[i % 10]}一二三，四五六七八。九十一二三，四五六七八。`,
  poem: i,
  dynasty: (i < 40 ? 'tang' : 'song') as 'tang' | 'song',
}));

describe('buildWuyan', () => {
  test('唐全要、宋补到封顶；按诗序号 % 20 分侧；两次同样的种子结果相同', () => {
    const limits = { cap: 45, valMax: 1000, minCount: 1 };
    const a = buildWuyan(synthetic(), mulberry32(2024), limits);
    const b = buildWuyan(synthetic(), mulberry32(2024), limits);
    expect(a).toEqual(b);
    expect(a.train.length + a.val.length).toBe(45);
    expect(a.tang).toBe(40);
    expect(a.song).toBe(5);
    const all = synthetic();
    const byText = new Map(all.map((w) => [w.text, w]));
    for (const text of a.val) expect(byText.get(text)!.poem % 20).toBe(0);
    for (const text of a.train) expect(byText.get(text)!.poem % 20).not.toBe(0);
    expect(a.val.length).toBeGreaterThanOrEqual(2); // poem 0、20 一定在（唐全要）
  });

  test('验证侧最多 valMax 段，多出来的丢掉；宋诗洗牌后补', () => {
    const r = buildWuyan(synthetic(), mulberry32(1), { cap: 60, valMax: 1, minCount: 1 });
    expect(r.val).toHaveLength(1);
    expect(r.train).toHaveLength(57); // 60 段里 poem 0、20、40 在验证侧，只留 1 段
    expect(r.tang + r.song).toBe(58);
  });

  test('含出现次数不足 minCount 的字的段整段去掉，去到稳定为止', () => {
    const windows = synthetic();
    const rare = { ...windows[5], text: '龘' + windows[5].text.slice(1) }; // 「龘」只出现一次
    const r = buildWuyan([...windows.slice(0, 5), rare, ...windows.slice(6)], mulberry32(1), { cap: 60, valMax: 1000, minCount: 2 });
    expect(r.train.length + r.val.length).toBe(59);
    expect([...r.train, ...r.val].some((t) => t.includes('龘'))).toBe(false);
    const counts = new Map<string, number>();
    for (const c of [...r.train, ...r.val].join('')) counts.set(c, (counts.get(c) ?? 0) + 1);
    for (const n of counts.values()) expect(n).toBeGreaterThanOrEqual(2);
  });

  test('验证侧多出的段先丢，再数字的出现次数：丢掉的段不能把字数撑到 minCount', () => {
    // 「龘」在 poem 0、20（验证侧）和 poem 1（训练侧）各一次；valMax 1 时 poem 20 被丢，只剩 2 次 < 3
    const windows = synthetic().map((w) => ([0, 1, 20].includes(w.poem) ? { ...w, text: '龘' + w.text.slice(1) } : w));
    const r = buildWuyan(windows, mulberry32(1), { cap: 60, valMax: 1, minCount: 3 });
    expect([...r.train, ...r.val].some((t) => t.includes('龘'))).toBe(false);
    expect(r.val.length).toBeLessThanOrEqual(1);
  });
});

test('下载失败时退出码非 0、报出文件名，且不改动 poems.json', () => {
  const file = 'public/data/poems.json';
  const before = existsSync(file) ? readFileSync(file) : null;
  const r = spawnSync(process.execPath, ['scripts/build-dataset.mjs'], {
    env: { ...process.env, CHINESE_POETRY_BASE: 'http://127.0.0.1:9/' },
    encoding: 'utf8',
    timeout: 60_000,
  });
  expect(r.status).not.toBe(0);
  expect(r.stderr).toContain('poet.tang.');
  if (before === null) expect(existsSync(file)).toBe(false);
  else expect(readFileSync(file).equals(before)).toBe(true);
}, 70_000);
