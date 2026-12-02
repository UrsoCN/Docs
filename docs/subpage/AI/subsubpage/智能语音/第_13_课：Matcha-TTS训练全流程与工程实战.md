---
created: 2026-08-08
tags: [type/learning, topic/speech, topic/ml, topic/ai]
---

# 第 13 课：Matcha-TTS 训练全流程与工程实战

> **核心问题**：前 12 课把语音管道的每一段拆开讲完了，这一课回答"自己从零训一个能上线的 TTS 到底要做哪些事"：20 小时中英双语、双音色、16 kHz 的工业语料如何变成可训练的 Mel 与 token？MAS 在没有时间戳时如何找到文本到帧的单调对齐？CFM 只跑 3–4 步 ODE 为什么还能咬住字？112 个 token 的 Scheme B 怎么同时表达中文声韵调与英文 IPA？"吞字/漏字"究竟该在哪一层修——损失函数、取整算子，还是声码器的 mel 空间？
> **工程锚点**：`matcha_daystar` 独立主仓（已彻底脱离 `icefall` / `lhotse` / `k2`）+ `jasper`（RTX 4090，24 GB）上的 `20261124` 生产基线。20.84 M 参数、1000 epoch、单卡 6 h 45 m 训完；导出 4 步 ONNX 85.6 MB，ONNX Runtime CPU 端到端 **RTF 0.0327**；`eval60_10h` **CER 0.0353**，零泄漏保留集 `val60_20h` **0.0298**。
> **状态快照**：2026-12-01 20:47（仓库 HEAD `119b635`，`jasper` GPU 空闲、无训练在跑）。配套阅读 [《matcha_daystar 模型架构介绍》](./matcha_daystar模型架构介绍.md)——那篇讲 backbone 每一层的张量与参数，本课讲**数据 → 训练 → 导出 → 评测 → 调优**的工程闭环。还没补过 TTS 演进的话，先看 [第 11 课](./第_11_课：神经语音合成-TTS.md)。旧版讲义基于 `icefall/egs/baker_zh` 的 22.05 kHz + Lhotse + Scheme A（2526 tokens）链路，本文已按当前仓库与训练服务器的实况全面重写。

**本课目标**

1. 复现 `20261124` 基线：filelist → 预计算 Mel/CMVN → `train.py` → `export_onnx.py` → 端到端 ONNX 冒烟。
2. 讲清三个损失（`dur` / `prior` / `diff`）与**词内 blank 惩罚**的相互关系，能看懂训练曲线。
3. 会用**客观指标**（CER、F0/IQR、p10、SNR、RTF）而不是 loss 判断一次实验的输赢。
4. 能把"吞字""单字怪"这类缺陷归因到数据 / 对齐 / 取整 / 声码器中的某一层，并知道当前的修复路线。

---

## 一、先看清现状：从 `icefall/egs/baker_zh` 到独立仓 `matcha_daystar`

### 1.1 旧讲义与当前工程的八个关键差异

2026-08 的那版讲义描述的是 `icefall/egs/baker_zh/TTS` 的官方 recipe：Lhotse CutSet + 22.05 kHz + Scheme A 词表。当前工程已经演化成"独立仓 + 16 kHz + Scheme B"，两者**除了模型主结构（TextEncoder + MAS + OT-CFM）之外几乎没有共同数据链路**：

| 维度 | 旧链路（`icefall/egs/baker_zh`） | 当前 `matcha_daystar` |
| :--- | :--- | :--- |
| 训练入口 | `prepare.sh` 多 stage + Lhotse `CutSet` | 纯文本 filelist：`wav\|spk\|text` |
| 声学特征 | 22.05 kHz，`hifigan22k`（`slaney`、`center_stft=False`） | 16 kHz，`--mel-preset vocos16k`（`htk`、`mel_norm=None`、`center_stft=True`） |
| 词表 | Scheme A：2526 tokens（拼音音节级 + 大量 espeak IPA） | Scheme B：**112 tokens**（声母 / 韵母 / `t1..t5` + 40 个 IPA） |
| G2P | `jieba` + `pypinyin` + `espeak-ng` 在线降级 | `MATCHA_G2P_LEXICON` **词典最长匹配**，训练与部署同表 |
| 采样 | Lhotse `DynamicBucketingSampler`（30 桶） | 自研 `BucketBatchSampler` + 预计算 `.npy` Mel |
| 声码器 | HiFiGAN 22.05 kHz / 80×80 线性适配器 | `vocos-16khz-univ.onnx` 原生 16 kHz，**无适配器** |
| 导出 | `export_onnx_sherpa.py`（历史脚本） | `matcha/export_onnx.py --sherpa true`（ONNX **Opset 14**） |
| 评测 | 无标准闭环 | `eval60_10h` + `val60_20h` + Whisper CER + 声学诊断 + Web 看板 |

> [!note] 旧讲义考古指南
> 本文已经不再描述 `prepare.sh`、`compute_fbank_*.py`、`recordings.jsonl.gz`、`LilcomChunkyWriter` 这些 Lhotse 时代的产物。如果你在别处看到它们，请当成历史归档：当前仓库**没有任何 Lhotse / k2 依赖**，连 `intersperse` 都是在 `matcha/tokenizer.py` 里本地实现的（避免 `utils.py` 反向 import Lhotse）。
>
> 唯一保留的历史组件是模型本身：`matcha/models/`（`MatchaTTS`、`TextEncoder`、`Decoder`、`CFM`）与 `matcha/monotonic_align/` 的 Cython MAS。

### 1.2 双机研发拓扑：编辑在本地，算力在 `jasper`

两台机器共用同一份 Git 历史，职责严格分离（`AGENTS.md` 的硬约束）：

```mermaid
graph LR
    subgraph LOCAL["本地开发机 /home/u/source/matcha_daystar"]
        L1["代码阅读与修改"]
        L2["文档维护 / 静态检查"]
        L3["纯 Python 前端单测"]
        L4["Git 提交与同步"]
    end
    subgraph JASPER["GPU 服务器 jasper /home/jasper/zhangxl67/matcha_daystar"]
        J1["数据集准备 / Mel / CMVN"]
        J2["训练（RTX 4090, bf16）"]
        J3["ONNX 导出与端到端推理"]
        J4["Whisper 客观评测 / Web 看板"]
    end
    L1 --> L4 -->|"git push / ssh"| J2
    J2 --> J3 --> J4
```

| 角色 | 路径 / 连接 | 负责 |
| :--- | :--- | :--- |
| 本地开发机 | `/home/u/source/matcha_daystar` | 改代码、写文档、跑 `test_lexicon_g2p.py` 这类轻量单测、提交 |
| GPU 服务器 `jasper` | `ssh jasper`，`/home/jasper/zhangxl67/matcha_daystar` | 数据、Mel、训练、导出、评测、Web 控制台 |

三条最容易踩的规则：

1. **先判环境再执行**：本地**严禁**跑数据准备 / Mel 提取 / 训练 / ONNX 导出 / Whisper 评测，也不要假设 `/home/jasper/...` 在本地存在。
2. **先同步代码再远端运行**：远端启动训练前先看 `git status`，避免覆盖 `jasper` 上的未提交改动。
3. **`jasper` 上禁止 `~/`**：`$HOME` 是 `/home/jasper` 而不是 `/home/jasper/zhangxl67`，所有脚本写完整绝对路径。

`jasper` 上的标准环境引导（每次新 shell 都要做）：

```bash
cd /home/jasper/zhangxl67/matcha_daystar
source /home/jasper/zhangxl67/icefall/venv/bin/activate
export MATCHA_G2P_LEXICON="/home/jasper/zhangxl67/matcha_lexicon/lexicon-zh.txt,/home/jasper/zhangxl67/matcha_lexicon/lexicon-en.txt"
```

> [!warning] `MATCHA_G2P_LEXICON` 不是可选项
> 缺少它时 `matcha/word_mask.py` 会对中文静默返回 `None`，词内 blank mask 退化为全 `0`，`--blank-penalty` 对中文直接失效——**不会报错，只会悄悄训坏**。启动日志里必须看到 `lexicon G2P enabled: ... (119258 entries)`。

### 1.3 目录与资产地图

```text
matcha_daystar/
├── README.md / AGENTS.md / TODO.md      # 手册 / 双机规范 / T1–T5 迭代清单
├── matcha/                              # 核心代码
│   ├── models/                          # MatchaTTS、TextEncoder、Decoder、CFM
│   ├── monotonic_align/                 # Cython MAS（core.pyx，可原位重编译）
│   ├── train.py / train_utils.py        # 训练、checkpoint、指标跟踪
│   ├── export_onnx.py / onnx_pretrained.py / infer.py
│   ├── filelist_datamodule.py           # 无 Lhotse 的数据模块 + BucketBatchSampler
│   ├── text_normalize.py                # TN（数字/日期/单位/URL，与 C++ 侧 1:1）
│   ├── text_frontend.py / lexicon_g2p.py / word_mask.py / tokenizer.py
│   └── audio_utils.py                   # mel 预设校验、OnnxVocoder、vocos_istft
├── local/                               # build_filelists / precompute_mels / compute_cmvn_filelist
├── eval/                                # 两套测试集 + run_eval_onnx + score_* + tools/
├── scripts/                             # train_20h_vocos16k.sh、eval_t1_sampler.py
├── web/                                 # Flask 实验管理与声学对比控制台（:8765）
├── docs/                                # ARCHITECTURE / DEPLOY_SHERPA_ONNX / TOKEN_SCHEME_B / 优化路线
└── pretrained/                          # vocos-16khz-univ.onnx（gitignored）
```

当前服务器上的关键资产（2026-12-01 实测）：

