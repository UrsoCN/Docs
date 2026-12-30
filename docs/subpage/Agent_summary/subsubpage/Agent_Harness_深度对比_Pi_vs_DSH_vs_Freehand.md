---
created: '2026-12-31'
modified: '2026-12-31'
tags:
  - type/comparison
  - topic/ai
  - topic/llm
  - topic/dev-tools
---

# Pi、DeepSeek Harness 与 Freehand 深度对比：三大主流 Agent Harness 的架构哲学、实测表现与评测困局

> [!note] 研究范围与数据口径
> 本文系统对比截至 2026 年底开源社区最具代表性的三款高扩展 Agent Harness——**Pi**（`earendil-works/pi`）、**DeepSeek Harness**（`deepseek-ai/deepseek-harness`，简称 **DSH**）与 **Microsoft Freehand**（`microsoft/FreeHand`），涵盖设计哲学、扩展性纵深、跨模型实测与生产陷阱、Harness 评测困局及工程选型建议。文中引用价格与基准数据时，已分别标注来自作者预印本（`arXiv:2612.02442v2`）或第三方独立复测（UC Berkeley / Arena `HarnessTax`、NATS 实测等）。

截至 2026 年底，开源社区最具代表性的三款高扩展 Agent Harness——**Pi**（`earendil-works/pi`）、**DeepSeek Harness**（`deepseek-ai/deepseek-harness`，简称 **DSH**）与 **Microsoft Freehand**（`microsoft/FreeHand`）——并非同一路线下的功能竞品，而是沿着“**底座厚度 vs. 模型自治度**”光谱分化出的三种截然不同的系统范式。**Pi** 是“微核工具箱 + 进程内代码扩展”的务实极简派，以默认 4 个原生工具、树状 JSONL 会话和零编译 TypeScript 扩展成为既能日用又可被上层 Agent 嵌入的底层基础设施；**DSH** 走“无特权内核 + 时空可组合微内核操作系统”路线，依托与北京大学联合提出的 Cordis 框架将模型、工具、沙箱、Agent 循环乃至浏览器前端 UI 全部插件化，以换取平台级扩展上限；而 **Freehand** 则将 Richard Sutton 的“苦涩教训（The Bitter Lesson）”推向极致——刻意拒绝进程内插件 SDK，只保留约 200 词描述性提示词、单 `bash` 工具、模型自编辑会话文件与单行指标仪表，通过 Unix 式的外部 CLI 和用户级 Shell Hooks 实现“反内嵌”的轻量扩展。

在 Agent 实测能力上，2026 年 12 月集中发表的对照研究指向一个反直觉的工程结论：**搭配顶级前沿模型时，复杂的底座预设往往不是助力，而是高昂的“底座税（Harness Tax）”**。微软研究院 Freehand 预印本（`arXiv:2612.02442v2`，作者自测、尚未经同行评审）在 5 大基准 10 组前沿模型设置下报告，Freehand（平均分 63.2%，单任务均价 `$3.41`）与 Pi（59.3%，`$4.59`）双双领先于厂商原生底座 Codex / Claude Code（58.4%，`$6.48`）以及默认挂载 34 个工具的 DSH Standard 模式（57.4%，`$13.31`）；UC Berkeley 与 Arena 团队的独立预印本 `HarnessTax`（`arXiv:2612.05657`，7,092 次运行）也显示，固定模型时底座对成功率的方差贡献极小（标准差仅 1.8 个百分点），却能让单任务成本拉开 1.33× 中位数、最高 5.1× 的差距，Pi 在全部测试基准上稳居成本—成功率帕累托前沿。但这一结论存在清晰的边界反转：**在中轻量模型（GPT-6 Sol、Claude Sonnet 5.5、DeepSeek V4.1 Flash）上，结构化原生底座（含 DSH）反而领先 Freehand 5.1–6.7 个百分点**；而在真实长时代码修复复测中，Freehand 曾因长阻塞睡眠触发 5 分钟 Prompt Cache 过期而比 Claude Code 贵 16%、慢 81%，Pi 也会因缺少自动大图压缩和默认超时而在长程科学任务中失分。

至于行业普遍感受到的“**似乎没有一个很专业的纯 Harness 能力对比评测集**”，这一判断在方法论上非常准确。2026 年下半年的多项研究（`Same Model, Different Harness`、`When Agents Fail`、`Don't Blame the Large Language Model`、Hugging Face `Harness Adapters`）系统指出了根源：**模型与底座在观测格式、工具调用习惯、上下文压缩和后训练分布上深度耦合，无法像测硬件那样脱离模型单独“跑分”**。不过，业界并未停留在盲测阶段——以 **Harbor Framework / Harbor-Index** 为标准化容器底座、叠加 **Terminal-Bench 4.0/4.1**、**HarnessTax 帕累托消融范式**及“**任务通过率 + 操作有效性（VCR）双维指标**”的新一代 Harness 评测体系已经成形。下文将按架构哲学、扩展性纵深、实测能力与生产陷阱、评测方法论及工程选型五个维度展开全面梳理。

---

## 一、核心设计哲学与架构谱系：三条分道扬镳的演进路线

理解三款 Agent 的优劣与扩展边界，需跳出表层功能清单，回到它们共同面对的根本矛盾：当大模型能力按季度跃升，包裹在模型之外的软件外骨骼（Harness）究竟应当做“最薄的透明通道”、做“可编程的开发工具箱”，还是做“可热插拔的自进化运行平台”？

| 对比维度 | Pi（`earendil-works/pi`） | DeepSeek Harness（`deepseek-ai/deepseek-harness`, `dsh`） | Microsoft Freehand（`microsoft/FreeHand`） |
| :--- | :--- | :--- | :--- |
| **主导机构与成熟度** | Mario Zechner 创建，2026 年 5 月并入 Earendil Inc.（Armin Ronacher 联合创立）；MIT；v1.5–v1.8 稳定版（2026 年 12 月初约 12.6 万 Star） | DeepSeek AI（Cordis 由北大与 DeepSeek 联合发表）；MIT；Developer Preview（v0.3.0-rc.4，2026 年 12 月约 30 万 Star，明示存在破坏性变更） | Microsoft Research（AgentOpt 系列）；MIT；Alpha/Preview（v0.1.6–v0.2.0，2026 年 12 月第三方索引录得约 1.47 万 Star） |
| **核心技术栈与形态** | TypeScript / Node.js ≥22.19 Monorepo；终端 TUI CLI、Print/JSON、RPC、TS SDK、实验性 Pi Durable | TypeScript / pnpm Monorepo（Node `^24.22.3` 或 `>=26.13.1`）；Web UI、Electron 桌面端（Mac/Win）、CLI、TS/Python SDK | Python 3.9+（默认核心循环仅用标准库）；终端 TUI CLI、无头 `-p`、Web UI、Beta 桌面端、ACP v1 编辑器桥 |
| **底层架构范式** | **微核工具箱**：极简核心循环 + `jiti` 动态加载 TS 扩展 + 可替换内置扩展 | **一切皆插件（无特权内核）**：Cordis 时空可组合微内核 + 三元能力缝隙 + Host/Web 双端插件图 | **反预设极简循环（Bitter Lesson）**：4 个固定原语，将策略、工具构造与记忆管理全面交还模型 |
| **默认工具数与静态前缀** | 默认 **4** 工具（`read`/`bash`/`edit`/`write`）；静态前缀约 **1.2K tokens**（社区实测约 1.0K–1.36K） | Standard 预设 **34** 工具，静态前缀约 **6.5K tokens**；另有 PTC（单 `run_code`）、Minimal（单持久 Shell）、Creator 等预设 | 固定 **1** 工具（`bash`，模型自定 1–86,400s 超时与后台分离）；提示词 202 词，静态前缀约 **0.35K tokens**（含参数描述实测约 0.64K） |
| **上下文与压缩机制** | 树状 JSONL（`id`/`parentId`）支持原地分支摘要；超阈（默认预留 16,384 tokens）自动结构化摘要并保留最近 20K tokens，可 Hook 接管 | Append-only JSONL 单一事实源；超过 8,192 字符剪枝工具输出 + 80% 窗口压力自动摘要（保留 16% 尾部，通过 `surfaceOp: replace` 稳住前缀缓存） | 默认关闭自动压缩；会话以原生格式存于 `transcript.json`，由**模型自行通过 bash 裁剪/改写**并附带每轮单行仪表（可选开启源自 Pi 的兜底压缩） |
| **MCP 与批量工具调用** | v1.0 反转支持：内置可替换 MCP 扩展，默认走 **QuickJS `codemode`** 沙箱批量编排，或 `deferred`（Tool Search）/ `direct` | 严格 Opt-in（零配置零开销）；支持原生注册至 `ctx.tools` 或 **PTC 模式**（在独立受控 Node 进程中异步批量调用工具，保留无损 JSON） | **惰性 CLI 调用**：不向模型注入 MCP Schema，模型按需通过单 `bash` 工具执行 `freehand mcp tools/call`，支持 stdio/HTTP/OAuth |
| **安全与沙箱边界** | 零默认审批与零内建 OS 沙箱（v1.5 移除原生沙箱示例）；具备**三者中最强的仓库信任闸门**（阻断 9 类资源）与单开关离线模式；推荐 Docker/Gondolin 微虚机 | **三者中唯一内建跨平台 OS 文件沙箱**（Linux `bwrap`/Landlock、macOS Seatbelt、Win ACL、SSH），Fail-closed 且诚实报告 `full`/`partial`；**不管网络与进程隔离** | 零内建沙箱、零审批弹窗，直接以宿主机用户权限执行；严格隔离仓库配置（仓库不可注册 Hooks/MCP），要求外部 Docker/VM 隔离 |

