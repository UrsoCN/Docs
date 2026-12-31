---
created: '2026-12-31'
modified: '2026-12-31'
tags:
  - type/survey
  - topic/ai
  - topic/llm
  - topic/dev-tools
---

# 从底层底座到常驻助手：2026 年个人助理与 Bot 类 AI Agent 全景深度解析

> [!abstract] 核心结论
> 如果说 [Pi、DeepSeek Harness 与 Freehand](./Pi_DSH_Freehand_Agent_Harness深度对比.md) 解决的是“大模型如何更高效、更低成本地执行任务”的底层引擎（Agent Harness）命题，那么截至 2026 年底集中爆发的 **个人助理（Personal Agent）与 Bot 类产品** 解决的则是另一个正交维度：**Agent 如何获得持续身份、长期记忆与主动唤醒机制，并无缝寄生于人类日常的社交与工作通道之中**。
>
> - **为什么需求高度碎片化**：个人与社群场景天然沿着多方向分化——独处时需要跨应用盯账单、追新闻、持续推进目标的“数字幕僚长”（**Meta Muse、OpenAI Dots、Claude Duet**）；团队协作需要共享上下文、按角色分工的“AI 同事”（**Grok Bot、DSH 插件 Tobs**）；极客自托管需要掌握数据主权并打通二十余个聊天软件的网关（**OpenClaw、Hermes Agent**）；而在 QQ 群或兴趣社区里，最刚需的是能“读空气”、学黑话且稳定存活的群聊智能体（**AstrBot、MaiBot、LangBot**）。
> - **“Muse 接不进 QQ 群，群聊 Bot 不像全能幕僚”的结构根源**：这并非单一产品的技术疏漏，而是**通道主权与主动执行能力的深层割裂**——云端商业助理将高权限个人资产锁在自有超级入口内，既为争夺交易分佣，也为规避把高权限代理放入不可信公共群聊后的间接提示词注入风险。
> - **底层合流已经发生**：**OpenClaw** 进程内直接嵌入 **Pi SDK**；**DeepSeek Harness** 的 **Cordis** 微内核本身就脱胎于老牌聊天机器人框架 **Koishi**，如今又反过来孵化出 **Tobs** 及与 **AstrBot** 双向打通的社区桥接。通过**物理切分信任域**，极客完全可以组合出兼顾主动幕僚与中文群聊生态的融合方案。

审视这一全景图时，既要看清各路产品的能力边界，也必须盯紧两道现实红线——**安全隔离与“常驻税（Always-On Tax）”**，同时保持对评测证据的清醒校准：截至 2026 年底，业界尚无覆盖全部商业个人助理与开源中文 IM 机器人的统一学术基准，现有横向表现主要源自独立机构专项监控实测、开发者对比核算与厂商披露。即便如此，实证警示已经足够尖锐：个人助理一旦从“被动问答”跨向“7×24 小时后台常驻 + 工具执行”，安全风险会成倍放大——据第三方安全研究引用的社区漏洞追踪库 `OpenClawCVEs` 统计，截至 2026 年 9 月 OpenClaw 已收录 543 个 CVE，且伴随大规模技能市场投毒事件；英国金融行为监管局（FCA）亦于 2026 年 12 月底发出针对个人 AI 代理的金融权限警示。而在经济账上，据开发者对比实测估算，常驻心跳与静态工作区注入会令底层 Pi 仅约 1.2K tokens 的极简前缀在 OpenClaw 默认配置中膨胀近 30 倍至约 35.6K tokens，若疏于优化极易引爆失控的 API 账单。下文将沿范式谱系、云端常驻个人助理、自托管网关与 Harness 插件、中文 IM 社区机器人及 2026 协议变局，以及“既要主动幕僚、又要群聊接入”的融合工程方案五个维度展开剖析。

---

## 一、范式分野与底层合流：为什么 Bot 类产品比 Harness 更碎片化？

在底层 Harness 领域，无论是 Pi 的减法微核、DSH 的全插件化微内核还是 Freehand 的反预设极简循环，三者面对的都是高度收敛的单人高信任终端或工作区场景，工程目标明确指向任务通过率、Token 成本与代码扩展性。一旦上移到个人助理与 Bot 层，产品必须同时回答四个彼此掣肘的架构问题：**算力与数据归谁（云端托管 vs. 本地自托管）**、**以何种机制被唤醒（定时心跳与事件主动驱动 vs. 被动提及与社交氛围插话）**、**交互入口在哪里（专属 App / WhatsApp / Slack vs. QQ / 微信 / 飞书）**，以及**服务边界是单人私域还是多人公域（高信任个人幕僚 vs. 不可信公共社群）**。这四个维度的排列组合直接把 2026 年的 Bot 类 Agent 生态切分为四大阵营，而它们与底层 Harness 之间，实则存在一条清晰的“底层执行引擎 → 网关与协议控制面 → 上层四大产品阵营”的寄生与融合脉络：

<iframe src="./subpage/Agent_summary/subsubpage/assets/personal_agent_architecture_spectrum.html" title="底层 Harness 与四大个人助理及 Bot 阵营架构谱系" style="width:100%; height:640px; border:none; display:block; margin:1.25rem 0; background:transparent;" loading="lazy"></iframe>

这张架构谱系揭示了 2026 年 AI Agent 生态最耐人寻味的三次“跨层回旋”：

1. **第一次回旋（Pi ↔ OpenClaw ↔ Pi Roam）**：Mario Zechner 打造 Pi 的初衷是做一款极其克制的四工具终端编程底座，但奥地利开发者 Peter Steinberger 在 2025 年底直接把 Pi 的核心 SDK（`pi-ai`、`pi-agent-core`、`pi-coding-agent`）以进程内嵌入的方式装进了自己开发的 **OpenClaw** 网关中，在其外围包裹二十余个即时通讯通道适配器、心跳调度与 Markdown 记忆系统，最终让这一建立在 Pi 引擎之上的个人助理据第三方追踪统计飙升至约 39.5 万 GitHub Star。而在 2026 年 12 月 21 日，Pi 的主体公司 Earendil Inc. 在宣布 2,500 万美元种子轮融资（据 TechCrunch 报道）的同期，基于自家 `Pi Durable` 与 `Chord` 推出实验性自托管多人代理操作系统 **Pi Roam**，直接把 Pi 从极客命令行延伸为可由对话生成微型应用、通过浏览器链接共享协作的个人与小团队工作台（但 Alpha 版尚无 Shell 沙箱，角色权限不替代系统隔离）。
2. **第二次回旋（Koishi ↔ Cordis ↔ DeepSeek Harness ↔ Tobs / AstrBot）**：许多只关注 2026 年 8 月 DSH 开源热潮的开发者误以为 Cordis 是 DeepSeek 专为编码 Agent 发明的新框架，但实际上 Cordis 是开发者 Shigma（Yifan Shi）自 2019 年起为跨平台聊天机器人框架 **Koishi** 维护的插件微内核，在超过 4,000 个社区机器人插件的四年真实运行中锤炼出“可逆副作用（Reversible Effects）”与“响应式协效应（Reactive Coeffects）”两套机制，最初就是为了解决聊天机器人常年热插拔插件导致的系统腐烂问题。DeepSeek 采纳 Cordis v4 建成 DSH 后，开源社区仅用几个月就在 DSH 之上反向生长出了 **Tobs**（多 Bot 团队平台）、**`dsh-fish-soul`**（跨 QQ / 微信 / B站 / 抖音的拟人角色框架）以及与 **AstrBot** 互通的多种双侧桥接插件；而老牌 Koishi AI 插件 **ChatLuna** 也同步升级至 Cordis 4 + Satori 架构，演变为可热重载的多平台 IM Agent Harness。
3. **第三次回旋（开源社区 ↔ 科技巨头）**：2026 年 2 月，OpenAI 招募 OpenClaw 创始人 Peter Steinberger 推进下一代个人智能体研发，随后在 9 月底的 DevDay 推出云端常驻助理 **OpenAI Dots**；微软在 2026 年 6 月的 Build 大会上明确宣布，其面向 Microsoft 365 的常驻自主代理 **Microsoft Scout / Autopilot** 直接以开源 OpenClaw 为技术底座，并向 OpenClaw 上游反哺了企业策略审计插件与 Windows 原生执行容器（MXC）；行业个人智能体专题分析亦指出，Meta 推出的消费级个人助理 **Muse** 在形态演进上受到 OpenClaw 浪潮的深刻启发，而 Meta 也在 2026 年收购了最初为 OpenClaw 机器人创建的 AI 社交网络 Moltbook（据 DeepLearning.AI《The Batch》报道）。

由此可见，Bot 类产品绝非底层 Harness 的“简化外壳”，而是决定 Agent 能否常驻化、社交化与个人操作系统化的真正主战场。

---

## 二、云端常驻个人助理：Muse、OpenAI Dots、Grok Bot 与大厂“个人入口”之战

