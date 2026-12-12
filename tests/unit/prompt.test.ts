import { expect, test } from 'vitest';
import { parsePrompt, promptSampling, relatedChars, RELATED_BONUS, THEME_BONUS } from '../../src/prompt';

// 小样例：酒在第 1、4 首；杯只在第 1 首
const P = ['酒杯杯杯杯，山山山山山。', '水水水水水，山山山山山。', '水水水水水，山山山山山。', '酒囗囗囗囗，水山山山山。'];
const P5 = Array.from({ length: 5 }, () => P).flat(); // 酒出现在 10 首里，够 MIN_THEME_POEMS
const stoi = new Map([...new Set(P.join(''))].map((c, i) => [c, i]));

test('relatedChars：按 k·ln(比平时多几倍) 排序；只要多出现的；不含主题字和「囗」', () => {
  expect(relatedChars(P, '酒')).toEqual(['杯', '山']); // 水在含酒的诗里比平时少，不要
  expect(relatedChars(P, '酒', 1)).toEqual(['杯']);
  expect(relatedChars(P, '水山')).toEqual(['酒']); // 多字主题：水、山都不算，囗也不算
});

test('parsePrompt：都空就是没有提示；去掉半角和全角空格', () => {
  expect(parsePrompt('', '', stoi, P5)).toEqual({ ok: true, prompt: { theme: '', acrostic: '', related: [] } });
  expect(parsePrompt(' 酒 ', ' 山 水　杯酒 ', stoi, P5)).toEqual({
    ok: true, prompt: { theme: '酒', acrostic: '山水杯酒', related: ['杯', '山'] },
  });
});

test('parsePrompt：超长、标点、字表外的字、含主题的诗太少都报错', () => {
  const err = (t: string, a: string) => parsePrompt(t, a, stoi, P5);
  expect(err('酒酒酒酒酒', '')).toEqual({ ok: false, error: '主题最多 4 个字（当前 5 个）' });
  expect(err('', '山山山山山')).toEqual({ ok: false, error: '藏头最多 4 个字（当前 5 个）' });
  expect(err('酒，', '')).toEqual({ ok: false, error: '主题不能有标点' });
  expect(err('', '山。')).toEqual({ ok: false, error: '藏头不能有标点' });
  expect(err('龘', '')).toEqual({ ok: false, error: '主题里这些字不在字表中：龘' });
  expect(err('', '龘龘鱻')).toEqual({ ok: false, error: '藏头里这些字不在字表中：龘、鱻' });
  expect(parsePrompt('杯', '', stoi, P)).toEqual({ ok: false, error: '训练集里只有 1 首诗含「杯」，换一个主题吧' });
});

test('promptSampling：没主题不给 bias，没藏头不给 forced；主题字 +3、相关字 +1.5；藏头在 0/6/12/18 位', () => {
  expect(promptSampling({ theme: '', acrostic: '', related: [] }, stoi, stoi.size)).toEqual({});
  const { bias, forced } = promptSampling({ theme: '酒', acrostic: '山水', related: ['杯'] }, stoi, stoi.size);
  expect(bias![stoi.get('酒')!]).toBe(THEME_BONUS);
  expect(bias![stoi.get('杯')!]).toBe(RELATED_BONUS);
  expect(bias![stoi.get('山')!]).toBe(0);
  expect(forced).toEqual(new Map([[0, stoi.get('山')!], [6, stoi.get('水')!]]));
});
