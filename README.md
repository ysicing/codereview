# Multi-Agent Code Review

基于 Claude Agent SDK 的多智能体代码评审系统。

## 架构

```
┌─────────────────────────────────────────────────────┐
│                  Orchestrator Agent                  │
│           (任务分发、结果聚合、去重、评分)             │
└─────────────────────────────────────────────────────┘
                          │
          ┌───────────────┼───────────────┐
          │               │               │
          ▼               ▼               ▼
┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐
│  Security   │  │ Performance │  │   Quality   │  │    Bug      │
│  Reviewer   │  │  Reviewer   │  │  Reviewer   │  │  Detector   │
└─────────────┘  └─────────────┘  └─────────────┘  └─────────────┘
```

### 子 Agent 职责

| Agent | 职责 |
|-------|------|
| `security-reviewer` | 注入漏洞、认证授权、敏感数据泄露、OWASP Top 10、加密问题 |
| `performance-reviewer` | 数据库性能、内存泄漏、算法复杂度、异步问题、缓存优化 |
| `quality-reviewer` | SOLID原则、DRY违规、代码复杂度、错误处理、类型安全 |
| `bug-detector` | 逻辑错误、边界条件、空值处理、异步Bug、资源泄漏 |

> 所有 Agent 使用置信度过滤（≥80%），减少误报噪音。

## 安装

```bash
# 克隆项目
git clone <repo-url>
cd codereview

# 安装依赖
npm install

# 构建
npm run build

# 全局安装（可选）
npm link
```

## 配置

配置按以下优先级读取：

### 1. 环境变量（优先）

```bash
export ANTHROPIC_API_KEY=sk-ant-xxx
export ANTHROPIC_BASE_URL=https://api.anthropic.com  # 可选
```

### 2. 配置文件

创建 `~/.claude/settings.json`：

```json
{
  "apiKey": "sk-ant-xxx",
  "baseUrl": "https://api.anthropic.com"
}
```

或使用 env 格式：

```json
{
  "env": {
    "ANTHROPIC_API_KEY": "sk-ant-xxx",
    "ANTHROPIC_BASE_URL": "https://api.anthropic.com"
  }
}
```

## 使用

### 命令行

```bash
# 评审 PR（对比 main 分支）
codereview pr

# 评审 PR（对比指定分支）
codereview pr --base develop

# 评审指定文件
codereview files src/auth.ts src/api.ts

# 评审整个目录
codereview dir src/

# 只做安全评审
codereview pr --aspects security

# 安全 + Bug 检测
codereview pr --aspects security,bugs

# 英文输出
codereview pr --lang en

# 详细进度显示
codereview pr --verbose

# 终端显示 + 保存到 Markdown
codereview pr -s review.md

# 终端显示 + 保存到 JSON
codereview pr -s review.json

# 仅保存到文件（不显示终端）
codereview pr -o review.json -f json

# 查看版本
codereview --version
```

### 参数说明

| 参数 | 说明 | 默认值 |
|------|------|--------|
| `-f, --format` | 输出格式：json/markdown/terminal | terminal |
| `-o, --output` | 仅输出到文件（不显示终端） | - |
| `-s, --save` | 终端显示 + 同时保存到文件 | - |
| `-b, --base` | PR 对比分支 | main |
| `-a, --aspects` | 评审维度（逗号分隔） | 全部 |
| `-l, --lang` | 输出语言：zh/en | zh |
| `-v, --verbose` | 显示详细进度 | false |
| `-V, --version` | 显示版本号 | - |

### 评审维度

- `security` - 安全漏洞检测
- `performance` - 性能问题分析
- `quality` - 代码质量评估
- `bugs` - Bug 检测

## Docker

### 构建镜像

```bash
docker build -t codereview:latest .
```

### 运行

```bash
docker run \
  -e ANTHROPIC_API_KEY=sk-ant-xxx \
  -e GITHUB_TOKEN=ghp-xxx \
  -v $(pwd):/workspace \
  -w /workspace \
  codereview:latest
```

### 环境变量

| 变量 | 说明 | 必需 |
|------|------|------|
| `ANTHROPIC_API_KEY` | Claude API Key | ✅ |
| `ANTHROPIC_BASE_URL` | 自定义 API 端点 | ❌ |
| `GITHUB_TOKEN` | GitHub Token | ❌ |
| `REVIEW_MODE` | pr/files/dir | ❌ |
| `BASE_BRANCH` | PR 对比分支 | ❌ |
| `OUTPUT_FORMAT` | json/markdown/terminal | ❌ |
| `ASPECTS` | 评审维度 | ❌ |

## CI/CD 集成

### Drone CI

```yaml
kind: pipeline
type: docker
name: code-review

trigger:
  event:
    - pull_request

steps:
  - name: multi-agent-review
    image: your-registry/codereview:latest
    environment:
      ANTHROPIC_API_KEY:
        from_secret: anthropic_api_key
      GITHUB_TOKEN:
        from_secret: github_token
      REVIEW_MODE: pr
      BASE_BRANCH: ${DRONE_TARGET_BRANCH}
      OUTPUT_FORMAT: json
      ASPECTS: security,performance,quality,bugs
    commands:
      - /entrypoint.sh
```

### Harness

```yaml
- step:
    type: Run
    name: Multi-Agent Review
    spec:
      image: your-registry/codereview:latest
      command: /entrypoint.sh
      envVariables:
        ANTHROPIC_API_KEY: <+secrets.getValue("anthropic_api_key")>
        REVIEW_MODE: pr
        ASPECTS: security,performance,quality,bugs
```

## 输出示例

### Terminal

```
Code Review Report
Score: 75/100

Summary:
在 src/ 目录中发现了多个安全和质量问题。最关键的是权限绕过配置和命令注入风险。
代码整体结构良好，但存在类型安全、错误处理和代码重复等问题需要改进。

Issues (3):
  [CRITICAL] [security] src/auth.ts:45
    SQL injection vulnerability in user query
    → Use parameterized queries instead of string concatenation

  [HIGH] [performance] src/api.ts:120
    N+1 query in user list endpoint
    → Use eager loading or batch queries

  [MEDIUM] [quality] src/utils.ts:30
    Function exceeds 50 lines
    → Extract into smaller functions
```

### JSON

```json
{
  "summary": "在 src/ 目录中发现了多个安全和质量问题...",
  "issues": [
    {
      "severity": "CRITICAL",
      "category": "security",
      "file": "src/auth.ts",
      "line": 45,
      "description": "SQL injection vulnerability",
      "suggestion": "Use parameterized queries",
      "confidence": 95
    }
  ],
  "score": 75,
  "duration": 45200,
  "byAgent": {
    "security-reviewer": { "issues": [...] },
    "performance-reviewer": { "issues": [...] }
  }
}
```

## 开发

```bash
# 开发模式运行
npm run dev -- pr --aspects security

# 构建
npm run build

# 类型检查
npx tsc --noEmit
```

## License

MIT
