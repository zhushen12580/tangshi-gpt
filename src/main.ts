import './style.css';
import { BACKEND_LABEL, initBackend } from './backend';
import { computeBaselines } from './baselines';
import {
  deleteCheckpoint, isCompatible, loadCheckpoint, makeCheckpoint, saveCheckpoint, storageErrorMessage,
  type Checkpoint,
} from './checkpoint';
import { BOS, DATASETS, datasetFromSearch, decode, encode, loadDataset, validateCustomPoem, type Dataset } from './data';
import { guessText, overfitStatus, overfitText } from './explain';
import { MODEL_DEFAULTS, attentionMaps, countParams, nextTokenLogits } from './model';
import presets from './presets.json';
import { findAnswer, softmax, topK, validatePrefix } from './probs';
import { parsePrompt, promptSampling, type Prompt } from './prompt';
import { mulberry32, seedFromSearch } from './rng';
import { isWujue, maskLogits, pushSample, samplePoem, trainLineSet, type SampleRecord } from './sample';
import { BATCH_SIZE, CPU_BATCH_SIZE, CPU_MICRO_BATCH, Trainer, type TrainState, type TrainStats } from './train';
import { setupExplainer } from './ui/explainer';
import { createHeatmap } from './ui/heatmap';
import { drawLossChart } from './ui/lossChart';
import { createProbsPanel } from './ui/probs';
import { renderSamples } from './ui/samples';

const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
const startToggle = $('start-toggle') as HTMLButtonElement;
const resetBtn = $('reset') as HTMLButtonElement;
const lossChart = $('loss-chart') as HTMLCanvasElement;
const temperatureInput = $('temperature') as HTMLInputElement;
const constrainBox = $('constrain') as HTMLInputElement;
const generateBtn = $('generate') as HTMLButtonElement;
const themeInput = $('theme-input') as HTMLInputElement;
const acrosticInput = $('acrostic-input') as HTMLInputElement;
setupExplainer($('explainer-open') as HTMLButtonElement, $('explainer-dialog') as HTMLDialogElement);

// 浏览器刷新时可能恢复滑块位置，所以一开始就按滑块的实际值显示一次
const showTemperature = () => ($('temperature-value').textContent = Number(temperatureInput.value).toFixed(1));
showTemperature();
temperatureInput.addEventListener('input', showTemperature);

const fmtLoss = (x: number | null) => (x === null ? '—' : x.toFixed(3));
const pad2 = (n: number) => String(n).padStart(2, '0');
const fmtElapsed = (ms: number) => `${pad2(Math.floor(ms / 60_000))}:${pad2(Math.floor(ms / 1000) % 60)}`;

function renderStats(s: TrainStats): void {
  $('step').textContent = String(s.step);
  $('loss-initial').textContent = fmtLoss(s.initialLoss);
  $('loss-current').textContent = fmtLoss(s.currentLoss);
  $('loss-current-guess').textContent = guessText(s.currentLoss);
  $('speed').textContent = s.stepsPerSec.toFixed(1);
  $('elapsed').textContent = fmtElapsed(s.elapsedMs);
  $('epochs').textContent = s.epochs.toFixed(1);
}

const TOGGLE_TEXT: Record<TrainState, string> = { idle: '开始训练', running: '暂停', paused: '继续', nan: '继续' };
const NAN_MESSAGE = '训练出现数值异常（NaN），已暂停。可点「重置」或换用 ?backend=webgl';

let samples: SampleRecord[] = [];
renderSamples($('samples'), samples);

// 数据集：?data= 选小的（缺省）或大的；下拉框换数据集就带着参数重新加载页面，其他参数保留。
// 训练过之后要先确认（和「重置」一样），取消就把下拉框拨回去
const { key: datasetKey, notices: datasetNotices } = datasetFromSearch(location.search);
const datasetSelect = $('dataset-select') as HTMLSelectElement;
datasetSelect.replaceChildren(...Object.entries(DATASETS).map(([key, d]) => new Option(d.label, key, false, key === datasetKey)));
let trainedSteps = () => 0; // trainer 建好后换成它的步数
datasetSelect.addEventListener('change', () => {
  if (trainedSteps() > 0 && !confirm('确定换数据集？页面会重新加载，当前训练进度会清空，存档不受影响。')) {
    datasetSelect.value = datasetKey;
    return;
  }
  const url = new URL(location.href);
  if (datasetSelect.value === 'wujue') url.searchParams.delete('data');
  else url.searchParams.set('data', datasetSelect.value);
  location.assign(url);
});

