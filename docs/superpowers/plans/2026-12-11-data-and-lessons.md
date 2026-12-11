# 扩大数据范围 + 第一轮教学迭代：实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 加一档「唐宋五言」大数据集，并把审查里第一轮的教学改进做进页面：下一个字概率面板、loss 基线、抄袭标注、回到最好的一步、随机种子、epoch、比瞎蒙还差。

**Architecture:** 数据脚本多产出一个 `wuyan.json`（切分已做好），页面按 `?data=` 选文件；新功能各自一个小模块（`baselines.ts`、`probs.ts`、`rng.ts`、`ui/probs.ts`），在 `main.ts` 接线；Trainer 多记一份最好快照和 epoch。

**Tech Stack:** TypeScript + Vite 8，@tensorflow/tfjs-core 4.22，Vitest 5，Playwright；数据脚本 Node 22 + opencc-js。

**Spec:** `docs/superpowers/specs/2026-12-11-data-and-lessons-design.md`

## Global Constraints

- 不加运行时依赖；注释和界面文案用中文，和现有风格一致。
- `public/data/poems.json` 字节不变；`explainer/trace.json` 不重录。
- 样本仍是 24 字符的五绝格式（`isWujue`）。
- 现有 e2e 用例的断言不改（只允许改 Tab 次数这类不涉及行为的常量）。
- 大数据集常量：封顶 100,000 段，验证集最多 1,000 段，字出现次数 ≥ 10，宋诗洗牌种子 2024。
- 每个任务结束：`npm test` 全绿，`npx tsc --noEmit` 无错，然后提交。

## Review Focus

1. `?data=foo` 或 `?data=`：用小数据集并提示「未知数据集 foo，已用唐诗五绝」。→ Task 3 的 `datasetFromSearch` 测试。
2. 概率面板输入字表外的字、超过 23 字、空串：显示错误，面板内容不变。→ Task 6 的 `validatePrefix` 测试。
3. 大数据集上基线计算（230 万 token）要在 1 秒内完成，不能卡住「开始训练」。→ Task 5 测试里对 10 万段合成数据计时 < 1000 ms。
4. 没有最好快照、或当前步就是最好的那步时，按钮禁用，`restoreBest()` 直接返回。→ Task 8 的 Trainer 测试。
5. 换数据集后旧存档不兼容：仍显示「存档与当前数据集或模型不兼容」，只能删除。→ 现有 e2e `不兼容的存档只能删除` 覆盖，Task 4 不改这段逻辑。

---

### Task 1: `src/rng.ts`

**Files:**
- Create: `src/rng.ts`
- Delete: `tests/unit/rng.ts`
- Modify: `tests/unit/{train,model,data,sample}.test.ts` 的 import 路径

**Interfaces:**
- Produces: `mulberry32(seed: number): () => number`；`seedFromSearch(search: string): number | null`（`?seed=` 是 0 或正整数时返回数字，否则 null）。

- [ ] 写 `tests/unit/rng.test.ts`：`mulberry32(1)` 前两个值等于现在 `tests/unit/rng.ts` 算出的值（先打印记下）；`seedFromSearch('?seed=42')` 为 42，`'?seed=abc'`、`'?seed=-1'`、`'?seed=1.5'`、`''` 为 null。
- [ ] 跑测试确认失败（模块不存在）。
- [ ] 把 `mulberry32` 搬到 `src/rng.ts`，加 `seedFromSearch`；四个测试文件改成 `from '../../src/rng'`；删掉 `tests/unit/rng.ts`。
- [ ] `npm test` 全绿；提交 `refactor: move mulberry32 to src/rng.ts and parse ?seed=`。

### Task 2: 数据脚本产出 `wuyan.json`

**Files:**
- Modify: `scripts/build-dataset.mjs`
- Modify: `tests/unit/build-dataset.test.ts`、`tests/unit/dataset.test.ts`
- Create（由脚本生成）: `public/data/wuyan.json`；更新 `public/data/NOTICE.txt`

