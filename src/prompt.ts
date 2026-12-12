// 主题与藏头：校验输入、从训练集挑出主题的相关字、变成采样用的加分表和强制位置

export interface Prompt {
  theme: string;
  acrostic: string;
  related: string[]; // 主题的相关字，按分数降序；没有主题时为空
}

export const PROMPT_MAX = 4;
export const MIN_THEME_POEMS = 5;
export const RELATED_COUNT = 16;
export const THEME_BONUS = 4; // 主题词里的字：logit 加 4，概率约乘 55（训练过的模型上实测：十首里七到十首含主题字）
export const RELATED_BONUS = 1.5; // 相关字：概率约乘 4.5

const PUNCT_RE = /[，。]/gu;
const PLACEHOLDER = '囗'; // 数据里替代缺字的占位符，不算相关字

function countChars(poems: string[], skip: Set<string> = new Set()): { counts: Map<string, number>; total: number } {
  const counts = new Map<string, number>();
  let total = 0;
  for (const p of poems) {
    for (const c of p.replace(PUNCT_RE, '')) {
      if (skip.has(c)) continue;
      counts.set(c, (counts.get(c) ?? 0) + 1);
      total++;
    }
  }
  return { counts, total };
}

/** 含主题的诗里，每个字打分 k·ln((k/n)/(K/N))：比平时多出现得越多、次数越多，分越高；只要多出现的，取前 k 个 */
export function relatedChars(poems: string[], theme: string, k = RELATED_COUNT): string[] {
  const all = countChars(poems);
  const hit = countChars(poems.filter((p) => p.includes(theme)), new Set(theme));
  return [...hit.counts]
    .map(([c, n]) => ({ c, score: n * Math.log((n / hit.total) / (all.counts.get(c)! / all.total)) }))
    .filter(({ c, score }) => score > 0 && c !== PLACEHOLDER)
    .sort((a, b) => b.score - a.score || a.c.codePointAt(0)! - b.c.codePointAt(0)!)
    .slice(0, k)
    .map(({ c }) => c);
}

/** 去掉空白 → 最多 PROMPT_MAX 个字 → 不能有标点 → 报字表外的字（去重、按出现顺序）；出错返回错误文字 */
function checkField(name: string, raw: string, stoi: Map<string, number>): { value: string } | { error: string } {
  const chars = [...raw.replace(/\s/gu, '')];
  if (chars.length > PROMPT_MAX) return { error: `${name}最多 ${PROMPT_MAX} 个字（当前 ${chars.length} 个）` };
  if (chars.some((c) => c === '，' || c === '。')) return { error: `${name}不能有标点` };
  const unknown = [...new Set(chars.filter((c) => !stoi.has(c)))];
  if (unknown.length) return { error: `${name}里这些字不在字表中：${unknown.join('、')}` };
  return { value: chars.join('') };
}

/** 主题先查、藏头后查；主题还要求训练集里至少有 MIN_THEME_POEMS 首诗含它 */
export function parsePrompt(
  rawTheme: string,
  rawAcrostic: string,
  stoi: Map<string, number>,
  poems: string[],
): { ok: true; prompt: Prompt } | { ok: false; error: string } {
  const theme = checkField('主题', rawTheme, stoi);
  if ('error' in theme) return { ok: false, error: theme.error };
  const acrostic = checkField('藏头', rawAcrostic, stoi);
  if ('error' in acrostic) return { ok: false, error: acrostic.error };
  if (theme.value) {
    const n = poems.filter((p) => p.includes(theme.value)).length;
    if (n < MIN_THEME_POEMS) return { ok: false, error: `训练集里只有 ${n} 首诗含「${theme.value}」，换一个主题吧` };
  }
  const related = theme.value ? relatedChars(poems, theme.value) : [];
  return { ok: true, prompt: { theme: theme.value, acrostic: acrostic.value, related } };
}

/** 有主题就给加分表（相关字 RELATED_BONUS，主题字 THEME_BONUS）；有藏头就把第 i 个字固定在第 6i 位（每行行首） */
export function promptSampling(
  prompt: Prompt,
  stoi: Map<string, number>,
  vocabSize: number,
): { bias?: Float32Array; forced?: Map<number, number> } {
  const out: { bias?: Float32Array; forced?: Map<number, number> } = {};
  if (prompt.theme) {
    const bias = new Float32Array(vocabSize);
    for (const c of prompt.related) bias[stoi.get(c)!] = RELATED_BONUS;
    for (const c of prompt.theme) bias[stoi.get(c)!] = THEME_BONUS;
    out.bias = bias;
  }
  if (prompt.acrostic) out.forced = new Map([...prompt.acrostic].map((c, i) => [i * 6, stoi.get(c)!]));
  return out;
}
