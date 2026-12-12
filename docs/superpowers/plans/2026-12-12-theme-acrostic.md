# 主题诗与藏头诗 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 「立即生成」支持填主题词（给相关字加分）和藏头（每行首字固定），不重新训练。

**Architecture:** 新文件 `src/prompt.ts` 做输入校验、相关字统计、把提示变成采样参数（加分表 + 强制位置）；`samplePoem` 多两个可选参数；`main.ts` 在点击时解析输入、出错就提示不生成；生成记录多存主题、藏头和加分字。

**Tech Stack:** TypeScript、Vite、Vitest、Playwright，TensorFlow.js core（不动）。

**Spec:** `docs/superpowers/specs/2026-12-12-theme-acrostic-design.md`

## Global Constraints

- 不重新训练，不改模型和上下文长度（24），存档格式兼容：`SampleRecord` 的新字段全是可选的。
- 每 50 步的自动采样不变，只有「立即生成」用主题和藏头。
- 两个输入都空时，`samplePoem` 的调用和现在完全一样（不传 `bias`、`forced`）。
- `explainer/record.ts` 不改。
- 常量：`PROMPT_MAX = 4`、`MIN_THEME_POEMS = 5`、`RELATED_COUNT = 16`、`THEME_BONUS = 3`、`RELATED_BONUS = 1.5`（后两个是起点，Task 4 再定）；藏头位置 0、6、12、18。
- 注释和界面文字用中文，风格照现有文件（文件首行一句中文说明，函数上方 `/** */`）。
- 单元测试 `npm test`；端到端在软件 WebGL 下很慢（约 0.4 步/秒），跑 e2e 时别同时跑别的重 CPU 任务。

## Review Focus

1. 输入里夹着空格或全角空格（「春 夏　秋冬」）→ 去掉后照常用。→ Task 1 测试。
2. 关掉「强制五绝格式」再填藏头 → 这首仍按五绝格式写，记录标「约束」。→ Task 3 e2e。
3. 藏头字恰好也是加分字，或者加分很大 → 强制位置优先，加分不能盖过它。→ Task 2 测试。
4. 上一次点击报了错，这次输入改对了 → 错误提示要清空。→ Task 3 e2e。
5. 旧存档里的记录没有新字段 → 元信息和现在一模一样，不出现「主题」「藏头」。→ Task 2 测试（现有 `formatMeta` 用例保持通过）。

---

### Task 1: `src/prompt.ts`：校验、相关字、采样参数

**Files:**
- Create: `src/prompt.ts`
- Test: `tests/unit/prompt.test.ts`

**Interfaces:**
- Produces:
  - `export interface Prompt { theme: string; acrostic: string; related: string[] }`
  - `export function relatedChars(poems: string[], theme: string, k = RELATED_COUNT): string[]`
  - `export function parsePrompt(rawTheme: string, rawAcrostic: string, stoi: Map<string, number>, poems: string[]): { ok: true; prompt: Prompt } | { ok: false; error: string }`
  - `export function promptSampling(prompt: Prompt, stoi: Map<string, number>, vocabSize: number): { bias?: Float32Array; forced?: Map<number, number> }`
  - 常量 `PROMPT_MAX`、`MIN_THEME_POEMS`、`RELATED_COUNT`、`THEME_BONUS`、`RELATED_BONUS`（值见 Global Constraints）

- [ ] **Step 1: 写失败的测试**

```ts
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
```

- [ ] **Step 2: 跑测试，确认失败**

Run: `npx vitest run tests/unit/prompt.test.ts`
Expected: FAIL（`src/prompt.ts` 不存在）

- [ ] **Step 3: 实现 `src/prompt.ts`**

`relatedChars` 的打分（规格定死的公式，标点「，」「。」一律不数）：
- K(c)、N：全部 `poems` 里每个字的次数和总字数。
- 含主题的诗 = `poems.filter((p) => p.includes(theme))`；k(c)、n：这些诗里每个字的次数和总字数，**主题里的字不数**。
- 分数 `k · ln((k/n) / (K/N))`，只留分数 > 0 且不是「囗」的字，按分数降序（同分按码点升序），取前 `k` 个。