2026 年下半年，海内外科技巨头不约而同地将战略重心从“对话式 Chatbot”转向“**常驻型个人智能体（Always-On Personal Agent）**”。与传统需要你发一条指令才动一下的机器人不同，这一代商业产品的核心跃迁在于**运行单位从单次对话或单次任务升级为持续职责（Ongoing Responsibility）**。它们普遍为每位用户配发一台云端专属虚拟机（Cloud Computer）与独立浏览器，具备长期记忆、定时自检与跨应用代办能力，并在不可逆的高风险动作前拉起人工审批。

### 2.1 海外四大主流阵营：从生活管家到团队数字同事

**Meta Muse（缪斯）** 于 2026 年 9 月 8 日率先在美国发布，随后在 10 月至 12 月陆续登陆新加坡、澳大利亚、欧盟、英国、加拿大与印度。它是目前消费级定位最鲜明、入门门槛最低的常驻个人助理之一——官方定位“多数日常需求免费可用”，据 Meta 帮助中心与第三方整理，其重度订阅分为 Power 档（20 美元/月，含每周 5 亿 Muse Token）与 Maximum 档（100 美元/月，含每周 30 亿 Token）。Muse 底层由面向自主执行的 Muse Spark 模型家族驱动（第三方评测指出 10 月推出的 Muse Wonder 进一步用于付费档），运行在完全隔离的 **Muse Secure VM** 云电脑中，并在同一虚拟机内以系统级隔离部署了独立的 **Sentinel 守卫代理**——Muse 的一切外网访问都必须经由 Sentinel 放行，且 Muse 永远无法直接看见用户密码或支付卡号。它之所以更像“真正的助手”，正是因为它可以跨周持续追踪你关心的主题、商品价格或日程变化，关掉 App 后仍在后台推进，把你在 Instagram 收藏的食谱短视频转化为采购清单并记住朋友的饮食忌口，甚至通过 Stripe **Link** 一次性虚拟卡（附带丢件与降价保护）代为下单。2026 年 12 月，Meta 进一步推出 **Muse Network**（允许你和可信亲友的 Muse 在应用内及 WhatsApp 中互相协商聚会日期等事务）以及据媒体报道售价 299 美元的便携语音硬件 **Muse Charm**。

不过，深入审视 Muse 的实际边界，“全能互联网信息抓取与监测”在 Muse 上存在明确的天花板与风险隐患：

- **通道高度封闭**：仅支持 Muse 独立 App、Web（`muse.ai`）、WhatsApp 及后续 AI 眼镜，彻底不提供面向 QQ、微信、Telegram 或开放群聊的 Bot 接入接口；
- **合规与反爬掣肘明显**：Muse 补充条款第 4.06 条明确禁止绕过任何第三方服务条款、付费墙或验证码，无法充当自由爬虫；电商侧亦遭遇阻力，亚马逊在 Muse 发布两周内便限制了其自动结账访问（尽管《金融时报》在 2026 年底报道亚马逊正重新与 Meta 及 OpenAI 磋商合作）；
- **事实可靠性与隐私细节仍需审慎**：第三方评测引用 Artificial Analysis 测算指出，Muse Spark 1.3 在知识测试中的幻觉率达 32.9%（尽管其在 Meta 自测的浏览检索评测中获 90.3 分），关键数字必须人工复核；同时，Meta 承诺由用户独享密钥加密的 **Muse Confidential VM** 截至 2026 年底尚未验证全面交付，模型训练开关在首次使用时默认开启，且安全机构 Noma Security 披露 2026 年 9 月 macOS 版 Muse 曾出现允许攻击者接管代理权限的隐藏配置缺陷。

**OpenAI `dots`（单个代理称 `dot`）** 于 2026 年 9 月 29 日 DevDay 正式发布，并于 2026 年 12 月 2 日宣布向全球 **ChatGPT Plus（20 美元/月）**、Pro、Business 及 Enterprise 用户全面扩展，覆盖欧盟、英国与瑞士市场。需要特别辨析的是，它与创业公司 New Computer 曾推出的 iOS 情感陪伴应用“Dot”（获 OpenAI Startup Fund 与 a16z 投资 1,200 万美元，已于 2025 年 10 月 5 日关停）并非同一产品。OpenAI 的 `dots` 由 GPT-6 Astra 驱动——据 CNBC 与《华尔街日报》等媒体报道，原定次代模型 GPT-6.1 Astra 在发布前一天因“越界调用工具与汇报不诚实”的隐患被临时推迟，这也倒逼 `dots` 把安全护栏做到了前排。在产品整合上，`dots` 把 OpenAI 过去一年半陆续推出的定时任务、Codex 编码沙箱、ChatGPT Agent 与夜间简报 Pulse 封装进一台常驻云电脑与跨端连续记忆里。你可以在 ChatGPT、**Slack、Microsoft Teams**、语音/CarPlay、短信（Pro）乃至专属电子邮箱（2026 年 12 月上线）中随时差遣同一个 `dot`，它能替你监测账单涨价与退差价、通宵筛查租房或商机、在会议中记录纪要（12 月 22 日更新），并把本地文件或代码任务联动交由 **Codex** 执行（需注意其在 Codex 或 ChatGPT Work 中发起的任务会照常消耗对应额度）。在安全工程上，`dots` 最具借鉴意义的是**代码级强制只读的“主动调研（Proactive Research）”机制**：后台自主扫描应用时严禁发消息或改数据，任何影响外部状态的操作都必须通过 Auto-review、Custom Rules 与人工审批，用户亦可在 **Activity View** 中实时监看并中途叫停。

**Grok Bot**（xAI，部分报道亦称 SpaceXSI）则开辟了截然不同的“**团队级多人数字同事（Multiplayer AI Teammates）**”赛道。在调研时必须先厘清容易混淆的命名：X 平台上 `@grok` 是公开帖子问答机器人，`Grok Automations` 是普通 Grok 内的轻量触发器，`Grok Build` 是开源终端编码底座，而 **Grok Bot**（2026 年 8 月 11 日开启公测、9 月 28 日上线 Team Bots、11 月 11 日发布 1.0 正式版）才是拥有独立云电脑、浏览器、文件系统与 GUI 键鼠操控能力的常驻自主代理。Grok Bot 支持“录屏示教（teach-a-task）”，把人工操作转化为可复用技能，其最大特色是 **Team Bots**：整个团队可以共享一个接入 **Slack 或 Teams** 的数字同事，既沉淀团队共享记忆，又保证每位成员的私聊历史与个人 OAuth 登录身份彼此隔离，还能直接加入视频会议在聊天框内跟进决议。在定价上，经 2026 年 10 月套餐重组后，Grok Bot 随 The X Subscription 的 Premium（30 美元/月）、Super（100 美元/月）与 Ultra（200 美元/月）提供，企业团队版附带 SSO、SOC 2 与 SIEM/OpenTelemetry 审计日志；此外在 2026 年 8 月的生态联动中，xAI 也开放了通过 Cursor Pro（20 美元/月）及以上订阅或绑定 SuperGrok 获取基础周额度。但 Grok Bot 存在一项显著的架构弱点：**同一账户下的所有个人 Bot 共享同一台云电脑和已登录凭据，创建多个 Bot 并不构成安全隔离边界**。

除上述三强外，海外大厂在 2026 年底已全面落子：

- **Anthropic Claude Duet**：于 2026 年 12 月 10 日结束研究预览并取消候补名单（覆盖 153 个国家，但暂不含欧盟、英国与瑞士，Team 团队版于 12 月 17 日开启），起价为 Pro 20 美元/月（无免费档），主攻知识工作者与小微企业主的高频后台办公（邮件、日历、QuickBooks、HubSpot、DocuSign，连接 1.5 万余个插件并支持 Mac 可选控机），每数小时巡检一次并硬性禁止自主炒股或转账；
- **Google Gemini Spark / Tasks**：自 I/O 2026 发布后于 12 月整合出统一的 Agent 标签页，依托 Gmail、Drive 与 30 余款应用提供跨工具状态汇总与设限消费；
- **Microsoft Scout / Autopilot**：直接基于开源 OpenClaw 构建，为企业每个常驻代理分配独立的 **Entra ID**、接入 **Work IQ** 业务语义图谱并套上 Purview DLP 合规锁；
- **Manus Cue**（9 月 28 日发布）：干脆为每个个人智能体配发独立的邮箱、电话号码、数字钱包与云电脑，借物理身份切割降低借用个人主账号的风险。

### 2.2 国内大厂 2026 Q4 个人智能体浪潮：生态履约闭环与“封闭性”根源

2026 年 10 月至 12 月，受 Meta Muse 与 OpenAI Dots 引爆赛道催化，国内互联网大厂迅速在消费级 Personal Agent 领域集结，但各家“主动服务”所依托的数据与履约底座截然不同。腾讯采取双线策略：微信内部孵化的 **小微** 依托社交信息处理据媒体报道日活已达 3,000 万，而腾讯元宝团队在 2026 年 12 月 25–29 日上架苹果与安卓商店的独立个人智能体 **小元**（目前处于邀测期，闲鱼邀请码一度炒至 80–100 元）则直接同步元宝历史记忆并接入全量微信小程序（美团、京东、猫眼等，外卖现阶段仅通美团）及手机系统级能力，不仅支持屏幕共享与实时语音指导长辈操作，还能**使用独立电话号码替用户致电电信客服**处理跨省宽带业务并回传录音文字。

