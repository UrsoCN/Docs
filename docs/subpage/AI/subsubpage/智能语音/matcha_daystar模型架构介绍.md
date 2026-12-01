# Matcha-TTS Daystar 模型 Backbone 架构说明

本文档详细解析当前工程（`20261124` 生产基线：`vocos16k` + Scheme B `112` tokens + 中英双语双音色 `n_spks=2`）中 **Matcha-TTS** 声学模型的 Backbone 网络结构、张量维度流、参数分布、训练目标以及 ONNX 导出与声码器接口。

---

## 1. 概览与核心规格

本工程的声学模型实现于 [`matcha/models/matcha_tts.py`](../matcha/models/matcha_tts.py) 中的 `MatchaTTS`，属于**非自回归（Non-Autoregressive）**文本转梅尔频谱架构，由三部分组成：

1. **条件文本编码器（`TextEncoder`）**：基于 `ConvReluNorm` PreNet + 6 层 **Partial RoPE** Transformer + `DurationPredictor`，同时输出帧级对齐前的音素高斯先验均值 $\mu_x$ 与对数预测时长 $\log w$。
2. **单调对齐与长度规整（MAS / Duration Alignment）**：训练期利用 Cython 优化的 Monotonic Alignment Search（`monotonic_align.maximum_path`）寻找 $\mu_x$ 与真实 Mel 之间的最优单调硬对齐；推理期根据预测时长（`ceil` 或 `cumsum`）扩展得到帧级先验 $\mu_y$。
3. **最优传输条件流匹配解码器（`CFM` + 1D U-Net/Transformer）**：在 $\mu_y$ 与说话人向量 $s$ 的条件下，使用 1D U-Net + `BasicTransformerBlock`（`SnakeBeta` 激活）估计速度场 $v_\theta(x_t, t \mid \mu_y, s)$，通过少数步（常用 `3–4` 步）显式 ODE 求解器将标准高斯噪声映射为归一化 Log-Mel 频谱。

### 1.1 生产基线配置规格（`matcha/train.py` + `scripts/train_20h_vocos16k.sh`）

| 维度 | 配置项 | 生产基线取值 | 说明 |
| :--- | :--- | :--- | :--- |
| **词表与序列** | `n_vocab` / `pad_id` | `112` / `0` | Scheme B 音素词表；训练与 Sherpa ONNX 图内自动穿插 blank（$L_x = 2 L_{\text{raw}} + 1$） |
| **说话人条件** | `n_spks` / `spk_emb_dim` | `2` / `64` | `female=0`（`女声音色1`）、`male=1`（`1119`），共享 `Embedding(2, 64)` |
| **声学特征** | `--mel-preset vocos16k` | `80` 维 Log-Mel | `16 kHz`, `n_fft=1024`, `hop_length=256`（16 ms/帧）, `win_length=1024`, `f_min=0`, `f_max=8000`, `htk` mel, `mel_norm=None`, `center_stft=True`, `mel_clamp_min=1e-5` |
| **特征归一化** | CMVN Buffers | `mel_mean`, `mel_std` | 按 80 维 Mel bin 统计并注册为模型 buffer；训练输入归一化，推理输出 `denormalize` |
| **TextEncoder** | 通道 / 层数 / 头数 | `192 → 256`, `6` 层, `2` 头 | PreNet 输出 `192` 维拼接 `64` 维说话人嵌入后为 `256` 维；`filter_channels=768`, `head_dim=128`（前 `64` 维应用 RoPE） |
| **CFM Decoder** | U-Net 通道与深度 | `channels=(256, 256)` | 输入拼接 `[x_t(80), mu_y(80), spks(64)] = 224` 维；2 个 Down stage + 2 个 Mid block + 2 个 Up stage；`SnakeBeta` 激活 |
| **流匹配超参** | `sigma_min` / ODE | `1e-4` / `euler` | 训练采用线性 OT 轨迹与 `t ~ U(0, 1)`；推理支持 `euler`、`midpoint`、`heun` 及 `linear`、`cosine`、`sway` 时间网格 |
| **推理后接声码器** | `OnnxVocoder` | `vocos-16khz-univ.onnx` | 直接输入 `denormalize` 后的 `(B, 80, T)` Mel，输出 `(mag, cos, sin)` 经 `vocos_istft` 重建 `16 kHz` 波形 |

### 1.2 模型精确参数量统计（`n_vocab=112, n_spks=2, spk_emb_dim=64, n_feats=80`）