| 资产 | 路径（`jasper`） | 体量 | 说明 |
| :--- | :--- | ---: | :--- |
| 数据集 | `matcha_zh_en_2spk_20h_16k_20261124` | 2.3 GB | `20.004 h` / 12,410 句，16 kHz / `-17.0 LUFS` |
| 预计算 Mel | `matcha_20h_20261124/data_vocos16k/mels` | 1.4 GB | 12,410 个 `{md5[:16]}.npy` + `mel_config.json` |
| CMVN | 同目录 `cmvn.json` | 2.6 KB | `n_utts=11829`，含内嵌 `mel_config` |
| 基线实验 | `matcha_20h_20261124/exp_vocos16k_schemeb` | 5.2 GB | `epoch-50 ... epoch-1000` 共 20 个 checkpoint |
| 基线 ONNX | `matcha_20h_20261124/onnx_ep950` | 245 MB | `model-steps-{3,4,8}.onnx`（84.4 / 85.6 / 86.5 MB） |
| 词表 | `matcha_lexicon/tokens.txt` | 112 行 | `! , . ? : " '` + 23 声母 + 34 韵母 + `t1..t5` + 40 IPA |
| 词典 | `matcha_lexicon/lexicon-{zh,en}.txt` | 3.6 MB | 17,112 + 102,146 = **119,258** 条 |
| 声码器 | `matcha_daystar/pretrained/vocos-16khz-univ.onnx` | 53.9 MB | 3 输出 `mag/cos/sin`，16 kHz |
| 测试集 | `matcha_daystar/eval/eval60_10h.norm.txt` | 58 句 | 跨实验横向对比 |
| 保留集 | `matcha_daystar/eval/val60_20h.norm.txt` | 60 句 | 零泄漏（与训练集 `0/60` 重叠） |

### 1.4 端到端数据流

```mermaid
graph TD
    subgraph DATA["数据准备（jasper）"]
        A["IndexTTS-2.5 教师合成 + QC<br/>qc.jsonl / train.jsonl / val.jsonl"] --> B["build_filelists.py<br/>过滤 · 文本哈希切分 · spk2id"]
        B --> C["precompute_mels.py<br/>12,410 个 .npy · 1.4 GB"]
        C --> D["compute_cmvn_filelist.py<br/>cmvn.json（n_utts=11829）"]
    end
    subgraph TRAIN["训练（RTX 4090 · bf16）"]
        D --> E["train.py<br/>1000 epoch · 87 iter/epoch · 6 h 45 m"]
        E --> F["epoch-950.pt（239 MB）"]
    end
    subgraph DEPLOY["导出与评测（CPU 也能跑）"]
        F --> G["export_onnx.py --sherpa true<br/>Opset 14 · model-steps-{3,4,8}.onnx"]
        G --> H["onnx_pretrained.py + vocos-16khz-univ.onnx"]
        H --> I["run_eval_onnx.py<br/>eval60_10h / val60_20h"]
        I --> J["score_*.py（Whisper-small int8）<br/>CER · F0/IQR/p10 · SNR · RTF"]
    end
```

> [!important] 三句话记住当前基线
> 1. 模型 **20,838,049** 参数（TextEncoder 9.70 M / CFM Decoder 11.14 M）；
> 2. 推理 **4 步 Euler**（4 次 NFE），整句一次前向生成 Mel，不需要自回归；
> 3. 端到端 **RTF 0.0327**（ONNX Runtime CPU：声学 0.0202 + 声码器约 0.012），即 1 秒语音约 33 ms。

---

## 二、数据准备：没有 Lhotse 的四步流水线

### 2.1 数据集 `20261124` 的构成

`20261124` 是产品确认的双音色基线（`女声音色1` + `1119` 男声），音频由 IndexTTS-2.5 教师链路合成、QC 后打包：

| 维度 | `female`（`女声音色1`） | `male`（`1119`） | 合计 |
| :--- | ---: | ---: | ---: |
| 句数 | 6,137 | 6,273 | 12,410 |
| 时长 | 10.002 h | 10.002 h | 20.004 h |
| 中文 / 英文 / 中英混 | 5.001 / 3.000 / 2.000 h | 5.001 / 3.000 / 2.001 h | 10.002 / 6.000 / 4.001 h |
| train / val | — | — | **11,829 句 / 19.114 h**、**581 句 / 0.890 h** |

语料的场景分布（`data/metadata/qc.jsonl` 的 `domain` 字段，共 12,410 条）：

| domain | 句数 | 占比 | | domain | 句数 | 占比 |
| :--- | ---: | ---: | :--- | :--- | ---: | ---: |
| `general` | 5,325 | 42.9% | | `assistant` | 512 | 4.1% |
| `question` | 3,349 | 27.0% | | `technical` | 1,194 | 9.6% |
| `workplace` | 948 | 7.6% | | `numbers` | 929 | 7.5% |
| `news` | 63 | 0.5% | | **`short`** | **90** | **0.7%** |

> [!note] 为什么 `short = 90` 值得单独记住
> 单字 / 短句只有 **90 条（0.7%）**，而长句、问句占了绝大多数。这正是后面"单字发音怪异"（Single-Token OOD）在**数据分布**上的第一证据，也是 `local/build_filelists.py` 内置 `domain=short` 过采样开关的原因（见 2.3）。

### 2.2 Step 1：教师合成与 QC（`/home/jasper/zhangxl67/index-tts`）

`20261124` 不是真人录音棚数据，而是 **IndexTTS-2.5 教师合成**：高信噪比、无环境底噪、文本与音频严格对应。这对 MAS 很友好（对齐目标干净），但也意味着模型的"上限音色"来自教师模型。

每条 QC 记录长这样（按实际 `qc.jsonl` 精简）：

```json
{"wav": ".../f_zh_000009.wav", "speaker": "female", "lang": "zh",
 "text_raw": "可以出发了吗？", "text_norm": "可以出发了吗?",
 "duration": 1.868, "sample_rate": 16000, "lufs": -17.0, "highpass_hz": 85.0,
 "domain": "short", "source": "template_short",
 "status": "ok", "qc_status": "pass",
 "asr_text": "", "cer": null, "wer": null, "qc_reasons": []}
```

QC 本身是**回环校验**：合成音频先送 ASR 转写，与 `text_norm` 比 `cer`/`wer`、拼音级 `pinyin_cer`（短句模板样本的 ASR 字段可能为 `null`），再加上 LUFS（统一 `-17.0`）、高通（85 Hz）、时长估计等规则，最后给出 `status` 与 `qc_status`。`build_filelists.py` 默认按 `--require-status ok` / `--require-qc-status pass` 过滤，并丢弃缺失 wav、超出 `[--min-duration, --max-duration]`（默认 1–20 s）的句子。

### 2.3 Step 2：`local/build_filelists.py`（切分与防泄漏）

这一步替代了旧链路的"manifest 生成 + 切分"两个 stage，全部逻辑集中在一个脚本里：

1. **过滤**：时长、缺失文件、`status` / `qc_status`。
2. **说话人映射**：只接受 `female` / `male` → `spk2id.json`（`{"female": 0, "male": 1}`）。
3. **按文本哈希切分**：同一句文本（同一 hash）只会落在一个 split，`train` 与 `val` 的文本哈希重叠为 0。
4. **可选短句过采样**：`--short-domain short --short-repeat-min/--short-repeat-max`（默认 3–5×），**只在 train 生效**。
5. **写产物**：`train` / `val`（可选 `test`）的 `.raw.txt` / `.norm.txt`，以及 `spk2id.json`、`durations.json`，外加一份 `stats.json` 时长/语种/场景统计摘要。

本次 `20261124` 基线的 filelist 是 **1:1** 的（11,829 + 581 = 12,410），也就是说**没有启用短句过采样**；`TODO.md` 的 T2 把"复核 `domain=short` 的重复倍率"列为待办，正是因为 0.7% 的短句覆盖太薄。

一个 filelist 行长这样（`wav|spk_id|normalized_text`）：

```text
/home/jasper/zhangxl67/matcha_zh_en_2spk_20h_16k_20261124/data/wavs/female/f_zh_000009.wav|0|可以出发了吗?
```

### 2.4 Step 3：`local/precompute_mels.py`（离线 Mel）

训练时每步都要读 Mel。这里选择**离线预计算**：把 80 维 Log-Mel 写成 `{md5(wav_path)[:16]}.npy`，训练时只做 `np.load`。

```bash
python3 local/precompute_mels.py \
  --filelists data/filelists/train.norm.txt data/filelists/val.norm.txt \
  --out-dir data_vocos16k/mels --num-workers 4
```

关键工程点：

* **与在线提取同源**：`precompute_mels.py` 直接调用 `matcha/audio_utils.compute_mel`，与 `--mel-dir` 缺省时的 on-the-fly 路径逐位一致，训练结果不受"离线/在线"影响。
* **文件名即 utterance id**：`md5(wav_path)[:16]`，与 `filelist_datamodule.utt_id()` 完全一致，改路径就会 cache miss——所以数据集路径一旦固定就不要改名。
* **mel 配置随数据落盘**：`mels/mel_config.json` 记录完整滤波器组参数，训练启动时与 `--mel-preset` 做 `validate_mel_config_match` 校验，不匹配 **fail-fast**。

### 2.5 Step 4：`local/compute_cmvn_filelist.py`（全局 CMVN）

统计**只对训练集**（11,829 句）做逐 bin 均值/方差，产物 `cmvn.json`：