从系统控制流与边界划分来看，三款底座呈现出清晰的架构梯度：**Freehand** 将扩展能力与安全隔离全面推至进程边界之外，LLM 仅透过极薄的描述性提示词与单行仪表循环驱动唯一一个 `bash` 工具，再在外部容器/VM 边界内以文件或子进程方式触达 `transcript.json`、CLI 惰性 MCP、按需 Skills 与用户级 Shell Hooks；**Pi** 在 4 工具极简内核与树状 JSONL 存储外侧包裹了一层进程内可编程环（`ExtensionAPI`），借助 `jiti` 热重载统一承接生命周期钩子、自定义工具、QuickJS Codemode/MCP 与 `pi-tui` 定制组件，而将强隔离交由外部容器或微虚机；**DSH** 则彻底取消了“特权中心”，通过共享的 **Cordis 上下文总线**（可逆副作用、响应式依赖与 5 模式事件）把 Agent Loop、Tools/Node PTC、Append-Only 日志、内建 OS 文件沙箱、Creator 元编程乃至镜像化的浏览器端 Cordis UI Slots 编排成一张可动态热插拔的平等插件图。

### 1.1 Pi：克制的“减法微核”与务实的 1.0 演进

Pi 由知名开源作者 Mario Zechner 于 2025 年 11 月发起，初衷是对 Claude Code 逐渐演变为“80% 功能我用不到的宇宙飞船”的逆向反抗。2026 年 5 月 Zechner 加入 Armin Ronacher 联合创立的公益公司 Earendil Inc. 后，项目迁移至 `earendil-works/pi` 并在 10 月发布 1.0 稳定版。Pi 的设计哲学可以概括为**“默认极度克制，但给工程师一把锋利的 TypeScript 手术刀”**。

- **极简原生表面与延迟装载**：Pi 默认仅启用 `read`、`write`、`edit`、`bash` 四个工具（`grep`、`find`、`ls`、`powershell` 默认关闭），系统提示词压缩在 1,000–1,200 tokens 左右。它刻意省略了内置子代理（Sub-agents）、计划模式（Plan Mode）和权限弹窗，认为这些强意见抽象会随模型迭代迅速过时，应当由开发者通过扩展按需拼装，甚至直接让 Pi 自行编写扩展。遵循 Agent Skills 标准的 `SKILL.md` 在启动时仅向系统提示词写入一行名称、路由说明与路径，真正命中任务时才由模型读取全文。
- **树状会话持久化与可编程压缩**：不同于线性对话文件，Pi 的 JSONL（v3）会话通过每条记录的 `id` 与 `parentId` 构成一棵可原地分叉的树。用户可随时用 `/tree` 回到历史任意节点尝试替代路径而不丢失原分支，切换分支时还能自动生成 `BranchSummaryEntry` 留存已放弃路径的经验。在压缩环节，Pi 支持 append-only 的 `ContextEditEntry` 以及切分超长单轮对话（Split User-Message Spans）的结构化摘要，确保工具调用与工具结果始终成对保留，并允许扩展通过 `session_before_compact` 钩子取消或完全替换摘要逻辑。
- **标志性的 1.0 路线反转（“You Said No MCP!”）与长时引擎剥离**：早期 Pi 曾高调拒绝 MCP，认为把数十个工具 Schema 硬塞进每轮上下文（社区实测约 580 tokens/工具）造成严重浪费。但在 2026 年 9 月底至 10 月的 v0.99/v1.0 中，Earendil 顺应 MCP 协议升级，将 **MCP**、**Codemode** 与 **Tool Search** 作为“可替换内置扩展（`replaceable: true`）”纳入核心。在默认 `codemode` 模式下，MCP 工具不写入模型工具列表，而是由模型生成 JavaScript 在内嵌的 **QuickJS 沙箱**中并行、批量调用工具并在脚本内过滤超长载荷，只把精简结果带回上下文——据 Pi 官方测算，该模式在 GPT-5.6 样例上可将提示开销压降约 40%（从约 5,300 tokens 降至约 3,300 tokens）。与此同时，Earendil 将面向跨进程故障恢复、多客户端协同和后台摘要的长时运行能力剥离到独立的实验包 **`@earendil-works/pi-durable`** 与多进程对象运行时 **`@earendil-works/chord`** 中，借此守住核心 CLI 的轻量边界。
- **跨端协作生态延展（Pi Roam）**：Earendil 于 2026 年 12 月 21 日进一步推出了构建于 `Pi Durable` 与 `Chord` 之上的实验性开源代理操作系统 **Pi Roam**（`apps/roam`，公测 Alpha）。Pi Roam 以自托管单机服务形态运行在用户自有设备上，支持通过桌面与手机浏览器共享协作，并允许团队直接用对话让 Agent 生成定制微型应用插件（需注意其 Viewer/Participant/Editor/Admin 等角色权限仅管控 Roam 内部文档与应用，不能替代宿主机 Shell 沙箱）。加之底层 `pi-ai` 支持 30 余家主流模型提供商与订阅认证并允许会话中途切换模型，Pi 在个人极客终端、跨端多人工作区与垂直 Agent 产品引擎之间形成了清晰的分层演进脉络。

### 1.2 DeepSeek Harness（DSH）：时空可组合微内核与“一切皆插件”

DeepSeek 于 2026 年 8 月 13 日随 V4-Pro 开源 DeepSeek Harness，同日联合北京大学发表 92 页架构论文《*A Programming Paradigm for Spatiotemporal Composability*》（`arXiv:2608.25512`，核心作者包括 Koishi 作者 Yifan Shi、北大副教授 Wei Zhang 及 DSH 负责人 Tianyi Cui 等）。如果说 Pi 是在精简内核上预留了优雅的插件钩子，那么 DSH 则是**彻底消灭了“特权内核”**——模型适配器、工具注册表、文件系统、沙箱、会话日志乃至 Agent Loop 本身，全部是运行在 **Cordis** 元框架上的平等插件。

Cordis 直面传统插件系统在**自进化 AI Agent** 场景中的根本难题（论文援引数据指出，截至 2026 年 6 月 9 日，VS Code Marketplace 前 100 扩展中有 87 个包含可执行代码，一旦启用便无法单独热卸载，卸载或禁用必须重启整个扩展宿主），并以形式化理论给出双支柱解法：

- **时间维度 — 可逆副作用（Reversible Effects）**：要求插件通过 `ctx.effect()` 或 `ctx.on()` 向共享上下文 `ctx` 注册提示词段落、工具 Schema、适配器或事件监听时，必须绑定对应的逆函数（Disposer）；插件卸载或热重载时按后进先出（LIFO）逆序精准回滚所有副作用，避免自改造反复重启导致进程内状态与缓存清零。
- **空间维度 — 响应式协效应（Reactive Coeffects）**：禁止插件直接 `import` 具体实现，而是通过 `inject` 声明依赖的服务键（如 `ctx.tools`、`ctx.llm`、`ctx.sessions`、`ctx.agents`）；只有当依赖全部就绪时插件才进入 `ACTIVE` 态，上游卸载时依赖方自动先停机回滚，上游恢复后自动重新激活，借此摆脱脆弱的手写启动顺序。

在这一微内核之上，DSH 建立了一套高纪律的工程架构。每项核心能力遵循**三元能力缝隙（Capability Seam Trio）**——拆分为接口定义（Definition）、服务提供方（Provider）与消费方（Consumer），例如文件系统与子进程共享同一套提供方抽象，切换 Provider 即可将 Bash、PTY 与 LSP 一并迁往 SSH 远端或远程沙箱。组件间通信通过五模式类型化事件总线解耦：除观察型 `emit`、并行 `parallel`、串行 `serial` 和短路 `bail` 外，关键拦截点（`agent/pre-step`、`agent/request`、`llm/stream`、`tools/pre-execute`、`tools/post-execute`）采用环绕中间件 **`waterfall`**，监听器通过调用或跳过 `next()` 实现改写、审批与短路。