以下数据在 `jasper` 实际实例化 `MatchaTTS` 后统计得出，总参数量为 **20,838,049（约 20.84 M）**：

| 组件 | 子模块 | 参数量 | 占比 | 核心结构说明 |
| :--- | :--- | ---: | ---: | :--- |
| **Speaker** | `spk_emb` | `128` | `<0.01%` | `Embedding(2, 64)` |
| **TextEncoder** | `emb` | `21,504` | `0.10%` | `Embedding(112, 192)` |
| | `prenet` (`ConvReluNorm`) | `591,744` | `2.84%` | 3 层 `Conv1d(192, k=5)` + `LayerNorm` + 残差 `Conv1d(192, k=1)` |
| | `encoder` (`Encoder`) | `8,669,184` | `41.60%` | 6 层 RoPE `MultiHeadAttention(256, heads=2)` + `FFN(256→768→256, k=3)` |
| | `proj_m` | `20,560` | `0.10%` | `Conv1d(256, 80, k=1)` |
| | `proj_w` (`DurationPredictor`) | `395,009` | `1.90%` | 2 层 `Conv1d(256, k=3)` + `LayerNorm` + `Conv1d(256, 1, k=1)` |
| | **TextEncoder 小计** | **`9,698,001`** | **`46.54%`** | |
| **CFM Decoder** | `time_mlp` | `1,280,000` | `6.14%` | `Linear(224→1024)` + `SiLU` + `Linear(1024→1024)` |
| | `down_blocks` (×2 stages) | `3,126,784` | `15.01%` | Stage 0: `1,547,008`；Stage 1: `1,579,776` |
| | `mid_blocks` (×2 blocks) | `2,765,824` | `13.27%` | 每块 `1,382,912`（`ResnetBlock1D` + `BasicTransformerBlock`） |
| | `up_blocks` (×2 stages) | `3,749,376` | `17.99%` | Stage 0: `1,907,456`；Stage 1: `1,841,920` |
| | `final_block + final_proj` | `217,936` | `1.05%` | `Block1D(256→256)` + `Conv1d(256→80, k=1)` |
| | **CFM Decoder 小计** | **`11,139,920`** | **`53.46%`** | |
| **总计** | **`MatchaTTS`** | **`20,838,049`** | **`100.00%`** | |

---

## 2. 整体架构与数据流图

下图展示了 `MatchaTTS` 在**推理前向（实线）**与**训练损失路径（虚线）**的完整端到端张量流：

```mermaid
flowchart TD
    IN_X["输入 Tokens x: int64 (B, L_raw)"] --> BLANK["Sherpa ONNX 图内插 blank: (B, L_x), L_x = 2*L_raw + 1"]
    IN_SID["说话人 sid: int64 (B,)"] --> SPK_EMB["spk_emb Embedding(2, 64) -> spks (B, 64)"]

    BLANK --> ENC["TextEncoder (9.70M)"]
    SPK_EMB --> ENC
    ENC --> MU_X["先验均值 mu_x: (B, 80, L_x)"]
    ENC --> LOGW["对数时长 logw: (B, 1, L_x)"]

    LOGW --> ROUND["推理时长取整 ceil 或 cumsum + * length_scale"]
    ROUND --> FIXLEN["fix_len_compatibility -> 4 帧对齐 T_pad"]
    ROUND --> GENPATH["generate_path -> 单调对齐矩阵 attn (B, L_x, T_pad)"]
    FIXLEN --> GENPATH

    MU_X --> MATMUL_INF["矩阵对齐 mu_y = mu_x @ attn: (B, 80, T_pad)"]
    GENPATH --> MATMUL_INF

    NOISE["标准高斯噪声 z ~ N(0, I) * noise_scale: (B, 80, T_pad)"] --> ODE["CFM ODE 求解器 (Euler / Midpoint / Heun, linear / cosine / sway)"]
    MATMUL_INF --> ODE
    SPK_EMB --> ODE

    ODE --> UNET["速度场估计器 Decoder 1D U-Net (11.14M)"]
    UNET --> ODE

    ODE --> SLICE["截断至真实长度 y_max_length: (B, 80, T_mel)"]
    SLICE --> DENORM["CMVN denormalize: mel * mel_std + mel_mean"]
    DENORM --> VOCOS["Vocos-16k ONNX -> (mag, cos, sin) + iSTFT -> 16 kHz WAV"]

    MU_X -.->|"训练: 高斯对数似然 + MAS"| MAS["monotonic_align.maximum_path -> attn (B, L_x, T_y)"]
    GT_Y["训练: CMVN 归一化真值 Mel y (B, 80, T_y)"] -.-> MAS
    MAS -.-> DUR_LOSS["L_dur: MSE(logw, logw_MAS) + blank_penalty"]
    LOGW -.-> DUR_LOSS
    MAS -.-> MATMUL_TR["对齐切片 mu_y (可选 out_size 裁剪)"]
    MU_X -.-> MATMUL_TR
    MATMUL_TR -.-> PRIOR_LOSS["L_prior: 单位方差高斯 NLL(y, mu_y)"]
    GT_Y -.-> PRIOR_LOSS
    MATMUL_TR -.-> CFM_LOSS["L_diff: OT-CFM 速度场 MSE Loss"]
    GT_Y -.-> CFM_LOSS
    UNET -.-> CFM_LOSS
```