**Interfaces:**
- Produces（脚本导出）：
  - `WINDOW_RE = /^([一-鿿]{5}，[一-鿿]{5}。){2}$/u`（即现在的 `POEM_RE`，保留旧名）
  - `selectWindows(sources, convert)`：`sources: { dynasty: 'tang' | 'song', files: Array<Array<{ paragraphs: string[] }>> }[]` → `{ text: string; poem: number; dynasty: 'tang' | 'song' }[]`。诗的所有句子都是「五字，五字。」且 ≥ 24 字时按 24 字不重叠切段；先切再 `convert`，转换后仍要匹配 `WINDOW_RE`；按 `text` 去重保留第一次；`poem` 是跨所有文件的诗序号（不合格的诗也占序号）。
  - `buildWuyan(windows, rng, limits = { cap: 100_000, valMax: 1_000, minCount: 10 })` → `{ train: string[]; val: string[]; tang: number; song: number }`。规则见 spec「决定」：按 `poem % 20 === 0` 分侧；唐全要，宋用 `rng` 做 Fisher-Yates 洗牌后补到 `cap`；之后反复去掉含「出现次数 < minCount 的字」的段直到稳定；验证侧取前 `valMax` 段。
  - 文件格式：`{ source: 'chinese-poetry/chinese-poetry 全唐诗、全宋诗', commit, license: 'MIT', count: train.length + val.length, tang, song, train, val }`。
- 下载：58 个 `全唐诗/poet.tang.N.json` + 255 个 `全唐诗/poet.song.N.json` + `LICENSE`，同时最多 8 个请求；失败信息只列前 5 个文件名加「…」。
- `NOTICE.txt` 文案：`数据来源：chinese-poetry/chinese-poetry（…），commit …，经 opencc-js 繁转简。poems.json 只保留格式严格的五言绝句；wuyan.json 是全唐诗、全宋诗里每句五字的诗按四句切成的段。`
- 脚本内复制一份 10 行的 `mulberry32`（Node 直接跑 .mjs，不能 import TS）。

- [ ] 在 `build-dataset.test.ts` 加 `describe('selectWindows')`：八句五言律诗切成 2 段且 `poem` 相同；六句只出 1 段；混有七言句的诗不出段；繁体转简体；跨文件重复文本只留第一个；`dynasty` 跟着来源。加 `describe('buildWuyan')`：用 60 段合成数据（`poem` 0–59，每首一段，唐 40 宋 20），`cap: 45` 时唐 40 段全在、宋 5 段，`val` 是 `poem % 20 === 0` 的那几段（≤ `valMax`）；`minCount: 2` 时含独一无二的字的段被去掉；两次同样的 `rng` 结果相同。
- [ ] 跑测试确认失败。
- [ ] 实现脚本；`main()` 同时写三个文件；`poems.json` 的生成逻辑和内容不变。
- [ ] `CHINESE_POETRY_BASE=<本地镜像> npm run build:data`；确认 `git diff --stat public/data/poems.json` 为空、`wuyan.json` 生成、脚本打印唐/宋段数和字表大小。
- [ ] `dataset.test.ts` 加对 `wuyan.json` 的检查：每段都匹配 `WINDOW_RE`、`train ∪ val` 无重复、`val.length ≤ 1000`、`count === train.length + val.length`、`tang + song === count`、4 首预设诗都在 `train ∪ val`、每个字在全部文本里出现 ≥ 10 次、`commit` 固定值；NOTICE 含「全宋诗」。
- [ ] 现有「下载失败」测试仍过（stderr 含 `poet.tang.`）。
- [ ] `npm test` 全绿；提交 `feat: build the wuyan.json tier from Tang and Song five-character verse`。

### Task 3: `data.ts` 支持两档数据集

**Files:**
- Modify: `src/data.ts`、`explainer/record.ts:43-46`、`tests/unit/data.test.ts`、`tests/unit/trace.test.ts:37`

**Interfaces:**
- Produces:
  - `PoemsFile` 增加可选 `poems?: string[]; train?: string[]; val?: string[]; tang?: number; song?: number`。
  - `Dataset` 增加 `trainPoems: string[]; valPoems: string[]; description: string`。`poems = [...trainPoems, ...valPoems]`（`{poems}` 格式时就是原数组顺序）。`description`：`{poems}` 格式 → `` `${n} 首五言绝句` ``；`{train,val}` 格式 → `` `${n} 段唐宋五言（唐 ${tang} + 宋 ${song}）` ``。
  - `createDataset(file)`：有 `train` 和 `val` 数组就直接用（各至少 1 段），否则 `splitTrainVal(file.poems)`；其余校验不变（每段 `isWujue`、预设诗可编码）。
  - `type DatasetKey = 'wujue' | 'wuyan'`；`DATASETS: Record<DatasetKey, { file: string; label: string }>` = `wujue: { file: 'data/poems.json', label: '唐诗五绝（小）' }`，`wuyan: { file: 'data/wuyan.json', label: '唐宋五言（大）' }`。
  - `datasetFromSearch(search: string): { key: DatasetKey; notices: string[] }`：缺省或 `wujue` → wujue；`wuyan` → wuyan；其他 → wujue 加提示 `` `未知数据集${want ? ` ${want}` : '（空值）'}，已用唐诗五绝` ``。