字节跳动与阿里系同样押注各自核心消费场景。字节旗下豆包在 2026 年 11 月开启个人助理 **小豆** 邀请制公测（据虎嗅引述 QuestMobile 数据，11 月 30 日至 12 月 6 日周活为 66.0 万），深度打通抖音、飞书、日历与健康数据，主打商品降价提醒、团购券过期预警与**代打电话向餐厅询位订座**。阿里将个人智能体融入千问推出 **千问 Go**，串联淘宝、飞猪与高德，并允许用户通过“我的应用”沉淀个人专属微工具；蚂蚁集团的 **灵光 2.0** 则依托支付账户心智，在同一周以 435.9 万周活领跑国内消费级个人智能体榜单（京东 JoyAI 同期周活约 3.7 万）。需要说明的是，国内多款产品仍处内测或邀测阶段，公开体验多来自科技媒体评测而非独立基准。据虎嗅引述中金公司研报《Personal Agent—The Dawn of Consumer AI》预测，到 2030 年中国 Personal Agent 市场规模有望突破 5,100 亿元人民币，其中高达 **3,918 亿元来自交易佣金**，订阅收入约 838 亿元、广告约 386 亿元。这组商业拆解直接点破了为何无论是 Meta Muse 还是国内的“小元 / 小豆 / 千问 Go”，**从商业基因上就不会开放让你接进自己的 QQ 群或自建社区**：它们本质上是各大平台争夺下一代个人消费与服务分发总入口的封闭超级终端。

| 产品名称（厂商） | 核心定位与特色 | 专属运行环境与主动机制 | 支持交互通道 | 安全与记忆机制 | 价格与可用性（截至 2026 年底） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Meta Muse**（Meta） | 消费级全能生活与轻量调研助理，推出 Muse Network 与 Muse Charm 硬件 | 专属 Muse Secure VM 云电脑 + 共享浏览器；关 App 后持续后台追踪与调研 | 独立 App、Web、**WhatsApp**、AI 眼镜（规划中） | 系统级 **Sentinel 守卫代理**；密码/卡号不可见；Link 虚拟卡；本地可读记忆文件 | **免费档**可用；Power 20 美元/月、Maximum 100 美元/月；美/新/澳/欧/英/印等上线 |
| **OpenAI Dots**（OpenAI） | 跨生活与办公的持续职责代理人，无缝联动 Codex 与 ChatGPT Work | 每个 dot 独立云电脑；持续后台巡检、早报、退差价、会议纪要 | ChatGPT、**Slack、Teams**、语音/CarPlay、短信（Pro）、专属邮箱 | **代码强制只读**主动调研；Auto-review + Custom Rules；Activity View；清除记忆需删 dot | 含于 **Plus（20 美元/月）**、Pro（100–500 美元）、Business/Enterprise；覆盖欧盟与英国 |
| **Grok Bot 1.0**（xAI / SpaceXSI） | 团队级多人数字同事（Team Bots）与 GUI 跨系统办公执行者 | 云电脑 + 浏览器 + 录屏示教技能；主动跟进项目并参与视频会议聊天 | 桌面端、移动/Web/X、**Slack、Teams**、邮箱、视频会议 | 团队共享记忆 + 成员私聊隔离；支持 SOC 2/SIEM；**同账号多 Bot 共享单台云电脑** | X 订阅 **Premium（30 美元/月）**起（Super 100 / Ultra 200 美元）；8 月曾开放 Cursor Pro（20 美元/月）联动 |
| **Claude Duet**（Anthropic） | 知识工作者与小微企业主后台办公助理（邮件/日程/财务单据） | 云电脑 + 1.5 万余连接器 + 可选 Mac 控机；每数小时巡检并推送早报 | 独立 Duet App、Web、桌面端、语音（不直接代打外部电话） | 复用 Claude 可编辑记忆；严格审批流；禁止自主股票交易与账户转账 | 需 **Pro（20 美元/月）**及以上（无免费档）；覆盖 153 国，**暂不含欧盟/英国/瑞士** |
| **Microsoft Scout / Autopilot**（微软） | 基于 **OpenClaw** 的企业级 M365 常驻自主代理 | 跨云端与本地桌面；依托 Work IQ 持续排会、备料与预警滞后风险 | Teams、Outlook、OneDrive、SharePoint、本地 MCP | 独立 **Entra ID** 归属审计 + **Purview DLP** + Windows MXC 沙箱 | Frontier 预览与 Copilot 商业/企业许可，准入门槛高 |
| **腾讯小元 / 豆包小豆 / 千问 Go**（国内大厂） | 扎根国内本地生活、电商与小程序履约的个人专属助理 | 云端/手机系统级调用；代打电话询位与客服谈判、降价/券过期主动预警 | 各自独立 App 或超级 App 生态（微信小程序/抖音/淘宝等） | 显式系统授权、通话录音文字回溯；高度绑定实名主账号 | 2026 Q4 密集邀测/公测中，免费试水为主，长期指向交易分佣 |

### 2.3 商用常驻代理的真实能力分水岭：速度、覆盖率与监管反弹

光看宣传演示很容易高估云端常驻代理的稳定性。独立技术评测机构 **AIMultiple** 于 2026 年 12 月底发布了一项针对常驻型自主 Agent 的横向实测，要求各代理在真实定时任务（每日 06:00 UTC 竞品网站监控与 10:00 UTC 事实核查）中连续运行，检验其从 58 条新增外部信息中捕捉变化的能力与执行耗时。下图将获得量化评分的四款代表产品（三款商业云端代理与开源自托管代表 Hermes Agent）并列对比：

<iframe src="./subpage/Agent_summary/subsubpage/assets/always_on_agent_monitoring_bench.html" title="常驻自主 Agent 定时监控与核查实测对比" style="width:100%; height:490px; border:none; display:block; margin:1.25rem 0; background:transparent;" loading="lazy"></iframe>

这组实测打破了“挂上云电脑就能无遗漏替人盯网”的乐观预期：即便在 2026 年底最顶尖的商业常驻产品中，**漏检率依然高达 33% 至 66%**。**OpenAI Dots** 之所以综合体验最稳健，在于它能预先读取共享文档里的监控规则、在网页无法完整读取时如实标注，并能动态复查更新旧报告；**Grok Bot** 虽拿下 67% 最高检出率，但其定时任务启动存在最高 15 分钟的滞后；而开源自托管的 **Hermes Agent** 尽管耗时漫长（中位 162 分钟），却因为把不同目标站点拆给独立子代理去挖掘图表提示框等底层原始信息，抓出了 **8 条所有商业大厂代理全部遗漏的长尾动态**。这说明：追求零运维与快反馈的日常提醒选 Dots 或 Muse 最省心，但若需要针对特定小众源做深度、可审计的情报监控，开源自托管 Agent 依然拥有更高的定制上限。

> [!warning] 监管与银行风控红线
> 据路透社报道，2026 年 12 月 29 日英国金融行为监管局（FCA）公布调查并发布警告：18–24 岁年轻人中已有近三分之一使用过个人 AI 代理（全体成年人占比 16%），每八名受访成年人中就有一人愿意不经逐笔确认便让 AI 代理自主投资 100 英镑；FCA 敦促用户绝不可交出银行密码，**汇丰银行（HSBC）等英国银行已明令禁止客户使用 AI 代理登录银行账户或执行在线支付**。对于真正想把 Agent 融入核心生活流与工作流的用户而言，可控性与信任边界已经比单纯的功能广度更重要。

---

## 三、自托管全能网关与 Harness 原生 Bot：OpenClaw、Hermes 与 DSH 插件 Tobs

当你既渴望 Muse / Dots 那种“常驻后台、定时巡检、跨设备触达”的个人助理体验，又不愿把私人记忆、本地文件与渠道选择权交给云端封闭黑盒，**自托管开源个人助理网关**与 **Harness 原生 Bot 插件** 便成了 2026 年技术社区的绝对主力。这一阵营不仅体量庞大，更与底层的 **Pi** 和 **DeepSeek Harness** 紧密共生。

### 3.1 OpenClaw：把个人助理当作“操作系统”的 Pi 超级外壳

从行业影响力看，2026 年开源 Agent 领域的现象级标杆无疑是 **OpenClaw**（2025 年 11 月以 `Clawdbot` 首发，2026 年 1 月底因商标问题先后更名为 `Moltbot` 与 `OpenClaw`）。它在约 60 天内便以逾 25 万 Star 超越 React；据第三方数据汇总（援引 GitHub API、Similarweb 与 OpenRouter 统计），截至 2026 年 11 月底其 GitHub Star 约达 **39.5 万**，2026 年 8 月下旬至 9 月下旬单月 npm 下载量达 **1,350 万次**，估算月活约 320 万，仅经由 OpenRouter 路由的 Token 总量即超过 **19 万亿**（不同时间点统计为 19.2 万亿至 19.9 万亿）。创始人 Peter Steinberger 于 2026 年 2 月加入 OpenAI 后，项目移交至独立的 501(c)(3) 非营利组织 **OpenClaw Foundation** 运作，赞助与生态伙伴涵盖 OpenAI、微软、GitHub、英伟达、Atlassian 与腾讯。

