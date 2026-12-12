# 唐诗 GPT

在浏览器里从随机权重开始训练一个约 100 万参数的 GPT，看它写的诗从一堆乱字，慢慢变得有几分唐诗的样子。不装 Python，不要显卡驱动，也不要 API key。

[English](README.md) | 简体中文

[![GitHub stars](https://img.shields.io/github/stars/zhushen12580/tangshi-gpt?style=social)](https://github.com/zhushen12580/tangshi-gpt)

**在线体验：<https://zhushen12580.github.io/tangshi-gpt/>**（推荐 Chrome 或 Edge 113+，可以用上 WebGPU）

**[观看原理视频](https://zhushen12580.github.io/tangshi-gpt/explainer.mp4)**（带普通话旁白和中文字幕的动画，数字来自一次真实训练。[文字版](public/explainer.txt)）

![唐诗 GPT 用 WebGPU 训练到第 580 步：loss 曲线、验证 loss 圆点，以及每 50 步生成的诗](docs/images/demo.png)

<sub>Intel Arc 130T 核显，WebGPU 后端，580 步用时 1 分 10 秒。</sub>

同一次训练中自动生成的几首（温度 0.8，开启「强制五绝格式」）：

```text
第   0 步   碍勿樯攀台，输榭满酲疏。嶂或直五屯，领眄庭逡娃。   （随机乱字）
第 250 步   江日直如花，相见旧摇成。酒声空首袖，离得此年亭。   （这次训练验证 loss 最低的时候）
第 550 步   月满云初夜，秋风吹正春。应将正似枕，更复向南游。
```

这些句子在数据集里都找不到。模型学会了唐诗常用的字和意象，比如月、秋风、江、花、酒，但还写不出意思。详见[会看到什么](#会看到什么)。

## 功能

- **实时训练**：每步 loss 和平滑后的 EMA 曲线，每 50 步一次的验证 loss，随机基线 ln(V)，以及步/秒和已训练时长。
- **边训练边写诗**：第 0 步和之后每 50 步各写一首，最新的在最上面，标注步数和当时的验证 loss。
- **采样可调**：温度 0.1–1.5；「强制五绝格式」开关；「立即生成」训练中也能用，不打断训练。关掉格式约束后，每首诗带「格式 ✓」或「格式 ✗」，能看出模型什么时候自己学会了格式。
- **注意力热力图**：3 层 × 4 头共 12 张图，可以看预设诗、最新生成的诗，也可以自己输入一首。点任意一张放大，用鼠标或方向键查看每一格的权重。
- **两档数据集**：默认是 3672 首严格五绝（小：3 分钟就过拟合，这正是要看的一课）；另一档是全唐诗、全宋诗里每句五字的诗切成的 85,938 段（大：3 分钟正好看一遍，验证 loss 一直降）。页头下拉框切换，或加 `?data=wuyan`；大文件（6.4 MB）只在选中时才下载。
- **猜下一个字**：输入一段前文（默认「白日依山尽，黄」），看模型在温度 1 下给出的前 10 个候选。前文来自数据集里的诗时，正确的下一个字用朱砂色标出，并写出它的概率和扣分 −ln p。每 50 步刷新。
- **loss 曲线上的基线**：三条虚线是不用神经网络也能做到的水平：瞎蒙（ln V）、只看字频（unigram）、只看前一个字（bigram），标点位置按规则算对。小数据集上最好的验证 loss（5.43）只比 bigram 线（5.54）低 0.1。
- **抄袭标注**：生成的诗里原样出现在训练集的行用朱砂色标出，并写明几行。小数据集上验证 loss 回升到 7.5 以上后，整行抄袭就开始出现。
- **回到最好的一步**：验证 loss 最低那一步的模型留在内存里，一键回到它的权重、优化器状态和曲线。这就是「早停」。
- **轮数和种子**：训练面板显示训练集已被完整看过几遍；`?seed=42` 让初始化、取 batch 和采样可复现（GPU 上的浮点归约仍可能有末位差异）。
- **暂停、存档、接着练**：IndexedDB 里有一个存档槽，保存权重、Adam 状态、loss 历史和生成记录。
- **自动降级**：依次尝试 WebGPU、WebGL、CPU，每个后端都要先通过一次前向加反向的自检才会启用。
- **一个文件读懂 GPT**：模型只用 TensorFlow.js 的基础张量算子手写，全在 [`src/model.ts`](src/model.ts) 里，210 行，带中文注释。
- **数据可复现**：3672 首五言绝句来自 [chinese-poetry](https://github.com/chinese-poetry/chinese-poetry)（MIT），锁定 commit，一条命令就能逐字节重新生成。

## 快速开始

需要 Node.js 22.12+（22.x）、24.x 或 26+，以及 npm。数据集随仓库提供，装好依赖后运行时不用联网。下面的命令在 PowerShell 和 bash 里都能直接用：

```sh
git clone https://github.com/zhushen12580/tangshi-gpt.git
cd tangshi-gpt
npm ci
npm run dev
```

打开 http://localhost:5173/ ，点「开始训练」。如果 5173 端口被占用，Vite 会换一个端口并打印出地址。

Node.js 的版本范围就是 `package.json` 里的 `engines`：跑单元测试的 Vitest 5 只支持这些版本（只跑 Vite 8 的话 20.19+ 也行）。Node.js 20.0 这类更老的版本连 Vite 都启动不了。开发时用的是 Node.js 22.20。

## 使用说明

- **换数据集**：「唐诗五绝（小）」或「唐宋五言（大）」，切换会带着 `?data=wuyan` 重新加载页面。存档槽只有一个，在另一档数据集上存的档会显示为不兼容，删掉才能再存。
- **开始训练 / 暂停 / 继续**：开始或暂停训练。暂停立即生效；如果某个 50 步节点的验证 loss 和诗还没算完，它们会在后台算完再显示。**重置**会重新初始化模型，已有的存档不会删。
- **回到最好的一步**：当前步数超过验证 loss 最低的那一步后可点，回到那一步的权重、Adam 状态和曲线，生成记录保留。重置或载入存档后留着的快照会清掉。
- **温度**：采样温度，范围 0.1–1.5，默认 0.8。
- **强制五绝格式**：勾选时，采样被限制为 4 行、每行 5 个字，标点依次为「，。，。」。取消勾选，就能看模型自己有没有学会格式，每首诗会带「格式 ✓」或「格式 ✗」。
- **立即生成**：马上写一首，第 0 步还没训练时也可以。训练中点击的话，会在当前这一步结束后出现，训练不中断。
- **主题**：最多 4 个字，如「酒」。页面在训练集里找出含它的诗，挑出其中出现得比平时多的 16 个字，写诗时给这些字加分，主题词本身加得更多；每个字用过一次就不再加分，免得满篇重复。生成记录里会列出加分的字。模型并不懂主题，只是被推着多用这些字。只对「立即生成」起作用，每 50 步的自动生成不受影响。
- **藏头**：1–4 个字，如「春夏秋冬」，每行第一个字依次是它们。填了藏头，这首诗总按五绝格式写。主题和藏头可以一起用。
- **保存 / 载入 / 删除存档**：只有一个存档槽，存在浏览器的 IndexedDB 里。刷新页面后会提示发现存档，可以「载入」或「忽略」。
- **轮数**：步数 × batch ÷ 训练集大小，也就是模型把整个训练集看了几遍。
- **猜下一个字**：输入最多 23 个字表里的字符（可以带标点），点「看概率」。面板列出前 10 个候选；如果数据集里有诗以这段前文开头，它的下一个字就是「正确答案」，不在前 10 时补在末尾。
- **注意力**：
  - 在下拉框里选一首预设诗（登鹳雀楼、春晓、相思、鹿柴）或「最新生成的诗」，会显示 12 张小热力图（3 层 × 4 头）和一张放大图。
  - 也可以在「自定义」里输入一首诗，点「查看」。必须恰好 20 个汉字，空白和标点会被忽略，每个字都要在模型的字表里。
  - 点一张小图，或者用 Tab 聚焦后按 Enter，放大这个头。聚焦放大图后用方向键移动高亮格，下方会显示权重，例如「「海」看「黄」：0.31」。
- **键盘**：Tab 能走到每个按钮、滑块和复选框。方向键每次把滑块调 0.1，空格切换复选框，Enter 触发按钮。

![第 580 步时《登鹳雀楼》的注意力热力图：3 层 × 4 头共 12 张小图，放大的是第 1 层第 1 个头，两条轴上是诗里的字](docs/images/attention.png)

### 选择后端

默认依次尝试 WebGPU → WebGL → CPU，用第一个通过自检的。页头的徽章显示当前用的是哪一个。想从某个后端开始，可以在地址后面加参数：

- `?backend=webgpu`：和默认一样
- `?backend=webgl`：跳过 WebGPU
- `?backend=cpu`：只用 CPU（非常慢）

指定的后端不可用时，页面会降级到下一个，并给出提示。不认识的值按自动处理。

## 会看到什么

模型约 100 万参数，训练集只有 3488 首诗，也没有 dropout，所以学得快，过拟合也来得快，这两件事在曲线上都看得见。下面是上图那次训练继续跑到第 1572 步（用时 3 分 11 秒）的样子：

![同一页面训练到第 1572 步：训练 loss 降到 0.61，验证 loss 的圆点却一路涨到 9.48](docs/images/overfitting.png)

- **第 0 步**：loss 接近 ln(V) ≈ 8.19，也就是均匀乱猜的水平，写出来的是随机乱字，生僻字很多。
- **前 250 步左右**（这台机器上约 30 秒）：验证 loss 降到 5.5 左右。常用字和典型意象出现了，但句子不通。
- **再往后**：训练 loss 继续下降，验证 loss 却开始回升，模型在背诗。到第 1572 步，训练 loss 是 0.61；第 1500 步写出的「珠弹繁华子，金羁游侠人。酒酣白日暮，走马入红尘。」就是训练集里一首诗的原文。

「强制五绝格式」默认开启时，从第 0 步起每首都是五绝的样子，因为这个约束只是输出上的一个掩码。关掉它，才能看到模型自己学会格式的过程。

### 这里面有多少是真的学会了

曲线上的虚线基线回答这个问题。在这个验证集上，瞎蒙是 ln V = 8.19，只按字频猜是 6.01，只看前一个字猜（bigram）是 5.54，标点位置都按规则算对。上面那次训练最好的验证 loss 5.43 只比 bigram 线低 0.1：从 8.19 降下来的大头是字频和五绝格式。另外 24 个位置里有 4 个是标点，模型几乎白送，所以 24 个位置平均的 5.43 换成只算 20 个汉字约是 6.5，相当于在 660 个字里蒙，而不是 227 个。

### 同样 3 分钟，换大数据集

![大数据集训练到第 1114 步的页面：页头的数据集下拉框、轮数，以及带三条虚线基线的 loss 曲线，验证 loss 的圆点一路跟着训练曲线往下走](docs/images/wuyan.png)

加 `?data=wuyan`，同一个模型在 85,938 段上训练（唐 58,997 段、宋 26,941 段），字表 4568 字。同一台笔记本用 WebGPU 实测：210 秒跑了 1552 步，才 1.2 轮，训练 loss 5.08，验证 loss 5.04 还在降，没有过拟合提示。这个切分上的基线是 ln V = 8.43、字频 6.16、前一字 5.26，也就是说只看了一遍数据，模型就已经比 bigram 线低 0.22；「白日依山尽，黄」后面「河」的概率到了 3.5%（小数据集最好的那步是 0.49%）。模型没变，时间没变，只是数据多了。

![大数据集第 1100 步的「猜下一个字」面板：「白日依山尽，黄」之后的前 10 个候选，「河」以 2.3% 排第 7，用朱砂色标出](docs/images/probs.png)

## 实现原理

```
public/data/poems.json ─▶ data.ts ─▶ train.ts ◀──▶ model.ts
                                        │ 每 50 步
                                        ├─▶ sample.ts  → 生成记录
                                        ├─▶ 验证 loss  → loss 曲线
                                        └─▶ 注意力     → 热力图
```

- **数据**（[`src/data.ts`](src/data.ts)）：每首诗正好 24 个字符（4 × 5 个字，加上「，。，。」），一首诗就是一个训练样本，不用 padding。字表是数据集里出现过的所有字再加一个 `<s>`，共 3605 个。每 20 首取 1 首进验证集，共 184 首。大数据集的训练/验证切分由脚本按诗做好（见[数据集](#数据集)）。
- **基线**（[`src/baselines.ts`](src/baselines.ts)）：unigram（加 0.5 平滑）和 bigram（Witten-Bell 插值到 unigram）在训练集上计数、在验证集上评分，标点位置记 0；加载时算一次，大数据集也在 1 秒内。
- **猜下一个字**（[`src/probs.ts`](src/probs.ts)、[`src/ui/probs.ts`](src/ui/probs.ts)）：拿前文做一次前向，温度 1 的 softmax、屏蔽 `<s>`、取前 10。原理视频的录制脚本用的是同一组函数。
- **模型**（[`src/model.ts`](src/model.ts)）：decoder-only GPT，pre-LayerNorm，3 层、4 头，d_model 128，FFN 512，GELU，学习得到的位置嵌入，输入输出嵌入共享权重，共 106 万参数。输入是 `<s>` 加前 23 个字，预测全部 24 个字。只用 `@tensorflow/tfjs-core` 的算子和它自带的梯度，没用 `tfjs-layers`。
- **训练**（[`src/train.ts`](src/train.ts)）：Adam，固定学习率 2e-3，batch 64（CPU 上是 32），在主线程上训练。每一步结束后都让出主线程，所以暂停、立即生成、保存都能及时响应。每 50 步写一首诗、在整个验证集上算一次 loss、刷新热力图和概率面板；验证 loss 创新低时在内存里留一份快照，「回到最好的一步」回的就是它。
- **采样**（[`src/sample.ts`](src/sample.ts)）：逐字生成 24 个字符，logits 除以温度后做 softmax 抽样。五绝格式就是 logits 上的一个掩码：第 6、12、18、24 位只能是「，。，。」，其他位置屏蔽这两个标点。
- **后端**（[`src/backend.ts`](src/backend.ts)）：每个候选后端都先用一个很小的模型跑一次前向和反向，不报错、结果是有限值才会用它。
- **存档**（[`src/checkpoint.ts`](src/checkpoint.ts)）：权重、Adam 的一阶和二阶矩、各种历史记录一起存进 IndexedDB，约 13 MB，接着训练时优化器状态不会清零。
- **绘图**：原生 Canvas 2D 和 DOM，不用 UI 框架，也不用图表库。

## 关于速度

速度完全取决于硬件，所以训练时页面会实时显示「步/秒」。设计目标是在开启了 **WebGPU 或 WebGL 硬件加速**的普通笔记本上，约 3 分钟跑完约 1500 步（默认配置下 ≥ 8 步/秒）。实测数据：

| 环境 | 速度 |
| --- | --- |
| WebGPU，Intel Arc 130T 核显 | 约 7–9 步/秒（1572 步用时 3 分 11 秒） |
| 软件 WebGL（SwiftShader，例如无头测试） | 约 0.4–0.7 步/秒 |
| CPU 后端 | 非常慢：每步约 20 秒 |

## 测试

```sh
npm test
npm run test:coverage
npx playwright install chromium
npm run test:e2e
```

- `npm test`：在 Node 里跑 Vitest 单元测试，包括数据集校验。
- `npm run test:coverage`：检查核心模块的行覆盖率 ≥ 80%。
- `npx playwright install chromium`：只需执行一次。
- `npm run test:e2e`：先构建，再在 http://localhost:4173/tangshi-gpt/ 上用 Chromium 跑 Playwright 测试，需要 4173 端口空闲。训练走的是软件 WebGL，开发机上跑完 52 个用例约需 32 分钟。

## 构建与部署

```sh
npm run build
npm run preview
```

打开 http://localhost:4173/tangshi-gpt/ （注意末尾的斜杠）。`dist/` 里全是静态文件，Vite 配置了 `base: './'`，所以放在任何子路径下都能运行。

部署到 GitHub Pages：在仓库 **Settings → Pages → Source** 里选 **GitHub Actions**。之后每次推送到 `main`，[`.github/workflows/pages.yml`](.github/workflows/pages.yml) 都会执行 `npm ci`、`npm test`、`npm run build`，再把 `dist/` 发布到 `https://<owner>.github.io/<repo>/`。仓库为私有时，两个 job 都会跳过。e2e 不在工作流里跑：托管 runner 没有 GPU，软件 WebGL 训练太慢，请在本地运行。

## 数据集

`public/data/poems.json` 收录 3672 首格式严格的五言绝句（每行 5 个字加标点，共 4 行），已转为简体。它们来自 [chinese-poetry](https://github.com/chinese-poetry/chinese-poetry)（MIT）的固定 commit `b8594f81a89752241442f2ce267d6f66f96704ee`。

`public/data/wuyan.json` 是大数据集，来自同一个 commit：全唐诗、全宋诗里每句都是五个字的诗，按四句一段不重叠地切开（24 个字符，和一首五绝同样的形状），繁转简，去重。唐诗的 66,171 段全要；宋诗的段用固定种子洗牌后补到 100,000 段封顶；然后去掉含「出现不到 10 次的字」的段，反复到稳定为止，剩下 85,938 段（唐 58,997 + 宋 26,941），字表 4568 字。切分按来源的诗做：每 20 首取 1 首进验证集，最多 1000 段（这里是 938 段），同一首诗的两段不会一边一个。文件里 `train` 和 `val` 分开存。

逐字节重新生成这两个文件（需要联网，313 个文件约 35 MB）：

```sh
npm run build:data
```

如果 `raw.githubusercontent.com` 很慢或连不上，可以把 `CHINESE_POETRY_BASE` 指向镜像，或者指向检出到该 commit 的 chinese-poetry 本地 clone。[`.env.example`](.env.example) 里有说明；脚本从 shell 读取这个变量，不读 `.env` 文件。

PowerShell：

```powershell
$env:CHINESE_POETRY_BASE='https://cdn.jsdelivr.net/gh/chinese-poetry/chinese-poetry@b8594f81a89752241442f2ce267d6f66f96704ee/'
npm run build:data
```

bash：

```sh
CHINESE_POETRY_BASE='https://cdn.jsdelivr.net/gh/chinese-poetry/chinese-poetry@b8594f81a89752241442f2ce267d6f66f96704ee/' npm run build:data
```

完成后 `git status --porcelain public/data` 应该没有任何输出。来源和许可的详细信息见 [`public/data/NOTICE.txt`](public/data/NOTICE.txt)。

## 重新生成原理视频

![原理视频里的四个画面：模型在朱丝栏信笺上一个字一个字写五绝，旁边是前 3 个候选；第 0 步时正确答案「河」的扣分 −ln(概率)；验证 loss 离开训练 loss 往上走，盖着「过拟合」的章；从「海」连回「尽」的注意力弧线，权重 1.00](docs/images/explainer.jpg)

视频是 `explainer/video/` 里的一个 [HyperFrames](https://github.com/heygen-com/hyperframes) 项目，每个分镜一个 HTML 文件，用 GSAP 做动画。旁白用 Kokoro-82M v1.1-zh 在本地合成，每句旁白结束后字幕至少再停留 0.6 秒。构建脚本会生成轻快的拨弦配乐，并在旁白开口时压低音乐。

需要 FFmpeg，以及装好依赖的 Python 3.10+（`pip install -r scripts/explainer-requirements.txt`）。录制训练记录需要一台支持 WebGPU 或 WebGL 硬件加速的机器。如果尚未安装 Chromium，先运行 `npx playwright install chromium`。按顺序执行以下两条命令。

```sh
npm run build:explainer-trace
npm run build:explainer-video
```

第一条命令录制一次 1500 步的真实训练，写入 `explainer/trace.json`。第二条命令合成旁白，用 HyperFrames 渲染出 `public/explainer.mp4`，并写出 `public/explainer.txt`。它还会把每条旁白的念法和时长写进 `explainer/voice.json`，单测用这个文件核对时间线。第一次运行会把语音模型（约 380 MB）和两款 OFL 字体下载到 `explainer/video/.cache/`。视频里的数字全部来自训练记录和代码。两条命令都在本地运行，CI 不执行。

`npm run build:explainer-video -- --prepare` 准备好项目后就停下，不渲染。之后可以在 `explainer/video/` 里用 `npx hyperframes@0.10.33 preview` 预览或修改各个分镜。以下环境变量都是可选的：

- `EXPLAINER_PYTHON`：指定 Python 解释器。
- `EXPLAINER_VOICE`：换一个 Kokoro 音色，默认是 `zf_001`。
- `HYPERFRAMES_BROWSER_PATH`：用本机已装的 Chrome 渲染，不用 HyperFrames 自己下载的。

## 拿来上课

[`docs/teaching.md`](docs/teaching.md) 是教师指南：45 分钟的课堂流程、三个实验、讨论题，以及这个页面专门针对的几个常见误解。

## 点个 Star

如果这个页面帮你看懂了 GPT 是怎么学的，或者你拿它上过课，请**[给仓库点个 ⭐ Star](https://github.com/zhushen12580/tangshi-gpt)**。Star 多了，更多学生和老师才能找到它。

## 许可证

MIT，见 [LICENSE](LICENSE)。数据集来自 chinese-poetry，同样是 MIT 许可。

Built with Claude Code & Codex
