# Multi-Agent Code Review

## 项目愿景

基于 Claude Agent SDK 的多智能体代码评审系统，实现 **HIGH SIGNAL** 代码审查，通过两阶段验证机制（检测 + 验证）最大限度减少假阳性。

## 架构总览

```mermaid
graph TD
    CLI["CLI (cli.ts)"] --> ORC["Orchestrator (orchestrator.ts)"]
    ORC --> SEC["security-reviewer<br/>Sonnet"]
    ORC --> PERF["performance-reviewer<br/>Sonnet"]
    ORC --> QUAL["quality-reviewer<br/>Sonnet"]
    ORC --> BUG["bug-detector<br/>Opus"]
    ORC --> CMD["claudemd-reviewer<br/>Sonnet"]

    SEC --> VAL["issue-validator<br/>Opus"]
    PERF --> VAL
    QUAL --> VAL
    BUG --> VAL
    CMD --> VAL

    VAL --> FMT["Formatters (formatters.ts)"]
    FMT --> OUT["Output:<br/>Terminal / Markdown / JSON / GitHub"]

    CLI --> CFG["Config (config.ts)"]
    CLI --> GH["GitHub (github.ts)"]
```

### 核心组件

| 文件 | 职责 |
|------|------|
| `src/index.ts` | 公共 API 导出 |
| `src/cli.ts` | 命令行界面，参数解析 |
| `src/orchestrator.ts` | 任务编排，两阶段验证流程 |
| `src/agents.ts` | 子代理定义与 Prompt 模板 |
| `src/config.ts` | 配置加载（环境变量 / settings.json） |
| `src/github.ts` | GitHub CLI 集成（PR 操作） |
| `src/formatters.ts` | 输出格式化器 |

### 子代理架构

| Agent | 职责 | 模型 |
|-------|------|------|
| `security-reviewer` | SQL/命令注入、认证绕过、敏感数据泄露 | Sonnet |
| `performance-reviewer` | N+1 查询、内存泄漏、O(n^2) 算法 | Sonnet |
| `quality-reviewer` | 错误处理、类型安全、资源泄漏 | Sonnet |
| `bug-detector` | 逻辑错误、空值访问、竞态条件 | **Opus** |
| `claudemd-reviewer` | CLAUDE.md 规范合规检查 | Sonnet |
| `issue-validator` | 验证问题真实性，过滤假阳性 | **Opus** |

## 运行与开发

### 环境要求

- Node.js >= 20.0.0
- npm
- GitHub CLI (`gh`) - 用于 PR 集成

### 快速开始

```bash
# 安装依赖
npm install

# 开发模式
npm run dev -- pr --aspects security

# 构建
npm run build

# 运行
node dist/cli.js pr
```

### 配置

配置优先级：环境变量 > `~/.claude/settings.json`

```bash
# 方式 1: 环境变量
export ANTHROPIC_API_KEY=sk-xxx
export ANTHROPIC_BASE_URL=https://api.anthropic.com  # 可选

# 方式 2: 配置文件 ~/.claude/settings.json
{
  "env": {
    "ANTHROPIC_API_KEY": "sk-xxx"
  }
}
```

### 常用命令

```bash
# PR 评审
codereview pr                          # 评审当前 PR
codereview pr --comment                # 评审并发布到 GitHub
codereview pr --aspects security,bugs  # 仅安全和 Bug 检测

# 文件/目录评审
codereview files src/auth.ts           # 评审指定文件
codereview dir src/                    # 评审整个目录

# 输出控制
codereview pr -f json -o review.json   # JSON 输出到文件
codereview pr -s review.md             # 终端 + 保存 Markdown
codereview pr --lang en                # 英文输出
```

## 测试策略

### 测试框架

- **Vitest** - 测试运行器
- 68 个测试用例，覆盖所有核心模块

### 运行测试

```bash
npm test              # 运行所有测试
npm run test:watch    # 监听模式
npm run test:coverage # 覆盖率报告
```

### 测试文件

| 测试文件 | 覆盖模块 |
|----------|----------|
| `agents.test.ts` | 代理定义验证 |
| `orchestrator.test.ts` | parseResult 函数 |
| `config.test.ts` | applyConfig 函数 |
| `formatters.test.ts` | 所有格式化器 |
| `github.test.ts` | formatCodeLink 函数 |

## 编码规范

### TypeScript 配置

- **Target**: ES2022
- **Module**: NodeNext
- **Strict**: true

### 代码风格

- 使用 ESM 模块（`type: "module"`）
- 导入使用 `.js` 扩展名（NodeNext 要求）
- 接口使用 `export interface`
- 常量使用 `const` + `as const`

### 重要约定

1. **HIGH SIGNAL 原则** - 只报告确定的问题，宁可漏报也不误报
2. **两阶段验证** - 所有检测结果必须经过 `issue-validator` 验证
3. **安全的命令执行** - 使用 `execFileSync`/`spawnSync` 而非 `exec`
4. **配置分层** - 环境变量优先于文件配置

## AI 使用指引

### 修改子代理

编辑 `src/agents.ts` 中的 `subAgents` 对象：

```typescript
export const subAgents: Record<string, AgentDefinition> = {
  "your-agent": {
    description: "描述",
    prompt: `Prompt 模板...`,
    tools: ["Read", "Glob", "Grep", "Bash"],
    model: "sonnet", // 或 "opus" 用于复杂推理
  },
};
```

### 添加新格式化器

在 `src/formatters.ts` 中添加新函数并在 `src/index.ts` 导出。

### 扩展 CLI 选项

编辑 `src/cli.ts` 中的 `parseArgs` options。

## 变更记录 (Changelog)

### 2026-01-17 - 初始上下文创建

- 创建项目 CLAUDE.md
- 记录架构、代理设计、测试策略
