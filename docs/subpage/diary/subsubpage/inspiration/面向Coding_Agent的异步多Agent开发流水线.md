---
created: 2026-12-03
modified: 2026-12-03
tags:
  - type/article
  - topic/ai
  - topic/dev-tools
---
# 面向 Coding Agent 的异步多 Agent 开发流水线

## 1. 核心构想

将传统的单 Agent 开发模式升级为由多个具有独立上下文和生命周期的 Agent 协作完成的软件工程流水线。

Main Agent 专注于需求分析、架构设计和主要 Coding；Review、CI、Bug Fix 等工作交给独立 Subagent 异步执行；通过程序化 Orchestrator 管理任务状态、Agent 调度、Git 隔离和代码集成。

核心思想：

**Agent 负责智能决策，程序负责确定性控制。**

## 2. 核心架构

采用四种主要角色：

- **Main Agent**：分析 TODO、制定计划、主要 Coding，负责推进开发目标。
- **QA Agent**：针对指定 Commit 执行 Code Review、Lint、Unit Test、Integration Test 和 CI。
- **Repair Agent**：接收 QA 失败报告，在独立 Git Worktree 中修复问题，并重新提交验证。
- **Integrator**：负责版本校验、合并、Commit、Integration Queue 和任务状态更新。

工作流程：

```text
TODO
  ↓
Main Agent Coding
  ↓
代码快照 / Commit SHA
  ↓
Async QA
  ├── PASS → Integration Queue
  │              ↓
  │          Integrator
  │              ↓
  │          Merge / Commit
  │              ↓
  │            DONE
  │
  └── FAIL → Repair Agent
                 ↓
              Git Worktree
                 ↓
               Bug Fix
                 ↓
              Re-Review
```

## 3. 关键设计原则

### 3.1 上下文隔离

QA Agent 的结果不应直接打断 Main Agent。

采用异步事件队列，Main Agent 在合适的任务边界消费 Review 结果。只有架构性错误、基础性错误等 Critical Failure 才需要触发主流程暂停。

### 3.2 工作区隔离

不同 Agent 使用独立 Git Worktree。

- Main Agent：开发工作区。
- QA Agent：目标 Commit 的只读工作区。
- Repair Agent：独立修复分支。
- Integrator：正式集成工作区。

避免多个 Agent 直接修改同一个工作区。

### 3.3 Commit SHA 绑定

每次 QA 必须绑定精确的 Commit SHA。

```text
TODO-001
Commit: abc123
Review: PASS
CI: PASS
```

代码发生变化后，原有 QA 结果不能自动视为仍然有效。

### 3.4 串行集成，并行执行

Coding、Review、Repair 可以并行，但正式 Git 集成由唯一 Integrator 串行完成。

使用 Integration Queue 保证集成顺序。

注意区分：

- 任务完成顺序。
- QA 完成顺序。
- Git 集成顺序。

三者不必相同。

### 3.5 任务状态机

使用持久化状态机管理任务，而不是依赖 Agent 的上下文记忆。

```text
TODO
  → CODING
  → QA_PENDING
  → QA_FAILED
  → REPAIRING
  → QA_RECHECK
  → QA_PASSED
  → INTEGRATED
  → DONE
```

建议使用 SQLite 持久化任务状态、Commit SHA、Agent ID、重试次数及执行结果。

## 4. AGENTS.md、Skills 与程序的职责划分

采用混合架构：

| 机制 | 职责 |
|---|---|
| AGENTS.md | 项目规则、开发协议、Agent 权限约定 |
| Skills | Planning、Code Review、CI Repair、Integration 等专业工作方法 |
| Hooks | 生命周期事件拦截和确定性检查 |
| Shell Scripts | Git、Lint、Test、CI 等确定性操作 |
| Workflow Engine | 状态机、调度、并发、重试、事件队列、Git 集成 |
| MCP / Plugins | 将 Workflow Engine 的能力暴露给不同 Harness |

核心原则：

- 自然语言定义工作方法。
- 程序保证执行顺序和状态一致性。
- Agent 不应拥有不必要的 Git 集成权限。

## 5. 推荐实现：独立 Workflow Engine

开发一个与 Agent Harness 解耦的 CLI 程序，例如 `agent-flow`。

推荐技术栈：

- TypeScript：核心程序和调度逻辑。
- SQLite：持久化任务状态。
- Git Worktree：工作区隔离。
- Shell Scripts：CI 和确定性操作。
- MCP：跨 Harness 工具接口。

核心模块：

```text
agent-flow/
├── core/
│   ├── state-machine
│   ├── scheduler
│   └── event-queue
├── agents/
│   ├── agent-manager
│   └── adapters
├── git/
│   ├── worktree
│   └── integration
├── ci/
│   └── runner
└── adapters/
    ├── opencode
    ├── codex
    └── deepseek
```

Main Agent 不直接管理 Subagent 生命周期，而是通过统一接口提交任务：

```text
workflow.submit_task("TODO-001")
workflow.get_status("TODO-001")
workflow.get_queue()
workflow.integrate("TODO-001")
```

## 6. 多 Harness 兼容策略

针对目前使用的三个 Harness：

- **OpenCode**：Custom Agents + Skills + Plugin，适合快速构建原型。
- **Codex**：AGENTS.md + Skills + Subagents + MCP，尽量使用原生能力。
- **DeepSeek Harness**：利用原生 Workflow、Subagent 和 Plugin 子系统进行编排。

不为每个 Harness 重复实现工作流，而是通过 Adapter 接入统一 Workflow Core。

## 7. 分阶段实施

**Phase 1：验证工作流**

- Main Agent + Async QA。
- Skills 定义 Review 规范。
- Shell Script 执行 CI。
- 结构化文件记录 QA 结果。

**Phase 2：实现自动修复**

- 引入 Workflow CLI。
- SQLite 状态机。
- 独立 Git Worktree。
- QA FAIL 自动触发 Repair。
- Repair 后自动重新 QA。

**Phase 3：完整自动化**

- Integration Queue。
- Integrator。
- Commit SHA 校验。
- 多 Harness Adapter。
- 故障恢复、重试及人工审批。

## 8. 最重要的架构思想

传统 Coding Agent 是一个持续完成所有工作的智能体：

```text
Thinking → Coding → Testing → Fixing
```

新架构则是：

```text
             Orchestrator
                  |
       +----------+----------+
       |          |          |
      Main       QA        Repair
       |          |          |
     Coding    Review     Bug Fix
       |          |          |
       +----------+----------+
                  |
              Integrator
                  |
              Git History
```

**未来的 Coding Agent 不一定是一个独立完成所有工程活动的智能体，而可以是一个由程序控制的工程执行系统中的智能决策节点。**

Main Agent 负责推进开发目标，其他 Agent 围绕代码快照独立工作，Orchestrator 保证任务状态和执行顺序，Integrator 保证最终代码的一致性。

最终目标：构建一个跨 Harness、异步并行、上下文隔离、自动修复、可恢复且具有确定性集成机制的 Coding Agent 工作流系统。