在状态管理与运行形态方面，DSH 强制执行“模型可见即已落盘（Model-visible means logged）”不变量，发送给模型的上下文完全由 append-only JSONL 会话日志经 `deriveMessages()` 确定性投影生成，超大工具输出则落盘至 `spill` 存储仅传定位符。这使 Web UI 天然获得毫秒级 **Trajectory 轨迹甘特图**（拆分 Input / Model / Tools 耗时）、每步 Payload/Schema 审计和缓存命中率监控。通过分层 YAML 补丁（`cordis.patch.yml`），同一代码库可自由装配出 **Standard**（全套 34 工具）、**PTC**（程序化工具调用，已成为 Web/SDK 新会话默认模式，仅向模型暴露单 `run_code` 工具并在独立受控 Node 进程中异步批量调用工具）、**Minimal**（仅含简洁人设与持久 Shell，供基准评测使用）以及 **Creator**（暴露只读 `cordis_inspect` 及需显式启用的 `cordis_define`/`cordis_run` 自指元编程工具，让 Agent 在运行时为自己编写并测试插件）。

在权限控制与多代理编排层面，DSH 同样体现了鲜明的工程化分层设计：

- **三旋钮安全配置**：由**文件沙箱**（`read-only` / `workspace-write` / `danger-full-access`，仅约束文件写入而不拦截 `read` 跨目录读取，例如可直接读取工作区外的 `/etc/hostname`）、**审批策略**（仅 `ask` 与 `never`，且 `ask` 在无头或 CI 无应答器时遵循 fail-closed 原则返回 `unavailable` 直接拒绝）以及**权限预设**（打包前两者的快捷映射，出厂默认 `workspace-write + ask`，切换至 `danger-full-access` 时自动将审批降级为 `never`）组成。
- **多代理与外部代理委派**：除原生子代理与 Agent Teams 外，DSH 团队开源了研究原型 **`dsh-superagent`** 以探索 **Router + Worker** 异步协作范式——由可采用低成本轻量模型的常驻 Router 筛选任务，为每个任务分配拥有独立上下文与目录的 Worker，后续同线程追问跳过路由直达对应 Worker（Pass-through），且运行超过 5 秒的 Shell 命令自动转入后台执行（该原型目前面向单仓与飞书，Worker 以 `danger-full-access` 运行）。此外在 rc.8 更新中，DSH 支持以可选 Profile Bundle 挂载 **`@deepseek-ai/dsh-subagent-codex`** 与 **`@deepseek-ai/dsh-subagent-claude-code`**，将外部编码代理作为受控子代理纳入统一编排面（需注意子代理的工作区改动不会自动同步进父会话，须单独审阅 Diff）。

### 1.3 Freehand：苦涩教训的极端实验与“反内嵌”的 Unix 扩展观

2026 年 12 月初，微软研究院在 AgentOpt 系列中发布 Freehand 预印本《*Freehand: The Bitter Lesson Comes to Agent Harnesses*》（`arXiv:2612.02442`）并同步开源。其核心主张极具颠覆性：**主流底座在模型看到任务之前就替它做掉了四类关键决定——如何规划步骤（长系统提示词）、使用哪些工具（20–34 个专用工具）、命令跑多久（固定超时与轮询间隔）、保留哪些记忆（固定阈值自动压缩）；这些预设对弱模型是“拐杖”，对前沿强模型却异化为“牢笼”**。

Freehand 将底座削减至四个原语：一份 202 词（外部用 `tiktoken o200k_base` 实测为 246 tokens）仅客观描述运行环境而不下达工作流规则的 `prompt.md`；唯一一个支持模型自行设定超时 `timeout_s`（1 至 86,400 秒）并可后台分离任务的 `bash` 工具；一份以服务商原生消息格式保存在磁盘上、允许模型直接用 bash 读取与删改的 `transcript.json`；以及每轮末尾追加的一行状态仪表（汇报轮次、当前上下文占比、累计输入/缓存/输出 Token、估算费用与已耗时）。

在论文展示的单次运行案例中，面对 OSWorld 2.1 火车票预订任务，Codex 用专用 GUI 动作与截屏工具交互 430 次花掉 `$57.45` 仍失败，而 Freehand 下的模型自行编写脚本聚合操作，仅 139 次调用花 `$9.95` 完成预订；在 Agents' Last Exam 78 页 PDF 阅读任务中，OpenCode 专用读解工具将文档整本塞入上下文消耗 9.09M 输入 Token（`$13.09`），Freehand 则用脚本批量转文本并精准检索，以 1.16M Token（`$2.66`）获得几乎一致的得分（0.914 vs. 0.915）。此外，论文还揭示了一类容易被忽视的**“指令冲突”效应**：在一项评估蛋白质对接构象的良性科研任务中，加载 Codex 冗长系统提示词时模型在 **10 次运行中全部拒答（10/10）**，而切换为 Freehand 约 200 词的纯描述性提示词后 **10 次全部顺利完成（10/10）**——表明过度堆砌的预设行为禁令与运行时提醒会在良性任务上诱发前沿模型的过拟合误拒答。

**必须明确辨析：Freehand 并非传统意义上的“插件化高扩展框架”。** 它刻意没有提供类似 Pi `ExtensionAPI` 或 DSH `Cordis` 的进程内插件 SDK，也不开放自由的 UI 渲染插件（社区直到 Issue #883 才开始讨论极度受限的可选终端渲染助手）。Freehand 的扩展性完全寄托于 **Unix 外部组合哲学**：既然模型拥有完整 Shell，所有扩展能力只需以外部 CLI、Markdown 或文件约定提供即可——MCP 服务器不向模型声明 Schema，而是由模型在 bash 中惰性调用 `freehand mcp tools` 与 `freehand mcp call`；Agent Skills 仅注入一行摘要；自定义斜杠命令是 `.md` 模板；运维拦截则由严格限定于用户级 `~/.freehand/config.json`（永不读取仓库配置）的五类外部 Shell Hooks（`on_session_start`、`on_session_end`、`pre_bash`、`post_bash`、`post_turn`）承担。

极具启示意味的是，**Freehand 本身反倒成了验证 Pi 与 DSH 扩展上限的试金石**：论文公开后数日内，社区便先后推出了面向 Pi 的 `pi-freehand` / `amox-pi-freehand` 扩展以及面向 DSH 的 `overboming/dsh-freehand` 预设插件。其中 `dsh-freehand` 巧妙利用 DSH 的 `singleTool` 裁剪、`repeat-tool-reminder` 抑制以及底层 `surfaceOp: { op: 'replace' }` 持久化机制，把 Freehand 的 `context.json` 自编辑无缝植入了 DSH 的可回放事件日志，甚至补齐了原生 Freehand 欠缺的结构校验（例如强制拒绝拆散 `toolCall`/`toolResult` 配对的非法自编辑）。这印证了一个清晰的系统定律：**高可扩展底座可以向下包容极简范式，但极简底座无法在不违背自身原则的前提下承载重型平台生态**。

---

## 二、扩展性纵深与静态开销解构：从“工具税”到全栈插件生态

将三款底座落入真实的二次开发与企业集成场景时，它们的扩展机制差异首先体现在**每轮常驻的静态前缀开销（Static Prefix Tax）**上。在多步 Agent 循环中，系统提示词与默认挂载的工具 Schema 会随每次模型请求反复重发，即便其中绝大多数工具在整个任务周期内一次未被调用。下图基于 Freehand 论文对主流底座的静态审计数据，将起步阶段的 Token 前缀与默认暴露工具数并列拆解：

<iframe src="./subpage/Agent_summary/subsubpage/assets/agent_harness_prefix_tools.html" title="主流 Agent Harness 静态前缀与默认工具面对比" width="100%" height="500" style="border:none; display:block; margin:16px 0; background:transparent;" loading="lazy"></iframe>

颇为耐人寻味的是，尽管三款底座在起跑线上的设计取向截然不同，但面对“**如何接入海量外部 MCP 工具而不撑爆上下文**”这一 2026 年的共同痛点，三者竟然殊途同归地放弃了传统的“启动即全量注入 Schema”模式，转向**延迟发现（Lazy Discovery）与代码化批量编排（Programmatic Execution）**。下表从五个扩展工程维度全面对比三者的能力边界：