```json
{"fbank_mean": [-5.1566, ...], "fbank_std": [2.0321, ...],
 "n_utts": 11829, "n_frames": ...,
 "mel_config": {"sample_rate": 16000, "n_mels": 80, "n_fft": 1024, "hop_length": 256,
 "win_length": 1024, "f_min": 0.0, "f_max": 8000.0, "mel_scale": "htk",
 "mel_norm": null, "center_stft": true, "mel_clamp_min": 1e-05}}
```

实测：`fbank_mean[0] ≈ -5.157`、`fbank_std[0] ≈ 2.032`，中间频带均值约 `-0.884`、标准差约 `3.001`。这两个向量会被注册成模型 buffer：训练输入 `(y - mean) / std`，推理输出再 `denormalize` 回去，**训练和推理必须用同一份 CMVN**。

> [!warning] 只传 `--sampling-rate 16000` 是不够的
> 只改采样率会静默沿用 `hifigan22k` 默认（`slaney` scale/norm、`center_stft=False`），Mel 空间与 `vocos-16k` 完全不匹配。所有 16 kHz 的特征提取与训练**必须**显式传 `--mel-preset vocos16k`（`htk` + `mel_norm=None` + `center_stft=True` + `mel_clamp_min=1e-5`），这是本工程最硬的一条约束。

### 2.6 为什么 TTS 不做 ASR 式的数据增强

ASR 的增强是"让模型见过各种坏条件"；TTS 的增强是"改变模型要复现的目标"，所以三条常见手段在这里全部禁用：

* **Speed Perturb（0.9×/1.1×）**：改变基频与共振峰，同一音素对应多种非线性畸变的 Mel，直接破坏说话人音色与共振峰包络的建模。
* **加噪 / 混响**：TTS 的目标是生成干净波形，混入噪声等于教模型生成底噪与房间回声。
* **SpecAugment**：TTS 要重建连续 Mel，遮蔽时间/频带块会让重建目标出现空洞，loss 下不去。

> [!important] 那 TTS 靠什么防过拟合？
> 靠 **数据量、时长分布覆盖、正则项（dropout 0.1/0.05）** 与 **早停/EMA**，而不是靠破坏目标。这也是为什么 T2 计划里"加 EMA + Cosine LR + 权重衰减"比"加数据增强"优先级更高。

### 2.7 批采样：`BucketBatchSampler` 与 `--bucket-buffer-size`

`matcha/filelist_datamodule.py` 里的采样器按 **batch 内音频总时长** 打包（`--max-duration 800` 秒），而不是固定 batch size：

1. 每个 epoch 先按 `seed + epoch` 打乱；
2. 在长度为 `--bucket-buffer-size` 的窗口内按时长排序（窗口越大，长度越集中、padding 越少）；
3. 顺序扫描，累加时长到 `max_duration` 就切一个 batch。

`20261124` 用的 `--bucket-buffer-size 20000` 比训练集句数（11,829）还大，因此**整个 epoch 等价于"先全局打乱、再全局按时长排序"**：日志里 batch size 从 332 一路递减到 18，正是因为句子越来越长、同样 800 秒能装的条数越来越少。

> [!warning] `--bucket-buffer-size` 必须大于训练集句数
> 若 buffer 小于句数，chunk 边界处会把"长句 chunk"和"短句 chunk"混进同一个 batch，`max_duration` 的预算被少数长句吃满，显存峰值反而飙升。这是 `AGENTS.md` 里 "必须 > 11,829" 的来历。

---

## 三、前端：Scheme B（112 tokens）与词典 G2P

### 3.1 112 个 token 的构成

Scheme B 把中文拆到"声母 / 韵母 / 声调"三级，把英文拆到 IPA 音素，词表固定 **112** 个、与语料无关：

| 类别 | 数量 | 内容 |
| :--- | ---: | :--- |
| 特殊 | 2 | `<unk>`=`0`、`_`=`1`（padding） |
| 空格 | 1 | 裸 id `2`（icefall 约定，`sherpa` 也认） |
| 标点 | 7 | `, . ! ? : " '` |
| 声母 | 23 | `b p m f d t n l g k h j q x zh ch sh r z c s y w` |
| 韵母 | 34 | `a ai an ang ao e ei en eng er i ia ian iang iao ie in ing iong iu o ong ou u ua uai uan uang ue ui un uo v ve` |
| 声调 | 5 | `t1 t2 t3 t4 t5`（`t5` = 轻声） |
| 英文 IPA | 40 | 含 `ˈ ˌ ː ˑ ˞ ̃ ̧ ̩ ̯` 等修饰符 |
| **合计** | **112** | `n_vocab=112` |

于是 `"中国"` 变成 `zh | ong | t1 | g | uo | t2`（6 个 token），`女nü3` 变成 `n | v | t3`（`ü` 记作 `v`），`Hello` 变成 `h | ə | l | ˈ | oʊ`。

> [!warning] 别把 `pad_id` 记成 0
> 当前 `tokens.txt` 与训练启动日志都是 `pad_id=1`（`_`）、`space_id=2`（空格）、`<unk>=0`，`n_vocab=112`。仓库里部分旧文档仍写 `pad_id=0`，那是 Scheme A 时代 `<unk>` 在前、`_` 在后的编号习惯。**以 `tokens.txt` 和启动日志为准。**

### 3.2 训练前端 = 部署前端（结构上一致）

`matcha/text_frontend.py::text_to_tokens` 的正式路径只有两步：

```python
# 1) TN：全角→半角、数字/日期/单位/URL/邮箱归一化（text_normalize.py，与 C++ 侧 1:1）
text = prepare_text(raw_text)
# 2) 词典最长匹配（lexicon_g2p.py，逐行对齐 sherpa-onnx v2.0.1 的 TokenizeFromLexiconStr）
tokens = lex_tokenize(text, get_g2p_lexicon(), strict=False)
```

* **切词规则**：空白 / 每个汉字 / `[, . ! ? ; :]` / 其余 ASCII 连续段；汉字尽量拼成多字词再查表（最长匹配）。
* **词间空白** → `" "`（space）；**标点** → 对应标点 token；**纯符号词**（`——`、`—`）直接丢弃。
* **OOV**：先走 `spell_unknown_words`（与 C++ 推理侧同款的逐字母拼读），字母表再查词典，兜底 `<unk>`。因此语料里**不应该**出现 OOV——实测 `train.norm.txt` 的 OOV 句数为 **0**。

只有 `MATCHA_G2P_LEXICON` 未设置时，才回退到"`pypinyin` + `espeak-ng`（`piper_phonemize`）"的老路径；生产训练不允许走这条路径。

### 3.3 词典资产与三条不变量

词典环境变量支持**逗号分隔的多文件**，按 `sherpa-onnx` 约定**后列文件覆盖前列重复词条**：

```bash
export MATCHA_G2P_LEXICON="/home/jasper/zhangxl67/matcha_lexicon/lexicon-zh.txt,/home/jasper/zhangxl67/matcha_lexicon/lexicon-en.txt"
```

启动日志中的 `(119258 entries)` 就是 17,112 + 102,146 的合并结果。三条不变量：

1. **`tokens.txt` 必须是 112 行**，改动词表等于改模型 `n_vocab`，必须重训 + 重新导出。
2. **训练 / 推理 / 导出用同一份词典**：`train.py`、`infer.py`、`export_onnx.py`、`onnx_pretrained.py` 全部读 `MATCHA_G2P_LEXICON`。
3. **改前端逻辑必须跑 `matcha/test_lexicon_g2p.py`**（覆盖 `GoldenCorpus` 73 条与 `tts_cases` 165 条），并保持 `mask_fail=0`。

### 3.4 序列膨胀：`intersperse blank` 与词内 blank

训练时每个 token 两侧都插一个 `_`（`L_x = 2L + 1`），给 MAS 留出"停顿槽位"。在 11,829 句训练集上实测：

| 统计项 | 数值 |
| :--- | :--- |
| 原始 token 总数 | 1,092,021（句均 92.3，p50 = 81，p95 = 189，max = 315） |
| 插 blank 后总槽位 | 2,195,871（句均 185.6） |
| **词内 blank**（`blank_mask=1`） | **798,456** = 全部槽位的 **36.4%**，全部 blank 的 **72.3%** |
| OOV 句数 / mask 构造失败数 | `0` / `0` |

也就是说，一个双字词 `"中国"` 在插 blank 后是 13 个槽位：`_ zh _ ong _ t1 _ g _ uo _ t2 _`，其中真正发声的声韵母只有 4 个，**9 个槽位是不发声的 `_` 和抽象声调 `t1/t2`**。这组数字是后面"吞字"与"时长取整"所有讨论的物理基础（16 kHz、hop=256，1 帧 = 16 ms）。

### 3.5 标注 / G2P 方案对比

| 方案 | 代表系统 | 形式示例 | 优势 | 劣势 |
| :--- | :--- | :--- | :--- | :--- |
| IPA 国际音标 | eSpeak-ng、Piper、VITS | `[h ə ˈ l oʊ]` | 跨语言通用，长音 `ː`/重音 `ˈ` 可精确刻画 | 中文转 IPA 规则复杂，依赖外部 G2P |
| **拼音 + 声调（本工程）** | `pypinyin`、DataBaker、icefall | `zh ong t1 / g uo t2` | 中文直觉强、可手工校对、词典可控 | 无跨语言能力，需英文 IPA 兜底 |
| 注音符号 Bopomofo | 台湾/繁体 TTS | `ㄓ ㄨ ㄥ 1` | 繁体地区匹配度高 | 地域局限，需专门映射表 |
| Subword / BPE（无 G2P） | VALL-E、CosyVoice、ChatTTS | 文本 Byte / BPE | 彻底端到端，无前端规则 | 参数量 1B+，存在发音幻觉与漏字 |