---

## 3. 模块一：`TextEncoder`（文本编码与时长预测）

代码位置：[`matcha/models/components/text_encoder.py`](../matcha/models/components/text_encoder.py)

`TextEncoder` 沿用 Glow-TTS / Matcha-TTS 的卷积-注意力混合结构，负责把离散音素序列映射为声学先验序列 $\mu_x$，并在**阻断梯度**的独立分支上预测每个音素的对数持续时间 $\log w$。

### 3.1 `TextEncoder` 内部结构图

```mermaid
flowchart TD
    X_IN["x: (B, L_x), x_mask: (B, 1, L_x)"] --> EMB["Embedding(112, 192) * sqrt(192) + Transpose -> (B, 192, L_x)"]
    EMB --> PRENET_IN["ConvReluNorm PreNet 输入 x_org"]

    subgraph PRENET["ConvReluNorm PreNet (3 层)"]
        P1["3x: Conv1d(192->192, k=5, pad=2) -> Channel LayerNorm -> ReLU -> Dropout(0.5)"]
        P2["零初始化投影 Conv1d(192->192, k=1)"]
        P1 --> P2
    end

    PRENET_IN --> P1
    PRENET_IN --> P_RES["残差相加 (x_org + proj) * x_mask: (B, 192, L_x)"]
    P2 --> P_RES

    SPK_IN["spks: (B, 64) 沿时间轴 repeat -> (B, 64, L_x)"] --> CAT_SPK["通道拼接 Concat -> (B, 256, L_x)"]
    P_RES --> CAT_SPK

    CAT_SPK --> TRF_IN["6 层 RoPE Transformer Encoder (Post-LN)"]

    subgraph ENC_LAYER["单层 Encoder Block (hidden=256, heads=2, head_dim=128)"]
        MHA["MultiHeadAttention: Conv1d Q/K/V -> Partial RoPE (d=64/128) -> Softmax Attn -> Conv1d Out"]
        LN1["Dropout(0.1) + 残差 + Channel LayerNorm(256)"]
        FFN["FFN: Conv1d(256->768, k=3) -> ReLU -> Dropout(0.1) -> Conv1d(768->256, k=3)"]
        LN2["Dropout(0.1) + 残差 + Channel LayerNorm(256)"]
        MHA --> LN1 --> FFN --> LN2
    end

    TRF_IN --> MHA
    LN2 --> ENC_OUT["编码特征 x_enc * x_mask: (B, 256, L_x)"]

    ENC_OUT --> PROJ_M["proj_m: Conv1d(256->80, k=1) * x_mask"]
    PROJ_M --> OUT_MU["mu_x: (B, 80, L_x)"]

    ENC_OUT --> DETACH["torch.detach(x_enc) 阻断梯度"]
    subgraph DP["DurationPredictor (proj_w)"]
        DP1["Conv1d(256->256, k=3) -> ReLU -> LayerNorm(256) -> Dropout(0.1)"]
        DP2["Conv1d(256->256, k=3) -> ReLU -> LayerNorm(256) -> Dropout(0.1)"]
        DP3["Conv1d(256->1, k=1) * x_mask"]
        DP1 --> DP2 --> DP3
    end
    DETACH --> DP1
    DP3 --> OUT_LOGW["logw: (B, 1, L_x)"]
```

### 3.2 关键设计细节