- `record.ts` 的 `trainSet` 改用 `new Set(ds.trainPoems)`；`trace.test.ts` 同样。

- [ ] `data.test.ts` 加：`createDataset({ …, train: [a,b], val: [c] })` 的 `train.length` 为 2、`valPoems` 为 `[c]`、`description` 为「3 段唐宋五言（唐 2 + 宋 1）」（传 `tang: 2, song: 1`）；`train` 为空数组时抛「至少」；`datasetFromSearch` 四种输入；真实 `wuyan.json` 能 `createDataset` 且 `val.length ≤ 1000`。
- [ ] 跑测试确认失败。
- [ ] 实现；`npm test` 全绿；`npx tsc --noEmit`；提交 `feat: load the wuyan.json tier and choose it with ?data=`。

### Task 4: 页面上的数据集下拉框

**Files:**
- Modify: `index.html`（页头 `dataset-info` 后加 `<label>数据集 <select data-testid="dataset-select">…</select></label>` 和 `?` 说明 `help-dataset-text`）、`src/main.ts`、`src/style.css`
- Modify: `tests/e2e/usability.spec.ts:21`（Tab 上限 5 → 8）
- Create: `tests/e2e/dataset.spec.ts`

**Interfaces:**
- Consumes: Task 3 的 `DATASETS`、`datasetFromSearch`、`Dataset.description`。
- `main.ts`：`const { key, notices } = datasetFromSearch(location.search)`；数据集提示并入 `backend-notice`（和后端提示一起，`\n` 分行）；`loadDataset(DATASETS[key].file)`；下拉框选项按 `DATASETS` 生成，初值 `key`，`change` 时 `const url = new URL(location.href); value === 'wujue' ? url.searchParams.delete('data') : url.searchParams.set('data', value); location.assign(url)`。
- `dataset-info` 文案：`` `数据集：${ds.description} · 字表 ${V} 字 · 来自 chinese-poetry（MIT）` ``（小数据集时和现在逐字相同）。
- 说明文案：「小数据集 3672 首，3 分钟就会过拟合；大数据集 10 万段唐宋五言，3 分钟正好看一遍，验证 loss 一直降。换数据集会重新加载页面，存档不通用。」

- [ ] 写 `dataset.spec.ts`：`?backend=webgl` 打开，下拉框初值「唐诗五绝（小）」；选「唐宋五言（大）」后 URL 含 `data=wuyan`、`waitReady`、`dataset-info` 匹配 `/^数据集：\d+ 段唐宋五言（唐 \d+ \+ 宋 \d+）· 字表 (\d+) 字 · 来自 chinese-poetry（MIT）$/` 且 `loss-baseline ≈ ln(字表)`；开始训练到第 2 步再暂停；`?data=foo` 时提示含「未知数据集 foo」。
- [ ] 实现 HTML/CSS/main.ts；`npm run build`。
- [ ] `npx playwright test tests/e2e/dataset.spec.ts tests/e2e/usability.spec.ts tests/e2e/train.spec.ts` 通过。
- [ ] 提交 `feat: switch between the small and large datasets from the header`。

### Task 5: 基线

**Files:**
- Create: `src/baselines.ts`、`tests/unit/baselines.test.ts`
- Modify: `src/ui/lossChart.ts`、`src/main.ts`、`index.html`（图例加 `<span data-testid="baselines">`，说明 `help-baselines-text`）、`vitest.config.ts` coverage include

**Interfaces:**
- Produces: `interface Baseline { label: string; value: number }`；`computeBaselines(train: number[][], val: number[][], V: number, bosId: number, punct: { comma: number; period: number }): Baseline[]`，顺序固定：`瞎蒙`（ln V）、`字频`、`前一字`。
  - 字频：训练集全部 token 计数，加 0.5 平滑：`p = (n + 0.5) / (N + 0.5 V)`。
  - 前一字：`prev = pos === 0 ? bosId : 上一个 token`；计数用 `Map<number, number>` 键 `prev * V + cur`，再记每个 `prev` 的总次数和后继种类数 `u`；Witten-Bell：`λ = n / (n + u)`，`p = λ · n(prev,cur)/n + (1 − λ) · p_unigram`，`n === 0` 时退化为 unigram。
  - 两者在 `pos % 6 === 5` 的位置记 0。