本工程的选择是**混合**：中文走"声母 + 韵母 + 声调"（可解释、可扩展多音字），英文走 40 音素的 IPA 子集（复用同一张词表），二者共享一份 `tokens.txt`。这也是 `sherpa-onnx` v2.0.1 之后 matcha 变"lexicon-only"（不再带 espeak）后仍然成立的唯一路线。

---

## 四、训练全流程（`matcha/train.py`）

### 4.1 标准启动模板

`scripts/train_20h_vocos16k.sh` 把"路径 + 超参 + 环境变量"固化下来，新实验只需给一个新目录名（绝不覆盖基线）：

```bash
# 在 jasper 上
cd /home/jasper/zhangxl67/matcha_daystar
./scripts/train_20h_vocos16k.sh matcha_20h_20261124_t2_ema
```

脚本的关键参数（`20261124` 基线）：

| 参数 | 取值 | 说明 |
| :--- | :--- | :--- |
| `--mel-preset` | `vocos16k` | 16 kHz / 80 Mel / hop 256 / `htk` / 无 norm / `center_stft` |
| `--n-spks` / `--spk-emb-dim` | `2` / `64` | `female=0`、`male=1` |
| `--max-duration` | `800` | **batch 内音频总秒数**，不是单句上限 |
| `--bucket-buffer-size` | `20000` | 必须大于训练集句数 11,829 |
| `--num-epochs` / `--save-every-n` | `1000` / `50` | 每 50 epoch 存一个 checkpoint |
| `--use-fp16 true --amp-dtype bf16` | `bf16` | 4090 上稳定，不需要 `GradScaler` |
| `--valid-interval 0` | 每 epoch 末验证 | 验证集 581 句，一次约几秒 |
| `--blank-penalty 0.3 --blank-warmup 30` | 词内 blank 惩罚 | 前 30 epoch 从 0 线性升到 0.3 |

脚本还导出 4 个环境变量：`OMP_NUM_THREADS=8`、`PYTHONUNBUFFERED=1`、`PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True`、`MATCHA_G2P_LEXICON`。数据源（filelist / mels / cmvn）固定指向 `20261124`，新实验目录只存 checkpoint 与日志——**Mel 是数据集级资产，不随实验复制**。

### 4.2 启动日志自检清单

训练一启动，先 grep 这五行（缺任何一条都别急着跑满 1000 epoch）：

```text
WARNING:root:lexicon G2P enabled: .../lexicon-zh.txt,.../lexicon-en.txt (119258 entries)
INFO [train.py:735] Device: cuda:0, use_fp16(amp): True, n_spks: 2, spk_emb_dim: 64, world_size: 1
INFO [train.py:756] Tokenizer: vocab_size=112, pad_id=1, space_id=2
INFO [train.py:771] CMVN from .../cmvn.json; MelConfig={'sample_rate': 16000, 'n_mels': 80, ...}
INFO [train.py:788] Number of parameters: 20838049
```

| 检查项 | 期望值 | 异常含义 |
| :--- | :--- | :--- |
| `lexicon G2P enabled` | `119258 entries` | 缺失 → 词内 blank mask 全 0，`--blank-penalty` 失效 |
| `vocab_size` / `pad_id` | `112` / `1` | 词表版本错，导出会废 |
| `MelConfig` | `sample_rate=16000, mel_scale=htk, center_stft=True` | 误用了 22.05 kHz 预设 |
| `Number of parameters` | `20838049` | 结构被改（层数/通道/词表） |
| 词内 blank 比例 | ~36% | 显著偏低 → 词典没生效 |

### 4.3 单步前向：三个损失与词内 blank 惩罚

```mermaid
flowchart LR
    X["x (B, L)<br/>已插 blank"] --> ENC["TextEncoder<br/>9.70 M"]
    Y["y (B, 80, T)<br/>CMVN 归一化"] --> MAS
    ENC --> MU["mu_x (B, 80, L)"]
    ENC --> LNW["log w (B, 1, L)"]
    MU --> MAS["MAS（Cython）<br/>maximum_path"]
    MAS --> ATT["attn (B, L, T)"]
    LNW --> DURL["L_dur + λ·blank 惩罚"]
    ATT --> DURL
    ATT --> MUY["mu_y = mu_x @ attn"]
    MU --> MUY
    MUY --> PRI["L_prior"]
    Y --> PRI
    MUY --> CFM["OT-CFM<br/>x_t = (1-(1-σ)t)z + t·y"]
    Y --> CFM
    CFM --> DIFF["L_diff"]
```

总损失是三部分**等权相加**：

$$
\mathcal{L} = \mathcal{L}_{\text{dur}} + \mathcal{L}_{\text{prior}} + \mathcal{L}_{\text{diff}}
$$

时长损失（MSE + 词内 blank 惩罚）：

$$
\mathcal{L}_{\text{dur}} = \frac{\sum_i (\log w_i - \log w_i^*)^2}{\sum L_x}
+ \lambda \cdot \frac{\sum_i \left( e^{\log w_i} \odot x_{\text{mask}} \odot m_{\text{blank}} \right)}{\max\left(1, \sum m_{\text{blank}}\right)}
$$

* $w_i^* = \sum_j \text{attn}_{i,j}$ 是 MAS 给出的目标帧数（`log(1e-8 + ·)` 防 log 0）。
* $m_{\text{blank}}$ 只标记 **jieba 词内部**的 blank（词边界、标点处的 blank 不罚），因此惩罚不会破坏自然停顿。
* $\lambda$ 在前 30 个 epoch 从 0 线性升到 0.3：$\lambda(e) = 0.3 \cdot \min(1, e/30)$，避免早期破坏 MAS 对齐。
* **梯度隔离**：`text_encoder.py` 里 `x_dp = torch.detach(x)`，时长分支的梯度不回传主干，Encoder 只管声学先验。

先验损失（单位方差高斯 NLL）：

$$
\mathcal{L}_{\text{prior}} = \frac{1}{D \sum \text{mask}} \sum \left[ \frac{1}{2}(y - \mu_y)^2 + \ln 2\pi \right] \odot \text{mask},
\quad D = 80
$$

流匹配损失（OT-CFM，$\sigma_{\min} = 10^{-4}$）：

$$
\psi_t(z) = \left(1 - (1 - \sigma_{\min})t\right) z + t\,x_1,
\qquad
u_t(x_1 \mid z) = x_1 - (1 - \sigma_{\min}) z
$$

$$
\mathcal{L}_{\text{diff}} = \frac{\sum \left\| v_\theta(\psi_t(z), t \mid \mu_y, s) - u_t \right\|_2^2 \odot \text{mask}}{D \cdot \sum \text{mask}}
$$

注意噪声 $z \sim \mathcal{N}(0, I)$ 是**零均值**的，先验 $\mu_y$ 不作为初始噪声均值，而是作为通道拼进网络（`[x_t(80), mu_y(80), spks(64)] = 224` 维）。这点和很多 Diffusion-TTS 的实现不同，是 Matcha 少步推理还能稳的关键。

### 4.4 MAS：Cython 动态规划与"至少 1 帧"约束

MAS 在无监督下求最大似然的**单调硬对齐**：每个音素 i 对每个 Mel 帧 j 计算单位方差高斯对数似然，

$$
\log p_{i,j} = -\frac{1}{2}\left(\lVert y_j - \mu_{x,i} \rVert_2^2 + D \ln 2\pi\right)
$$

然后由 `monotonic_align.maximum_path`（`core.pyx`）在"只能原地停留或前进一个 token（`x` 或 `x-1`，禁止 `x-2 → x`）"的约束下做 DP。两条后果必须记住：

1. **MAS 目标恒有 $w_i^* \ge 1$ 帧**——即使是词内 blank 或抽象声调 token，也被禁止跳过；
2. 推理端 `torch.ceil(exp(logw))` 同样把任何正数抬到 $\ge 1$ 帧（16 ms）。

两者叠加，就是"每个 token 至少 16 ms"的结构性硬下界。`--blank-penalty` 只能把预测值压到 0.7–0.8 帧，`ceil` 一过又回到 1 帧——这正是 6.2 节"吞字"与 T4 要重构的根源。

### 4.5 实测训练曲线：三个 loss 在说什么

`20261124` 基线 1000 epoch 的验证曲线（`logs/train_vocos16k.log`）：

| Epoch | `valid dur` | `valid prior` | `valid diff` | 观察 |
| ---: | ---: | ---: | ---: | :--- |
| 1 | 0.4583 | 1.144 | 1.628 | 起步 |
| 50 | 0.6638 | 0.9867 | 0.6656 | `diff` 快速下降，`dur` 开始被惩罚项抬高 |
| 100 | 0.6467 | 0.9794 | 0.6100 | `prior` 接近平台 |
| 200 | 0.6473 | 0.9803 | 0.5872 | `prior` 饱和 |
| 500 | 0.6471 | 0.9828 | 0.5634 | `diff` 仍在降 |
| 1000 | 0.6498 | 0.9830 | 0.5537 | `diff` 收敛，`dur` 稳定在 0.65 |

三条结论：

* **`diff` 一直降**（1.63 → 0.55），说明 CFM 还在学细粒度分布；它下降变慢主要受冻结的先验/编码器上限约束。
* **`prior` 在 ep100 后基本饱和**（≈0.98）：80 维 Mel 的"线性可预测部分"已经被 TextEncoder 吃干，剩下的高频细节只能交给 CFM。
* **`dur` 从 0.458 升到 0.65 不是拟合退化**：验证分支同样传了 `blank_mask`、同样带着 `blank_penalty=0.3`，指标里混入了约 0.22–0.26 的固定惩罚偏移；再加上 MAS 的 $w^* \ge 1$ 与惩罚"压向 0"互相拔河，MSE 被额外推高 0.10–0.15。**这就是 T2 要做的"指标去污染"**：验证时只记录纯 MSE，并单独日志 `blank_nonzero_rate` / `dur_sum_err`。