1. **缩放嵌入与通道式归一化（Channel-wise `LayerNorm`）**：
   - `emb` 输出乘以 $\sqrt{192}$ 后转置为 `(B, C, L_x)`，后续 `TextEncoder` 内部全线使用 Conv1d 友好的 `(B, C, T)` 布局。
   - 自定义 `LayerNorm` 在通道维 `dim=1` 上计算均值与方差，避免频繁转置。
2. **PreNet（`ConvReluNorm`）**：
   - 由 3 层 `Conv1d(192, 192, k=5, pad=2)` 组成（局部感受野覆盖前后各 2 个 token），最后 `proj`（`1×1 Conv1d`）权重与偏置均**全零初始化**，使训练初期退化为恒等映射，稳步引入局部声学上下文。
3. **说话人注入时机**：
   - 仅当 `n_spks > 1` 时，将 `spks (B, 64)` 复制广播到时间步并与 PreNet 输出拼接，使通道从 `192` 扩至 `256` 再送入 6 层 Transformer Encoder；因此 Encoder、先验头 `proj_m` 与时长头 `proj_w` 均能感知说话人语速和韵律习惯。
4. **Partial RoPE（部分旋转位置编码）与 Post-LN**：
   - `MultiHeadAttention` 共 `2` 个头，每头维度 `k_channels = 256 / 2 = 128`。
   - `RotaryPositionalEmbeddings(self.k_channels * 0.5)` 仅对每个头前 `64` 维特征施加 RoPE（`base = 10_000`），后 `64` 维直接透传（`x_pass`），兼顾相对位置泛化与部分绝对特征保留。
   - 本仓库生产配置未启用 `proximal_bias`（默认 `False`），Encoder Block 采用 **Post-LN**（`LayerNorm(x + Dropout(y))`）与 1D 卷积 `FFN`（`kernel_size=3`，扩张倍率 `768 / 256 = 3`）。
5. **梯度隔离的 `DurationPredictor`**：
   - `x_dp = torch.detach(x)` 阻止时长预测 MSE / `blank_penalty` 梯度回传至文本编码器主干，确保 Encoder 专注优化声学先验表征 `mu_x`，防止时长损失拉偏音色或发音特征。

---

## 4. 模块二：对齐机制、时长取整与长度规整

代码位置：[`matcha/models/matcha_tts.py`](../matcha/models/matcha_tts.py)、[`matcha/model.py`](../matcha/model.py)、[`matcha/monotonic_align/`](../matcha/monotonic_align/)

### 4.1 训练期对齐（MAS / 预计算时长）

- **默认路径（无外部对齐，`use_precomputed_durations=False`）**：
  - 在 `torch.no_grad()` 下计算每个音素先验均值 $\mu_x[:, i]$ 对真实归一化 Mel 帧 $y[:, j]$ 的单位方差高斯对数似然：
    $$\log p_{i, j} = -\frac{1}{2} \left( \|y_j - \mu_{x, i}\|_2^2 + D \ln(2\pi) \right), \quad D = 80$$
  - 调用 Cython 动态规划 `monotonic_align.maximum_path(log_prior, attn_mask)` 求取满足单调性与全覆盖约束的二值硬对齐矩阵 `attn` $\in \{0, 1\}^{B \times L_x \times T_y}$。
  - 从 `attn` 沿帧维求和获得目标对数时长 $\log w^* = \ln(10^{-8} + \sum_j \text{attn}_{i, j})$。
- **可选预计算路径（`use_precomputed_durations=True`）**：跳过 MAS，直接根据外部提供的离散时长张量调用 `generate_path` 生成 `attn`。
- **可选片段裁剪（`out_size`）**：`MatchaTTS.forward` 支持按 `out_size` 随机裁剪 Mel 与 `attn` 片段以节省显存；当前 `20h vocos16k` 生产配置 `out_size=None`，直接进行**整句训练**。

### 4.2 推理期时长取整与 U-Net 长度补齐

1. **两种推理时长取整策略（`duration_rounding`）**：
   - **`ceil`（生产基线默认）**：
     $$w_{\text{ceil}} = \lceil \exp(\log w) \odot x_{\text{mask}} \rceil \cdot \text{length\_scale}$$
     优点是简单直接；局限在于任何正数即使很小也会被向上取整到至少 `1` 帧（16 ms）。
   - **`cumsum`（可选累积取整，ONNX Opset 14 兼容）**：
     先对连续时长 $w = \exp(\log w) \odot x_{\text{mask}} \cdot \text{length\_scale}$ 做前缀和并四舍五入：$\text{cum}_i = \text{round}(\sum_{k \le i} w_k)$，再用纯切片差分 `cum_w - F.pad(cum_w, (1, 0))[:, :-1]` 还原单 token 帧数（刻意避开 legacy ONNX Opset 14 不支持的 `torch.diff`）。该方式可把短于 `0.5` 帧的词内 blank/辅音吸收至 `0` 帧而保持全局总时长稳定。