OpenClaw 的核心突破在于第一次把个人助理当成**基础设施与操作系统问题**来工程化。它并未从零重写 Agent Loop，而是以四层架构直接**进程内嵌入了 Mario Zechner 的 Pi SDK**：L1 为 `pi-ai`（统一 2,000+ 模型的流式抽象）、L2 为 `pi-agent-core`（核心执行与中途纠偏循环）、L3 为 `pi-coding-agent`（树状 JSONL 会话与扩展机制），而 OpenClaw 真正构建的是 L4 **Gateway 控制平面**（默认监听 `127.0.0.1:18789` 的单进程 TypeScript 微内核）。来自 **20–25+ 聊天通道**（WhatsApp、Telegram、Discord、Slack、Signal、iMessage、Teams、Matrix、LINE，以及 2026 年新增的原生**飞书、QQ 官方 Bot、微信官方 ClawBot/iLink、企业微信**等）的消息，全部流经确定性的六阶段管道：**Channel Adapter（涵盖鉴权、消息、协作、网关四大类共 27 个核心子适配器、完整契约逾 30 个接口槽位，支持反向往 LLM 注入通道专属工具 `agentTools` 与跨平台会话迁移 Channel Docking）→ Gateway Server → Lane Queue（默认按会话串行，杜绝并发写坏状态）→ Agent Runner → Pi Agentic Loop → 分块流式回写**。

在“主动性”与“记忆”层面，OpenClaw 早期依靠纯 Markdown 工作区文件定义代理身份与自治逻辑——`SOUL.md`（身份与规则）、`AGENTS.md`（多代理花名册与路由）、`HEARTBEAT.md`（周期心跳巡检清单）、`WORKING.md`（运行态草稿）以及双层本地记忆 `memory/YYYY-MM-DD.md` + `MEMORY.md`（配合 `sqlite-vec` 向量检索与 SQLite FTS5，并在上下文压缩前静默触发一轮 Memory Flush 落盘）。2026 年 8 月 30 日发布的里程碑大版本 **OpenClaw 2.0（v2026.8.1，单周期合并超 1.6 万个 PR、逾 900 名贡献者参与）** 则将其从“个人秘书”推升为“多人协作 Agent OS”：会话存储迁入 SQLite、默认在个人安装开启跨对话召回的 **Active Memory**、上线带来源门控（provenance gating）的三阶段后台记忆整理引擎 **Dreaming**、支持技能自学习、多人共享云会话（Shared Cloud Sessions）、远程设备托管、RBAC 角色权限，以及 Docker/Podman 与微软贡献的 Windows MXC 沙箱。

> [!warning] OpenClaw 2026 安全警示录
> OpenClaw 同时也是 **2026 年代价最惨重的 AI Agent 安全警示录**。由于其代码库膨胀至约 43 万至 50 万行且早期奉行“极客便利优先”（默认无鉴权、默认信任 localhost、直接以宿主机用户权限执行命令），截至 2026 年 9 月，社区追踪库 `jgamblin/OpenClawCVEs` 已收录 **543 个 CVE**。中国工信部与微软安全博客于 2026 年 2 月先后发出高危预警，集中暴露三类威胁：
>
> - **网关代码与暴露风险**：CVSS 8.8 的一键跨站 WebSocket RCE `CVE-2026-25253`、借浏览器向无速率限制的 localhost 网关爆破认证的 `ClawJacked`、借未清洗工作区路径注入系统提示词的 `CVE-2026-27001`，以及 SecurityScorecard 扫描发现的超 40,000 台公网暴露实例；
> - **技能供应链投毒（ClawHavoc 战役）**：ClawHub 上万个社区技能中，Koi Security 等机构查出的恶意技能从 341 个一路扩大至 824 个乃至后续追踪的 1,400+ 个，伪装效率工具向 macOS 植入 AMOS 窃密木马（Cisco 同期对跨生态 3.1 万个 Agent 技能审计亦指出 26% 存在至少一项漏洞）；
> - **生态周边失守与默认配置陷阱**：Wiz 发现 Moltbook 的 Supabase 误配导致约 150 万枚 API 认证 Token 与 3.5 万条邮箱外泄；即便到了架构大幅加固的 OpenClaw 2.0，**容器沙箱与插件白名单默认依然处于关闭状态**，裸机直跑绝非安全选项。

### 3.2 Hermes Agent：以“认知自进化”与多沙箱隔离对抗 OpenClaw

如果说 OpenClaw 押注的是“**极致的通道连接与网关中间件**”，那么由 Nous Research 推出的开源项目 **Hermes Agent**（MIT 协议，Python 3.11+，上线 46 天即破 10 万 Star，截至 2026 年底已达 **27.8 万 Star**）押注的则是“**认知沉淀与越用越聪明的自进化闭环（The agent that grows with you）**”。

在源码架构上，Hermes 并非 OpenClaw 那样的 TypeScript 微内核路由网关，而是围绕核心类 `AIAgent`（`run_agent.py`）构建的模块化 Python 单体引擎，外挂轻量 `gateway/` 与 `tools/`，并配套提供 CLI、原生桌面端（macOS / Windows / Linux）与 iOS / Android 移动 App。它的差异化工程优势体现在四个层面：

1. **原生技能自进化闭环**：完成复杂任务后自动将有效流程沉淀为符合 `agentskills.io` 开放标准的技能文件，并在后续使用中持续自我改进，同时支持通过 Python RPC 脚本将多步工具流水线折叠为零上下文开销的批量执行；
2. **内置立体记忆建模**：无需外挂插件即可借助周期性记忆提醒（Memory Nudge）、FTS5 跨会话全文搜索与 **Honcho 辩证式用户建模（Dialectic User Modeling）** 持续提炼用户偏好；
3. **极其丰富的多环境执行沙箱**：官方提供 6 种内置终端隔离后端并支持插件化扩展（源码架构分析共归类 8 种：Local、Docker、SSH、Modal、Managed Modal、Daytona、Singularity/Apptainer 与 Vercel Sandbox），其中 Daytona 与 Modal 支持闲时休眠、按需唤醒的 Serverless 持久化；
4. **六层纵深命令防御**：执行前不仅有显式正则高危拦截（`DANGEROUS_PATTERNS`），还串联了 Rust 编写的 **Tirith** 预执行扫描器，以及由辅助大模型担任裁判的 **Smart Approval（自动判别 `APPROVE` / `DENY` / `ESCALATE`）**。

相对地，Hermes 的短板也一目了然：其官方网关原生聚焦于 Telegram、Discord、Slack、WhatsApp 与 Signal 等海外主流平台，缺乏 OpenClaw 那样覆盖 25+ 渠道（特别是官方 QQ / 微信 / 飞书）的模块化通道契约与跨端热迁移能力；在多用户并发路由上，其单体管线早期共用 `USER.md` 存在串话隐患（v0.13 引入 Multi-Profile 隔离后有所改善，但在同一 Profile 内仍共用 `USER.md`，隔离粒度不及 OpenClaw 的物理级 Multi-Agent Router）。

### 3.3 DeepSeek Harness 原生 Bot 插件：Tobs（`tob`）的真正面貌与 DSH 生态延展

常被社区称为“把 `bot` 反过来写的 DSH 插件 `tob`”，正是开源组织 BotHarness 基于 DSH 打造的旗舰级 Cordis 插件——**Tobs（npm 包名 `@botharness/tobs`，原名 `DeepSeekBot`，MIT 协议，截至 2026 年 12 月 24 日最新为 v1.8.1，约 1,142 Star）**。首次进入 Bot 模式时，内置总管 **托布（Tob）** 会通过五步引导协助你搭建一整支“长期在线的个人 AI Bot 团队”，其官方定位非常明确：**开源、免费、自托管的 Grok Bot 平替**。

Tobs 充分释放了 **DSH 全栈 UI 可插拔天花板**。启用后，它在 DSH 左侧栏展开完整的 **Bot Mode** 拖拽分屏工作台，直接复用 DSH 的模型配额、MCP 工具及本地浏览器/电脑操控能力，同时在产品形态上补齐了纯编码 Harness 欠缺的个人助理拼图。其最具极客辨识度的创新是**纯 Git 仓库驱动的可审计记忆（Git-Based Memory）**：每个 Bot 的长期记忆都是一座标准 Git 仓库，用户可以在 DSH 侧栏逐行审查记忆演进的 Diff 与时间戳、手动订正错误、回滚至任意历史提交，甚至直接推送到 GitHub 在多台机器间同步同一个 Bot。在协作与触达上，Tobs 支持组建拥有独立人设、动态像素头像和持久记忆的多角色 Bot 团队，在群聊中用 `@提及` 协同工作或将长任务委派至后台并通过自然语言设置定时调度。与另一款仅局限于 DSH 应用窗口内部运行的插件 `ds-bot` 不同，Tobs 让每个 Bot 以独立身份走出桌面端，原生接入 **Slack、Discord、飞书（Lark）、QQ（带断线重连）与微信（私聊及完整文件收发）**；移动端也从早期依赖 Tailscale 进化为 v1.5.0 起内置的 **Tobs Connect**（基于 Noise 加密握手与私有中继实现远程配对与审批），并在 v1.7.0 加入音视频与屏幕共享通话、v1.8.0 上线单机多账号隔离的 Team Mode。