> [!important] 教训：loss 不能直接当验收指标
> 同一个 `valid dur_loss` 在"开惩罚"与"关惩罚"下含义不同。跨实验比较前，先确认两边的 logging 口径一致；最终裁决永远用 `eval60` / `val60` 的 CER 与盲听。

### 4.6 训练开销（RTX 4090, 24 GB）

| 指标 | 实测 |
| :--- | :--- |
| epoch 数 / 每 epoch batch | 1000 / **87**（batch size 18–332，句均约 136） |
| 每 epoch 耗时 | **约 24.3 s**（含 581 句验证） |
| 全量训练 | **6 h 45 m 45 s**（2026-11-24 23:09:12 → 11-25 05:54:57） |
| checkpoint | 239–245 MB / 个（模型 + Adam 动量 + scaler），每 50 epoch 一个，共 20 个 |
| 实验目录 | 5.2 GB（20 ckpt + tensorboard + log） |
| 吞吐 | 约 486 句/秒（20 h 音频 ≈ 23 s 过完一遍） |

> [!note] 这个速度意味着什么
> 一次完整 1000 epoch 只花 6–7 小时，所以**"单变量 A/B 重训"是很便宜的实验**（一晚上能跑两组）。真正的成本在数据准备与评测，不在训练。

### 4.7 bf16、GradScaler Guard 与断点续训

```python
# train.py: bf16 走 autocast，不需要 GradScaler；fp16 才启用
scaler = torch.amp.GradScaler("cuda", enabled=_scaler_enabled, init_scale=1.0)

# fp16 路径的动态保护（每 100 步检查一次）
if scaler.is_enabled() and params.batch_idx_train % 100 == 0:
    cur_grad_scale = scaler._scale.item()
    if cur_grad_scale < 8.0 or (cur_grad_scale < 32.0 and params.batch_idx_train % 400 == 0):
        scaler.update(cur_grad_scale * 2.0)
    if cur_grad_scale < 0.01:
        save_bad_model(suffix="-first-warning")   # 崩溃前自动备份现场
    if cur_grad_scale < 1.0e-05:
        save_bad_model()
        raise RuntimeError(f"grad_scale is too small, exiting: {cur_grad_scale}")
```

* **为什么用 `bf16`**：bf16 与 fp32 同量级指数范围，扩散/流匹配训练不会出梯度下溢，`GradScaler` 的整套逻辑被 `enabled=False` 关掉，训练更稳也更快。
* **fp16 仍保留 Guard**：一旦 `grad_scale < 1e-5`，先把 `bad-model.pt` 存下来再退出，避免异常梯度污染上一个好 checkpoint。
* **断点续训**：`--start-epoch N` 会加载 `exp-dir/epoch-{N-1}.pt` 并恢复 optimizer/scaler/`best_*` 统计。

---

## 五、工程 Tricks

### 5.1 分桶与 padding：把变长问题变成接近定长

TTS 的句子长度差异可达 10 倍。按 `max_duration=800` 打包 + `buffer_size=20000` 排序后，同一个 batch 内长度极其接近，padding 浪费接近 0。收益是双重的：显存不变的前提下 batch 更大，且 `max_duration` 的预算不会被个别长句吃满。

### 5.2 SnakeBeta：给频谱生成一个周期先验

CFM Decoder 的 `BasicTransformerBlock` 前馈层用 `SnakeBeta` 而不是 GELU：

$$
\text{SnakeBeta}(x) = x + \frac{1}{\beta + 10^{-9}} \sin^2(\alpha x)
$$

$\alpha = \exp(\alpha_{\log})$、$\beta = \exp(\beta_{\log})$ 可学习。`sin²` 自带周期性归纳偏置，对谐波结构与高频细节更友好；`x +` 的残差保证大信号不被周期项压扁。

### 5.3 `fix_len_compatibility`：为什么补齐 4 帧而不是 $2^N$

```python
max_feature_length = fix_len_compatibility(features.shape[1])
if max_feature_length > features.shape[1]:
    pad = max_feature_length - features.shape[1]
    features = F.pad(features, (0, 0, 0, pad))
```

当前 `channels=(256, 256)` 的下采样链只做 **1 次** 2× 步长卷积（`T → T/2`），所以补齐到 **4 的倍数**就能保证所有下采样/上采样与跳连长度严格对齐（留了安全余量）；补齐后再 `[:, :, :y_max_length]` 裁回真实长度。旧讲义写的"必须能被 $2^N$ 整除"是针对更深 U-Net 的说法，在当前配置下按 4 帧补即可。

### 5.4 时长取整：`ceil` 与 `cumsum` 的取舍

```python
# 生产默认：ceil（matcha/models/matcha_tts.py::synthesise）
w = torch.exp(logw) * x_mask
w_ceil = torch.ceil(w) * length_scale

# 可选：累积取整（ONNX Opset 14 兼容，禁止 torch.diff）
w = torch.exp(logw) * x_mask * length_scale
cum_w = torch.round(torch.cumsum(w.squeeze(1), dim=-1))
w_ceil = (cum_w - F.pad(cum_w, (1, 0))[:, :-1]).unsqueeze(1)
```

* `ceil`：简单、稳定，但任何 $w>0$ 都被抬到 1 帧；词内 blank 与声调 token 各占 16 ms。
* `cumsum`：允许"短于 0.5 帧的槽位被吸收为 0 帧"，全局总时长不漂移；但**只能和 `log1p`/FA 目标一起用**——在未重训的 MAS 模型上直接切，会把整句压短 27%（见 T1 实测，`dur_ratio 0.983 → 0.716`）。

### 5.5 ODE 求解器与时间网格：T1 实证

推理时把 $[0,1]$ 切成 N 段，用显式求解器积分速度场。仓库支持：

* **时间网格**：`linear`（$t_i = i/N$）、`cosine`（$t_i = \tfrac12(1-\cos(\pi i/N))$）、`sway`（$t_i = u_i + c(\cos(\tfrac{\pi}{2}u_i) - 1 + u_i)$）。
* **求解器**：`euler`（1 NFE/步）、`midpoint`（2 NFE/步，二阶）、`heun`（2 NFE/步，梯形）。

T1 在 `ep950` / `ep1000` 上做了 15 组零重训 A/B（同一 `vocos-16khz-univ.onnx`、`noise_scale=0.667`、T1 统一评测口径），节选：

| 变体 | NFE | eval60 | val60 | RTF_tot | 结论 |
| :--- | ---: | ---: | ---: | ---: | :--- |
| `ep950_linear_s4`（对照） | 4 | 0.0379 | 0.0251 | 0.0327 | 默认基线 |
| `ep950_cosine_s4` | 4 | 0.0340 | 0.0292 | 0.0328 | eval60 略好、val60 略差 |
| `ep950_sway_p10_s4` | 4 | **0.0316** | 0.0325 | 0.0327 | eval60 最低，但 val60 变差 |
| `ep950_sway_m05_s4` | 4 | 0.0367 | 0.0298 | 0.0327 | 负偏置无收益 |
| `ep950_midpoint_s2` | 4 | 0.0427 | 0.0327 | 0.0328 | 二阶 2 步全面劣于 4 步 Euler |
| `ep950_heun_s2` | 4 | 0.0443 | 0.0279 | 0.0328 | 女声 SNR 52.7→**47.5 dB**，高频噪声飙升 |
| `ep950_linear_s4_cumsum` | 4 | 0.0526 | 0.0478 | 0.0347 | `dur_ratio 0.716`，明显吞字 |
| `ep1000_linear_s3` | 3 | 0.0347 | 0.0260 | **0.0287** | 3 步极速候选 |
| `ep1000_cosine_s3` | 3 | 0.0417 | **0.0229** | 0.0285 | val60 最低但 eval60 退化 |

结论：

1. **4 步 Euler + `linear` 仍是稳健默认**；`sway(+1)` 在 eval60 上最低，属于单集噪声，需盲听复核（T1 目前正卡在这一步：客观完成、主观 ABX 未做）。
2. **二阶求解器不划算**：2 步 Heun/Midpoint 的总 NFE 与 4 步 Euler 相同，但 `t=1.0` 边界大步长会偏离训练流形，Heun 直接引入高频底噪。
3. **8 步不升反降**（`ep950` 8 步 eval60 = 0.0459），因为模型是在 $t\sim U(0,1)$ 上训练的，4 步已是甜点。
4. **`cumsum` 必须配套重训**：零重训切换让 CER 从 0.0379 掉到 0.0526——这条实测反证了 T4 的顺序：先改训练目标，再改推理取整。

> [!note] 口径提醒
> T1 的对照组 `ep950_linear_s4` 在 T1 评测脚本下是 0.0379，而仓库 README 记录的同模型官方成绩是 **0.0353**。两套数字来自不同的转写/归一化实现，**只能在各自表格内横向比较**，不要混用。

### 5.6 ONNX 导出：Opset 14 + 图内插 blank

生产导出命令：

```bash
python3 matcha/export_onnx.py \
  --exp-dir /home/jasper/zhangxl67/matcha_20h_20261124/exp_vocos16k_schemeb \
  --epoch 950 \
  --tokens /home/jasper/zhangxl67/matcha_lexicon/tokens.txt \
  --cmvn /home/jasper/zhangxl67/matcha_20h_20261124/data_vocos16k/cmvn.json \
  --output-dir /home/jasper/zhangxl67/matcha_20h_20261124/onnx_ep950 \
  --num-steps "3,4,8" --dummy-tokens 1000 --sherpa true
```