2. **U-Net 兼容性补齐（`fix_len_compatibility`）**：
   - `y_lengths` 由单句帧数求和后至少截断为 `1`，再通过 `fix_len_compatibility(y_max_length, num_downsamplings_in_unet=2)` 向上补齐至 `4` 的倍数（`T_pad`）。
   - 说明：当前生产配置 `channels=(256, 256)` 在下采样链上仅执行 `1` 次 2× 步长卷积（`T → T/2`），补齐为 `4` 的倍数仍能严格保证所有下采样/上采样与跳连长度对齐，最后再通过 `[:, :, :y_max_length]` 裁去尾部 padding 帧。

---

## 5. 模块三：OT-CFM 概率流与 1D U-Net/Transformer 速度场估计器

代码位置：[`matcha/models/components/flow_matching.py`](../matcha/models/components/flow_matching.py)、[`matcha/models/components/decoder.py`](../matcha/models/components/decoder.py)、[`matcha/models/components/transformer.py`](../matcha/models/components/transformer.py)

### 5.1 Optimal Transport Conditional Flow Matching（OT-CFM）

Matcha-TTS 采用直线型最优传输概率路径连接先验噪声与目标 Mel 分布（$\sigma_{\min} = 10^{-4}$）：

- **训练前向插值与目标速度场**（`BASECFM.compute_loss`）：
  1. 采样时间步 $t \sim \mathcal{U}(0, 1)$ 与标准高斯噪声 $z \sim \mathcal{N}(0, I)$（注：噪声以 $0$ 为中心，先验 $\mu_y$ 不作为初始噪声均值，而是作为特征通道拼接进网络）。
  2. 线性插值中间状态与解析条件速度场：
     $$\psi_t(z) = \left(1 - (1 - \sigma_{\min}) t\right) z + t x_1$$
     $$u_t(x_1 \mid z) = x_1 - (1 - \sigma_{\min}) z$$
  3. 速度场损失为带掩码的均方误差：
     $$\mathcal{L}_{\text{diff}} = \frac{\sum \left\| v_\theta(\psi_t(z), t \mid \mu_y, s) - u_t \right\|_2^2 \odot \text{mask}}{D \cdot \sum \text{mask}}, \quad D = 80$$

- **推理 ODE 采样网格与求解器**：
  - 初始状态：$x_0 = z \cdot \tau$，其中 $z \sim \mathcal{N}(0, I)$，$\tau$ 为 `temperature` / `noise_scale`（推荐 `0.667`）。
  - **时间网格 `build_t_span`**：完全使用 Python `math` 浮点数预先构建单调递增序列 $0 = t_0 < t_1 < \dots < t_N = 1$（避免 ONNX tracing 引入 `Cos/ScatterND` 算子）：
    - `linear`：$t_i = u_i = i / N$
    - `cosine`：$t_i = \frac{1}{2}(1 - \cos(\pi u_i))$
    - `sway`（$c \in [-1.0, 1.5]$）：$t_i = u_i + c \left(\cos\left(\frac{\pi}{2} u_i\right) - 1 + u_i\right)$
  - **显式 ODE 求解器**：
    - `euler`（默认，`1` NFE/步）：$x_{k+1} = x_k + \Delta t \cdot v_\theta(x_k, t_k)$
    - `midpoint`（二阶，`2` NFE/步）：$k_1 = v_\theta(x_k, t_k),\ k_2 = v_\theta(x_k + \frac{\Delta t}{2} k_1, t_k + \frac{\Delta t}{2}),\ x_{k+1} = x_k + \Delta t \cdot k_2$
    - `heun`（二阶梯形，`2` NFE/步）：$k_1 = v_\theta(x_k, t_k),\ k_2 = v_\theta(x_k + \Delta t \cdot k_1, t_{k+1}),\ x_{k+1} = x_k + \frac{\Delta t}{2}(k_1 + k_2)$

### 5.2 速度场估计器 `Decoder`（1D U-Net + Transformer）结构图