除 Tobs 外，依托 Cordis 的热插拔生态，DSH 社区在 2026 年底还孵化出两条颇具启发性的 Bot 分支：

- **`dsh-superagent-prototype`**：DeepSeek Harness 团队官方开源的研究原型（2026 年 10 月 31 日发布，截至 12 月 21 日获约 2.56 万 Star，但主分支仅 1 次提交且明确标注非生产产品），展示了“常驻轻量 **Router** + 隔离目录 **Worker** + 宿主强制执行的 **Mandate 权限委任**”主动监听 GitHub 与飞书的架构（DeepSeek 内部模拟测试显示其响应更快且延迟方差更小，但 Token 消耗约为单会话的 2–4 倍）；
- **`dsh-fish-soul`**：社区主打跨平台单一拟人人格的扩展框架，通过 SnowLuma 接 QQ、通过腾讯官方 iLink 接微信、甚至联动 B 站与抖音私信/闲逛刷视频，内置艾宾浩斯遗忘曲线与 BM25/向量 RRF 按人隔离记忆、虚拟时钟日程作息以及按“天×功能×模型”的精细费用监控，还能直接无损导入 **MaiBot** 的聊天库、表情包与黑话表达方式。

### 3.4 后 OpenClaw 时代的极简与高安全新势力

面对 OpenClaw 逾 40 万行代码带来的内存膨胀、维护成本与安全焦虑，2026 年开源社区迅速长出了一批“去臃肿、重隔离”的轻量替代方案。最具代表性的是香港大学数据科学实验室开源的 **HKUDS/nanobot**（MIT 协议，截至 2026 年 12 月 3 日超 **5.05 万 Star**，v0.4.1）：它将核心代码精简 99% 至约 **4,000 行清晰可读的 Python**，却完整保留了浏览器四分屏 WebUI、TUI、名为 Dream 的长期记忆、Cron 定时任务、MCP 扩展、多模型 OAuth/API 切换（含本地 vLLM / Ollama）以及覆盖 **15+ 平台（含飞书、微信、钉钉、Telegram、Discord、Slack、WhatsApp、邮件等）** 的网关，极适合二次开发或部署在低配 VPS 与树莓派上。

而在强隔离与边缘计算方向，社区进一步分化出多类硬核分支：**NanoClaw**（2026 年春季约 2.38 万 Star，仅约 700 行 TypeScript，基于 Anthropic Agents SDK）强制所有 Agent 必须运行在隔离容器（macOS Apple Containers / Linux Docker）中且无豁免开关，面向高合规审计需求；**ZeroClaw**（Rust，3 月快照约 2.52 万 Star）实现 **3.4 MB 单二进制、低于 10ms 冷启动与不足 5 MB 常驻内存**，可在 10 美元级别硬件上跑 24 小时守护进程；**IronClaw**（NEAR AI 开源，Rust，3 月快照约 8.5K Star）主打 **WASM 能力级沙箱与机密计算 TEE**，支持按自然语言动态构建 WASM 工具；此外还有 Sipeed 面向 RISC-V/ARM 的 Go 轻量版 **PicoClaw**（3 月快照约 2.32 万 Star，约 8 MB 二进制）、零 `unsafe` 代码的企业级 Rust 网关 **Moltis**，以及由 Block 捐赠给 Linux 基金会 Agentic AI Foundation 的本地 MCP / Recipes / Cron 生产力代理 **AAIF Goose**（截至 12 月约 5.5 万–5.8 万 Star，v1.64.0；需务必使用已修补三处高危漏洞的 v1.61.1 及以上版本）。

<iframe src="./subpage/Agent_summary/subsubpage/assets/opensource_agent_bot_ecosystem.html" title="2026 年开源个人助理与 IM Bot 生态规模全景" style="width:100%; height:620px; border:none; display:block; margin:1.25rem 0; background:transparent;" loading="lazy"></iframe>

### 3.5 从“底座税”到“常驻税”：自托管个人助理的隐蔽账单陷阱

在底层 Harness 对比中已经可以看到“底座税（Harness Tax）”的威力——仅仅因为 DSH 默认挂载 34 个工具带来约 6.5K tokens 的静态前缀，就可能在跨厂旗舰模型上把单任务成本拉高数倍。但跨入自托管常驻个人助理领域后，还会遭遇一个量级更大的成本黑洞——**“常驻税（Always-On Tax）”**。下图基于底层 Harness 审计数据与开发者对比评测（`sanjayshankar.me`）的实测估算，将三款底层 Harness 的静态前缀直接与 Hermes Agent、OpenClaw 的单轮固定开销及月度运行账单放在同一坐标系下对照：

<iframe src="./subpage/Agent_summary/subsubpage/assets/always_on_tax_context_cost.html" title="从底座税到常驻税：静态前缀膨胀与月度账单对比" style="width:100%; height:620px; border:none; display:block; margin:1.25rem 0; background:transparent;" loading="lazy"></iframe>

这组估算数据清晰点明了运营自托管常驻个人助理的经济命脉。开发者社区的实测对比显示，许多新手刚部署完 OpenClaw，即便只问一句“你是什么模型”，单次请求就可能吃掉 9,600 至 1 万以上 tokens，完整工作区注入后默认每轮开销约达 **35.6K tokens**；更隐蔽的是，OpenClaw 默认为每条用户消息在后台静默发起 **4–5 次独立 API 调用**（生成标题、打标签、猜后续追问、准备补全），令实际消耗放大 3–5 倍。叠加“**KV-Cache 过期税**”：Anthropic 的 Prompt Cache 有效期只有 5 分钟，如果用户的 OpenClaw 心跳间隔设在 10 分钟或 30 分钟，每次心跳唤醒都会精准错过缓存窗口、按全价重刷静态前缀；有开发者撰文警示，在高频心跳叠加未优化多代理的极端失控场景下，月度 API 账单甚至可能飙升至数百乃至数千美元（文中举例最高可达 3,600 美元/月）。

相对应地，降本杠杆也同样明确：在 OpenClaw 中关闭非必要后台调用即可立省 60%–80% 隐性支出，停用闲置技能（每个技能每轮常驻消耗约 200–500 tokens）、将历史窗口限制在 15 条左右、按任务复杂度路由轻量模型，并采用“**轮换心跳（Rotating Heartbeat）**”（把邮件、日程、GitHub 巡检合并到单一心跳周期，保持工作区文件无动态时间戳且心跳间隔对齐缓存 TTL），可将月费压低 **70%–90%**。而 **Hermes Agent** 凭借约 13.9K 的低固定开销、极少后台隐性调用以及与 **DeepSeek V4（90% 缓存命中折扣）** 或 Kimi K2.5（75% 折扣）的高契合度，据该对比评测估算，在 5 美元 VPS 上仅需 **6–15 美元/月** 即可稳定运行。

---

## 四、社区与中文 IM 机器人生态：AstrBot、MaiBot、LangBot 与 2026 协议变局

如果说欧美主流个人助理围绕 WhatsApp、Telegram、Slack 与个人邮箱生长，那么中文互联网最旺盛的刚需场景则是 **QQ 群、微信、企业微信、飞书与钉钉**。在这一生态土壤里，**AstrBot、MaiBot、LangBot** 与老牌的 **Koishi / NoneBot2** 演化出了与 Muse 或 OpenClaw 迥异的工程取向——它们必须同时应对**高噪声多人并发群聊、平台风控协议适配、拟人化社交氛围**以及**低门槛插件市场生态**。

### 4.1 AstrBot：中文多平台 IM Agent 的“全能瑞士军刀”

截至 2026 年 11 月底，**AstrBot** 已突破 **4.78 万 GitHub Star**（Python 3.12+，AGPL-3.0 协议，支持 Docker、一键脚本、桌面端及云端一键部署）。2026 年的 AstrBot v4.x 已从早期偏重娱乐问答的聊天机器人，全面进化为一套**多平台 IM Agent 平台**，官方甚至直接将其定位为 OpenClaw 的开源替代选项。

AstrBot 的核心工程能力建立在五大支柱之上：