| 扩展能力维度 | Pi（`ExtensionAPI` + Packages） | DeepSeek Harness（`Cordis` + Bundles/Profiles） | Freehand（Unix CLI + User Hooks） |
| :--- | :--- | :--- | :--- |
| **工具与 MCP 编排机制** | 进程内 `pi.registerTool()`（TypeBox Schema）；MCP 支持 `codemode`（默认，QuickJS 沙箱写 JS 批调）、`deferred`（Tool Search 按需检索）与 `direct`；支持工具嵌套调用 `ctx.executeTool()` | `defineTool` 统一 Schema DSL 注册至 `ctx.tools`；支持原生注册表与 **PTC 根注册表**（仅暴露单 `run_code` 工具，在独立受控 Node 进程中 `await tools.xxx()` 批调并保留无损 JSON） | 无进程内工具注册 API；MCP 服务器经 `freehand mcp add` 注册后，模型通过单 `bash` 工具惰性执行 `freehand mcp tools` 和 `freehand mcp call`，零 Schema 常驻成本 |
| **拦截器与控制流改写** | 丰富事件钩子（`input`、`before_agent_start`、`tool_call`、`tool_result`、`session_before_compact`、`agent_before_settle` 等），可阻断命令或替换摘要 | 三域事件（持久 Session 事件、内存 `agent/*`、能力缝隙 `fs/*`/`tools/*`）+ 5 种分发模式；`tools/pre-execute` 瀑布流后叠加**单调不可绕过的同步 Guard** | 仅 5 个外部进程级 Shell Hooks（`on_session_start/end`、`pre_bash`、`post_bash`、`post_turn`）；仅 `pre_bash` 非零退出可拦截命令并将 stderr 回传给模型 |
| **前端 UI 与多端扩展** | 支持标准交互弹窗（select/confirm/input/editor）、页脚状态、Editor 上方 Widget 以及基于 `pi-tui` 差分渲染的任意自定义终端组件 | **全栈 UI 可插拔**：Web/Desktop 前端本身是浏览器端 Cordis 应用，通过 `ui-slots`、`ConversationNodeDefinition` 与类型化 `@Remote` RPC 可深度植入侧边栏、自定义对话视图、工作流面板与主题 | 基本不可扩展：固定布局的 CLI TUI、Web UI 与 Beta 桌面端，主要依赖 `freehand acp`（ACP v1 over stdio）接入外部 IDE/编辑器 |
| **运行时自改造与热重载** | `jiti` 免编译加载 TS 扩展，输入 `/reload` 即可在活跃会话中热重载扩展与 Skills（但禁止在工厂函数内启动长驻后台资源） | 架构支持 `dsh-hmr` 与 `Creator` 模式实时 `cordis_define`/`cordis_run` 挂载插件；但受限于模块实例缓存，社区实测修改本地插件源码后往往仍需重启 Host 进程 | 无进程内热重载；修改 `~/.freehand/config.json` 中的外部脚本或 Skills 文件在下次调用/会话即时生效 |
| **分发体系与社区生态** | npm / git / 本地路径统一打包为 Pi Package（`pi install`）；据 2026 年 9 月社区评测统计，官方画廊 `pi.dev/packages` 超 5,410 个包，`pi-tui` 周下载超 512 万，已成 OpenClaw 等第三方 Agent 基础设施 | `dsh-plugin` 主题 + Bundle/Profile 层叠补丁；社区爆发极快（第三方审计站 `dsh.so` 2026 年 12 月 3 日单日即索引 193 个新插件，覆盖长期记忆、ADB 控机、飞书桥接、工作流编辑等），但成熟度参差 | 复用共享生态的 Agent Skills（`~/.agents/skills`）与任意 MCP 服务器；无独立插件市场，反而常被反向移植为 Pi / DSH / Pax 的运行模式 |

综合上述维度，三者在**扩展上限与工程认知负荷**上形成了极清晰的梯次分化。**DSH 的扩展天花板断层最高**——它不只扩展模型工具和审批策略，还能像操作系统或 IDE 一样扩展整个交互工作台，覆盖浏览器端 `ui-slots`、自定义 `SessionPersistence` 存储后端、`Agent Teams` 共享任务板以及对外暴露的 `dsh-cua-mcp` 桌面键鼠自动化服务，但其代价是高企的架构概念密度（Context、Seam、Projection、Waterfall、Bundle Overlay、54 包锁步发版）；实际二开中还须留意升级与体量成本：若通过插件 ID 直接覆写内置核心插件，预览期每次发版都需自行合并上游补丁，且虽然通过 `npm install @deepseek-ai/dsh` 安装运行时仅占约 306 MB（531 个包，Web 服务常驻空闲内存约 35–40 MB RSS），但完整拉取源码构建与开发依赖会膨胀至约 1.5 GB。**Pi 精准卡在软件工程师的效率甜点区**——编写一个兼具自定义工具、危险命令拦截和自定义终端交互的扩展只需几十行免构建 TypeScript，并通过 `pi.appendEntry()` 将扩展私有状态安全写入会话树而不污染模型上下文。**Freehand 的扩展机制则严格服务于“纯任务执行者”定位**——由于缺乏进程内状态共享和自定义 UI 扩展口，连运维侧想在死循环时于轮次边界中止运行（Issue #438），目前都只能靠 `pre_bash` 逐次拒绝命令迫使模型停下（消耗多轮无效调用），难以承载富交互平台，但作为无头自动化执行器（`freehand -p --json`）却足够纯粹。

---

## 三、Agent 实测能力深度拆解：前沿优势、成本黑洞与弱模型反转

衡量三款底座的真实能力，不能孤立采信单一来源的宣传数字。2026 年 12 月前后涌现的三组互补实证——**微软研究院 Freehand 五维基准对比**（`arXiv:2612.02442v2`，作者预印本）、**UC Berkeley 与 Arena `HarnessTax` 大规模独立评测**（`arXiv:2612.05657`），以及 **Misha Strebkov 的真实 NATS 生产代码库复测**——共同拼出了三者在准确率、API 账单与端到端耗时上的立体画像。

### 3.1 前沿模型下的正面交锋：Freehand 领跑、Pi 稳居次席、DSH 默认模式背负重税

在微软研究院 `arXiv:2612.02442` 中，研究者在隔离 Docker/VM 环境下，使用 **GPT-6-astra**、**Claude Opus 5.5**（两者均运行全部 5 个基准：Terminal-Bench 4、Terminal-Bench Science、Agents' Last Exam、OSWorld 2.1、AutomationBench）以及 **Gemini 4 Carbon**（仅 Terminal-Bench 4）共 11 组前沿设置（均设为 `high` 推理强度），采用统一标价口径将 Freehand 与三家厂商原生底座及 Pi、DeepSeek Harness、OpenCode 横向对照。下图完整呈现 GPT-6-astra 与 Claude Opus 5.5 共同覆盖的 10 组前沿设置下（预印本 v2 口径），五类底座在平均通过率、单任务均价与归一化耗时上的格局（可切换查看 DSH 跨模型分化拆解）：

<iframe src="./subpage/Agent_summary/subsubpage/assets/agent_harness_frontier_benchmarks.html" title="前沿大模型五基准综合实测对比" width="100%" height="460" style="border:none; display:block; margin:16px 0; background:transparent;" loading="lazy"></iframe>

解读这组数字时，三个容易被标题党略过的技术细节至关重要。首先，**论文 v1 与 v2 版本存在标价口径修订**：12 月 1 日 v1 版报告 11 组设置相对厂商原生底座平均降本 49%（`$3.73` vs. `$7.34`），10 组均价为 Freehand `$3.23` / Pi `$4.49` / 原生 `$6.70` / DSH `$12.76` / OpenCode `$5.16`；12 月 9 日修订的 v2 版校准计价后，11 组平均降本更新为 **45%**（`$3.89` vs. `$7.14`，各设置降幅 30%–71%），10 组均价更新为 **`$3.41` / `$4.59` / `$6.48` / `$13.31` / `$5.06`**，但 +5.1 个百分点的平均领先幅度与整体排序不变。此外，作者自己也在文中提示，Terminal-Bench 4 等基准单轮仅约 63 题（每题权重约 1.6 个百分点），Freehand 跨轮次标准差为 0.2–4.0 个百分点，个别设置（如 Claude Opus 5.5 在 Terminal-Bench Science 上 55.2% vs. 54.3%）差距不足 1 个百分点，单看某一设定不宜过度解读。

其次，**DSH 高达 `$13.31` 的单任务均价（约为 Freehand 的 3.9 倍、Pi 的 2.9 倍）源于配置错配与显著的跨模型敏感度，而非 Cordis 架构宿命**。按模型拆解预印本 v2 的五基准均值可见巨大分化：DSH 搭配 **Claude Opus 5.5** 时取得 **59.9% / `$5.25`**（得分甚至略高于 Pi 的 10 组均值 59.3%，对比 Freehand 在 Opus 5.5 上的 63.6% / `$3.00`）；但搭配 **GPT-6-astra** 时则骤降至 **55.0% / `$21.36`**（对比 Freehand 的 62.8% / `$3.81`），正是 Astra 组合高出逾 4 倍的单任务开销拉高了整体均值。进一步拆解单基准账单可见，DSH 在 GPT-6-astra 上运行 Terminal-Bench Science 单任务耗资 **`$59.71`**（Freehand 仅 `$8.54`），OSWorld 2.1 耗资 **`$20.88`**（Freehand 仅 `$4.51`），主因在于主测试启用的是 DSH 默认配置——一口气挂载 34 个内置工具（含 7 个子代理与工作流编排工具）及完整压缩/提示栈。这恰恰印证了 DSH 仓库内 `BENCHMARK.md` 的官方指引：DeepSeek 官方做基准测试时要求使用 `jsonrpc-agent` 的 **`minimal` 极简变体**而非默认 Standard 模式。Freehand 论文 v2 附录表 17 在极简底座专项对照中也证实，Freehand 与 **DeepSeek Harness Minimal** 的准确率几乎打平（仅高出 +0.3 个百分点）。