实测产物（`onnx_ep950/`，共 245 MB）：

| 文件 | 大小 | 说明 |
| :--- | ---: | :--- |
| `model-steps-3.onnx` | 84.4 MB | 3 步图，RTF 最低（0.0284） |
| `model-steps-4.onnx` | 85.6 MB | **生产推荐**（综合最优） |
| `model-steps-8.onnx` | 86.5 MB | 8 步图，音质反而略差 |

图规格（`onnx` 实测）：只导 **Opset 14**；5 个输入 `x:[N,L]`、`x_length:[N]`、`noise_scale:[1]`、`length_scale:[1]`、`sid:[N]`；输出 `mel`。`20261124` 基线的 metadata：

```text
{'model_type': 'matcha-tts', 'voice': 'zh en-us', 'language': 'chinese English',
 'sample_rate': '16000', 'n_speakers': '2', 'pad_id': '1', 'num_ode_steps': '4',
 'dataset': 'baker-zh-bilingual', 'use_eos_bos': '0', 'has_espeak': '1', 'jieba': '1'}
```

T1 之后重新导出的变体会再补上 `ode_solver` / `t_schedule` / `sway_coef` / `duration_rounding` / `num_nfe`，例如 `ep950_sway_p10_s4`：

```text
{'num_ode_steps': '4', 'ode_solver': 'euler', 't_schedule': 'sway', 'sway_coef': '1.0',
 'duration_rounding': 'ceil', 'num_nfe': '4', 'pad_id': '1', 'voice': 'zh en-us'}
```

这些字段是给上层调度器用的（`sherpa-onnx` 只读 `voice` / `language` / `sample_rate` / `pad_id`，其余供实验追踪）。

三个易踩的坑：

1. **`--sherpa true` 是生产默认**：`sherpa-onnx` 对 `voice="zh en-us"` 强制 `add_blank=0`，所以图内必须自己把 `[t0, t1, ...]` 展开成 `[pad, t0, pad, t1, ..., pad]`；用 `--sherpa false` 导出的图在端侧会 sequence 不匹配。
2. **不要用 `torch.diff(prepend=...)`**：legacy Opset 14 不支持，用 `cum_w - F.pad(...)` 的切片差分替代。
3. **`--dummy-tokens 1000` 触发热缓存**：RoPE 的 `_build_cache` 在导出时预热，长句推理才不会越界重建。

导出后必须做**端到端冒烟**（不要只看 export 日志）：

```bash
python3 matcha/onnx_pretrained.py \
  --acoustic-model .../onnx_ep950/model-steps-4.onnx \
  --vocoder ./pretrained/vocos-16khz-univ.onnx \
  --tokens .../tokens.txt --spk-id 0 --noise-scale 0.667 \
  --input-text "你好,Hello world!" --output-wav /tmp/smoke.wav
```

---

## 六、非自回归 TTS 的典型缺陷与真实调优

### 6.1 缺陷一：单字/短句发音怪异（Single-Token OOD）

**现象**：输入"好""是"这类单字，或"导航"这类超短词时，音色漂、咬字糊、时长怪异。

**根因分两层**：

* **数据层**：训练语料 99% 以上是完整长句，`domain=short` 只有 **90 条（0.7%）**；模型几乎没见过"两侧全是静音"的极短序列。
* **模型层**：$L=3$ 的极短序列进 Transformer，自注意力退化为单点 Softmax，RoPE 在边界处外推，输出落进分布外区域。

**工程上可以做什么**（按性价比排序）：

1. **短句过采样**：`build_filelists.py` 的 `--short-repeat-min/--short-repeat-max`（默认 3–5×，只在 train）——当前基线的 filelist 是 1:1，**这一项还没用上**，是 T2 的低成本改进点。
2. **子片段挖掘**：从长 Cut 的时间戳裁出独立短句，按 5–10% 混入训练集（需要 MFA/强制对齐，属于 T4 范畴）。
3. **边界 token**：显式 `<bos>/<eos>`（会改词表，代价最大，当前不做）。

> [!note] 换成自回归模型（CosyVoice / ChatTTS）能解决吗？
> 能，但代价是**推理延时增加 10–50 倍**（自回归逐 token 串行）、可能引入**重复发音/幻觉**，并且丢掉 `length_scale` 这种显式语速控制。对"CPU 上 RTF 0.03"的端侧目标来说，这不是一个选项。

### 6.2 缺陷二：特定短语"吞字"（Duration Collapse）

以"当前不是导航"丢"导"为例（`dang1 qian2 bu4 shi4 dao3 hang2`）。根因不是单一 bug，而是**四个环节叠加**：

1. **序列膨胀**：Scheme B 下一个双字词插 blank 后有 13 个槽位，其中 9 个不发声（`_` 与 `t1..t5`）；
2. **MAS 禁止跳 token**：`core.pyx` 的 DP 只允许"停留"或"前进一个 token"，所以目标帧数 $w_i^* \ge 1$ 恒成立；
3. **推理 `ceil` 硬下界**：$\lceil 0.01 \rceil = 1$ 帧 = 16 ms，惩罚再狠也压不到 0；
4. **惩罚与 MSE 拔河**：`blank_penalty` 把 $w$ 压向 0，MSE 又把 $\log w$ 拉回 $\ge 0$，在 0.7–0.8 帧处形成永久拉锯，Duration Predictor 反而学不稳。

于是"导"这类字容易被相邻槽位吃掉帧数：预测帧数逼近 0 → `ceil` 后只剩 1 帧 → 听起来像被吞掉。语言组合（`shi4` 卷舌擦音 + `d` 舌尖塞音）只是触发点，不是根因。

**T1 的实测反证**：在未重训模型上直接把 `ceil` 换成 `cumsum`，整句帧数 `dur_ratio` 从 0.983 跌到 **0.716**（短 27%），CER 从 0.0379 升到 **0.0526**。说明"只改取整不改训练目标"会让吞字更严重——取整方式必须和训练目标一起换。

### 6.3 为什么"全局 clamp / 插标点"是坏工程

* **全局硬下界**（`w_min = 3` 帧 ≈ 48 ms）：汉语里的清辅音、爆破音（`p/t/k/s/ch`）和轻声本来就是 1–2 帧的物理事实，全局拉长会让所有短音素变得机械、拖沓。
* **插入标点/空格**：强行注入静音 gap，破坏自然连读（co-articulation），句尾节奏也会变形。

正确做法是**只对"词内 blank"做惩罚**（保留词边界停顿），并把"是否允许 0 帧"交给训练目标去决定（`log1p` + FA），而不是在推理端拍一个常数。

### 6.4 已上线：词内 blank 惩罚

`matcha/models/matcha_tts.py` 的核心实现只有几行：

```python
logw_ = torch.log(1e-8 + torch.sum(attn.unsqueeze(1), -1)) * x_mask
dur_loss = duration_loss(logw, logw_, x_lengths)

if blank_mask is not None and self.blank_penalty > 0:
    w = torch.exp(logw) * x_mask
    denom = blank_mask.sum().clamp_min(1.0)
    dur_loss = dur_loss + self.blank_penalty * (w * blank_mask).sum() / denom
```

配置是 `--blank-penalty 0.3 --blank-warmup 30`。效果与代价都很明确：

* 收益：词内 blank 从 2–4 帧压到 1 帧，卡顿/拖音明显减少，这是 `20261124` 基线自然度的主要来源之一。
* 代价：验证指标被污染（4.5 节）、与 MAS 目标拔河（6.2 节），且**无法突破 1 帧下界**——所以它只是"止血"，不是"根治"。

### 6.5 路线图：从止血到根治（T1–T5）

`TODO.md` 的迭代清单（状态为 2026-12-01）：

| 项 | 内容 | 状态 | 实测证据 / 预期 |
| :--- | :--- | :--- | :--- |
| **T1** | 零重训采样网格与求解器 A/B（`linear/cosine/sway`、`midpoint/heun`、`cumsum`） | 客观完成，待 20 句盲听 | 15 组变体；`heun` SNR −5.2 dB；`cumsum` `dur_ratio 0.716` |
| **T2** | 训练基建加固重训（`AdamW + Cosine LR + EMA`、验证指标去污染） | 未开始 | 目标：`valid_prior` 不再 U 型、`blank_nonzero_rate` 可观测 |
| **T3** | Vocos-16k 域适配微调（学 matcha 的 Mel 分布，零端侧延迟） | 未开始 | 目标：齿音/金属感改善、`p10` 底噪不退化 |
| **T4** | 时长建模重构（MFA 强制对齐 + `log1p` + 累积取整，评估取消 `intersperse_blank`） | 未开始 | 已在 T1 中被 `cumsum` 实验反向确认优先级 |
| **T5** | 少步蒸馏（ReFlow）/ 轻量 Flow-DPO（进阶） | 未开始 | 目标：2 步不逊于 4 步；长难句 CER 再降 |

> [!important] 顺序不能乱
> T1 已经证明：**推理侧的"取整/求解器"能拿到的收益是个位数百分比**，真正的天花板在 T2（训练基建）与 T4（对齐目标）。先补基建、再动对齐、最后做蒸馏，才是单变量可解释的路径。

---

## 七、声码器与 mel 空间

### 7.1 核心原理：声码器只在自己的 mel 空间里表现最好

> [!important] 一句话原理
> 声码器不是通用的"mel → 波形"黑盒。mel 空间由 `n_fft / hop_length / win_length / n_mels / f_min / f_max`、mel 尺度（`slaney` vs `htk`）、归一化（`mel_norm`）以及 `center_stft` 共同决定。**声学模型训在哪个 mel 空间，就必须接哪个空间的声码器。**