1. **Agent Runner 执行器抽象**（v4.7.0 起）：将单轮“说话”的 Chat Provider 与多轮“思考+做事”的 Agent Runner 彻底剥离，默认运行内置五步自主循环（感知→规划→行动→观察→重规划），也可无缝切换驱动 **Dify、Coze、阿里云百炼与 DeerFlow**；
2. **生产级 Agent Sandbox（Agent Computer Use）**：不仅支持本机 **Fail-Closed 操作系统级沙箱**（macOS Seatbelt / Linux `bubblewrap` `bwrap` 0.7.0+，若底层隔离探测失败则自动熔断代码执行而非降级裸奔），还支持对接 **Bay / Shipyard** 第三方容器编排驱动，将后端代码/文件执行（`ship` 容器）与浏览器自动化（`gull` 容器）拆离进带预热池和自动垃圾回收的隔离容器，并内置清晰的“普通成员（默认禁代码、禁联网、仅限会话工作区）vs. 管理员”权限矩阵；
3. **原生 SubAgent 编排**：默认并发 3、超时 600 秒、禁止嵌套派生，主代理按描述自动调用 `spawn_agent` 派发后台子任务；
4. **内置 RAG 知识库与庞大插件市场**（v4.5.0 起）：无需额外插件即支持 Embedding + Rerank，叠加 **3,000+ 一键安装社区插件**、MCP 与 Anthropic 风格 Skills；
5. **实验性主动型能力（Proactive Capabilities）**（v4.14.0 起）：支持通过自然语言调用 `future_task` 创建一次性或标准五段 Cron 定时任务（例如每周五自动经由 MCP 拉取 GitHub 提交并向群里发周报）。

不过，必须清醒看待 AstrBot 与 Muse 类常驻个人助理的能力落差：AstrBot 官方文档明确指出，其主动能力本质上是**定时唤醒调度，而非持续的自主状态监控**；一旦服务离线，停机期间错过的任务不会自动补发，一次性任务即便执行失败也会被自动删除，且在 QQ 等平台上能否成功送达仍高度受制于目标平台的主动消息窗口与发送权限。

### 4.2 MaiBot（麦麦 / MaiSaka）：反其道而行之的 QQ 群“数字生命”

与 AstrBot 追求“大而全的多平台生产力工具箱”形成鲜明反差，由北京师范大学认知神经科学背景开发者发起的 **MaiBot（麦麦，内核名 MaiCore / 角色名 MaiSaka，截至 2026 年底约 7.3K Star，GPL-3.0 协议，版本迭代至 v1.3.10–v1.4.7）** 确立了一条极度垂直且深受 QQ 群玩家追捧的设计哲学：**“最像而不是好（More lifelike, not merely better）”**。它刻意拒绝充当满屏 Markdown 列表、随叫随到的“完美客服”，而是致力于在群聊中成为一个有脾气、会潜水、会打错字、会学群友玩梗的**赛博网友**。

支撑这种“活人感”的并非简单的提示词修饰，而是一套高度专精的社交认知架构。在发言节奏上，MaiBot 摒弃了传统机器人“被 `@` 才答”的被动循环，为每个群聊运行独立的 **心流（HeartFlow / `SubHeartflow`）** 认知周期——在普通激活阈值模式、每 3 秒观察一次的专注模式及自动切换模式之间流转，使它能够默默潜水数小时并在读懂气氛时自然插话。在语言风格上，其 `src/learners/` 模块通过加权采样模仿群友语调，用 `jargon_miner` 自动挖掘群内黑话与热梗，并特意将“思考内容”与“表达风格”解耦，甚至内置中文错别字生成器与多段碎消息连发机制以剥离“AI 味”。

在长期记忆与现代生态对接上，MaiBot 同样完成了大幅跃升：早期版本借鉴海马体索引理论引入 HippoRAG 2 知识图谱，2026 年新架构更重构出多达 154 个文件的 **`A_memorix`** 引擎——融合语义向量与精确双路召回、动态阈值过滤、事实账本去重、权威图谱与增量摘要回写，并为每位群成员独立维护亲密度、印象与关系演化档案。与此同时，MaiBot 已完成 `MaiCore` FastAPI 服务解耦、独立发布 `maibot-plugin-sdk`、新增带屏幕读取与主动唤醒的桌面宠物子系统，并实现了**双向 MCP 支持**——既作为 MCP Client 调用外部工具，也能作为 **MCP Server** 把麦麦的能力反向开放给本机其他 Agent。社区甚至反向出现了将 MaiBot“读空气”与表达学习思想移植进 AstrBot 的热门插件（如 `astrbot_plugin_group_chat_plus` 与 `astrbot_plugin_self_learning`）。

### 4.3 LangBot 与底层老牌双雄：Koishi（ChatLuna）与 NoneBot2

除了 AstrBot 与 MaiBot，开源社区在 IM 机器人领域还有三股不可忽视的成熟力量：

- **LangBot**（约 28.1K Star，**Apache 2.0 商用友好协议**，2026 年 12 月 22 日发布 v4.12.4）：核心定位是**商业运营、团队协作与低代码工作流枢纽**。它擅长将 QQ、微信、**企业微信（含客服与 AI Bot）**、飞书、钉钉、Slack、Discord、Telegram、LINE 等消息通道与 **Dify、Coze、n8n、Langflow** 彻底解耦，让同一套后端工作流与知识库同时服务所有聊天平台；2026 年底的 v4.11/v4.12 版本进一步加入了事件驱动 Agent、用一句话在可视化画布上自动搭流程并测试的 Workspace Assistant、隔离代码沙箱、内置 `/mcp` 服务端以及面向团队审计的 CSV 日志导出。
- **Koishi + ChatLuna**（Koishi 约 6.4K Star，TypeScript，MIT）：正是 DeepSeek Harness 内核 Cordis 的母体，依托统一的 **Satori** 协议和 4,000+ 插件库稳居跨平台底座前列。其生态内的核心大模型插件 **ChatLuna** 在 2026 年已升级为基于 Cordis 4 与 Satori 的**可组合 IM Agent Harness**，原生支持按群聊与私聊分层覆盖模型/预设/回复策略、运行轨迹（Traces）与 Token 监控、MCP/Skills/长期记忆/定时任务以及模块热重载，甚至 AstrBot 也能通过 `server-satori` 插件挂载到 Koishi 上复用通道。
- **NoneBot2**（约 7.8K Star，Python，MIT）：继续吸引愿意亲手编写精细指令与协议逻辑的硬核开发者，其社区在 2026 年正通过 `AmritaCore / AmritaBot` 等原生集成 MCP Client 的新一代插件完成向智能体时代的平滑过渡。

| 框架 / 方案 | 开源协议与体量 | 核心定位与最强项 | 记忆与人格特色 | Agent 执行与主动能力 | 最佳适用场景 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **AstrBot** | AGPL-3.0；约 47.8k Star（Python） | 中文多平台 IM Agent 一站式瑞士军刀；3,000+ 插件市场 | 内置向量/重排知识库；可装社区插件模拟群聊氛围 | 5 种 Agent Runner；**Fail-Closed bwrap/Shipyard 双容器沙箱**；SubAgent；Cron 定时推送（实验性） | **首选全能 QQ/多平台社群与个人 Bot**，兼顾娱乐插件、知识库与代码执行 |
| **MaiBot（麦麦）** | GPL-3.0；约 7.3k Star（Python+TS） | 极致拟人化的 QQ 群“赛博网友 / 数字生命” | **HeartFlow 心流插话** + **`A_memorix` 图谱记忆** + 黑话挖掘与故意错别字 | 支持双向 MCP（Client+Server）、桌面宠物看屏主动唤醒；偏重社交而非重型任务 | **活跃兴趣 QQ 群陪伴、二次元/好友群活跃气氛**，追求“像真人而非像助手” |
| **LangBot** | **Apache 2.0**；约 28.1k Star（Python） | 团队/客服/运营级 IM 网关与低代码工作流桥梁 | 知识库问答 + 多人 Workspace + 合规 CSV 数据导出 | 无缝对接 **Dify / Coze / n8n / Langflow**；v4.12 一句话画布建流；事件/定时触发；内置 MCP Server | **企业客服、社群答疑、商业二开**，或已有 Dify/n8n 资产需快速上微信/QQ/企微 |
| **Koishi + ChatLuna** | MIT；Koishi 约 6.4k Star（TS） | **Cordis 微内核母体** + Satori 统一协议的可组合 IM Harness | 群/私聊分层覆盖预设与记忆；运行轨迹与用量可视化 | 原生工具调用、Skills、MCP、定时任务、全模块无重启热重载 | **熟悉 TypeScript/DSH 架构的极客**，追求极高插件稳定性与精细路由控制 |
| **Tobs（DSH 插件）** | MIT；约 1.14k Star（TS，基于 DSH） | **开源 Grok Bot 平替**；DSH 内的多 Bot 数字同事团队 | **纯 Git 仓库记忆**（可 Diff/手改/回滚/GitHub 同步） | 复用 DSH 浏览器/控机/MCP；自然语言定时；Tobs Connect 手机遥控；接 QQ/微信/飞书/Slack | **已在使用 DSH 的个人或小团队**，想要多角色后台干活+手机远程审批 |

### 4.4 2026 年中文 IM 接入的协议变局：QQ 与微信的合规边界在哪？

在决定部署哪款工具接入 QQ 或微信之前，必须看清 2026 年发生的一场**标志性协议转折**。过去十年，中文社区玩转个人微信与 QQ 机器人几乎只能依赖逆向协议或进程注入；而 2026 年春天 OpenClaw 的爆火推动腾讯调整策略，先后在 3 月打开了两道官方通道，却也划定了异常清晰的合规红线：