- `drawLossChart(canvas, loss, val, baselines: Baseline[] = [])`：y 范围并入基线值；每条画宣纸色上 `--ink` 的 `setLineDash([4, 4])` 虚线，右端上方 10px 字标 `` `${label} ${value.toFixed(2)}` ``。
- `main.ts`：数据加载后 `const baselines = computeBaselines(ds.train, ds.val, V, ds.bosId, { comma, period })`；`queueDraw` 时传入；`[data-testid=baselines]` 文本 `` `基线：${baselines.map(b => `${b.label} ${b.value.toFixed(2)}`).join(' · ')}` ``。
- 说明文案：「三条虚线是不用神经网络也能做到的水平：瞎蒙 = ln(字表)；字频 = 只按每个字出现的频率猜；前一字 = 只看前一个字猜（bigram）。标点位置两者都按规则算对。曲线要降到最下面那条以下，才说明模型学到了更长的上下文。」

- [ ] 写测试：字表 4（含 `<s>`、「，」「。」各一个 id），训练集 `[[0,0,…]]` 全是同一个字时字频基线在非标点位接近 0；验证集含训练没见过的字时字频基线有限且 > 0；bigram 在「每个字之后固定跟同一个字」的合成数据上低于 unigram；`瞎蒙` 等于 `Math.log(V)`；真实 `poems.json`：三个值依次约 8.19、6.02、5.54（容差 0.05）；10 万段合成数据（每段 24 个随机 id）计算耗时 < 1000 ms。
- [ ] 跑测试确认失败；实现；全绿。
- [ ] `lossChart` 改动后 `npm run build`；提交 `feat: draw guess, unigram and bigram baselines on the loss chart`。

### Task 6: 猜下一个字面板

**Files:**
- Create: `src/probs.ts`、`src/ui/probs.ts`、`tests/unit/probs.test.ts`
- Modify: `explainer/record.ts`（改用 `src/probs.ts` 的 `softmax`/`topK`，删掉本地副本）、`explainer/timeline.ts:98`（`formatPercent` 改为从 `src/probs.ts` 导入并 re-export）、`index.html`、`src/main.ts`、`src/style.css`、`vitest.config.ts`
- Create: `tests/e2e/lesson.spec.ts`

**Interfaces:**
- `src/probs.ts`：
  - `softmax(logits: Float32Array, temperature = 1): number[]`（先减最大值；`-Infinity` 给 0）
  - `interface Candidate { char: string; p: number }`；`topK(probs: number[], vocab: string[], k: number): Candidate[]`（概率 0 的不算，降序）
  - `formatPercent(p: number): string`（从 timeline.ts 搬来，行为不变）
  - `findAnswer(poems: string[], prefix: string): string | null`（第一首以 `prefix` 开头且更长的诗的下一个字符）
  - `validatePrefix(raw: string, stoi: Map<string, number>, ctx: number): { ok: true; prefix: string } | { ok: false; error: string }`：去掉空白；为空 → 「请输入前文」；字表外 → `` `以下字符不在字表中：${去重按出现顺序.join('、')}` ``；长度 > ctx − 1 → `` `前文最多 ${ctx − 1} 个字符（当前 ${n} 个）` ``；含 `<s>` 算字表外。