当前工程的 mel 空间（`--mel-preset vocos16k`）：

| 参数 | 值 | 备注 |
| :--- | :--- | :--- |
| `sample_rate` | 16000 | 1 帧 = `hop 256 / 16000` = **16 ms** |
| `n_mels` / `n_fft` / `win_length` | 80 / 1024 / 1024 | 与 vocos 训练配置一致 |
| `hop_length` | 256 | 16000/256 = 62.5 帧/秒 |
| `f_min` / `f_max` | 0.0 / 8000.0 | 覆盖 16 kHz 的整个 Nyquist 带 |
| `mel_scale` / `mel_norm` | `htk` / `None` | **不是** HiFiGAN 的 `slaney`/`slaney` |
| `center_stft` | `True` | 与 vocos 的 iSTFT 对齐 |
| `mel_clamp_min` | `1e-5` | 防 log(0) |

### 7.2 当前方案：训练直接落在 vocos 的 mel 空间

因为训练特征就是按 vocos 的 mel 空间提取的，`pretrained/vocos-16khz-univ.onnx`（53.9 MB，3 输出 `mag/cos/sin`）可以**直接吃**声学模型 `denormalize` 之后的 `(B, 80, T)`，**不需要 80×80 线性适配器**，也不需要任何均值/方差映射：

```text
mel (B,80,T) --[CMVN denormalize]--> OnnxVocoder(vocos) --> (mag, cos, sin)
            --[vocos_istft: n_fft=1024, hop=256, win=1024, center=True]--> 16 kHz wav
```

`matcha/audio_utils.py::OnnxVocoder` 会按输出个数自动识别：1 输出当 HiFiGAN（带 `Denoiser`），3 输出当 Vocos（跳过 Denoiser）。mel 配置不匹配时 `mel_config.json` + `validate_mel_config_match` 直接 fail-fast，不给"静默退化"的机会。

### 7.3 历史：22.05 kHz 时代的 vocos 为什么"发闷"

在切到 `vocos16k` 之前，工程用的是 22.05 kHz + `hifigan22k` mel 空间，再硬接 vocos。当时的实测根因是**分布失配**，不是代码 bug：

| 模型 | mel 均值 | mel 标准差 | vocos 输出 |
| :--- | ---: | ---: | :--- |
| vocos 配套的原版模型 | ≈ -1.98 | ≈ 3.54 | 干净（rms 0.129） |
| 我们的 22.05k Matcha | ≈ -5.6 | ≈ 2.7 | 发闷/近似静音 |

vocos 内部 `mag ≈ exp(mel)`，对输入电平极其敏感；比它期望的低 3.6 个对数单位 ≈ 幅度小 45 倍，这就是"发闷"的数学根源。当时的补救是做仿射映射：

$$
\text{mel}' = \frac{\text{mel} - \mu}{\sigma}\times \sigma_{\text{author}} + \mu_{\text{author}}
$$

频谱相关（相位不变）能到 **0.900**（raw 0.888，HiFiGAN 22.05→16k 对照 0.501），说明 vocos 确实"听懂"了我们的 mel，问题只在电平。但逐 bin 的滤波器组形状差异无法靠全局线性变换消除，听感仍不如 HiFiGAN。

**最终决策**：不再修映射，而是把训练 mel 直接换成 vocos 的 mel 空间（`--mel-preset vocos16k`），从源头消灭失配。当前 16 kHz 训练的 `fbank_mean[0] ≈ -5.16` 仍在同一量级，但滤波器组已经逐 bin 对齐，所以不需要映射也能出声干净。

### 7.4 生态现状与 RK3588 可行性

* `sherpa-onnx` 的 `vocoder-models` 只有 22050 Hz 的 `hifigan_v1/v2/v3.onnx` 和唯一的 **16 kHz `vocos-16khz-univ.onnx`**；`icefall` 的 `generator_v1/v2/v3` 也全是 22050。
* 生态外真正的 16 kHz HiFiGAN 只有 `speechbrain/tts-hifigan-libritts-16kHz`，但它用自己的 mel（`min_max_energy_norm=True`）训练，接入仍需映射，**不值得为它放弃 vocos**。
* 当前 ONNX Runtime CPU（声学 2 线程）端到端 **RTF 0.0327**：声学 0.0202 + 声码器约 0.012。RK3588 A76 大核预计慢 3–5 倍 → **RTF 0.10–0.16**，合成 1 秒语音约 100–160 ms，仍远低于实时。
* Matcha 本身（4 NFE 的 CFM）才是推理大头；声码器只占约 38%。6 TOPS NPU 若接管卷积/注意力，CPU 只跑声码器，余量更大。

### 7.5 思考题

1. 为什么"波形相关"不适合评估声码器重建质量，而"频谱相关"可以？
2. 如果要把 vocos 换成 24 kHz 版本，需要同步改哪些参数与常量？
3. 在 RK3588 上，为什么说"声码器不是瓶颈"？把 4 步压到 2 步能省多少？

---

## 八、评测体系与实验管理

### 8.1 两个固定测试集

| 测试集 | 规模 | 用途 | 注意 |
| :--- | ---: | :--- | :--- |
| `eval60_10h.norm.txt` | 58 句（非数字） | 跨实验横向对比 | 来自早期 10 h 语料，历史延续 |
| `val60_20h.norm.txt` | 60 句 | **零泄漏保留集**（与训练集 `0/60` 重叠） | 判断"是否真的变好" |

两个集都必须跑。只看 `eval60` 容易被单集噪声误导（T1 的 `sway(+1)` 就是典型：eval60 全场最低、val60 反而变差）。

### 8.2 指标与工具链

| 指标 | 定义 | 工具 |
| :--- | :--- | :--- |
| CER / WER | Whisper-small int8 转写后与参考答案的编辑距离（中文按字、英文按词，`zhconv` 简繁归一） | `eval/score_eval60.py` / `score_val60.py` |
| F0 / IQR | 基频中位数与四分位距（半音），衡量音色与语调起伏 | `web/acoustics.py`（T1 脚本批量调用） |
| p10 / SNR / hf | 静音段底噪分位数、语音段信噪比、高频能量占比（齿音/毛刺代理） | 同上 |
| MCD / 停顿 | DTW 对齐的 MFCC 倒谱距离、停顿时长与频次 | `eval/tools/mcd_eval.py`、`silence_stats.py` |
| 逐 token 时长 | 预测时长与 MAS/参考时长对比 | `eval/tools/probe_durations.py` |
| RTF | `rtf_am` / `rtf_vocoder` / `rtf_total`（ONNX Runtime CPU） | `eval/run_eval_onnx.py` |
| dur_ratio | 合成时长 / 参考时长（需 `--durations-json`） | 同上 |

批量合成 + 评测：

```bash
# 1) 合成（ONNX 声学 + vocos）
python3 eval/run_eval_onnx.py \
  --acoustic-model .../onnx_ep950/model-steps-4.onnx \
  --vocoder ./pretrained/vocos-16khz-univ.onnx \
  --tokens /home/jasper/zhangxl67/matcha_lexicon/tokens.txt \
  --filelist eval/val60_20h.norm.txt \
  --spk2id /home/jasper/zhangxl67/matcha_zh_en_2spk_20h_16k_20261124/data/filelists/spk2id.json \
  --out-dir /tmp/val60_ep950_s4

# 2) 打分（依赖 zhconv / faster_whisper，必须用 index-tts 的 venv）
/home/jasper/zhangxl67/index-tts/.venv/bin/python3 eval/score_val60.py --dirs /tmp/val60_ep950_s4
```

> [!warning] 评测环境别用错
> `score_*.py` 依赖 `zhconv` + `faster_whisper`，`icefall/venv` 里没有。统一用 `/home/jasper/zhangxl67/index-tts/.venv/bin/python3`，ASR 模型是 `/home/jasper/models/whisper-small`（int8, CPU, 8 线程）。

### 8.3 基线成绩（2026-11-25 报告）

| 候选 | 步数 | `eval60_10h` | `val60_20h` | RTF | 定位 |
| :--- | ---: | ---: | ---: | ---: | :--- |
| `ep950` | 4 | **0.0353** | **0.0298** | 0.0327 | 综合推荐 |
| `ep1000` | 3 | 0.0405 | **0.0225** | **0.0284** | 极速候选 |

`ep950` 的分项：`f-zh=0.0467`、`f-en=0.0158`、`m-zh=0.0376`、`m-en=0.0352`；女声 `F0=222.8 Hz / IQR=5.01 st / p10=-77.2 dB / SNR=65.4 dB`，男声 `121.7 Hz / 6.05 st / -49.6 dB / 39.0 dB`。

### 8.4 T1 A/B 的结论（已回填 `TODO.md`）

* 明确放弃：`heun` / `midpoint`（2 步 4 NFE）、负偏置 `sway(-)`、无重训直接切 `cumsum`。
* 暂保留默认 `linear`；`--solver / --t-schedule / --sway-coef / --duration-rounding` 基础设施保留，等 T2/T4 重训后再启用。
* 待办：对 `ep950_cosine_s4`、`ep950_sway_p10_s4`、`ep1000_cosine_s3` 做 20 句 ABX 盲听（Web 控制台可直接做）。

### 8.5 Web 控制台与实验管理

```bash
# jasper 上
cd /home/jasper/zhangxl67/matcha_daystar && ./web/run_dashboard.sh   # 127.0.0.1:8765
# 本地
ssh -N -L 8765:127.0.0.1:8765 jasper
```

能力：从实验目录自动抽取超参、Run Diff、TensorBoard 曲线对比、`run_meta.json` 备注持久化、同句 Mel/F0/能量图谱对比、Bad Case 错字高亮、ABX 盲听投票并一键生成 `TODO.md` 复盘 Markdown。