```mermaid
flowchart TD
    IN_XT["x_t: (B, 80, T)"] --> CAT_IN["通道拼接 Pack(x_t(80), mu_y(80), spks(64)) -> (B, 224, T)"]
    IN_MU["mu_y: (B, 80, T)"] --> CAT_IN
    IN_SPK["spks: (B, 64) repeat -> (B, 64, T)"] --> CAT_IN

    IN_T["时间标量 t: (B,)"] --> SIN_EMB["SinusoidalPosEmb(dim=224, scale=1000)"]
    SIN_EMB --> TIME_MLP["TimestepEmbedding: Linear(224->1024) -> SiLU -> Linear(1024->1024)"]
    TIME_MLP --> T_VEC["时间嵌入向量 t_emb: (B, 1024)"]

    CAT_IN --> D0_RES["Down Stage 0: ResnetBlock1D(224->256) + BasicTransformerBlock(256)"]
    T_VEC --> D0_RES
    D0_RES --> H0["跳连特征 h0: (B, 256, T)"]
    D0_RES --> D0_DOWN["Downsample1D: Conv1d(256->256, k=3, stride=2, pad=1) -> (B, 256, T/2)"]

    D0_DOWN --> D1_RES["Down Stage 1 (is_last): ResnetBlock1D(256->256) + BasicTransformerBlock(256)"]
    T_VEC --> D1_RES
    D1_RES --> H1["跳连特征 h1: (B, 256, T/2)"]
    D1_RES --> D1_CONV["Conv1d(256->256, k=3, stride=1, pad=1) (不下采样)"]

    D1_CONV --> MID1["Mid Block 0: ResnetBlock1D(256->256) + BasicTransformerBlock(256)"]
    T_VEC --> MID1
    MID1 --> MID2["Mid Block 1: ResnetBlock1D(256->256) + BasicTransformerBlock(256)"]
    T_VEC --> MID2

    MID2 --> U0_CAT["拼接跳连 Concat(x, h1) -> (B, 512, T/2)"]
    H1 --> U0_CAT
    U0_CAT --> U0_RES["Up Stage 0: ResnetBlock1D(512->256) + BasicTransformerBlock(256)"]
    T_VEC --> U0_RES
    U0_RES --> U0_UP["Upsample1D: ConvTranspose1d(256->256, k=4, stride=2, pad=1) -> (B, 256, T)"]

    U0_UP --> U1_CAT["拼接跳连 Concat(x, h0) -> (B, 512, T)"]
    H0 --> U1_CAT
    U1_CAT --> U1_RES["Up Stage 1 (is_last): ResnetBlock1D(512->256) + BasicTransformerBlock(256)"]
    T_VEC --> U1_RES
    U1_RES --> U1_CONV["Conv1d(256->256, k=3, stride=1, pad=1) (不上采样)"]

    U1_CONV --> F_BLK["final_block: Block1D(Conv1d 256->256, GroupNorm(8), Mish)"]
    F_BLK --> F_PROJ["final_proj: Conv1d(256->80, k=1) * mask -> 预测速度场 v_theta: (B, 80, T)"]
```

### 5.3 Decoder 核心子块解剖

1. **`ResnetBlock1D`（局部声学卷积 + 时间步调制）**：
   - `Block1D` = `Conv1d(k=3, pad=1) → GroupNorm(groups=8) → Mish`，并在卷积输入输出处严格乘以当前分辨率的 `mask`。
   - 时间嵌入 `t_emb (B, 1024)` 经过 `Mish → Linear(1024, dim_out)` 后广播加到两个 `Block1D` 之间，最后与输入 `x * mask` 的 `1×1 Conv1d` 残差分支相加。
2. **`BasicTransformerBlock`（全局时序上下文 + `SnakeBeta` 前馈网络）**：
   - 采用 **Pre-LN** 结构（先 `LayerNorm(256)` 再进入自注意力与前馈网络），将张量重排为 `(B, T, 256)` 计算。
   - **Self-Attention**：调用 `diffusers.models.attention_processor.Attention`（`num_heads=2, attention_head_dim=64`，内部总维 `128`，无 Cross-Attention）。
   - **FeedForward + `SnakeBeta`**：维度从 `256 → 1024 → 256`（`mult=4`），第一层投影与激活使用 `SnakeBeta(256, 1024)`：
     $$\text{SnakeBeta}(x) = x + \frac{1}{\beta + 10^{-9}} \sin^2(\alpha x)$$
     其中 $\alpha = \exp(\alpha_{\log})$、$\beta = \exp(\beta_{\log})$ 为可学习对数尺度参数，使频谱生成网络自带周期性归纳偏置；线性投影采用 `LoRACompatibleLinear`，为后续 OTA 多音色/风格 LoRA 微调预留接口。
   - **工程实现注记**：`Decoder.forward` 虽向 `BasicTransformerBlock` 传入 `timestep=t`，但在默认 `norm_type="layer_norm"` 时块内并不消费 `timestep`，时间步条件全部通过 `ResnetBlock1D` 注入。此外 `Decoder.get_block` 保留了可选 `"conformer"` 分支，但当前生产主线固定使用 `"transformer"`。