- `src/ui/probs.ts`：`createProbsPanel(root: HTMLElement): { update(view: ProbsView): void }`，`interface ProbsView { prefix: string; step: number; top: Candidate[]; answer: { char: string; p: number } | null }`。DOM：`<p data-testid="probs-step">来自第 N 步的模型</p>`、`<ol data-testid="probs-list">` 每项 `<li class="prob"><span class="prob-char">河</span><span class="prob-bar" style="width:{p*100}%"></span><span class="prob-pct">0.49%</span></li>`，答案那一项加 class `answer`；`<p data-testid="probs-answer">`：有答案 → `` `正确答案「${char}」：概率 ${formatPercent(p)} · 扣分 −ln(概率) = ${(-Math.log(p)).toFixed(2)}` ``，答案不在前 10 时在列表末尾补一项；无答案 → `这段前文不在数据集里，没有标准答案。`
- `index.html`：新 section「猜下一个字」放在「生成记录」之后、「注意力」之前：`<form class="controls"><label>前文 <input data-testid="probs-input" value="白日依山尽，黄" aria-label="前文"></label><button type="submit" data-testid="probs-view">查看</button></form><p class="notice" data-testid="probs-error" role="alert"></p><div data-testid="probs"></div>`，说明按钮 `help-probs-text`：「模型的全部输出就是这个：给前文之后每个字打一个概率，温度 1 时就是它的真实判断。训练时拿真诗对答案，正确的字概率越高，扣分（loss）越少。」
- `main.ts`：`refreshProbs`（`runBetweenSteps` 里调用）：`nextTokenLogits(trainer.params, trainer.cfg, [ds.bosId, ...encode(prefix, ds.stoi)])` → `softmax` → `topK(…, 10)`；答案 `findAnswer(ds.poems, prefix)`；`answer.p = probs[ds.stoi.get(char)]`。在 `onMilestone`、载入、重置、`refreshHeatmap` 旁边的启动时刻各刷新一次；表单提交先 `validatePrefix`。

- [ ] 写 `probs.test.ts`：`softmax` 和为 1、`-Infinity` 为 0、温度 0.5 让最大项更大；`topK` 排序与长度；`formatPercent(0.49)`=「49%」、`(0.0036)`=「0.36%」；`findAnswer(['白日依山尽，黄河…'], '白日依山尽，黄')`=「河」、不匹配为 null、前缀等于整首为 null；`validatePrefix` 四种错误和成功。`timeline.test.ts` 不改仍过。
- [ ] 跑测试确认失败；实现 `src/probs.ts`，改 `record.ts`/`timeline.ts` 导入；全绿；`npx tsc --noEmit`。
- [ ] 实现 `ui/probs.ts`、HTML、CSS、接线。
- [ ] 写 `lesson.spec.ts`（`?backend=webgl`）：`waitReady` 后 `probs-list` 有 10 项（30 s 内）、`probs-answer` 含「正确答案「河」」、`probs-step` 为「来自第 0 步的模型」；输入「床前明月光」查看后 `probs-answer` 为「这段前文不在数据集里，没有标准答案。」（通俗版《静夜思》不在数据集里）；输入「ok」后 `probs-error` 为「以下字符不在字表中：o、k」；开始训练到 50 步后 `probs-step` 变成「来自第 50 步的模型」（60 s）；`[data-testid=baselines]` 匹配 `/^基线：瞎蒙 \d\.\d\d · 字频 \d\.\d\d · 前一字 \d\.\d\d$/`。
- [ ] `npx playwright test tests/e2e/lesson.spec.ts` 通过；提交 `feat: next-character probability panel`。

### Task 7: 抄袭标注

**Files:**
- Modify: `src/sample.ts`、`src/ui/samples.ts`、`src/main.ts`、`src/style.css`、`tests/unit/sample.test.ts`

**Interfaces:**
- `sample.ts`：`poemLines(text: string): string[]`（去掉标点后每 5 字一行，4 行）；`trainLineSet(poems: string[]): Set<string>`；`copiedLines(text: string, lines: Set<string>): boolean[]`。
- `renderSamples(root, list, trainLines: Set<string> = new Set())`：命中的 `.poem-line` 加 class `copied`；`sample-head` 在格式徽章之后加 `<span class="copy-badge">N 行来自训练集</span>`（N > 0 时）。`formatMeta` 不变。
- `main.ts`：`const trainLines = trainLineSet(ds.trainPoems)`，三处 `renderSamples` 调用都传。
- CSS：`.poem-line.copied { color: var(--cinnabar) }`，`.copy-badge { color: var(--cinnabar) }`。

- [ ] 写测试：`poemLines` 四行、`copiedLines` 对「登鹳雀楼」在含它的集合里全 true、改一个字后那行 false、`trainLineSet` 大小。
- [ ] 跑测试确认失败；实现；全绿；提交 `feat: mark lines copied from the training set in the sample log`。

### Task 8: 回到最好的一步 + epoch + 比瞎蒙还差

**Files:**
- Modify: `src/train.ts`、`src/explain.ts`、`src/main.ts`、`index.html`、`tests/unit/train.test.ts`、`tests/unit/explain.test.ts`