每个实验目录都建议写 `run_meta.json`（`title/purpose/notes/conclusion/updated_at`），这是"实验可追溯"的最低成本手段。

### 8.6 复盘纪律（比任何 trick 都重要）

1. **单变量**：一次只改一个维度，产物写独立目录（如 `matcha_20h_20261124_t2_ema/`），**严禁覆盖基线** `exp_vocos16k_schemeb/`。
2. **同口径**：同一 `vocos-16khz-univ.onnx`、同一 `noise_scale`、同一测试集、同一打分脚本。
3. **双集 + 盲听**：`eval60` 与 `val60` 同时看；客观指标通过后必须盲听（齿音、尾部收音、停顿）。
4. **回填**：把真实指标与"保留/回退"决策写回 `TODO.md` 复盘表，再决定下一步。

---

## 九、实践环节

### 实验 1：手写一个 MAS Viterbi（10 行核心 DP）

真实实现是 `matcha/monotonic_align/core.pyx`（Cython，cumsum 形式的二维 DP），但算法本体可以 10 行写完：

```python
import numpy as np

NEG = -1e18

def mas(logp):
    """logp: (S, T) 每个音素对每帧的对数似然；返回 (S, T) 硬对齐矩阵。"""
    S, T = logp.shape
    q = np.full((S, T), NEG)
    q[0, 0] = logp[0, 0]
    for t in range(1, T):
        for s in range(S):
            stay = q[s, t - 1]                        # 停留在当前音素
            adv = q[s - 1, t - 1] if s > 0 else NEG   # 从上一个音素前进
            q[s, t] = logp[s, t] + max(stay, adv)
    path = np.zeros((S, T), dtype=int)
    s, t = S - 1, T - 1
    path[s, t] = 1
    while t > 0:
        if s > 0 and q[s - 1, t - 1] >= q[s, t - 1]:
            s -= 1
        t -= 1
        path[s, t] = 1
    return path

logp = np.random.default_rng(42).normal(size=(6, 40))   # 6 个 token，40 帧
attn = mas(logp)
dur = attn.sum(axis=1)
print("durations:", dur, "sum:", dur.sum(), "== 40:", dur.sum() == 40)
```

会看到两个必然结果：`dur.sum() == T`，且**每个 `dur_i >= 1`**（连 0 帧都不允许）。把 `S` 换成 13（双字词插 blank 后），就能直观感受 6.2 节说的"9 个槽位白占帧数"。

真实实现还额外用 `attn_mask` 把 DP 限制在单调可行三角带内，并对越界格点置 `-inf`，所以 Cython 版本能在 GPU 送来的 batch 上几毫秒完成。

### 实验 2：量一量自己的词表与 blank 比例

在 `jasper` 上跑（约 30 秒，11,829 句）：

```bash
cd /home/jasper/zhangxl67/matcha_daystar
source /home/jasper/zhangxl67/icefall/venv/bin/activate
export MATCHA_G2P_LEXICON="/home/jasper/zhangxl67/matcha_lexicon/lexicon-zh.txt,/home/jasper/zhangxl67/matcha_lexicon/lexicon-en.txt"
python3 - <<'PY'
import sys; sys.path.insert(0, "matcha")
from text_frontend import text_to_tokens
from word_mask import build_word_internal_mask

path = "/home/jasper/zhangxl67/matcha_zh_en_2spk_20h_16k_20261124/data/filelists/train.norm.txt"
n = raw = inter = ones = fails = 0
for line in open(path, encoding="utf-8"):
    if not line.strip():
        continue
    _, _, text = line.strip().split("|", 2)
    ts = text_to_tokens(text, already_normalized=True)
    m = build_word_internal_mask(text, ts)
    n += 1; raw += len(ts); inter += 2 * len(ts) + 1
    if m is None: fails += 1
    else: ones += sum(m)
print(f"utts={n} raw={raw} interleaved={inter} mask_fail={fails}")
print(f"word-internal blanks={ones} ({ones/inter:.1%} of slots, {ones/(raw+n):.1%} of blanks)")
PY
```

预期输出（与 3.4 节一致）：`utts=11829 ... mask_fail=0`，`word-internal blanks=798456 (36.4% of slots, 72.3% of blanks)`。把这组数字和 `--blank-penalty` 的收益对上，你就知道惩罚项到底在压什么。

### 实验 3：3 步 vs 4 步 ONNX 的真实取舍

```bash
# 同一 epoch 导出两套步数，再分别跑 val60
python3 matcha/export_onnx.py --exp-dir .../exp_vocos16k_schemeb --epoch 950 \
  --tokens .../tokens.txt --cmvn .../cmvn.json \
  --output-dir .../onnx_ep950 --num-steps "3,4" --dummy-tokens 1000 --sherpa true

python3 eval/run_eval_onnx.py --acoustic-model .../onnx_ep950/model-steps-3.onnx ...
python3 eval/run_eval_onnx.py --acoustic-model .../onnx_ep950/model-steps-4.onnx ...
```

预期：3 步 `RTF≈0.0284`、`eval60≈0.0405`；4 步 `RTF≈0.0327`、`eval60≈0.0353`。**3 步省约 13% 推理时间，代价是 `eval60` 退化约 15%（相对）**——这就是"极速候选 vs 综合推荐"的取舍，端侧选哪个取决于你的延迟预算。

---

## 十、关键术语速查

| 术语 | 一句话定义 |
| :--- | :--- |
| **MAS** | 单调对齐搜索——用动态规划在无标注下求文本 token 与 Mel 帧的最大似然单调对应 |
| **OT-CFM** | 最优传输条件流匹配——用直线概率路径连接噪声与 Mel，比扩散少步数、更快 |
| **Scheme B** | 本项目 112-token 词表：声母 / 韵母 / `t1..t5` + 40 个英文 IPA 音素 |
| **Intersperse Blank** | 每个 token 两侧插 `_`（`L_x = 2L+1`），给 MAS 留停顿槽位 |
| **词内 Blank 惩罚** | 只惩罚 jieba 词内部的 blank 预测时长，把词内停顿压向 0，保留词边界停顿 |
| **Duration Collapse** | 时长坍塌——某些音素预测帧数趋近 0，`ceil` 后只剩 1 帧，听感"吞字" |
| **累积取整（cumsum）** | 先前缀和再四舍五入、后差分还原单 token 帧数，允许 0 帧且总时长不漂移 |
| **Single-Token OOD** | 孤立字/短词在长句语料训练后落入分布外导致的音质劣化 |
| **mel 空间** | 由 `n_fft/hop/win/n_mels/fmin/fmax` + 尺度 + 归一化 + `center_stft` 共同定义的声学特征空间 |
| **mel preset** | `--mel-preset vocos16k` 等预设，把上述参数打包成不可拆的一组 |
| **SnakeBeta** | $x + \beta^{-1}\sin^2(\alpha x)$，带周期归纳偏置的可学习激活 |
| **NFE** | Number of Function Evaluations，速度场调用次数；4 步 Euler = 4 NFE |
| **FA** | Forced Alignment，外部强制对齐（T4 用 MFA 训练双语音素对齐器） |
| **RTF** | 实时率，合成 1 秒音频所需推理时间；< 1 即实时 |
| **ReFlow** | 轨迹拉直蒸馏，把多步 ODE 压到 1–2 步（T5） |

---

## 十一、下一步

本课把"从数据到上线"的闭环走了一遍。当前最值得投的三件事，按顺序是：

1. **T2（训练基建）**：`AdamW + Cosine LR + EMA`、验证指标去污染、短句重复倍率复核——这是所有后续实验的地基，一次重训约 7 小时。
2. **T4（对齐重构）**：MFA 强制对齐 + `log1p` + 累积取整，顺带评估取消 `intersperse_blank`（序列长度直接减半）。T1 的 `cumsum` 实验已经证明方向正确、但必须配套重训。
3. **T3（声码器域适配）**：用当前最优 Matcha 的预测 Mel 微调 vocos，零端侧延迟地提升通透度。

### 推荐阅读

1. **Mehta et al. (2024)** — *Matcha-TTS: A Fast TTS Architecture with Conditional Flow Matching*（架构与 OT-CFM 出处）
2. **Kim et al. (2020)** — *Glow-TTS: A Generative Flow for Text-to-Speech via Monotonic Alignment Search*（MAS 算法出处）
3. **Lipman et al. (2023)** — *Flow Matching for Generative Modeling*（CFM 的数学基础）
4. **Siuzdak (2023)** — *Vocos: Closing the gap between time-domain and Fourier-based neural vocoders*（当前声码器）
5. **`sherpa-onnx` 文档** — Matcha-TTS 模型输入签名与 `voice="zh en-us"` 约定（见 `docs/DEPLOY_SHERPA_ONNX.md`）

### 仓库内延伸阅读

* `docs/ARCHITECTURE.md`（博客版：[《matcha_daystar 模型架构介绍》](./matcha_daystar模型架构介绍.md)）：backbone 逐层解剖、参数量统计、导出封装。
* `docs/TOKEN_SCHEME_B.md`：Scheme B 的设计动机、早期 6h/10h 消融、与 sherpa v2.0.1 的对齐细节。
* `docs/matcha_tts_optimization_analysis.md`：`valid_dur_loss` 劣化根因、FA 落地路径、OTA 多音色/LoRA 与情感/延长音探索。
* `docs/DEPLOY_SHERPA_ONNX.md`：`sherpa-onnx` C++ 侧输入顺序、图内插 blank、`unknown token` 排障。
* `TODO.md`：T1–T5 的目标、验收口径与复盘表（本课的"下一步"就是从这里来的）。
