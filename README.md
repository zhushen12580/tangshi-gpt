# Tangshi GPT (唐诗 GPT)

Train a ~1M-parameter GPT from random weights in your browser, and watch its poems turn from random characters into something that looks like Tang poetry. No Python, no GPU drivers, no API key.

English | [简体中文](README.zh-CN.md)

[![GitHub stars](https://img.shields.io/github/stars/zhushen12580/tangshi-gpt?style=social)](https://github.com/zhushen12580/tangshi-gpt)

**Live demo: https://zhushen12580.github.io/tangshi-gpt/** (Chrome or Edge 113+ recommended for WebGPU)

**[Watch the explainer](https://zhushen12580.github.io/tangshi-gpt/explainer.mp4)** (animated, with Mandarin narration and Chinese captions. Every figure comes from a real training run. [Transcript](public/explainer.txt))

![Tangshi GPT after 580 training steps on WebGPU: the loss curve with validation-loss dots, and the poems sampled every 50 steps](docs/images/demo.png)

<sub>580 steps in 1 min 10 s with WebGPU on an Intel Arc 130T integrated GPU. The UI is in Chinese.</sub>

Samples from that same run, at the default temperature of 0.8 with the format switch on:

```text
step   0   碍勿樯攀台，输榭满酲疏。嶂或直五屯，领眄庭逡娃。   (random characters)
step 250   江日直如花，相见旧摇成。酒声空首袖，离得此年亭。   (lowest validation loss of the run)
step 550   月满云初夜，秋风吹正春。应将正似枕，更复向南游。
```

None of these lines appears in the dataset. The model picks up the vocabulary and imagery (moon, autumn wind, river, flowers, wine) but not the meaning. See [What to expect](#what-to-expect).

## Features

- **Live training**: the loss per step and a smoothed EMA, the validation loss every 50 steps, the random baseline ln(V), steps/s and elapsed time.
- **Poems as it learns**: a poem is sampled at step 0 and then every 50 steps, newest first, each labelled with its step and validation loss.
- **Sampling controls**: temperature from 0.1 to 1.5, a "force quatrain format" switch, and a "generate now" button that also works mid-training. Free samples get a 「格式 ✓」 or 「格式 ✗」 badge, so you can see when the model has learned the format by itself.
- **Attention heatmaps**: all 3 layers × 4 heads for a preset poem, the latest sample or a poem you type in. You can enlarge one head and read each weight with the mouse or the arrow keys.
- **Two datasets**: the default 3672 strict quatrains (small: it overfits within 3 minutes, which is the lesson) and 85,938 four-line windows of five-character verse from the complete Tang and Song poems (large: one pass takes about 3 minutes and the validation loss keeps falling). Switch in the header or with `?data=wuyan`; the large file (6.4 MB) is downloaded only when selected.
- **Next-character probabilities**: type a prefix (default 「白日依山尽，黄」) and see the model's top 10 candidates at temperature 1. When the prefix comes from a poem in the dataset, the correct next character is highlighted with its probability and its loss −ln p. Refreshes every 50 steps.
- **Baselines on the loss chart**: three dashed lines show what needs no neural network: guessing uniformly (ln V), character frequencies only (unigram) and the previous character only (bigram), with the punctuation positions by rule. On the small dataset the best validation loss (5.43) is only 0.1 below the bigram line (5.54).
- **Copied lines**: a generated line that appears verbatim in the training set is shown in cinnabar, with a count. On the small dataset whole-line copies start appearing once the validation loss has risen past about 7.5.
- **Back to the best step**: the model with the lowest validation loss so far is kept in memory; one click restores its weights, optimizer state and history. That is early stopping.
- **Epochs and seeds**: the stats panel counts how many times the training set has been seen; `?seed=42` makes initialization, batches and sampling reproducible (GPU reductions may still differ in the last digits).
- **Pause, save and resume**: one checkpoint slot in IndexedDB holds the weights, the Adam state, the loss history and the samples.
- **Automatic fallback**: WebGPU, then WebGL, then CPU. Each backend must pass a quick forward/backward self-test before it is used.
- **One file to read**: the GPT is written by hand from TensorFlow.js core ops in [`src/model.ts`](src/model.ts), 210 lines with comments in Chinese.
- **Reproducible data**: 3672 quatrains from [chinese-poetry](https://github.com/chinese-poetry/chinese-poetry) (MIT) at a pinned commit, rebuilt byte for byte by one command.

## Quick start

You need Node.js 22.12+ (22.x), 24.x or 26+ and npm. The dataset ships with the repository, so the app needs no network access once installed. These commands work as-is in both PowerShell and bash:

```sh
git clone https://github.com/zhushen12580/tangshi-gpt.git
cd tangshi-gpt
npm ci
npm run dev
```

Open http://localhost:5173/ and click **开始训练** (Start training). If port 5173 is busy, Vite picks another one and prints the URL.

The Node.js range is the `engines` field in `package.json`. Vitest 5, which runs the unit tests, supports only these versions; Vite 8 alone would also run on 20.19+. Older releases such as Node.js 20.0 cannot even start Vite. The project was developed on Node.js 22.20.

## Usage

- **换数据集** (Dataset): 唐诗五绝（小） or 唐宋五言（大）. Changing it reloads the page with `?data=wuyan`. The checkpoint slot is shared, so a checkpoint saved on the other dataset shows as incompatible until you delete it.
- **开始训练 / 暂停 / 继续** (Start / Pause / Resume): start or pause the training loop. Pausing takes effect at once; if the validation loss and poem of a 50-step milestone are still being computed, they finish in the background and then appear. **重置** (Reset) re-initializes the model; saved checkpoints are kept.
- **回到最好的一步** (Back to the best step): enabled once the current step is past the step with the lowest validation loss; restores that step's weights, Adam state and curves. The sample log is kept. Reset or loading a checkpoint clears the kept snapshot.
- **温度** (Temperature): sampling temperature, 0.1–1.5, default 0.8.
- **强制五绝格式** (Force quatrain format): when checked, sampling is constrained to 4 lines of 5 characters with the punctuation 「，。，。」. Uncheck it to see whether the model has learned the format by itself; free samples get a 「格式 ✓」 or 「格式 ✗」 badge.
- **立即生成** (Generate now): write a poem right away, even at step 0 before training. While training, it appears after the current step finishes; training is not interrupted.
- **主题** (Theme): up to 4 characters, e.g. 「酒」 (wine). The page finds the training poems that contain it, picks the 16 characters that are most over-represented in them, and adds a bonus to their logits while sampling; the theme characters themselves get a larger bonus. A character loses its bonus once it has been written, so the poem does not repeat it. The record lists the boosted characters. The model does not understand the theme; it is only pushed toward those characters. Used by 立即生成 only; the automatic samples every 50 steps stay unprompted.
- **藏头** (Acrostic): 1–4 characters, e.g. 「春夏秋冬」. Line *i* starts with the *i*-th character. A poem with an acrostic always uses the quatrain format. Theme and acrostic can be combined.
- **保存 / 载入 / 删除存档** (Save / Load / Delete checkpoint): one checkpoint slot, stored in your browser's IndexedDB. After a reload the page offers to load it (「载入」) or dismiss the prompt (「忽略」).
- **轮数** (Epochs): steps × batch size ÷ training-set size, i.e. how many times the model has seen the whole training set.
- **猜下一个字** (Guess the next character): enter up to 23 characters from the vocabulary (punctuation allowed) and press **看概率** (Show probabilities). The panel lists the top 10 candidates; if a poem in the dataset starts with your prefix, its next character is the 「正确答案」 and is appended when it is not in the top 10.
- **注意力** (Attention):
  - Pick one of the preset poems (登鹳雀楼, 春晓, 相思, 鹿柴) or the latest generated poem (最新生成的诗) to see 12 small heatmaps (3 layers × 4 heads) and an enlarged one.
  - Or type your own poem into **自定义** and press **查看** (View). It must be exactly 20 Chinese characters. Whitespace and punctuation are ignored, and every character must be in the model's vocabulary.
  - Click a small heatmap, or Tab to it and press Enter, to enlarge that head. Focus the enlarged heatmap and use the arrow keys to move the highlighted cell; the weight is shown below it, e.g. 「「海」看「黄」：0.31」.
- **Keyboard**: Tab reaches every button, slider and checkbox. Arrow keys change the slider by 0.1, Space toggles the checkbox, Enter activates buttons.

![Attention heatmaps for 登鹳雀楼 after 580 steps: 12 thumbnails for 3 layers × 4 heads, and layer 1 head 1 enlarged with the characters on both axes](docs/images/attention.png)

### Choosing a backend

By default the page tries WebGPU → WebGL → CPU and uses the first one that passes the self-test. The badge in the header shows the backend in use. To start from a specific backend, add a query parameter:

- `?backend=webgpu`: same as the default
- `?backend=webgl`: skip WebGPU
- `?backend=cpu`: CPU only (very slow)

If the requested backend fails, the page falls back to the next one and says so. Unknown values are treated as automatic.

## What to expect

The model has about 1M parameters and the training set has 3488 poems, with no dropout. It learns fast and then overfits, and the chart shows both. Here is the run from the screenshot above, continued to 1572 steps (3 min 11 s):

![The same page after 1572 steps: training loss down to 0.61 while the validation-loss dots rise to 9.48](docs/images/overfitting.png)

- **Step 0**: the loss is close to ln(V) ≈ 8.19, the loss of guessing uniformly, and the poems are random, often rare characters.
- **First ~250 steps** (about 30 s here): the validation loss drops to about 5.5. Common characters and typical imagery appear, but the lines do not make sense.
- **After that**: the training loss keeps falling while the validation loss climbs. The model is memorizing. At step 1572 the training loss is 0.61, and the step-1500 sample 「珠弹繁华子，金羁游侠人。酒酣白日暮，走马入红尘。」 is a poem copied verbatim from the training set.

With the format switch on (the default), every sample has the quatrain shape from step 0, because the constraint is a mask on the output. Switch it off to see the model learn the shape by itself.

### How much of that is learning?

The dashed baselines on the chart answer that. On this validation split, guessing uniformly costs ln V = 8.19, a table of character frequencies 6.01 and a table of "which character follows which" (bigram) 5.54, punctuation positions counted as free in both. The best validation loss of the run above, 5.43, is only 0.1 below the bigram line: most of the drop from 8.19 is character frequencies and the quatrain format. Note also that 4 of the 24 positions are punctuation that the model learns to place almost for free, so 5.43 over 24 positions is about 6.5 over the 20 characters, i.e. guessing among roughly 660 characters rather than 227.

### The same three minutes on the large dataset

![The page on the large dataset after 1114 steps: the dataset selector in the header, the epochs counter, and the loss chart with the three dashed baselines; the validation dots follow the training curve down](docs/images/wuyan.png)

With `?data=wuyan` the same model trains on 85,938 four-line windows (58,997 from the Tang corpus, 26,941 from the Song corpus) over a vocabulary of 4568 characters. Measured with WebGPU on the same laptop: 1552 steps in 210 s is 1.2 epochs, the training loss is 5.08, the validation loss 5.04 and still falling, and there is no overfitting notice. The baselines on this split are ln V = 8.43, unigram 6.16 and bigram 5.26, so after one pass the model is already 0.22 below the bigram line, and the probability it gives 「河」 after 「白日依山尽，黄」 is 3.5% (0.49% at the best step on the small dataset). Same model, same minutes, more data.

![The next-character panel after 1100 steps on the large dataset: the top 10 candidates after 「白日依山尽，黄」 as bars, with 「河」 at 2.3% in seventh place highlighted in cinnabar](docs/images/probs.png)

## How it works

```
public/data/poems.json ─▶ data.ts ─▶ train.ts ◀──▶ model.ts
                                        │ every 50 steps
                                        ├─▶ sample.ts      → poem log
                                        ├─▶ validation loss → loss chart
                                        └─▶ attention maps  → heatmaps
```

- **Data** ([`src/data.ts`](src/data.ts)): each poem is exactly 24 characters (4 × 5 characters plus 「，。，。」), so one poem is one training sample and no padding is needed. The vocabulary is every character in the dataset plus `<s>`, 3605 tokens in all. Every 20th poem (184 poems) goes to the validation set. The large dataset ships already split by source poem (see [Dataset](#dataset)).
- **Baselines** ([`src/baselines.ts`](src/baselines.ts)): unigram (add-0.5 smoothing) and bigram (Witten-Bell interpolation to the unigram) tables counted on the training set and scored on the validation set, punctuation positions scored as 0; computed once at load, under a second on the large dataset.
- **Next-character panel** ([`src/probs.ts`](src/probs.ts), [`src/ui/probs.ts`](src/ui/probs.ts)): one forward pass with the prefix, softmax at temperature 1 with `<s>` masked, top 10. The explainer recorder uses the same functions.
- **Model** ([`src/model.ts`](src/model.ts)): a decoder-only GPT with pre-LayerNorm, 3 layers, 4 heads, d_model 128, FFN 512, GELU, learned position embeddings and tied input/output embeddings: 1.06M parameters. The input is `<s>` plus the first 23 characters, and the target is all 24. It uses only `@tensorflow/tfjs-core` ops and the gradients that come with tfjs-core; there is no `tfjs-layers`.
- **Training** ([`src/train.ts`](src/train.ts)): Adam with a fixed learning rate of 2e-3 and a batch of 64 (32 on CPU), run on the main thread. The loop yields to the UI after every step, so pause, generate and save stay responsive. Every 50 steps it samples a poem, computes the loss on the whole validation set, refreshes the heatmaps and the next-character panel, and keeps a snapshot in memory whenever the validation loss is a new low (that is what 「回到最好的一步」 restores).
- **Sampling** ([`src/sample.ts`](src/sample.ts)): 24 characters are generated one at a time, using a softmax with temperature. The quatrain format is a mask on the logits: positions 6, 12, 18 and 24 must be 「，。，。」 and punctuation is blocked everywhere else.
- **Backends** ([`src/backend.ts`](src/backend.ts)): each candidate backend runs a tiny forward and backward pass. It is used only if that pass succeeds and gives finite values.
- **Checkpoints** ([`src/checkpoint.ts`](src/checkpoint.ts)): the weights, the Adam moments and the histories are saved to IndexedDB, about 13 MB, so resuming does not reset the optimizer.
- **Drawing**: plain Canvas 2D and DOM, with no UI framework and no chart library.

## About speed

Speed depends entirely on your hardware, so the page shows the real steps/s (「步/秒」) while training. The design target is about 1500 steps in roughly 3 minutes on an ordinary laptop with **WebGPU or WebGL hardware acceleration enabled** (≥ 8 steps/s with the default settings). Measured numbers:

| Setup | Speed |
| --- | --- |
| WebGPU on an Intel Arc 130T integrated GPU | ~7–9 steps/s (1572 steps in 3 min 11 s) |
| Software WebGL (SwiftShader, e.g. headless test runs) | ~0.4–0.7 steps/s |
| CPU backend | very slow: ~20 s per step |

## Tests

```sh
npm test
npm run test:coverage
npx playwright install chromium
npm run test:e2e
```

- `npm test` runs the Vitest unit tests in Node, including the dataset checks.
- `npm run test:coverage` checks ≥ 80% line coverage of the core modules.
- `npx playwright install chromium` is only needed once.
- `npm run test:e2e` builds the app, serves it at http://localhost:4173/tangshi-gpt/ and runs the Playwright tests in Chromium. Port 4173 must be free. Training runs on software WebGL. The full run of 52 tests took about 32 minutes on the development machine.

## Build and deploy

```sh
npm run build
npm run preview
```

Open http://localhost:4173/tangshi-gpt/ (keep the trailing slash). The output in `dist/` is plain static files that work under any sub-path, because Vite is configured with `base: './'`.

To deploy to GitHub Pages, set **Settings → Pages → Source** to **GitHub Actions**. On every push to `main`, [`.github/workflows/pages.yml`](.github/workflows/pages.yml) runs `npm ci`, `npm test` and `npm run build`, then deploys `dist/` to `https://<owner>.github.io/<repo>/`. Both jobs are skipped while the repository is private. The e2e tests are not part of the workflow, because hosted runners have no GPU and software WebGL training is too slow; run them locally.

## Dataset

`public/data/poems.json` holds 3672 strict five-character quatrains (5 characters + punctuation × 4 lines), converted to Simplified Chinese. They come from [chinese-poetry](https://github.com/chinese-poetry/chinese-poetry) (MIT) at the fixed commit `b8594f81a89752241442f2ce267d6f66f96704ee`.

`public/data/wuyan.json` is the large dataset, from the same commit: every poem in 全唐诗 and 全宋诗 whose lines are all five characters is cut into non-overlapping four-line windows (24 characters, the same shape as a quatrain), converted to Simplified Chinese and deduplicated. All 66,171 Tang windows are kept; Song windows are shuffled with a fixed seed and added up to a cap of 100,000. Then windows containing a character that occurs fewer than 10 times are dropped, repeatedly until nothing changes, which leaves 85,938 windows (58,997 Tang + 26,941 Song) over 4568 characters. The split is by source poem (every 20th poem goes to validation, capped at 1000 windows: 938 here), so the two halves of one poem never sit on both sides. The file stores `train` and `val` separately.

To rebuild both files byte-for-byte (needs network access; 313 files, about 35 MB):

```sh
npm run build:data
```

If `raw.githubusercontent.com` is slow or unreachable, point `CHINESE_POETRY_BASE` at a mirror (or at a local clone of chinese-poetry checked out at that commit). [`.env.example`](.env.example) documents the variable; the script reads it from your shell, not from a `.env` file.

PowerShell:

```powershell
$env:CHINESE_POETRY_BASE='https://cdn.jsdelivr.net/gh/chinese-poetry/chinese-poetry@b8594f81a89752241442f2ce267d6f66f96704ee/'
npm run build:data
```

bash:

```sh
CHINESE_POETRY_BASE='https://cdn.jsdelivr.net/gh/chinese-poetry/chinese-poetry@b8594f81a89752241442f2ce267d6f66f96704ee/' npm run build:data
```

Afterwards `git status --porcelain public/data` should print nothing. Source and license details are in [`public/data/NOTICE.txt`](public/data/NOTICE.txt).

## Regenerating the explainer video

![Four frames from the explainer video: the model writing a quatrain on red-ruled letter paper with its top 3 candidates, the loss of −ln(p) for the answer 「河」 at step 0, the validation loss rising away from the training loss stamped 「过拟合」, and the attention arc from 「海」 back to 「尽」 with weight 1.00](docs/images/explainer.jpg)

The video is a [HyperFrames](https://github.com/heygen-com/hyperframes) project in `explainer/video/`, with one HTML composition per scene animated with GSAP. The narration is synthesized locally with Kokoro-82M v1.1-zh. Each caption stays on screen for at least 0.6 seconds after its narration ends. The build generates a light plucked-string accompaniment and lowers it under the narration.

You need FFmpeg, and Python 3.10+ with `pip install -r scripts/explainer-requirements.txt`. Recording the trace needs a machine with WebGPU or WebGL hardware acceleration. Install Chromium with `npx playwright install chromium` if needed. Run these commands in order:

```sh
npm run build:explainer-trace
npm run build:explainer-video
```

The first command records a real 1500-step training run to `explainer/trace.json`. The second synthesizes the narration, renders `public/explainer.mp4` with HyperFrames and writes `public/explainer.txt`. It also writes each narration line's text and length to `explainer/voice.json`, which the unit tests use to check the timing. The first run downloads the voice model (about 380 MB) and two OFL fonts into `explainer/video/.cache/`. All figures in the video come from the trace and the code. Both commands run locally, outside CI.

`npm run build:explainer-video -- --prepare` stops before rendering. You can then preview or edit the scenes with `npx hyperframes@0.10.33 preview` in `explainer/video/`. These environment variables are optional:

- `EXPLAINER_PYTHON` picks the Python interpreter.
- `EXPLAINER_VOICE` picks another Kokoro voice. The default is `zf_001`.
- `HYPERFRAMES_BROWSER_PATH` renders with an installed Chrome instead of the one HyperFrames downloads.

## Teaching with it

[`docs/teaching.md`](docs/teaching.md) (in Chinese) has a 45-minute lesson plan, three experiments, discussion questions and the common misconceptions the page is designed to confront.

## Give it a star

If the page helped you, or you used it in a class, please **[give the repository a ⭐ star](https://github.com/zhushen12580/tangshi-gpt)**. Stars help other learners and teachers find it.

## License

MIT, see [LICENSE](LICENSE). The dataset is from chinese-poetry, also MIT.

Built with Claude Code & Codex