**Interfaces:**
- `TrainStats.epochs: number` = `step × batchSize / train.length`。
- `Trainer.best: { step: number; loss: number } | null`（getter）；`restoreBest(): Promise<void>`（无快照或 `best.step === stats().step` 时直接返回，否则 `restore(快照)`）。快照在 `milestoneIfDue` 里 `valHistory.push` 之后、`onMilestone` 之前拍（`valLoss < best.loss` 或还没有 best 时）。`reset()` 清掉；`restore(s)` 时若 `s` 不是最好快照本身也清掉。
- `overfitText(s: OverfitStatus, lnV?: number)`：`lnV` 给了且 `s.latest > lnV` 时末尾加 `` ` 现在比瞎蒙（ln V = ${lnV.toFixed(3)}）还差：它对错误答案非常自信。` ``；并且总是加「可以点「回到最好的一步」。」。
- `index.html`：控件区 `重置` 后加 `<button type="button" data-testid="restore-best" disabled>回到最好的一步</button>` 和说明 `help-best-text`：「验证 loss 最低的那一步的模型留了一份在内存里。过拟合之后点它，就是「早停」：回到那时的权重、优化器状态和曲线，生成记录保留。」训练面板加 `<div><dt>轮数 <help></dt><dd data-testid="epochs">0.0</dd></div>`，说明：「把训练集完整看了几遍。每步 B 首，N 首一遍；看了十几遍还在学，就是在背。」
- `main.ts`：`renderStats` 写 `epochs.toFixed(1)`；`syncBest()` 在每个里程碑、载入、重置、恢复后更新按钮 `disabled = !trainer.best || trainer.best.step === trainer.stats().step`；点击 → 禁用三个按钮 → `trainer.restoreBest()` → 和载入存档一样刷新 stats/loss-val/overfit/图/热力图/概率面板。

- [ ] `train.test.ts` 加：训练到第 50 步（mock `evalValLoss` 依次返回 3, 2, 2.5 对应第 0/50/100 步，用 `onStep` 在 100 步暂停）后 `best` 是 `{ step: 50, loss: 2 }`；`restoreBest()` 后 `stats().step` 为 50、`valHistory` 两点、`state` 为 paused；再次 `restoreBest()` 不变；`reset()` 后 `best` 为 null；`stats().epochs` 在 batch 8、40 条、5 步后为 1。
- [ ] `explain.test.ts` 加 `overfitText` 两种文案。
- [ ] 跑测试确认失败；实现；全绿；`npm run build`。
- [ ] 提交 `feat: restore the best validation step, show epochs and flag worse-than-guessing`。

### Task 9: 随机种子

**Files:**
- Modify: `src/main.ts`、`index.html`（页头 meta 加 `<div data-testid="seed-item" hidden><dt>随机种子</dt><dd data-testid="seed">—</dd></div>`）

**Interfaces:**
- Consumes: Task 1 `seedFromSearch`、`mulberry32`。
- `main.ts`：`const seed = seedFromSearch(location.search)`；`new Trainer({ …, seed: seed ?? undefined, rng: seed === null ? undefined : mulberry32(seed) })`；采样 `rng: seed === null ? undefined : sampleRng`（`sampleRng = mulberry32(seed + 1)` 在数据加载后建一次）；有种子时显示 `seed-item`。

- [ ] 实现；`npm run build`；在 `dataset.spec.ts` 里加一个用例：`?backend=webgl&seed=7` 打开两次，各训练 1 步后 `loss-initial` 文本相同（软件 WebGL 下可复现）。
- [ ] 提交 `feat: ?seed= makes initialization, batches and sampling reproducible`。

### Task 10: 文档与收尾

**Files:**
- Modify: `README.md`、`README.zh-CN.md`
- Create: `docs/teaching.md`

- [ ] README（中英）：Features 加数据集两档、概率面板、基线、抄袭标注、回到最好的一步、种子、epoch；Usage 加「数据集」「猜下一个字」「回到最好的一步」；Dataset 一节加 `wuyan.json` 的构建规则和数字（从脚本输出抄）；Tests 一节更新 e2e 用例数和用时；Quick start 不变。
- [ ] `docs/teaching.md`：学习目标、45 分钟教案（看视频 5 分钟 → 小数据集训练 10 分钟 → 三个实验：换大数据集、关掉格式约束、回到最好的一步 → 讨论）、讨论题 5 道、常见误解 5 条（含「验证 loss 5.4 ≈ 227 个字」的标点稀释）。
- [ ] `npm test`、`npm run test:coverage`、`npm run build`、`npm run test:e2e` 全部通过；更新 README 里的用例数。
- [ ] 提交 `docs: dataset tiers, lesson panels and a teaching guide`。