第三，**单变量消融实验揭示了真正驱动“提分”与“省钱”的不同因子**。下表汇总了 Freehand 论文以 GPT-6-astra 为固定模型的消融对照（注：前三组控制变量消融引自 v1 计价口径，末行 `mini-swe-agent` 对照引自 v2 计价口径）：

| 消融配置（固定模型：GPT-6-astra） | Agents' Last Exam 得分 / 成本 | Terminal-Bench 4 得分 / 成本 | 核心归因结论 |
| :--- | :--- | :--- | :--- |
| **Freehand 完整基线（v1 口径）** | **67.5%** · **`$1.92`** | **57.1%** · **`$3.12`** | 极简提示 + 单 `bash` + 模型自编辑上下文 |
| **关闭模型自编辑，改用 90% 阈值自动压缩（v1）** | 67.7%（+0.2 pp）· `$2.28`（**+19%**） | 56.8%（−0.3 pp）· `$3.35`（**+7%**） | **模型自编辑对通过率几乎无影响，核心收益在于压降成本** |
| **恢复 Codex 系统提示词与 23 个专用工具（v1）** | 63.7%（**−3.8 pp**）· `$3.23`（**+68%**） | 54.6%（**−2.5 pp**）· `$4.78`（**+53%**） | **指令性提示词与专用工具集是掉分和费用飙升的首要原因** |
| **`mini-swe-agent`（仅 bash，固定 30s 超时，v2）** | — | 53.7%（较 Freehand 低约 3.5 pp）· `$4.33`（对比 Freehand v2 `$3.34`，贵约 30%） | 固定 30 秒超时打断了 63 题中的 38 题，高频轮询吞噬大量费用 |

在上下文自编辑的实际行为分布上，论文统计显示出高度的任务自适应特征：在包含大量截图的长程多步基准 **OSWorld 2.1** 中，有 **78%–92%** 的任务触发了模型主动裁剪（每次被编辑任务平均修改 28–30 次，主要用于清理过期截图从而贡献巨幅降本）；而在平均仅 11–16 轮的短程基准 **AutomationBench** 中，触发率仅为 **0.2%**，模型几乎不触碰历史文件，从而避免固定阈值自动摘要可能引入的信息失真。

UC Berkeley 与 Arena 团队的独立预印本 **`HarnessTax`**（`arXiv:2612.05657`，覆盖 8 款模型、Claude Code / Codex CLI / Pi 三大底座、4 个基准共 7,092 次运行）从外部第三方视角强力印证了这一机理。在 SWE-bench Lite、Terminal-Bench 2.0 与 4.0 合计 72 组同模型跨底座两两对比中，经 Holm 多重检验校正后，**没有任何一组呈现统计学显著的通过率差距，但多达 37 组呈现统计学显著的成本差距（中位数 1.33×，最高 5.1×，即使控制相同原生 API 通道中位数仍达 1.30×）**。在 21 组与厂商原生底座的直接比拼中，**Pi 有 17 组更便宜且从未在通过率上被厂商底座显著超越**——例如 Claude Fable 5 在 TB 4.0 上，Claude Code 耗资是 Pi 的 **2.1×**（轮次仅 1.3×）；GPT-5.6 Luna 在 SWE-bench Lite 上，Claude Code 耗资高达 Pi 的 **5.1×**，其中未经请求的**子代理扇出独占 72% 的超额成本**，而 Codex 手动开启子代理在 TB 2.0 上令成本暴增 **3.0×** 却零通过率提升。此外，Claude Code 在 SWE-bench Lite 搭配 Fable 5 时加载的 23 个工具中有 18 个全程零调用，仅反复发送这些闲置 Schema 就吃掉了总成本的 **31%**。

不过，极简底座的 Token 效率并非在所有场景下天然最优：`HarnessTax` 的 21 组原厂对照中仍有 4 组由厂商原生底座更省钱，且 Artificial Analysis Coding Agent Index（2026 年 12 月）在 GPT-6 Luna 上也显示深度调优自家模型的 Codex 不仅得分高于 Pi（25.9 vs. 21.2），均价亦压在 `$0.20` 以内——当缺乏针对特定模型后训练分布的收敛策略时，Pi 在部分探索型任务中可能因试错轮次偏多导致总消耗反超原厂底座。另据 Composio 2026 年 8 月在 DeepSeek V4 Pro 上进行的 30 任务独立测试，Pi 也以 70%（21/30、`$1.64`）击败 OpenCode 的 63%（19/30、`$2.25`），不过中位执行耗时偏慢（363 秒 vs. 281 秒）。

### 3.2 决定性边界条件：“拐杖”与“牢笼”的弱模型反转

若仅凭前沿模型榜单就断言“底座越薄越强”，在工程实践中极易误判。Freehand 论文自身在 **Terminal-Bench 4（5 轮均值）** 上补充了中轻量模型的对照测试，结果发生了彻底的符号反转——当底层模型退至 GPT-6 Sol、Claude Sonnet 5.5 或 DeepSeek V4.1 Flash 时，结构化原生底座全线反超：

<iframe src="./subpage/Agent_summary/subsubpage/assets/agent_harness_model_tier_reversal.html" title="能力边界反转：前沿模型 vs 中轻量模型对照" width="100%" height="480" style="border:none; display:block; margin:16px 0; background:transparent;" loading="lazy"></iframe>

这一交叉效应对选型极具指导价值：**完全相同版本的 DeepSeek Harness，在搭配 DeepSeek V4.1 Flash 时反超 Freehand 5.1 个百分点（28.9% vs. 23.8%），但搭配 GPT-6-astra 时落后 6.0 个百分点、搭配 Claude Opus 5.5 时落后 4.4 个百分点**。背后叠加了双重机制：一方面，中轻量模型在长链条规划、容错恢复与自写辅助脚本上的自治上限不足，专用工具与明确流程提供了必要的脚手架；另一方面，各家模型在后训练阶段普遍深度适配了自家原生底座的工具格式，缺乏高阶泛化力时在纯自由 Shell 中更容易偏航。

---

## 四、真实生产环境的隐蔽陷阱与优劣势全景总结

离线基准容器的理想条件往往会掩盖生产系统中最昂贵的边缘缺陷。结合 2026 年下半年的一线工程复测与 GitHub Issue 追踪，三款底座各自暴露出高度典型且值得警惕的系统隐患。

### 4.1 Freehand 的“KV-Cache 午睡税”与 Alpha 脆性

独立工程师 Misha Strebkov 于 2026 年 12 月在两个真实 NATS Server 并发 Bug 上，使用同一模型（`claude-fable-5-2` high）对比了 Freehand v0.1.4 与 Claude Code v2.1.337（每底座各跑 6 次、共 12 次，修复率均为 100%）。实测结果与论文结论截然相反：**Freehand 总耗时比 Claude Code 慢 81%（160.9 分钟 vs. 89.0 分钟），总账单贵 16%（`$22.21` vs. `$19.18`）**。追查日志定位到一个极具隐蔽性的机制冲突：Freehand 放手让模型自设长超时，模型写完补丁后倾向于跑大范围测试并执行 `sleep 560` 前台阻塞等待 7–14 分钟，直接撞穿了 Anthropic Prompt Cache 的 **5 分钟 TTL**；每次超时唤醒都必须按读取价 50 倍的写入价（`$10/M` vs. `$0.20/M`）重刷约 95K tokens，单次“午睡”烧掉约 `$1`，6 轮累计白付 `$6.68`（占总花费的 30%）。相比之下，Claude Code 的后台任务机制促使模型在测试期间并行推进其他工作，无意间替缓存续了命。更值得注意的是，在这 6 次真实开发中，**Freehand 最核心的“模型自编辑 `transcript.json`”功能触发次数为 0**（最高上下文仅 110K，远未触及 1M 窗口压力），这与论文中短程任务（AutomationBench 仅 0.2% 触发）的分布相吻合，说明模型自编辑主要在多模态截图或极长上下文高压下才释放降本威力。该实测直接推动微软在 12 月 20 日发布的 **Freehand v0.1.6** 中引入了 `cache_keepalive_s`（默认每 240 秒刷新一次 Anthropic 缓存）。此外，Freehand 早期版本还暴露出系统提示词插入会话绝对路径破坏跨会话前缀缓存（Issue #242）、自编辑后须丢弃 Claude 思考块以免触发 400 校验拒收、并发锁冲突触发崩溃覆盖清空 `transcript.json`（Issue #287），以及模型写入畸形图片 JSON 导致 `openai-chat` 陷入永久 422 死循环（Issue #70）等 Alpha 阶段缺陷。

### 4.2 Pi 的系统边缘缺口与隐性上下文膨胀

