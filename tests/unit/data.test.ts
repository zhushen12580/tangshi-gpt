import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  BOS,
  DATASETS,
  buildVocab,
  createDataset,
  datasetFromSearch,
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

const file = JSON.parse(readFileSync('public/data/poems.json', 'utf8')) as PoemsFile & { poems: string[] };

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

const WUJUE = [
  '白日依山尽，黄河入海流。欲穷千里目，更上一层楼。',
  '春眠不觉晓，处处闻啼鸟。夜来风雨声，花落知多少。',
  '红豆生南国，秋来发故枝。愿君多采撷，此物最相思。',
  '空山不见人，但闻人语响。返景入深林，复照青苔上。',
];

test('createDataset：有 train 和 val 数组时直接用，不再按下标切分；description 写段数和唐宋各多少', () => {
  const ds = createDataset({ ...file, poems: undefined, train: WUJUE.slice(0, 3), val: WUJUE.slice(3), tang: 3, song: 1 });
  expect(ds.trainPoems).toEqual(WUJUE.slice(0, 3));
  expect(ds.valPoems).toEqual(WUJUE.slice(3));
  expect(ds.poems).toEqual(WUJUE);
  expect(ds.train).toHaveLength(3);
  expect(ds.val).toHaveLength(1);
  expect(ds.description).toBe('4 段唐宋五言（唐 3 + 宋 1）');
});

test('createDataset：{ poems } 格式的 trainPoems/valPoems 和下标切分一致，description 写首数', () => {
  const ds = createDataset(file);
  expect(ds.trainPoems).toEqual(splitTrainVal(file.poems!).train);
  expect(ds.valPoems).toEqual(splitTrainVal(file.poems!).val);
  expect(ds.description).toBe(`${file.poems!.length} 首五言绝句`);
});

test('createDataset：train 或 val 为空时抛「至少」', () => {
  expect(() => createDataset({ ...file, poems: undefined, train: [], val: WUJUE.slice(3) })).toThrow('至少');
  expect(() => createDataset({ ...file, poems: undefined, train: WUJUE.slice(0, 3), val: [] })).toThrow('至少');
});

test('真实 wuyan.json 能建数据集，验证集不超过 1000 段', () => {
  const large: PoemsFile = JSON.parse(readFileSync('public/data/wuyan.json', 'utf8'));
  const ds = createDataset(large);
  expect(ds.val.length).toBeLessThanOrEqual(1000);
  expect(ds.train.length + ds.val.length).toBe(large.count);
  expect(ds.description).toMatch(/^\d+ 段唐宋五言（唐 \d+ \+ 宋 \d+）$/);
});

test('datasetFromSearch：缺省和 wujue 是小数据集，wuyan 是大的，其他值按小的并提示', () => {
  expect(datasetFromSearch('')).toEqual({ key: 'wujue', notices: [] });
  expect(datasetFromSearch('?data=wujue&backend=webgl')).toEqual({ key: 'wujue', notices: [] });
  expect(datasetFromSearch('?data=wuyan')).toEqual({ key: 'wuyan', notices: [] });
  expect(datasetFromSearch('?data=foo')).toEqual({ key: 'wujue', notices: ['未知数据集 foo，已用唐诗五绝'] });
  expect(datasetFromSearch('?data=')).toEqual({ key: 'wujue', notices: ['未知数据集（空值），已用唐诗五绝'] });
  expect(DATASETS.wujue.file).toBe('data/poems.json');
  expect(DATASETS.wuyan.file).toBe('data/wuyan.json');
});