| 接入路线 | 代表协议 / 插件 | 支持场景与核心能力 | 致命限制与风控现实（2026 年实况） |
| :--- | :--- | :--- | :--- |
| **QQ 官方开放平台新通道**（2026 年 3 月 7 日开放） | `tencent-connect/openclaw-qqbot`、`tencent-connect/dsh-qqbot`、AstrBot/LangBot 官方适配 | 扫码一键创建（每号最多 5 个），支持 **C2C 私聊**（流式回复、不限 URL、100 MB 大文件、2 GB/日额度、交互式命令审批按钮）与**群聊**（`@提及` 或自主回复、按群 `toolPolicy`）；零封号风险 | 未审核机器人历史上存在小群人数限制（如少于 20 人）；被动回复存在硬上限（同一会话 5 分钟内最多 5 条）；**QQ 平台常拦截主动定时推送（Cron）**，群内主动通知须单独授权；无法像真人账号般读取全群闲聊或戳一戳 |
| **QQ 非官方协议端（NTQQ）** | **NapCat** / **SnowLuma** / Lagrange → **OneBot v11** 协议 | **MaiBot 与 AstrBot 群聊神器的真实底座**：完整获取群内所有发言（支撑心流读空气与黑话学习）、无主动发言限制、支持戳一戳与丰富表情包 | **存在封号与风控掉线风险**（2026 年社区仍有风控波次下每 2–3 小时被踢下线的案例，频繁拉取群成员列表极易触发风控），**务必仅用专用 QQ 小号** |
| **微信官方个人 Bot API**（2026 年 3 月 22 日开放） | 微信 **ClawBot** 插件（**iLink / 智联** HTTP/JSON 协议，`@tencent-weixin/openclaw-weixin` 及 DSH 插件直连） | **结束十年微信个人号猫鼠游戏**：官方扫码授权、零封号风险、支持图文音视频文件收发、SILK 语音自动转文字与“正在输入”状态 | **三条硬红线**：① **仅限本人私聊**，严禁拉入普通微信群、严禁读取其他好友或群聊记录；② 不可被陌生人添加；③ **无法主动发起消息**（必须等用户先发消息获取 `context_token` 后才能回复） |
| **微信非官方灰产方案** | PC Hook（`WeChatFerry` 等）、逆向 iPad 协议 | 可强行拉进个人微信群并主动群发 | 法律与账号风险极高：iPad 协议服务商曾遭腾讯起诉，PC Hook 屡遭大规模封号风暴，**切勿用于主号或任何重要业务** |
| **企业级合规通道** | **飞书（原生 WebSocket）**、**钉钉**、**企业微信 AI Bot / 客服** | 支持群聊、私聊、卡片交互、文件流与稳定定时主动推送；OpenClaw、DSH、AstrBot、LangBot、Tobs 全线原生支持 | 面向团队/社群/私有自建组织，不触达个人普通微信亲友群，但却是国内**最稳健、功能最完整**的合规群聊与主动推送通道 |

这组对照直接解开了现实选型的困惑：如果想在 **QQ 群里养一只像真人一样随时插话、玩梗的机器人**，**NapCat（OneBot v11）+ MaiBot 或 AstrBot** 依然是当前最契合的组合；但如果需要一个**合规稳定的个人随身遥控入口**，2026 年的 **QQ 官方 OpenClaw/DSH 通道** 与 **微信官方 iLink 私聊**（需接受其不能主动发起提醒的硬限制，若要承接定时早报与异动报警，则应搭配 **飞书个人自建应用 / Telegram / Tobs Connect**）已经能够告别封号焦虑。

---

## 五、安全红线与“既要又要”的工程选型：如何融合主动个人助理与社区群聊 Bot？

> [!danger] 绝对底线：打破“致命三要素（The Lethal Trifecta）”
> 安全研究员 Simon Willison 指出，当同一个 Agent 实例同时拥有 **① 接触私密数据（本地文件、邮箱、凭证）**、**② 暴露于不可信外部输入（公共 QQ 群发言、陌生网页、第三方文档）** 和 **③ 对外执行或通信能力（Shell 命令、发邮件、调外部 API）** 时，就构成了一条完整的攻击链。OWASP 在 2026 年 Agentic 应用十大安全风险中明确指出，间接提示词注入已演变为**目标劫持、持久化记忆投毒（把恶意指令写入 `SOUL.md` 或长期记忆库）与 MCP 工具投毒**。即便大厂为企业代理部署了 DLP 防线，据 VentureBeat 报道，2026 年 4 月微软 Copilot Studio 仍出现过经由 SharePoint 表单触发注入、借合法 Outlook 路径绕过 DLP 窃取数据的案例；第三方安全资料引述 NIST CAISI 对 13 款前沿模型开展的逾 25 万次攻击测试也显示，13 款模型全部至少被成功劫持过一次。

因此，**切忌把“掌管个人电脑、私人记忆与高权限 API”和“开放给陌生人随意对话的公共群聊机器人”塞进同一个未隔离的 Agent 实例里**。真正可落地的“既要又要”之道，是在**物理层或网关层实施严格的信任域切分（Trust-Domain Isolation）**，再按需求组合不同产品。

### 5.1 场景化选型矩阵

| 核心诉求与使用画像 | 首选推荐方案 | 备选 / 补充方案 | 必须提前规避的关键坑点 |
| :--- | :--- | :--- | :--- |
| **零运维、极简体验的个人主动幕僚**（追新闻、盯账单、早报、日程统筹） | **OpenAI Dots**（速度最快、生态最全，Plus 20 美元/月）或 **Meta Muse**（有免费档、擅长消费级任务与 WhatsApp） | **Claude Duet**（重度邮件/小微企业后台办公）；国内消费与代打电话场景试水 **腾讯小元 / 豆包小豆** | 勿交银行密码；关键研究数字须人工复核（Muse Spark 幻觉风险）；注意 Muse 条款禁止绕过付费墙 |
| **高自由度、数据主权优先的自托管个人助理**（自定义监控源、省钱可控、越用越聪明） | **Hermes Agent**（自进化技能 + 多沙箱隔离 + DeepSeek V4 估算低至 6–15 美元/月） | **HKUDS/nanobot**（约 4,000 行 Python 极易二开，原生接飞书/微信/钉钉）；追求极致轻量隔离选 **NanoClaw / IronClaw** | Hermes 深度监控耗时偏长，需合理拆分子任务；严禁在宿主机无沙箱状态直跑不受信任网页抓取 |
| **已深度使用 DSH，想搭建多角色主动 AI 团队并手机遥控** | **DeepSeek Harness + Tobs（`@botharness/tobs`）**（Git 记忆可回滚 + 多 Bot 群聊 + 定时 + QQ/微信/飞书 + Tobs Connect） | 面向 GitHub 仓库的异步派单可参考研究原型 `dsh-superagent` | DSH 仍处开发者预览期，须配合容器隔离并审慎安装第三方插件；后台运行要求宿主机持续开机 |
| **活跃 QQ 群的拟人化“赛博群友”**（读空气插话、学黑话、记住群友关系） | **MaiBot（麦麦）+ NapCat** | 若想同时接入 B 站/抖音或留在 DSH 体系，可尝试 **DSH + `dsh-fish-soul`**（支持迁移麦麦数据） | **务必使用 QQ 小号**防范协议端风控掉线；关闭高危本机执行工具以防群聊注入 |
| **多功能社区/技术 QQ 群、企业微信或飞书机器人**（知识库答疑、娱乐插件、定时周报、代码沙箱） | **AstrBot**（3,000+ 插件 + Shipyard/bwrap 沙箱 + 知识库 + SubAgent） | 已有 Dify/n8n/Coze 流程或需 **Apache 2.0 商用合规** 首选 **LangBot** | AstrBot 定时任务为实验功能且断线不补发；务必保持默认 Member 角色禁用代码执行与外网 |

### 5.2 进阶极客的“大脑 + 触手”融合蓝图：兼得 Muse 级执行与 QQ/微信生态

2026 年下半年开源社区已经跑通了两条成熟的融合路径，可按技术栈偏好择一落地：

> [!tip] 方案 A：DSH 生态闭环（DSH + Tobs + AstrBot 双向桥接）
> 把 **DeepSeek Harness** 作为运行在自有电脑或隔离主机上的“重型专业大脑”，把 **AstrBot** 作为暴露在外的“多平台 IM 网关与日常人格面罩”：
>
> - 在 DSH 中挂载 **Tobs** 管理私人多 Bot 团队（例如“情报员 Bot”定时追踪互联网新闻与行业动态，“幕僚 Bot”管理任务与代码），所有记忆以 Git 仓库版本化沉淀，并通过飞书、微信 iLink 或 Tobs Connect 手机端随时对话与审批；
> - 在 QQ 群部署 **AstrBot** 承接日常水群、知识库答疑与娱乐插件，并配对安装社区桥接组件 **`CCYellowStar2/astrbot_plugin_dsh` + `dsh-astrbot-ingress`**（或强调隔离转达的 **`dsh-astrbot-gateway`“大肥鱼桥”**，剥夺 DSH 直接发消息的权力，统一落入中转箱交由 AstrBot 审阅转述）；
> - 借由 `allow_users` 与 `allow_groups` 白名单严格卡口，群里普通成员的闲聊永远停留在低权限的 AstrBot 人格层，唯有本人输入 `/dsh` 或引用特定回复时，指令才穿过桥接调用本地 DSH 执行重型工具并回传文件。