在 `HarnessTax` 研究中，Pi 虽然在多数基准上占据帕累托前沿，却在 **Terminal-Bench Science 0.1** 上因两处基础系统保护缺失而掉分：在搭配 Claude Opus 5.5 的 70 次运行中，Pi 有 5 次因模型之外的外部限制中止（Claude Code 为 0 次），其中 4 次直接撞破服务商 30 MB 请求体积上限（含 3 次在 Token 数仅 71K–150K、尚未触发压缩时就告失败）。据第三方技术拆解，这源于 Pi 缺少 Claude Code 内置的约 0.7 MB 自动大图降采样机制，在多图任务上令其损失高达 4.3 个百分点；同时 Pi 缺少默认的命令挂起超时保护，一旦 Shell 卡死就会耗尽整场评测限时（但在 TB 2.0 的 `pypi-server` 任务中，Pi 不主动强杀后台守护进程反令其 24/24 全通，而 Claude Code 与 Codex 因强杀后台服务在 48 次中失败 17 次）。另据 Hugging Face `Harness Adapters` 团队实测，Pi 对未编目模型会隐蔽继承 16,384 tokens 单次输出上限，曾将 Terminal-Bench 89 个 rollout 中的 17 个在推理中途硬生生腰斩。日常落地中，2026 年 9 月针对 Pi v0.85.1 的社区实测还指出，尽管其提示词精简，但其 `node_modules` 体积达 449 MB，首次启动会静默下载 `fd` 与 `ripgrep`（6.7 MB），且自动扫描全局 `~/.agents/skills` 目录若不加排查极易悄悄注入近万 Token（实测 48 个 Skills 增加了 9,400 tokens）。

### 4.3 DeepSeek Harness 的压缩状态机缺陷与 Headroom 塌陷

DSH 在正常工况下通过锁定系统首节点保持前缀稳定，据社区评测（Qiita）实测 Web UI 可稳定获得 80%–89% 的 Prompt Cache 命中率；但在超长会话或小窗口模型等高压边界下，其复杂的压缩状态机暴露出三类典型故障。首先是**全量重放死锁（Discussions #9635、#10512）**：当会话因计数偏差直接撞穿上下文上限（400 `CONTEXT_WINDOW_EXCEEDED`）时，DSH 的自动及手动 `/compact` 摘要器为复用前缀缓存会原样重放全部历史给同一路由，导致摘要请求同样 400 失败，且界面仅抛出误导性的“无法生成有效摘要”，令整个会话陷入永久死锁。其次是**检查点滚雪球（Discussion #10059）**：周期性长会话因压缩指令未设置长度预算且要求持续保留“仍为真的事实”，在 378 次折叠中摘要体积单调滚雪球至 40,860 tokens 撞顶 `MAX_TOKENS`，单次折叠释放的空间有 28% 被搬运旧摘要本身消耗。第三是**默认 Headroom 塌陷（Hugging Face `Harness Adapters` 实测）**：DSH 默认保留 65K 的压缩缓冲，在 131K 窗口模型上会把实际压缩触发线压塌至仅 32K，致使 Agent 将 **72% 的任务时间耗费在反复压缩上**（19 次尝试触发 452 次压缩），造成 86 次运行中 41 次超时；将 headroom 归零后问题随即消失。此外，在事务一致性与安全边界上还须警惕两点：第一，**PTC 模式下中途失败的 `run_code` 程序不会自动回滚此前已落盘的文件或外部副作用**，且其代码执行 Worker 在官方文档及公开记录 `CVE-2026-101102` 中均被定性为“隔离收敛（containment）而非硬安全边界”；第二，若通过插件 ID 深度覆写核心组件，预览期高频迭代会带来持续的补丁合并负担。

### 4.4 三款 Agent Harness 优劣势全景总结

| 维度 | 核心优势（Pros） | 主要劣势与风险（Cons） |
| :--- | :--- | :--- |
| **Pi** | • **成本—精度帕累托最优**：极简 4 工具 + 低前缀开销，多项独立基准稳居性价比前沿。<br>• **极佳的开发者扩展体验**：TS/`jiti` 免编译热重载、树状 JSONL 原地分支、可替换 QuickJS `Codemode` MCP 与成熟 TS SDK。<br>• **离线与仓库信任边界清晰**：v1.5+ 修复信任漏洞，提供单开关 `PI_OFFLINE=1` 和 9 类资源信任门禁，适合受控与本地模型环境。<br>• **生态成熟稳定**：v1.x 生产可用，社区包超 5,400 个，支撑 OpenClaw 等第三方项目并衍生出跨端协作平台 Pi Roam。 | • **“半成品工具箱”门槛**：无内建沙箱、无默认审批流、无内置子代理/计划模式，团队需自行策划包组合。<br>• **系统边缘保护偏薄**：默认缺大图自动压缩、缺命令挂起超时、未编目模型存在隐蔽 16K 截断风险。<br>• **静默膨胀与路线争议**：自动扫描 Skills 易暗中增加上下文开销；部分任务缺乏原厂收敛策略可能增加探索轮次；1.0 反转引入 MCP/Codemode 引发部分极简派老用户质疑。 |
| **DeepSeek Harness (DSH)** | • **业界最高的架构扩展上限**：无特权内核、Cordis 可逆副作用 + 响应式依赖、Host/Web 全栈同步插件化，可演化为完整桌面/Web 富应用平台。<br>• **顶级的工程可观测与多模式切换**：Append-only 日志单一事实源、毫秒级 Trajectory 甘特图、前缀缓存友好、原生支持 PTC/Minimal/Creator 预设及外部代理（Codex/Claude Code）Bundle 委派。<br>• **三者中唯一自带跨平台 OS 文件沙箱**：封装 Linux `bwrap`/Landlock、macOS Seatbelt、Windows ACL 及 SSH 远端，配合三旋钮安全配置，Fail-closed 且诚实汇报 `full`/`partial`。<br>• **中轻量/DeepSeek 生态亲和**：搭配 DeepSeek V4.1 Flash 显著胜过极简底座，且支持原生桌面 CUA 与多模型路由。 | • **默认模式 Harness Tax 极重**：Standard 34 工具跨模型成本敏感（GPT-6-astra 高达 `$21.36`，Opus 5.5 仅 `$5.25`），高压场景暴露出压缩死锁、雪球膨胀与 65K headroom 塌陷。<br>• **预览期高变更与安全限制**：全版本仍为 Pre-release（54 包锁步更新、覆写核心插件需手动合并补丁，完整源码构建约 1.5 GB），官方明示未经安全审计不得用于生产；内置沙箱仅限文件写入不管读取、网络与进程，PTC 失败不回滚已落地副作用。<br>• **生态治理与学习成本高**：野生社区插件风险混杂（依赖 `dsh.so` 等外部安全扫描），架构概念门槛显著高于 Pi 与 Freehand。 |
| **Microsoft Freehand** | • **前沿模型极致效能**：极小前缀（~0.35K tokens）+ 动态超时单 `bash` + 模型自编辑，在作者 11 组前沿设置中实现最高分、最低价与最快均值，并减少指令冲突诱发的良性误拒答。<br>• **极度轻量零依赖**：核心循环仅靠 Python 3.9 标准库，极适合塞入任意 Docker/VM 跑无头 CI、批量自动化或基准测试。<br>• **纯净 Unix 扩展与防仓库投毒**：惰性 CLI 调用 MCP 零常驻税；彻底禁止代码仓覆盖配置、Hooks 或 MCP 服务器。<br>• **范式高度可移植**：核心思想已被快速封装为 Pi / DSH / Pax 插件，便于按任务按需切换。 | • **强依赖顶级前沿模型**：一旦切换至中轻量模型（Sonnet/Sol/Flash 级别），精度立即倒挂 5–7 个百分点。<br>• **零内建安全与审批机制**：宿主机直跑风险极高，完全依赖外部容器/VM 隔离；还须警惕恶意仿冒仓库 `freehand-microsoft/freehand` 的二进制投毒。<br>• **Alpha 期工程粗糙度**：真实长任务曾因阻塞等待遭遇 Prompt Cache 午睡税（v0.1.6 刚补保活），无头模式 Hook 缺失与自编辑容错缺陷频发。<br>• **几乎无进程内/UI 扩展能力**：难以支撑团队级可视化工作台与复杂控制流插件。 |

---

## 五、为什么缺乏“专业纯 Harness 评测集”？2026 年的评测困局与破局框架

行业内“似乎缺乏一个专业的纯 Harness 能力对比评测集”的感受，精准击中了 2026 年 Agent 评估领域最底层的科学难题。学界与工程界在反复踩坑后逐渐形成共识：**不存在脱离底层模型独立排名的“纯 Harness 天梯榜”，因为模型权重与底座机制之间存在不可消除的交互耦合，任何单变量跑分都会被系统性混淆**。四大结构性障碍解释了这一困局：