---

## 6. 训练损失函数与工程约束

代码位置：[`matcha/models/matcha_tts.py`](../matcha/models/matcha_tts.py)、[`matcha/train.py`](../matcha/train.py)

训练单步总损失由三部分**等权相加**（`loss = dur_loss + prior_loss + diff_loss`）：

1. **时长损失 $\mathcal{L}_{\text{dur}}$（含词内 Blank 惩罚）**：
   $$\mathcal{L}_{\text{dur}} = \frac{\sum \left(\log w - \log w^*\right)^2}{\sum L_x} + \lambda_{\text{blank}} \cdot \frac{\sum \left(\exp(\log w) \odot x_{\text{mask}} \odot m_{\text{blank}}\right)}{\max\left(1.0,\ \sum m_{\text{blank}}\right)}$$
   - **词内 Blank 惩罚机理**：Scheme B 训练会在每个 token 两侧穿插 blank（`pad_id=0`），若不约束，部分词内 blank 会分走发音帧导致卡顿或拖音。`blank_mask`（$m_{\text{blank}}$）标记位于 `jieba` 分词**词内部**的 blank 位置（保留标点与词边界处 blank 以维持自然停顿），通过 `--blank-penalty 0.3` 与 `--blank-warmup 30`（前 30 个 epoch 从 0 线性升温，避免早期破坏 MAS 对齐稳定性）将其预测时长压向 `0`。
   - **必填环境约束**：中文词内 `blank_mask` 依赖环境变量 `MATCHA_G2P_LEXICON`；缺失时中文分词掩码会静默回退为 `None`。
2. **先验损失 $\mathcal{L}_{\text{prior}}$**：
   $$\mathcal{L}_{\text{prior}} = \frac{1}{D \sum \text{mask}} \sum \left[ \frac{1}{2} \left( (y - \mu_y)^2 + \ln(2\pi) \right) \odot \text{mask} \right]$$
   驱动 `TextEncoder` 直接逼近归一化后的真值 Mel 分布，大幅减轻 CFM 解码器在极少步数（`3–4` 步）下的分布搬运负担。
3. **流匹配损失 $\mathcal{L}_{\text{diff}}$**：如第 5.1 节所示的速度场回归 MSE。

---

## 7. ONNX 导出（Sherpa-ONNX 适配）与声码器接口

代码位置：[`matcha/export_onnx.py`](../matcha/export_onnx.py)、[`matcha/audio_utils.py`](../matcha/audio_utils.py)

### 7.1 三种导出封装与生产推荐（`--sherpa true`）

`matcha/export_onnx.py` 固定导出 **ONNX Opset 14** 动态轴计算图（`batch` 与 `length` 均支持动态维度），提供三种封装类：

| Wrapper 类 | 触发方式 | 输入签名 | 图内插 Blank | 适用场景 |
| :--- | :--- | :--- | :---: | :--- |
| **`SherpaModelWrapper`** | `--sherpa true`（**生产默认**） | `x, x_length, noise_scale, length_scale, sid` | **是**（`x_lengths * 2 + 1`） | 直接对接 `sherpa-onnx` C++ 端侧推理 |
| `ModelWrapper` | `--sherpa false` 且 `n_spks > 1` | `x, x_length, spks, noise_scale, length_scale` | 否 | 离线多说话人 Python/ONNX 验证 |
| `ModelWrapperSingleSpk` | `n_spks == 1` | `x, x_length, noise_scale, length_scale` | 否 | 单说话人历史回退兼容 |