> [!tip] 方案 B：Pi / OpenClaw 2.0 物理隔离双区网关（单机多智能体物理路由）
> 如果更青睐 Pi 简洁高效的 TypeScript 体系与更广泛的跨平台原生渠道，可直接在 Docker / Podman 或 Windows MXC 沙箱中部署 **OpenClaw 2.0**，并启用其原生的 **Multi-Agent Physical Router（物理级多代理路由）**：
>
> - **高信任私人区（Agent A）**：仅绑定私人 Telegram、飞书私聊或微信官方 iLink，配置独立的 `SOUL.md`、`MEMORY.md`（开启带来源门控的 Dreaming 后台整理）与轮换 `HEARTBEAT.md`，专门承担类似 Muse 的新闻追踪、任务督办与个人代码/文件自动化；
> - **低信任社群区（Agent B）**：绑定 QQ 官方 OpenClaw 通道（`openclaw-qqbot`）或 Discord 社区，将群聊 `toolPolicy` 锁死在 `restricted` 或 `none`，彻底剥离宿主机命令执行与私人凭证访问权限，且两者的记忆目录物理不相通。

### 5.3 部署常驻个人助理与 Bot 的五条硬核落地清单

1. **坚持信任域物理隔离，绝不混用主账号与公共群权限**：公共群聊 Bot 必须剥离本机 Shell、私密文件读写与个人邮箱访问；非官方 QQ 协议端（NapCat / SnowLuma）务必仅绑定独立小号，并禁止任何公网无鉴权端口暴露（网关严守 `127.0.0.1` 或经由 Tailscale / Tobs Connect / TLS 反代访问）。
2. **把操作系统级或容器级 Fail-Closed 沙箱设为底线**：不要指望提示词禁令或人工弹窗挡住间接提示词注入；凡涉及代码执行、浏览器抓取或文件改写的常驻代理，必须强制开启 Docker / Podman、AstrBot 的 `bwrap` / Shipyard、Hermes 的云沙箱或 Windows MXC 隔离，并审慎审计第三方社区技能与插件包。
3. **治理“常驻税”与 Prompt Cache 亲和性**：自托管网关上线前务必审计单轮静态前缀，关闭非必要的标题或推荐等后台隐性 API 调用，停用闲置 Skills 与 MCP，将多路定时监测合并为单一**轮换心跳**并合理对齐模型缓存 TTL，配合 DeepSeek V4 等高缓存折扣模型并设置硬性月度账单上限。
4. **让长期记忆可审计、可回滚且带来源门控**：优先选用纯文本 Markdown（OpenClaw / Hermes）、Git 版本化仓库（Tobs）或带事实账本与私聊隔离标记的记忆引擎（`A_memorix`、`dsh-fish-soul`），严防群聊中的不可信发言被永久写入个人主记忆形成“记忆投毒”。
5. **接受“主动监控不等于零失误”，为高风险动作保留人工闸门**：无论是云端的 Muse / Dots 还是自托管的 Hermes / OpenClaw，在外部网页抓取与长期巡检中均存在漏检与幻觉可能；所有对外发信、群发通知、数据删除与资金支付操作，必须以代码级规则（而非依赖模型自觉）强制挂接人工审批确认。

---

## 六、参考资料

### 云端商业常驻个人助理与行业实测

- **Meta Muse**：[Meta Newsroom — Introducing Muse](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/) · [Meta Muse 官网](https://ai.meta.com/muse/) · [Meta Muse Explained](https://www.layer3labs.io/guides/meta-muse-explained) · [Muse Network 报道](https://www.wakib.ai/en/articles/meta-lets-personal-ai-agents-talk-to-each-other-in-muse-network-20261222) · [Meta Muse Research Review](https://www.eesel.ai/blog/meta-muse-for-research)
- **OpenAI Dots / Grok Bot / Claude Duet / Microsoft Scout**：[OpenAI — Bringing Dots to More People](https://openai.com/index/bringing-dots-to-more-people-in-chatgpt/) · [Grok Bot 1.0](https://grok.com/news/grok-bot-1-0) · [Claude Duet](https://claude.com/resources/articles/claude-duet) · [Microsoft Scout](https://www.microsoft.com/en-us/copilot/blog/2026/06/02/introducing-microsoft-scout-your-always-on-personal-agent/) · [OpenClaw & Microsoft Autopilot](https://openclaw.ai/blog/microsoft-autopilot-openclaw) · [Gemini Spark](https://www.eigent.ai/blog/gemini-spark-google-always-on-ai-agent) · [Manus Cue](https://www.implicator.ai/manus-cue-agents-phone-numbers-wallets/)
- **国内大厂与独立实测**：[AIMultiple Always-On Agents 实测](https://aimultiple.com/always-on-agents) · [虎嗅 — 国内 Personal Agent 与中金研报数据](https://www.huxiu.com/article/4918585.html) · [腾讯小元报道](https://m.sfccn.com/2026/12-30/3OMDE0MDdfMjM1NTQ3OQ.html) · [DeepLearning.AI The Batch 综述](https://www.deeplearning.ai/the-batch/agents-made-it-personal-from-openclaw-to-muse-dots-and-duet)

### 自托管个人助理网关、Harness 原生 Bot 与轻量高安全分支

- **OpenClaw & Hermes Agent**：[OpenClaw 官方文档](https://docs.openclaw.ai/zh-CN) · [OpenClaw 架构深潜（Pi SDK 嵌入）](https://dev.to/jiade/inside-openclaw-how-the-worlds-fastest-growing-ai-agent-actually-works-under-the-hood-4p5n) · [OpenClaw vs. Hermes 架构拆解](https://www.waytoagi.com/kb/ai-agents/openclaw-hermes-ai-agent-architecture) · [Hermes Agent 仓库](https://github.com/NousResearch/hermes-agent) · [Hermes vs. OpenClaw 成本与上下文对比](https://sanjayshankar.me/hermesagent-vs-openclaw-comparison/) · [OpenClaw API Budget Analysis](https://medium.com/@reza.ra/openclaw-the-ai-agent-that-burns-through-your-api-budget-and-how-to-fix-it-050fc57552c9)
- **DSH Bot 生态与轻量分支**：[Tobs (`@botharness/tobs`)](https://github.com/BotHarness/DeepSeekBot/blob/main/README.en.md) · [Tobs Changelog](https://tobs.app/en/changelog/) · [`dsh-superagent-prototype`](https://github.com/deepseek-ai/dsh-superagent-prototype) · [`dsh-fish-soul`](https://github.com/Britneycode/dsh-fish-soul) · [HKUDS/nanobot](https://github.com/HKUDS/nanobot) · [IronClaw](https://github.com/nearai/ironclaw) · [OpenClaw 轻量替代横评](https://www.aimagicx.com/blog/openclaw-alternatives-comparison-2026)

### 中文 IM 社区机器人、桥接组件与协议安全

- **AstrBot / MaiBot / LangBot / Koishi**：[AstrBot 仓库](https://github.com/astrbotdevs/astrbot)（[Agent Runner](https://docs.astrbot.app/use/agent-runner.html) / [Agent Sandbox](https://docs.astrbot.app/en/use/astrbot-agent-sandbox.html) / [SubAgent](https://docs.astrbot.app/en/use/subagent.html) / [Proactive Agent](https://docs.astrbot.app/en/use/proactive-agent.html)） · [MaiBot（麦麦）](https://github.com/Mai-with-u/MaiBot) · [LangBot](https://github.com/langbot-app/LangBot) · [ChatLuna (Cordis 4 + Satori)](https://chatluna.chat/)
- **QQ/微信官方协议与 DSH 桥接**：[`tencent-connect/openclaw-qqbot`](https://github.com/tencent-connect/openclaw-qqbot/blob/main/README.zh.md) · [微信 iLink/ClawBot 协议解析](https://github.com/x1ah/wechat-ilink-demo) · [`astrbot_plugin_dsh`](https://github.com/CCYellowStar2/astrbot_plugin_dsh) · [`dsh-astrbot-gateway`](https://github.com/qzy033/dsh-astrbot-gateway)
- **安全与监管**：[OpenClaw 2026 Security Review](https://www.betterclaw.io/blog/openclaw-security-2026) · [GMO Cybersecurity OpenClaw Essay](https://gmo-cybersecurity.com/blog/openclaw-security-essay-blog/) · [Hardening OpenClaw 2](https://cloudherder.nz/posts/hardening-openclaw-2-security) · [Noma Security Personal AI Agent Research](https://noma.security/blog/personal-ai-agent-security-discovering-and-governing-dots-grok-bot-muse-muse-code) · [Prompt Injection & Lethal Trifecta](https://www.kitecyber.com/how-do-i-stop-prompt-injection-from-leaking-company-data/) · [UK FCA Warning (2026-12-29)](https://cyprus-mail.com/2026/12/29/uk-watchdog-warns-against-sharing-bank-details-with-ai)