1. **模型—底座协适应陷阱（Co-Adaptation Confounding）**：当今主流模型大多在特定底座的工具格式与系统提示分布上做过强化学习后训练。Hugging Face 团队在 2026 年 12 月的 `Harness Adapters` 研究中指出，直接拿未经适配的开源模型横评不同底座，测出的往往是模型“盲猜底座约定”的试错摩擦或隐蔽基础设施陷阱（如前述 DSH 65K headroom 塌陷与 Pi 16K 截断）。一旦为基座挂上针对 Pi 的轻量级 LoRA 适配器，Inkling 2 Mini 在 Terminal-Bench 2.1（1 小时限时、3 次取优）的通过率立刻从 **56.2% 跳升至 70.8%**，仅用 25 分钟就追平基座 1 小时的成绩；放宽至 4 小时后基座虽追平通过率，适配器仍少消耗 **38% 输出 Token 与 22% 工具调用**。同一底座面对适配前后的模型表现天差地别，令脱离适配态的横向评分失去绝对意义。
2. **高频版本漂移与实验复现危机**：底座代码以每周 1.5–18 个版本的速率剧烈迭代，远快于模型发版。Queen's University 团队在《*Don't Blame the Large Language Model*》（`arXiv:2607.03691`，2026 年 7 月）中锁死本地托管的 Qwen3-Next-80B-A3B 权重，连续评测了 Qwen Code CLI 的 **35 个版本**（v0.0.10–v0.10.3）在 50 道 SWE-bench Verified 题目上的表现，结果同模型解决率在 **23% 至 39%** 之间剧烈波动，且后期版本单任务 Token 消耗暴增超 **70%**（391K 升至 668K）却无净精度提升。2026 年 10 月发表的元分析（`arXiv:2610.35348`）更揭露，在统计的 **325 项 Agent 实验中仅有 15 项完整记录了受测底座的精确版本号**，115 项在更换底座的同时换了模型，导致大量公开榜单不可复现。
3. **任务跨度与上下文压力决定底座权重**：山东大学（2026 年 10 月）在 SWE-bench Verified（447 题）短周期任务上固定五款开源模型对比 Claude Code 2.1、OpenCode 1.18 与 `mini-swe-agent` 2.4.6，发现重型与极简底座的通过率几乎等效（Qwen3.6 仅差 1.8 个百分点、Qwen3.8 仅差 1.4 个百分点），差异主要体现在高达 **3 倍**的成本上。反之，UIUC 的 **HERMES** 研究（`arXiv:2610.07832`，2026 年 10 月）在 20 题全仓跨文件迁移任务 *SWE Refactor Bench* 上，依托多模型常驻代码库映射的重型底座把 GPT-5.6 Sol 的得分从 Codex 的 **6.5% 拉升至 31.0%**（代价是均价从 `$6.00` 升至 `$24.80`）。类似地，《*Same Model, Different Harness*》（`arXiv:2608.26218`，2026 年 8 月）也证实底座优化在上下文吃紧时收益显著，窗口宽裕时差距大幅收窄。换言之，短任务基准天然偏向极简底座，跨仓长程任务则偏向重型编排底座，单一难度任务集无法充当通用裁判。
4. **缓存组装与外围 Skills 的巨幅杠杆效应**：LiteLLM 团队 2026 年 10 月记录的同一模型单任务实测显示，两款底座的账单相差 **13 倍（`$9.59` vs. `$126`）**，决定性变量并非工具数量，而是前缀稳定性造成的 Prompt Cache 命中率差距（96% vs. 0%）。而在外围扩展层面，**SkillsBench**（87 题、8 领域）实测表明，加载人工精编 Skills 可把平均通过率从 33.9% 抬升至 **50.5%（+16.6 个百分点）**，但让 Agent 自行生成 Skills 反而令所有受测组合低于无技能基线 **8.1–11.5 个百分点**。

### 5.1 2026 年最接近“专业 Harness 评测”的八大破局体系

尽管尚无一榜定乾坤的纯底座排行榜，2026 年下半年已经收敛出一套“**标准化容器底座 + 控变量消融 + 多维联合指标**”的事实专业评测体系。需要自建选型评测流水线的团队，可直接复用以下八套核心基础设施与规范：

| 评测框架 / 论文（发布时间） | 定位与覆盖规模 | 解决的核心评测痛点 | 对评估 Pi / DSH / Freehand 的实操价值 |
| :--- | :--- | :--- | :--- |
| **Harbor Framework & Harbor-Index**（`arXiv:2609.04298`, 2026-09） | 标准化容器评测引擎 + 难例元数据集；适配 80+ 基准，原论文耗资超 `$30 万`完成 16 组配置 × 54 基准 × 6,627 任务 | 解决环境漂移与 Agent 篡改评测脚本作弊（v0.7.0 引入**独立 Verifier 隔离沙箱**、Oracle 基准健康自检与 ATIF 统一轨迹格式）；暴露饱和榜单盲区（在 TB 2.1 拿 >83% 的顶尖组合在 Harbor-Index 仅 28.0%） | **首选工程评测底座**：Freehand、Claude Code、Codex 等均支持 Harbor Adapter，可一键拉起隔离容器矩阵并导出可审计的 ATIF 轨迹 |
| **Terminal-Bench 4.0 / 4.1**（`arXiv:2601.11868`, 2026） | 官方全集 66 题跨 7 域（软件/科学/ML/运维/硬件/安全/媒体；Freehand 与 HarnessTax 采用其中 63 题子集），8 小时超时，v4.1 升级防篡改校验器 | 超越纯补丁生成（SWE-bench），考核真实长程终端操控；区分 `tbench.ai`（评估 Model+Harness 组合 + 成本 + 95% CI）与 `Vals AI`（锁定 `mini-swe-agent` 测模型基线） | 最适合检验超时控制、后台进程处理、长程压缩与缓存保活能力（对比时须严格核对版本号、底座标识、重复次数与置信区间） |
| **HarnessTax 评测范式**（UC Berkeley & Arena, `arXiv:2612.05657`, 2026-12） | 8 模型 × 3 底座 × 4 基准（7,092 次运行 + 7,066 份逐次计费日志）+ 5 项单组件消融 | 将评测目标从单一通过率转向**成本—成功率帕累托前沿**与**单组件归因**（量化闲置工具 Schema、子代理扇出、CodeMode、压缩强度的边际成本与收益） | **内部架构评审必用范式**：增删任何内置功能（如 PTC、Codemode、子代理）时，均应以“每解决任务真实成本”为判据 |
| **Harness-Bench**（`arXiv:2605.27922`, 2026-05 / v2 10 月更新） | 公开榜单覆盖 10 款模型与 7 款底座（Claude Code、Codex、OpenCode、OpenClaw、Hermes、Goose、NanoBot），含 274 道通用任务与 26 道多模态任务 | 量化跨模型“排名翻转（Rank Flip）”：7 款底座中有 6 款至少在某模型上登顶（如 Claude Code 配 GPT-5.6 Luna 排第 1、配 Kimi-K3 垫底），本地小模型 Qwen3.8-27B 选错底座暴跌 **39 个百分点** | 警示团队切勿照搬他厂模型排行榜，本地自托管小模型选型必须对候选底座做多组对照实测 |
| **Artificial Analysis Stirrup 与 Coding Agent Index**（v2, 2026-12） | 旗下 GDPval-AA、APEX-Agents-AA、MKA 等统一基于开源固定底座 **Stirrup**；Coding Agent Index 横向测试 14 款编码底座 | 以固定开源 Stirrup 剥离底座干扰测模型，同时以 14 底座矩阵量化编码底座分化（Codex 配 GPT-6 Luna 夺冠但配 GLM-5.3-Flash 垫底；Pi 与 ZCode 得分持平但成本差 **8.5 倍**） | 提供“锁底座测模型”与“锁模型测底座（含 Pi 经济性基线）”双重视角的公开第三方对照标尺 |
| **HAL（Holistic Agent Leaderboard）**（Princeton, ICLR 2026） | 标准化、成本感知的第三方评测框架（`princeton-pli/hal-harness`），覆盖 9 大基准、2.1 万至 2.6 万余次 rollout | 率先建立开源跨基准的成本感知统一脚手架，支持多脚手架对比与基于 LLM 的轨迹日志自动化错误分析 | 适合学术与工程团队在统一计费与日志口径下横向复现多底座实验 |
| **When Agents Fail 双维框架**（Zhang et al., `arXiv:2610.32483`, 2026-10） | 覆盖 6 类交互套件（SWE-bench-45、TB2、VitaBench、LOCA-Bench、ClawMark、AgentSkillOS） | 将**任务达成率**与**操作有效性（Valid Completion Rate, VCR）**解耦，识别“异常崩溃却侥幸得分”或“操作干净但任务未成”，把底座难度刻画为模型—底座交互成本 | 精准捕获 DSH 压缩死锁、Pi 大图撞限或 Freehand 崩溃清档等“操作失效型”故障，防止单一 Pass/Fail 掩盖系统脆性 |
| **参考底座四原则 & Harness-Aware 五准则**（`arXiv:2610.35348` & Vector Institute, 2026-10/12） | 方法论元规范（汇总 325 项实验与 231 篇研究） | 确立科学评测硬门槛：**精确锁定底座版本号**、**扩展独立版本化**、**跨模型家族复验**、**匹配 Token/时间/调用预算**及**开源可审计** | 规避团队内评中“只测单模型、不锁版本、不算账单、不报方差”的常见失真 |

