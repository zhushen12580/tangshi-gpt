import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  BOS,
  buildVocab,
  createDataset,
  decode,
  encode,
  loadDataset,
  makeBatch,
  splitTrainVal,
  validateCustomPoem,
  vocabHash,
  type PoemsFile,
} from '../../src/data';
import { mulberry32 } from '../../src/rng';

const file: PoemsFile = JSON.parse(readFileSync('public/data/poems.json', 'utf8'));

test('buildVocab 去重、按码点升序，最后一个是 <s>', () => {
  const vocab = buildVocab(['乙甲，。', '甲丙，。']);
  expect(vocab).toEqual(['。', '丙', '乙', '甲', '，', BOS]);
  expect(BOS).toBe('<s>');
});

test('encode / decode 往返一致', () => {
  const vocab = buildVocab(file.poems.slice(0, 10));
  const stoi = new Map(vocab.map((c, i) => [c, i]));
  const text = file.poems[3];
  const ids = encode(text, stoi);
  expect(ids).toHaveLength(24);
  expect(decode(ids, vocab)).toBe(text);
});

test('splitTrainVal：下标 % 20 == 0 的进验证集', () => {
  const items = Array.from({ length: 41 }, (_, i) => i);
  const { train, val } = splitTrainVal(items);
  expect(val).toEqual([0, 20, 40]);
  expect(train).toHaveLength(38);
});

test('makeBatch：输入是 <s> 加目标右移一位', () => {
  const seqs = [
    Array.from({ length: 24 }, (_, i) => i),
    Array.from({ length: 24 }, (_, i) => 100 + i),
  ];
  const bos = 999;
  const { inputs, targets } = makeBatch(seqs, bos, 3, mulberry32(1));
  expect(inputs).toBeInstanceOf(Int32Array);
  expect(inputs).toHaveLength(3 * 24);
  expect(targets).toHaveLength(3 * 24);
  for (let r = 0; r < 3; r++) {
    expect(inputs[r * 24]).toBe(bos);
    for (let k = 1; k < 24; k++) expect(inputs[r * 24 + k]).toBe(targets[r * 24 + k - 1]);
    expect(seqs.map((s) => s.join())).toContain(Array.from(targets.slice(r * 24, r * 24 + 24)).join());
  }
});

test('vocabHash 是确定的 8 位十六进制，字表变了结果就变', () => {
  const h = vocabHash(['甲', '乙', BOS]);
  expect(h).toMatch(/^[0-9a-f]{8}$/);
  expect(vocabHash(['甲', '乙', BOS])).toBe(h);
  expect(vocabHash(['甲', '丙', BOS])).not.toBe(h);
});

test('createDataset 处理真实数据集', () => {
  const ds = createDataset(file);
  expect(ds.bosId).toBe(ds.vocab.length - 1);
  expect(ds.vocab[ds.bosId]).toBe(BOS);
  expect(ds.train.length + ds.val.length).toBe(file.count);
  expect(ds.train[0]).toHaveLength(24);
  expect(ds.hash).toBe(vocabHash(ds.vocab));
});

test('loadDataset 成功时返回 Dataset', async () => {
  const fakeFetch = (async () => new Response(JSON.stringify(file))) as typeof fetch;
  const ds = await loadDataset('data/poems.json', fakeFetch);
  expect(ds.poems).toHaveLength(file.count);
});

test('createDataset 拒绝不能用的数据：首数不够、不是五绝、缺预设诗的字', () => {
  const poem = file.poems[1];
  expect(() => createDataset({ ...file, poems: [] })).toThrow('至少');
  expect(() => createDataset({ ...file, poems: [poem] })).toThrow('至少');
  expect(() => createDataset({} as PoemsFile)).toThrow('至少');
  expect(() => createDataset({ ...file, poems: [...file.poems, '床前明月光'] })).toThrow(`第 ${file.poems.length + 1} 首`);
  expect(() => createDataset({ ...file, poems: [...file.poems, 42 as unknown as string] })).toThrow(`第 ${file.poems.length + 1} 首`);
  expect(() => createDataset({ ...file, poems: [poem, poem] })).toThrow('字符不在字表中');
});

test('loadDataset 收到能解析但不能用的数据时 reject', async () => {
  const fakeFetch = (async () => Response.json({ poems: [] })) as typeof fetch;
  await expect(loadDataset('data/poems.json', fakeFetch)).rejects.toThrow('至少');
});

test('loadDataset 收到 404 时 reject，错误信息含 404', async () => {
  const fakeFetch = (async () => new Response('not found', { status: 404 })) as typeof fetch;
  await expect(loadDataset('data/poems.json', fakeFetch)).rejects.toThrow('404');
});

test('validateCustomPoem 通过时补上「，。，。」', () => {
  const { stoi } = createDataset(file);
  const poem = '床前明月光，疑是地上霜。举头望明月，低头思故乡。';
  expect(validateCustomPoem(poem, stoi)).toEqual({ ok: true, poem });
});

test('validateCustomPoem 去掉各种空白和中英文标点', () => {
  const { stoi } = createDataset(file);
  expect(validateCustomPoem('床前明月光, 疑是地上霜\n举头望明月　低头思故乡', stoi)).toEqual({
    ok: true,
    poem: '床前明月光，疑是地上霜。举头望明月，低头思故乡。',
  });
});

test('validateCustomPoem 先报字表外的字符，再报字数', () => {
  const { stoi } = createDataset(file);
  expect(validateCustomPoem('床前明月光疑是地上霜举头望明月低头思ok', stoi)).toEqual({
    ok: false,
    error: '以下字符不在字表中：o、k',
  });
  expect(validateCustomPoem('okko床', stoi)).toEqual({ ok: false, error: '以下字符不在字表中：o、k' });
  expect(validateCustomPoem('床前明月光', stoi)).toEqual({ ok: false, error: '需要恰好 20 个汉字（当前 5 个）' });
  expect(validateCustomPoem('', stoi)).toEqual({ ok: false, error: '需要恰好 20 个汉字（当前 0 个）' });
});