`parsePrompt` 的检查顺序（主题先、藏头后，每项先查到的先报）：去掉 `\s`（含全角空格）→ 长度 > `PROMPT_MAX` → 含「，」「。」→ 字表外的字（去重、按出现顺序，用「、」连接）→ 主题非空时含主题的诗 < `MIN_THEME_POEMS`。主题非空时 `related = relatedChars(poems, theme)`，否则 `[]`。

`promptSampling`：主题非空时返回长度 `vocabSize` 的 `bias`（相关字 `RELATED_BONUS`，主题里的字 `THEME_BONUS`，后写覆盖前写）；藏头非空时返回 `forced`：第 i 个字放在位置 `6 * i`。

- [ ] **Step 4: 跑测试，确认通过**

Run: `npx vitest run tests/unit/prompt.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/prompt.ts tests/unit/prompt.test.ts
git commit -m "feat: parse theme and acrostic prompts into sampling options"
```

---

### Task 2: `samplePoem` 支持加分和强制位置；记录带主题和藏头

**Files:**
- Modify: `src/sample.ts`（`SampleRecord`、`samplePoem`、`formatMeta`）
- Test: `tests/unit/sample.test.ts`

**Interfaces:**
- Consumes: 无（`bias`、`forced` 的形状和 Task 1 的 `promptSampling` 返回值一致）
- Produces:
  - `samplePoem(nextLogits, ids, opts: { temperature: number; constrain: boolean; rng?: () => number; bias?: Float32Array; forced?: Map<number, number> })`
  - `SampleRecord` 新增可选字段 `theme?: string; acrostic?: string; related?: string[]`（只在非空时写入）

- [ ] **Step 1: 写失败的测试**（在现有测试里加，沿用 `IDS`、`V`；现有的 `uniform` 定义在一个用例内部，把它提到文件顶层共用）

```ts
test('samplePoem：forced 的位置就是指定的字，其他位置照常约束', async () => {
  const forced = new Map([[0, 1], [6, 2], [12, 3], [18, 4]]);
  const ids = await samplePoem(uniform, IDS, { temperature: 0.8, constrain: true, rng: mulberry32(7), forced });
  expect([ids[0], ids[6], ids[12], ids[18]]).toEqual([1, 2, 3, 4]);
  expect([ids[5], ids[11], ids[17], ids[23]]).toEqual([IDS.comma, IDS.period, IDS.comma, IDS.period]);
});

test('samplePoem：bias 加到 logits 上；forced 优先于 bias；被屏蔽的标点加分也抽不到', async () => {
  const bias = new Float32Array(V);
  bias[5] = 1000;
  bias[IDS.comma] = 1000;
  const ids = await samplePoem(uniform, IDS, { temperature: 1, constrain: true, rng: mulberry32(3), bias, forced: new Map([[0, 1]]) });
  expect(ids[0]).toBe(1);
  for (let pos = 1; pos < 24; pos++) if (pos % 6 !== 5) expect(ids[pos]).toBe(5);
});

test('formatMeta：有主题、藏头时接在后面；没有就和原来一样', () => {
  expect(formatMeta({ ...rec(0, true), theme: '酒', acrostic: '春夏秋冬' })).toBe(
    '第 0 步 · 验证 loss 5.432 · 手动 · 温度 0.8 · 约束 · 主题 酒 · 藏头 春夏秋冬',
  );
  expect(formatMeta({ ...rec(0, true), theme: '酒' })).toBe('第 0 步 · 验证 loss 5.432 · 手动 · 温度 0.8 · 约束 · 主题 酒');
});
```

- [ ] **Step 2: 跑测试，确认失败**

Run: `npx vitest run tests/unit/sample.test.ts`
Expected: FAIL（forced、bias 被忽略；formatMeta 不带主题）

- [ ] **Step 3: 实现**

`samplePoem` 每一位：先 `maskLogits`，再按 `forced` 或 `bias` 处理——`forced.has(pos)` 时只留那个 id（其余 -Infinity），否则有 `bias` 就逐项相加（-Infinity 加多少还是 -Infinity）。`SampleRecord` 加三个可选字段；`formatMeta` 在末尾依次追加 ` · 主题 ${theme}`、` · 藏头 ${acrostic}`（字段为空或不存在就不加）。