值得注意的是，前沿社区还开始涌现**自动化底座优化（Meta-Harness / AutoAgent）**方向——将 Harness 本身视为可由 Agent 依据执行轨迹自动改写、压测并择优保留的优化目标（例如开源项目 AutoAgent 仅经 24 小时自动调优便在 SpreadsheetBench 取得 96.5% 并在 Terminal-Bench 上追平手工工程方案），但目前仍分散在独立实验项目中，尚未凝聚成统一的评测与演进平台。

---

## 六、工程选型指南与自研底座架构建议

面对三款定位鲜明的开源底座，务实的技术选型应依据**主力模型层级、安全隔离归属、前端交互诉求与二次开发预算**做出取舍：

1. **首选 Pi（建议锁定 v1.5+）的场景**：当你追求**生产级稳定、开箱低成本、且高度可编程的终端/SDK 核心引擎**。特别是在受控内网或本地模型环境（依托单开关 `PI_OFFLINE=1` 与 9 类资源仓库信任门禁），希望用少量 TypeScript 扩展定制工具、QuickJS Codemode MCP 编排、审批守卫或自定义 TUI，或需要将 Agent 嵌入自有应用（含探索实验性 `Pi Durable` 长时恢复）时，Pi 兼具最高成熟度与帕累托效率。落地时建议通过扩展补齐**图片自动缩放**、**默认命令超时**与**显式 Skills 白名单**，并在不可信代码仓中配合 Docker 或 Gondolin 微虚机运行。
2. **首选 DeepSeek Harness（DSH）的场景**：当你需要的不是单一命令行编码助手，而是**可深度定制 Web/Desktop 富交互界面的全栈工作台或动态热插拔多 Agent 平台**——例如要挂接自定义侧边栏面板、重构会话卡片视图、接入持久记忆/任务看板插件、复用统一 OS 文件沙箱，或主力运行 **DeepSeek V4/V4.1 中轻量模型**（结构化脚手架收益显著）时，Cordis 的全栈扩展上限无可替代。落地时务必避免用默认 34 工具 Standard 预设直连昂贵跨厂旗舰模型，按任务切换至 **PTC**、**Minimal** 或挂载 **`dsh-freehand` 预设**；接入 128K–256K 窗口模型时须核查并下调默认 65K 压缩缓冲，盯防压缩死锁与检查点滚雪球；且在完成正式版稳定化与安全审计前，**不可单靠内置文件沙箱将其直接暴露于不受控生产网络**。
3. **首选 Freehand（建议 v0.1.6+）或采用“宿主寄生”折中方案的场景**：当你手握顶级旗舰模型配额，且已建有成熟的 **Docker / QEMU / 云沙箱外部隔离基础设施**，目标是在无头 CI、批量科研或终端自动化中压榨最高上限与最低单价时，零依赖的 Freehand 是极佳执行器。若团队已在使用 Pi 或 DSH，则往往**无需单独维护第三套运行时**——直接装载社区插件 `pi-freehand` 或 `dsh-freehand`，既能在跑前沿强模型时一键切入极简单 Shell 模式省下可观账单，又能保留宿主已建好的审计日志、企业连接器与安全控制面。

> [!tip] 下一代架构融合演进趋势
> 从更长远的架构演进看，三款底座的实测交锋与社区相互移植（`pi-freehand`、`dsh-freehand`）清晰指向下一代高扩展性 Agent Harness 的融合终态——**“工程外壳平台化（DSH / Pi 的插件体系、可回放审计日志、沙箱与多端 UI）+ 运行态脚手架随模型能力自适应退火（Adaptive Scaffolding Annealing）”**：当任务路由至中轻量模型或本地小模型时，自动挂载结构化工具集、计划与压缩护栏充当“拐杖”；当切换至顶级前沿旗舰模型时，动态退火为 Freehand 式的极简描述提示、自定超时单 Shell 与自编辑上下文，从而在破除“牢笼”与压降成本之间取得动态最优解。

### 自研或深度定制 Agent Harness 的五条黄金工程清单

1. **严守静态前缀红线**：将默认暴露的工具面压至最小，扩展能力与外部 MCP 统一走延迟发现（Tool Search / CLI 惰性调用）或沙箱代码化编排（Codemode / PTC），子代理保持显式按需启用，杜绝隐形“底座税”。
2. **将 Prompt Cache 亲和性提升为一级指标**：保证系统前缀跨轮与跨会话字节级稳定（严禁写入会话级绝对路径或动态时间戳），对超过缓存 TTL 的阻塞命令内置低成本保活机制（如 240 秒心跳）或异步作业唤醒。
3. **彻底解耦“安全隔离”与“策略/UI 编排”**：正则匹配式的命令钩子只是防误操作护栏而非安全边界；硬隔离必须下沉至 OS 沙箱或容器/微虚机，且代码仓内文件绝不允许自动改写配置、Hooks 或 MCP 凭据。
4. **坚持 Append-Only 日志作为单一事实源**：无论是树状分支（Pi）还是可逆表面替换（DSH），只有确保全部模型可见状态均可从日志确定性重建，长程压缩、错误恢复与轨迹审计才不会沦为难以排查的黑盒死锁。
5. **建设微型 Harbor 回归门禁**：每次给底座增加提示段落、工具集、压缩阈值或编排层，都固定代表性模型（同时包含强模型与轻量模型）回归测试“**通过率 + 操作有效性 VCR + 每解决任务真实账单**”，用实证数据判定该特性究竟是模型的“拐杖”还是“牢笼”。

---

## 参考资料

### 官方仓库与核心文档

- **Pi (`earendil-works/pi`)**：[GitHub 仓库](https://github.com/earendil-works/pi) · [Extensions 文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) · [MCP / Codemode 文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md) · [Session Format](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/session-format.md) · [Pi Roam](https://github.com/earendil-works/pi/blob/main/apps/roam/docs/pi-roam.md)
- **DeepSeek Harness (`deepseek-ai/deepseek-harness`)**：[GitHub 仓库](https://github.com/deepseek-ai/deepseek-harness) · [Architecture](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md) · [Cordis Primer](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cordis-primer.md) · [Sandbox 文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/sandbox.md) · [Compaction](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/compaction.md) · [SAFETY.zh.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/SAFETY.zh.md) · [dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/main/docs/003-execution.md) · [dsh-freehand](https://github.com/overboming/dsh-freehand)
- **Microsoft Freehand (`microsoft/FreeHand`)**：[GitHub 仓库](https://github.com/microsoft/FreeHand) · [Usage](https://github.com/microsoft/FreeHand/blob/main/docs/usage.md) · [Config & Hooks](https://github.com/microsoft/FreeHand/blob/main/docs/config.md)

### 核心论文与独立实证评测

- Microsoft Research, *Freehand: The Bitter Lesson Comes to Agent Harnesses*, `arXiv:2612.02442`（[Abstract](https://arxiv.org/abs/2612.02442) / [v2 HTML](https://arxiv.org/html/2612.02442v2)）
- DeepSeek AI & Peking University, *A Programming Paradigm for Spatiotemporal Composability*（Cordis）, `arXiv:2608.25512`（[arXiv](https://arxiv.org/abs/2608.25512)）
- UC Berkeley & Arena, *HarnessTax*, `arXiv:2612.05657`（[PDF](https://arxiv.org/pdf/2612.05657) / [Project Page](https://harnesstax.github.io/)）
- Misha Strebkov, *Freehand vs. Claude Code on Real NATS Bugs*（[博文](https://strebkov.dev/posts/freehand-vs-claude-code/)）
- Hugging Face, *Harness Adapters for All*（[Blog](https://huggingface.co/blog/harness-adapters-for-all)）
- *Harbor Framework & Harbor-Index*（`arXiv:2609.04298`） · *Terminal-Bench*（`arXiv:2601.11868`） · *Harness-Bench*（`arXiv:2605.27922`, [arXiv](https://arxiv.org/abs/2605.27922)） · *Don't Blame the Large Language Model*（`arXiv:2607.03691`, [HTML](https://arxiv.org/html/2607.03691v1)） · *Same Model, Different Harness*（`arXiv:2608.26218`, [arXiv](https://arxiv.org/abs/2608.26218)） · *When Agents Fail*（`arXiv:2610.32483`, [HTML](https://arxiv.org/html/2610.32483v1)） · *Harness-Aware Evaluation*（`arXiv:2610.35348`, [Vector Institute](https://vectorinstitute.github.io/harness-aware-evaluation/)）
- *Artificial Analysis Intelligence Benchmarking*（[Methodology](https://artificialanalysis.ai/methodology/intelligence-benchmarking)） · *Coding Agent Harness Benchmark 2026*（[BenchGen](https://benchgen.com/blog/coding-agent-harness-benchmark-2026)） · *HAL (Holistic Agent Leaderboard)*（[Princeton](https://sage.cs.princeton.edu/trends/)）