// ?seed= 让初始化、取 batch 和采样都可复现（GPU 上的浮点归约仍可能有细微差别）
const seed = seedFromSearch(location.search);
if (seed !== null) {
  $('seed').textContent = String(seed);
  $('seed-item').hidden = false;
}

// 后端先就绪就先显示徽章，不用等数据
const backendReady = initBackend(location.search).then((be) => {
  $('backend').textContent = BACKEND_LABEL[be.backend];
  const notice = $('backend-notice');
  const notices = [...datasetNotices, ...be.notices];
  notice.textContent = notices.join('\n');
  notice.hidden = notices.length === 0;
  return be.backend;
});

/** 加载失败时显示「重试」，点一次再加载一次，直到成功 */
function loadDatasetWithRetry(): Promise<Dataset> {
  return loadDataset(DATASETS[datasetKey].file).catch((err) => {
    console.error(err);
    $('dataset-info').hidden = true;
    $('data-error').hidden = false;
    return new Promise<Dataset>((resolve) =>
      $('retry').addEventListener('click', () => {
        $('data-error').hidden = true;
        $('dataset-info').hidden = false;
        resolve(loadDatasetWithRetry());
      }, { once: true }),
    );
  });
}

Promise.all([backendReady, loadDatasetWithRetry()])
  .then(async ([backend, ds]) => {
    const V = ds.vocab.length;
    const tokenIds = { bos: ds.bosId, comma: ds.stoi.get('，')!, period: ds.stoi.get('。')! };
    $('dataset-info').textContent = `数据集：${ds.description} · 字表 ${V} 字 · 来自 chinese-poetry（MIT）`;
    $('loss-baseline').textContent = Math.log(V).toFixed(3);
    const batchSize = backend === 'cpu' ? CPU_BATCH_SIZE : BATCH_SIZE;
    // 说明卡片里的数字从数据和后端算出来，不写死
    const fills: Record<string, string> = {
      vocab: String(V), 'ln-vocab': Math.log(V).toFixed(2), 'val-count': String(ds.val.length), batch: String(batchSize),
      'train-count': String(ds.train.length),
    };
    document.querySelectorAll<HTMLElement>('[data-fill]').forEach((el) => (el.textContent = fills[el.dataset.fill!]));
    // 基线只和数据有关，算一次：大数据集 230 万 token 也在 1 秒内
    const baselines = computeBaselines(ds.train, ds.val, V, ds.bosId);
    $('baselines').textContent = `基线：${baselines.map((b) => `${b.label} ${b.value.toFixed(2)}`).join(' · ')}`;
    const trainLines = trainLineSet(ds.trainPoems); // 生成记录里标出抄自训练集的行

    const heatmapSelect = $('heatmap-select') as HTMLSelectElement;
    const latest = new Option('最新生成的诗', 'latest');
    latest.disabled = true;
    heatmapSelect.replaceChildren(...presets.map(({ title, poem }) => new Option(title, poem)), latest);
    heatmapSelect.selectedIndex = 0;
    const heatmap = createHeatmap($('heatmap'));
    const syncLatestPoem = () => {
      latest.disabled = samples.length === 0;
      if (latest.disabled && latest.selected) heatmapSelect.selectedIndex = 0;
    };
    const refreshHeatmap = async () => {
      const step = trainer.lossHistory.length;
      const poem = latest.selected ? samples[0].text : heatmapSelect.value;
      const prefix = [...poem].slice(0, trainer.cfg.ctx - 1);
      const ids = [ds.bosId, ...encode(prefix.join(''), ds.stoi)];
      heatmap.update(await attentionMaps(trainer.params, trainer.cfg, ids), [BOS, ...prefix], step);
    };

    // 猜下一个字：前文之后的概率分布（温度 1，屏蔽 <s>）；每个里程碑、载入、重置后刷新
    const probsInput = $('probs-input') as HTMLInputElement;
    const probsPanel = createProbsPanel($('probs'));
    let probsPrefix = '白日依山尽，黄';
    probsInput.value = probsPrefix;
    const refreshProbs = async () => {
      const step = trainer.lossHistory.length;
      const logits = await nextTokenLogits(trainer.params, trainer.cfg, [ds.bosId, ...encode(probsPrefix, ds.stoi)]);
      const probs = softmax(maskLogits(logits, 0, tokenIds, false));
      const char = findAnswer(ds.poems, probsPrefix);
      probsPanel.update({
        prefix: probsPrefix, step, top: topK(probs, ds.vocab, 10),
        answer: char === null ? null : { char, p: probs[ds.stoi.get(char)!] },
      });
    };
    probsInput.form!.addEventListener('submit', (e) => {
      e.preventDefault();
      const result = validatePrefix(probsInput.value, ds.stoi, trainer.cfg.ctx);
      $('probs-error').textContent = result.ok ? '' : result.error;
      if (!result.ok) return;
      probsPrefix = result.prefix;
      trainer.runBetweenSteps(refreshProbs);
    });
    probsInput.disabled = ($('probs-view') as HTMLButtonElement).disabled = false;

    // 用 requestAnimationFrame 合并重绘：每帧最多画一次
    let drawQueued = false;
    const queueDraw = () => {
      if (drawQueued) return;
      drawQueued = true;
      requestAnimationFrame(() => {
        drawQueued = false;
        $('loss-empty').hidden = trainer.lossHistory.length + trainer.valHistory.length > 0;
        drawLossChart(lossChart, trainer.lossHistory, trainer.valHistory, baselines);
      });
    };

    // 验证 loss 从最低点回升时提示过拟合；每个里程碑、载入、重置之后都重新判断
    const renderOverfit = () => {
      const status = overfitStatus(trainer.valHistory);
      const notice = $('overfit-notice');
      notice.textContent = status ? overfitText(status, Math.log(V)) : '';
      notice.hidden = status === null;
    };
    // 「回到最好的一步」：有最好快照、且当前不就是那一步时才可点
    const restoreBestBtn = $('restore-best') as HTMLButtonElement;
    const syncBest = () => {
      restoreBestBtn.disabled = !trainer.best || trainer.best.step === trainer.lossHistory.length;
    };
    // 载入存档、重置、回到最好的一步之后，把界面按 trainer 现在的状态刷一遍：数字和曲线立刻，热力图和概率面板要各做一次前向
    const refreshFromTrainer = async () => {
      renderStats(trainer.stats());
      $('loss-val').textContent = fmtLoss(trainer.valHistory.at(-1)?.loss ?? null);
      renderOverfit();
      queueDraw();
      syncBest();
      await trainer.runBetweenSteps(refreshHeatmap);
      await trainer.runBetweenSteps(refreshProbs);
    };

    const readSettings = () => ({ temperature: Number(temperatureInput.value), constrained: constrainBox.checked });
    // 按给定的温度和格式开关写一首诗，加进生成记录；prompt 只有「立即生成」才传，有藏头时总按五绝格式写
    const generate = async (
      step: number, valLoss: number | null, manual: boolean, settings = readSettings(), prompt?: Prompt,
    ) => {
      const { temperature } = settings;
      const constrained = settings.constrained || Boolean(prompt?.acrostic);
      const poem = await samplePoem((s) => nextTokenLogits(trainer.params, trainer.cfg, s), tokenIds, {
        temperature,
        constrain: constrained,
        rng: sampleRng,
        ...(prompt ? promptSampling(prompt, ds.stoi, V) : {}),
      });
      const text = decode(poem, ds.vocab);
      samples = pushSample(samples, {
        step, valLoss, temperature, constrained, manual, text, formatOk: isWujue(text),
        ...(prompt?.theme ? { theme: prompt.theme, related: prompt.related } : {}),
        ...(prompt?.acrostic ? { acrostic: prompt.acrostic } : {}),
      });
      renderSamples($('samples'), samples, trainLines);
      syncLatestPoem();
      if (manual && latest.selected) await refreshHeatmap();
    };

    const sampleRng = seed === null ? undefined : mulberry32(seed + 1);
    const trainer = new Trainer({
      cfg: { ...MODEL_DEFAULTS, vocabSize: V },
      train: ds.train,
      val: ds.val,
      bosId: ds.bosId,
      batchSize,
      microBatch: backend === 'cpu' ? CPU_MICRO_BATCH : undefined,
      seed: seed ?? undefined,
      rng: seed === null ? undefined : mulberry32(seed),
      onStep: (s) => {
        renderStats(s);
        queueDraw();
        syncBest();
      },
      // 训练循环会等这首诗写完再走下一步，采样不会和训练并发读写权重。
      // 先写诗再算验证 loss：诗马上出来，标「计算中…」，验证 loss 算完再补到这条记录上
      onMilestoneStart: (step) => generate(step, null, false),
      onMilestone: async (m) => {
        $('loss-val').textContent = fmtLoss(m.valLoss);
        renderOverfit();
        queueDraw();
        samples = samples.map((r) => (!r.manual && r.step === m.step && r.valLoss === null ? { ...r, valLoss: m.valLoss } : r));
        renderSamples($('samples'), samples, trainLines);
        syncBest();
        await refreshHeatmap();
        await refreshProbs();
      },
      onState: (s) => {
        startToggle.textContent = TOGGLE_TEXT[s];
        startToggle.dataset.state = s; // 样式按状态切换：训练中按钮换成描边，带呼吸的小圆点
        // NaN 后权重已经坏了，接着训练没有意义：禁用到重置（或载入存档）为止
        if (s === 'nan') {
          startToggle.disabled = true;
          $('train-error').textContent = NAN_MESSAGE;
        }
      },
    });
    trainedSteps = () => trainer.lossHistory.length;
    queueDraw(); // 先按实际尺寸画一次空画布
    addEventListener('resize', queueDraw);
    // 里程碑（验证、采样）期间没有 onStep，「已训练」也要继续走字
    setInterval(() => trainer.state === 'running' && renderStats(trainer.stats()), 500);
    $('params').textContent = (countParams(trainer.params) / 1e6).toFixed(2) + 'M';
    heatmapSelect.addEventListener('change', () => trainer.runBetweenSteps(refreshHeatmap));
    // 校验通过才换诗；「自定义」选项第一次成功时加到下拉框末尾，之后只改它的诗
    const heatmapInput = $('heatmap-input') as HTMLInputElement;
    const viewBtn = $('heatmap-view') as HTMLButtonElement;
    const custom = new Option('自定义');
    heatmapInput.form!.addEventListener('submit', (e) => {
      e.preventDefault();
      const result = validateCustomPoem(heatmapInput.value, ds.stoi);
      $('heatmap-error').textContent = result.ok ? '' : result.error;
      if (!result.ok) return;
      custom.value = result.poem;
      heatmapSelect.add(custom);
      custom.selected = true;
      trainer.runBetweenSteps(refreshHeatmap);
    });
    heatmapSelect.disabled = heatmapInput.disabled = viewBtn.disabled = false;

    const saveBtn = $('save') as HTMLButtonElement;
    const loadBtn = $('load') as HTMLButtonElement;
    const deleteBtn = $('delete-save') as HTMLButtonElement;
    const ignoreBtn = $('ignore-save') as HTMLButtonElement;
    const saveStatus = $('save-status');
    let checkpoint: Checkpoint | null = null;
    let compatible = false;

    const updateSaveButtons = () => {
      saveBtn.disabled = checkpoint !== null && !compatible;
      loadBtn.disabled = !compatible;
      deleteBtn.disabled = checkpoint === null;
    };
    const runSaveAction = async (action: () => Promise<void>, errorMessage = storageErrorMessage) => {
      saveBtn.disabled = loadBtn.disabled = deleteBtn.disabled = true;
      ignoreBtn.hidden = true;
      try {
        await action();
      } catch (error) {
        saveStatus.textContent = errorMessage(error);
      } finally {
        updateSaveButtons();
      }
    };

    try {
      checkpoint = await loadCheckpoint();
      if (checkpoint) {
        compatible = isCompatible(checkpoint, ds.hash, trainer.cfg);
        saveStatus.textContent = compatible
          ? `发现存档：第 ${checkpoint.step} 步（${new Date(checkpoint.savedAt).toLocaleString('zh-CN')}）`
          : '存档与当前数据集或模型不兼容';
        ignoreBtn.hidden = !compatible;
      }
    } catch (error) {
      saveStatus.textContent = `无法读取存档：${error instanceof Error ? error.message : String(error)}`;
    }
    updateSaveButtons();

    ignoreBtn.addEventListener('click', () => {
      ignoreBtn.hidden = true;
      saveStatus.textContent = '';
    });
    saveBtn.addEventListener('click', () => runSaveAction(async () => {
      saveStatus.textContent = '正在保存…';
      const next = await trainer.runBetweenSteps(async () =>
        makeCheckpoint(await trainer.snapshot(), ds.hash, trainer.cfg, samples),
      );
      await saveCheckpoint(next);
      checkpoint = next;
      compatible = true;
      saveStatus.textContent = `已保存：第 ${next.step} 步`;
    }));
    loadBtn.addEventListener('click', () => {
      const saved = checkpoint;
      if (!saved || !compatible) return;
      return runSaveAction(async () => {
        startToggle.disabled = generateBtn.disabled = resetBtn.disabled = true;
        try {
          await trainer.restore(saved);
          $('train-error').textContent = '';
          samples = [...saved.samples];
          renderSamples($('samples'), samples, trainLines);
          syncLatestPoem();
          await refreshFromTrainer();
          saveStatus.textContent = `已载入：第 ${saved.step} 步`;
        } finally {
          startToggle.disabled = generateBtn.disabled = resetBtn.disabled = false;
        }
      }, (error) => `无法载入存档：${error instanceof Error ? error.message : String(error)}`);
    });
    deleteBtn.addEventListener('click', () => {
      const saved = checkpoint;
      if (!saved || !confirm('确定删除存档？')) return;
      return runSaveAction(async () => {
        const deleted = await deleteCheckpoint(saved);
        checkpoint = null;
        compatible = false;
        saveStatus.textContent = deleted ? '存档已删除' : '没有删除：别的页面刚存了新存档，刷新后可以看到';
      }, (error) => `无法删除存档：${error instanceof Error ? error.message : String(error)}`);
    });

    // 暂停立刻变成「继续」；正在做的这一步和它的里程碑（验证、写诗）会在后台做完
    startToggle.addEventListener('click', () => (trainer.state === 'running' ? trainer.pause() : trainer.start()));
    startToggle.textContent = TOGGLE_TEXT[trainer.state];
    startToggle.dataset.state = trainer.state;
    startToggle.disabled = false;
    // 第一张热力图不挡「开始训练」：软件 WebGL 下它占启动用时的四成，机器忙时要十几秒。
    // 和按钮可用在同一个任务里排上链，点「开始训练」后第 0 步的里程碑会排在它后面
    trainer.runBetweenSteps(refreshHeatmap);
    trainer.runBetweenSteps(refreshProbs);

    // 重置期间禁用开始：否则 pause 之后、重新初始化之前可能又起一个循环
    resetBtn.addEventListener('click', async () => {
      if (trainer.lossHistory.length > 0 && !confirm('确定重置？当前训练进度会清空，存档不受影响。')) return;
      startToggle.disabled = generateBtn.disabled = resetBtn.disabled = true;
      try {
        await trainer.reset();
        samples = [];
        renderSamples($('samples'), samples, trainLines);
        syncLatestPoem();
        $('train-error').textContent = '';
        await refreshFromTrainer();
      } finally {
        startToggle.disabled = generateBtn.disabled = resetBtn.disabled = false;
      }
    });
    resetBtn.disabled = false;

    // 早停：回到验证 loss 最低的那一步，生成记录保留
    restoreBestBtn.addEventListener('click', async () => {
      startToggle.disabled = generateBtn.disabled = resetBtn.disabled = restoreBestBtn.disabled = true;
      try {
        await trainer.restoreBest();
        $('train-error').textContent = '';
        await refreshFromTrainer();
      } finally {
        startToggle.disabled = generateBtn.disabled = resetBtn.disabled = false;
        syncBest();
      }
    });

    // 训练中排到当前这一步之后执行，训练不中断；步数和验证 loss 在那时才读，
    // 温度、格式开关、主题和藏头按点击时的（排队时调了滑块，不能改掉前一次点击的设置，verify 发现 F-0f8a9dbb12ed）
    generateBtn.addEventListener('click', () => {
      const settings = readSettings();
      const parsed = parsePrompt(themeInput.value, acrosticInput.value, ds.stoi, ds.trainPoems);
      $('prompt-error').textContent = parsed.ok ? '' : parsed.error;
      if (!parsed.ok) return;
      return trainer.runBetweenSteps(() =>
        generate(trainer.lossHistory.length, trainer.valHistory.at(-1)?.loss ?? null, true, settings, parsed.prompt));
    });
    generateBtn.disabled = false;
  })
  .catch((err) => {
    // 数据加载失败由「重试」处理；到这里只剩后端全部失败（cpu 实际总能用）或初始化代码出错
    console.error(err);
    $('dataset-info').textContent = `初始化失败：${err instanceof Error ? err.message : String(err)}`;
  });