`SherpaModelWrapper` 导出关键点：
- **图内 Blank 穿插**：`sherpa-onnx` 在 `voice="zh en-us"` 模式下强制 `add_blank=0`，因此导出图内部将原始音素序列 `[t0, t1, ...]` 展开为 `[pad, t0, pad, t1, ..., pad]`，避免序列长度减半。
- **静态展开 ODE 循环**：按 `--num-steps`（如 `"3,4,8"`）分别导出独立图，循环步数与采样网格（`--solver`, `--t-schedule`, `--sway-coef`, `--duration-rounding`）固化进图并写入 ONNX metadata。
- **RoPE 缓存预热**：导出时通过 `--dummy-tokens 1000` 触发 `RotaryPositionalEmbeddings._build_cache`，保证实际推理长句无需越界重建缓存。
- **ONNX Metadata**：自动写入 `model_type="matcha-tts"`, `voice="zh en-us"`, `language="chinese English"`, `n_speakers=2`, `sample_rate=16000`, `pad_id=0`, `num_ode_steps`, `ode_solver`, `t_schedule`, `sway_coef`, `duration_rounding`, `num_nfe` 等字段。

### 7.2 下游 `Vocos-16k` 声码器流水线

1. 声学模型输出已反归一化（`denormalize`）的 Log-Mel 频谱 `mel: float32 (B, 80, T_mel)`。
2. `OnnxVocoder`（[`matcha/audio_utils.py`](../matcha/audio_utils.py)）加载 `./pretrained/vocos-16khz-univ.onnx`（3 输出格式自动识别为 Vocos，跳过 HiFiGAN `Denoiser`），输出复数谱分量 `(mag, cos, sin)`。
3. 通过 `vocos_istft(..., n_fft=1024, hop_length=256, win_length=1024, center=True)` 执行 Hann 窗逆短时傅里叶变换并裁剪至 `[-1.0, 1.0]`，得到 `16 kHz` 单声道音频波形。

---

## 8. Backbone 源码文件索引

| 文件路径 | 核心类 / 函数 | 职责说明 |
| :--- | :--- | :--- |
| [`matcha/models/matcha_tts.py`](../matcha/models/matcha_tts.py) | `MatchaTTS` | 顶层组装：说话人嵌入、编码、MAS/预计算对齐、训练三损失、`synthesise` 推理编排 |
| [`matcha/models/components/text_encoder.py`](../matcha/models/components/text_encoder.py) | `TextEncoder`, `ConvReluNorm`, `Encoder`, `MultiHeadAttention`, `RotaryPositionalEmbeddings`, `DurationPredictor` | 音素编码、Partial RoPE 注意力与梯度隔离时长预测 |
| [`matcha/models/components/flow_matching.py`](../matcha/models/components/flow_matching.py) | `BASECFM`, `CFM`, `build_t_span` | OT-CFM 训练插值与损失、`linear`/`cosine`/`sway` 时间网格、`euler`/`midpoint`/`heun` 求解器 |
| [`matcha/models/components/decoder.py`](../matcha/models/components/decoder.py) | `Decoder`, `ResnetBlock1D`, `Block1D`, `SinusoidalPosEmb`, `TimestepEmbedding`, `Downsample1D`, `Upsample1D` | 1D U-Net 速度场估计主干与时间步注入 |
| [`matcha/models/components/transformer.py`](../matcha/models/components/transformer.py) | `BasicTransformerBlock`, `FeedForward`, `SnakeBeta` | Decoder 内置 Self-Attention 与 `SnakeBeta` 周期激活前馈块 |
| [`matcha/model.py`](../matcha/model.py) | `sequence_mask`, `fix_len_compatibility`, `generate_path`, `duration_loss`, `normalize`, `denormalize` | 序列掩码、长度对齐补齐、单调路径生成与 CMVN 反归一化 |
| [`matcha/monotonic_align/__init__.py`](../matcha/monotonic_align/__init__.py) | `maximum_path` (`core.pyx`) | Cython 加速的 Monotonic Alignment Search 动态规划 |
| [`matcha/export_onnx.py`](../matcha/export_onnx.py) | `SherpaModelWrapper`, `ModelWrapper`, `ModelWrapperSingleSpk`, `add_meta_data` | ONNX Opset 14 导出、图内 blank 穿插与 Sherpa-ONNX metadata 注入 |
| [`matcha/audio_utils.py`](../matcha/audio_utils.py) | `MelConfig`, `log_mel_spectrogram`, `OnnxVocoder`, `vocos_istft` | `vocos16k` 特征提取配置校验与 Vocos iSTFT 波形重建 |
| [`matcha/train.py`](../matcha/train.py) | `_get_model_params`, `_get_data_params`, `train_one_epoch` | 默认网络超参定义、CMVN 应用与 `blank_warmup` 调度 |