- [ ] **Step 4: 跑全部单元测试，确认通过**

Run: `npm test`
Expected: PASS（包括现有的 sample、checkpoint 测试）

- [ ] **Step 5: Commit**

```bash
git add src/sample.ts tests/unit/sample.test.ts
git commit -m "feat: support logit bias and forced positions in samplePoem"
```

---

### Task 3: 界面：输入框、提示、生成记录；README

**Files:**
- Modify: `index.html`（「写诗」组、两个说明卡片、错误提示行、`help-generate-text` 文案）
- Modify: `src/main.ts:202-216`（`readSettings`、`generate`）和 `:404-408`（点击处理）
- Modify: `src/ui/samples.ts`（加分字那一行）
- Modify: `src/style.css`（输入框宽度、加分字那一行的样式）
- Modify: `tests/e2e/samples.spec.ts`、`tests/e2e/explain.spec.ts`
- Modify: `README.md`、`README.zh-CN.md`（「Usage / 使用」各加两条）

**Interfaces:**
- Consumes: `parsePrompt`、`promptSampling`（Task 1），`samplePoem` 的 `bias`/`forced` 和 `SampleRecord` 新字段（Task 2）
- Produces: testid `theme-input`、`acrostic-input`、`help-theme`、`help-theme-text`、`help-acrostic`、`help-acrostic-text`、`prompt-error`；记录里 `.sample-related`

- [ ] **Step 1: 改现有 e2e、写新的 e2e**

`explain.spec.ts`：问号个数 16 → 18（注释加「主题、藏头」）。`samples.spec.ts` 的 Tab 顺序用例：循环 18 → 22（「保存」后移 4 位：两个输入框和它们的说明），顺序数组改成 `['start-toggle', 'reset', 'temperature', 'constrain', 'theme-input', 'acrostic-input', 'generate', 'save']`。新用例：

```ts
test('主题与藏头', async ({ page }) => {
  await openApp(page, '?backend=webgl');
  await waitReady(page);
  const items = page.getByTestId('sample-item');

  await page.getByTestId('theme-input').fill('酒酒酒酒酒');
  await page.getByTestId('generate').click();
  await expect(page.getByTestId('prompt-error')).toHaveText('主题最多 4 个字（当前 5 个）');
  await expect(items).toHaveCount(0);

  await page.getByTestId('theme-input').fill('酒');
  await page.getByTestId('acrostic-input').fill('春夏秋冬');
  await page.getByTestId('constrain').uncheck(); // 填了藏头仍按五绝格式写
  await page.getByTestId('generate').click();
  await expect(page.getByTestId('prompt-error')).toHaveText('');
  await expect(items).toHaveCount(1, { timeout: 60_000 });
  await expect(items.locator('.sample-meta')).toHaveText(/ · 约束 · 主题 酒 · 藏头 春夏秋冬$/);
  await expect(items.locator('.sample-related')).toHaveText(/^主题「酒」加分的字：[一-鿿]( [一-鿿]){15}$/);
  const lines = await items.locator('.poem-line').allTextContents();
  expect(lines.map((l) => l[0]).join('')).toBe('春夏秋冬');
  expect(lines.map((l) => l.at(-1)).join('')).toBe('，。，。');
});
```

- [ ] **Step 2: 跑新用例，确认失败**

Run: `npx playwright test tests/e2e/samples.spec.ts -g "主题与藏头"`
Expected: FAIL（找不到 `theme-input`）

- [ ] **Step 3: `index.html`**

在「强制五绝格式」的说明按钮和「立即生成」之间加两个 `<label>主题 <input data-testid="theme-input" aria-label="主题" placeholder="如 酒" /></label>`、`<label>藏头 <input data-testid="acrostic-input" aria-label="藏头" placeholder="如 春夏秋冬" /></label>`，各跟一个 `class="help"` 的问号（`aria-label="说明：主题"`、`"说明：藏头"`）。在 `train-error` 旁加 `<p class="notice" data-testid="prompt-error" role="alert"></p>`。说明卡片文案（定稿）：

