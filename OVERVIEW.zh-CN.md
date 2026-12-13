Paseo Secretary 为 Paseo 提供多项目工作秘书。你可以按用途创建多位秘书（如 `Work`、`Personal`），在一个对话里交代事情、补充要求和接收成果，需要时随时进入 Paseo 原生工作区或会话查看与接手。

每位秘书独立保存自己的设置、工作偏好、Markdown 记忆、对话记录和任务。多个秘书关联同一个项目时只共享项目文件，不共享各自的私人对话和记忆。

插件界面会跟随 Paseo 当前语言自动切换（中文及地区变体显示中文，其余语言显示英文）；你的消息、项目名和模型回答保留原文。

## 安装与上手

- 需要 **Paseo 0.21.1 或更新版本**并开启插件功能。运行依赖由宿主提供，不需要运行 `npm install`。
- 从本地源码目录或已解压的 `.tgz` 目录安装；在 Paseo Web 打开时按提示允许 **Paseo Secretary**。
- 点击侧栏 **Paseo Secretary** 新建第一位秘书，之后可在设置页关联项目和调整偏好。
- 详细步骤（含独立测试实例与排错）见[图文安装教程](docs/install-guide.md)或[代装 agent 手册](docs/install-agent.md)。

## 模型与运行方式

- **Paseo Coding Agent**：在后台使用宿主已配置的 Provider 和模型，保留原生权限与审批。原生 Harness 必须同时支持追加角色提示词（`appendSystemPrompt`）与注入工具（`tools`），例如已登录的 **Codex**。Paseo 0.21.1 默认内置的 `pi` 不支持工具注入（界面会提示），不能作为 Coding Agent 秘书，但可作为任务执行者（Worker）。Paseo 0.21.1 的 Copilot 不支持追加秘书提示词，也只能用作 Worker。自定义 Provider 需同时支持上述两项能力。
- **独立 API**：支持 **OpenAI Chat Completions**、**OpenAI Responses** 和 **Anthropic Messages**。远程地址要求 HTTPS 和 API Key，本机回环地址（`localhost`、`[::1]`、`127.x.x.x`）可用 HTTP 且可留空密钥。支持从本机 PI（`$PI_CODING_AGENT_DIR`，默认 `~/.pi/agent`）导入显式配置的上述三种协议及标准认证模型；不执行 `!` 凭据命令，不支持 OAuth 或任意自定义请求头。

## 任务、工作区与归档

- 每次委派任务对应一个侧栏可见的 Paseo 工作区，可在其中组织执行、复审或多方讨论。随时可以打开原生工作区或 Worker 会话查看进展、审批或接手。
- 聊天中提出的配置建议需要确认后生效，设置版本未变化前可撤销；模型和工具权限只能在设置页修改。
- 遇到报错、额度不足或投递状态不明时，受影响的任务会暂停并等待你核对，不会自动重发或自动换模型。
- 已完成或已取消的任务默认 72 小时无新活动后自动归档（可调或设为 `0` 关闭）。Local 工作区仅在确认空闲、无打开终端且无未托管会话时才交宿主归档；Worktree 任务仅归档任务记录，保留原生工作区、工作树和分支。

## 数据与权限

- 独立 API 的项目文件工具默认只读（普通文本文件 ≤ 1 MiB，拒绝符号链接和硬链接），写入文件和执行 Shell 需在设置页分别开启。
- 独立 API 的 Shell **仅支持 macOS**（`/usr/bin/sandbox-exec`），限制在项目目录内、禁止联网、30 秒超时、输出上限 64 KB，并拒绝包含硬链接的项目目录。
- 关联项目不会给原生 Paseo Coding Agent 建立操作系统沙箱。请只关联可信项目。
- 每位秘书的数据保存在 `$PASEO_HOME/plugin-data/paseo-secretary/<id>/`（目录权限 `0700`，`state.json` 权限 `0600`）。独立 API 密钥在 `state.json` 中以**明文（未加密）**保存，不回传前端。长期记忆位于 `memory/`。

## 边界与限制

- 仅通过 Paseo 交互，不接外部聊天渠道。
- Web 和桌面端每条消息支持最多 5 个附件（单个 ≤ 6 MB）；手机原生端暂不支持选择附件。
- 停止正在运行的 Worker 需要宿主提供绝对路径 `PASEO_CLI` 和 `PASEO_HOME`，且不会撤销已完成的操作。
- 已在 macOS 下实测独立 daemon、Qwen3-4B 本机 OpenAI 兼容服务、PI 导入、Codex Harness 本机推理与 PI Worker 交付；付费云端模型端到端、原生审批交互、长时间自动归档及非 macOS 平台尚未在真实环境验证。