- `help-theme-text`：「输入一个主题词（最多 4 个字，如「酒」「秋」「离别」）。程序在训练集里找出含它的诗，挑出其中出现得比平时多的字，写诗时给这些字加分，主题词本身加得更多。模型并不懂主题，只是被推着多用这些字。」
- `help-acrostic-text`：「输入 1–4 个字（如「春夏秋冬」），每行第一个字依次是它们。填了藏头，这首诗总按五绝格式写。」
- `help-generate-text` 改为：「用现在的模型、按当前的温度、格式、主题和藏头设置马上写一首。训练中点它，会等这一步算完再写，不打断训练。」

- [ ] **Step 4: `src/main.ts`**

`readSettings` 多读两个输入的原始值。点击时（排队之前，和温度一样按点击那一刻的值）调 `parsePrompt(theme, acrostic, ds.stoi, ds.trainPoems)`：出错就把 `error` 写进 `prompt-error` 并返回，不排队；成功就清空 `prompt-error`，把 `prompt` 交给 `generate`。`generate` 用 `promptSampling(prompt, ds.stoi, V)` 的结果传给 `samplePoem`；有藏头时 `constrained` 取 `true`；记录里 `theme`、`acrostic`、`related` 只在非空时写入。自动采样（`onMilestoneStart`）不传提示。

- [ ] **Step 5: `src/ui/samples.ts` 和 `src/style.css`**

`renderItem`：`r.theme` 和 `r.related?.length` 都有时，在元信息行和诗之间加 `<p class="sample-related">主题「酒」加分的字：醉 杯 …</p>`（字之间一个空格）。样式：两个输入框宽约 5em；`.sample-related` 用小一号字和 `--ink-2` 颜色，和 `.sample-meta` 一致。

- [ ] **Step 6: README**

`README.md` 的 Usage、`README.zh-CN.md` 的「使用」在「立即生成」那条后面各加「主题」「藏头」两条，内容照两张说明卡片。

- [ ] **Step 7: 跑测试，确认通过**

Run: `npm test` 然后 `npx playwright test tests/e2e/samples.spec.ts tests/e2e/explain.spec.ts`
Expected: 全部 PASS；`npm run build` 也通过（类型检查）

- [ ] **Step 8: Commit**

```bash
git add index.html src/main.ts src/ui/samples.ts src/style.css tests/e2e/samples.spec.ts tests/e2e/explain.spec.ts README.md README.zh-CN.md
git commit -m "feat: theme and acrostic inputs for generate now"
```

---

### Task 4: 在训练过的模型上定加分常数

**Files:**
- Modify: `src/prompt.ts`（`THEME_BONUS`、`RELATED_BONUS`，如需要）
- Modify: `docs/superpowers/specs/2026-12-12-theme-acrostic-design.md`（「留给实现时决定」写上定下的值和实测）

- [ ] **Step 1: 训练并采样**

`npm run dev`，用支持 WebGPU 的 Chrome 打开（`?seed=42`）。小数据集训练到第 300 步左右暂停，温度 0.8，主题「酒」「秋」「别」各点 10 次「立即生成」；再用 `?data=wuyan&seed=42` 训练到 1000 步左右重复一遍。记下每组里含主题字的诗有几首、有没有一首里主题字出现 3 次以上、读起来是否明显比不加分的差。

- [ ] **Step 2: 调常数**

目标：含主题字的诗 ≥ 6/10，主题字出现 3 次以上的诗 ≤ 2/10。达不到就调 `THEME_BONUS`（步长 0.5），相关字太多导致不通顺就降 `RELATED_BONUS`。改了常数就同步改 Task 1 测试里引用常数的断言（测试用常数名，不用写死的数，所以通常不用改）。

- [ ] **Step 3: 记录并 commit**

把最终常数和每组的计数写进规格的「留给实现时决定」一节。

```bash
git add src/prompt.ts docs/superpowers/specs/2026-12-12-theme-acrostic-design.md
git commit -m "chore: tune theme bonus on trained models"
```
