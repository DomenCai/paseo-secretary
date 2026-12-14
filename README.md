# Paseo Secretary

中文 | [English](README.en.md)

Paseo 的多项目工作秘书插件（开发版 `0.2.0`，尚未发布，要求 Paseo `>= 0.21.1`）。在一个对话里交办、补充要求和接收成果，需要时进入 Paseo 原生工作区或会话查看与接手。插件界面随 Paseo 语言自动切换（中文及地区变体显示中文，其余显示英文）；用户消息、项目名与模型回答保持原文。

![秘书对话与任务动态](docs/images/install/05-chat-v2.png)

## 文档入口

以下文档均随发行包提供，解压后可直接阅读：

- **图文安装教程**：[docs/install-guide.md](docs/install-guide.md)（English: [docs/install-guide.en.md](docs/install-guide.en.md)）
- **代装 agent 手册**：[docs/install-agent.md](docs/install-agent.md)（English: [docs/install-agent.en.md](docs/install-agent.en.md)）
- **插件概览**：[OVERVIEW.zh-CN.md](OVERVIEW.zh-CN.md)（English: [OVERVIEW.md](OVERVIEW.md)）
- **产品共识**：[docs/product.md](docs/product.md)（English: [docs/product.en.md](docs/product.en.md)）
- **设计讨论记录**：[docs/discussion.md](docs/discussion.md)（English: [docs/discussion.en.md](docs/discussion.en.md)）

> 注：产品共识与设计讨论记录为前期产品设计文档，实际可用范围以当前代码和下方验证状态为准。

## 安装

首次试用可按[图文教程](docs/install-guide.md)启动隔离实例。若要安装到**日常 Paseo 宿主**，请先核对[插件源码](https://github.com/DomenCai/paseo-secretary)。插件代码会以宿主账号权限运行。在包含 `paseo-plugin.json` 的当前本地源码目录内运行以下命令。

```sh
paseo daemon config set pluginsEnabled true
paseo plugin install "$PWD"
paseo plugin ls paseo-secretary
```

如需已发布的 `v0.1.3`，可改用 `paseo plugin install git:DomenCai/paseo-secretary --ref v0.1.3`，或下载[该版本的源码包](https://github.com/DomenCai/paseo-secretary/archive/refs/tags/v0.1.3.zip)后从解压目录安装。插件运行依赖由宿主提供。

刚开启或安装后 `plugin ls` 可能短暂显示 `disabled` 或 `failed`，等几秒再查确认已运行。通过 Web 打开时需核对主机并允许 **Paseo Secretary**。

## 使用

要同时查看多台主机，请分别安装插件并在当前设备允许加载。手机上打开菜单后展开 **插件**。对话、项目授权和凭据仍按主机分开保存。主机同名时会附上主机 ID 末四位。

1. 在项目所在主机旁点 **新建秘书**。填写名称、确认模型，可同时关联项目。创建后点击秘书名返回同一条长期对话，空白对话提供可点击的示例。
2. 在发送框用 **项目**（`@`）限定范围，用 **任务**（`#`）续办。秘书可以直接回复，也可以派发任务。派发后的任务行会随进展更新。Web 和桌面端支持选择或粘贴附件，每条最多 `5` 个，单个最多 `6,000,000` 字节，文件须非空。手机原生端暂不支持选择附件。
3. 点对话内的任务行，或顶部的 **运行中**、**待处理**、**已完成** 胶囊，打开右侧任务面板。详情汇总参与者、进展和成果，也可打开共享工作区或指定参与者的会话。手机上任务面板全屏打开。
4. 在对话输入框上方处理审批和配置建议。部分当前回合的只读请求可直接点 **允许** 或 **拒绝**，如查询秘书记忆或读取工作区文件。写入、命令和计划等复杂请求通过 **打开会话处理** 在原生会话确认。设置版本未变化时可撤销已采用的配置建议。

### 模型与权限

- **Paseo Coding Agent**：使用宿主已配置的 Provider 和模型，后台运行并保留原生权限与审批。原生 Harness 必须同时支持追加角色提示词（`appendSystemPrompt`）与注入工具（`tools`），例如已登录的 **Codex**。**Paseo 0.21.1 默认内置的 `pi` 不支持工具注入，界面会提示，不能作为 Coding Agent 秘书**；如需复用 PI 模型请改用「独立 API → 从 PI 导入」，`pi` 仍可作为 Worker 执行任务。空闲默认 `24` 小时后，下一次真实对话开启新的底层会话（设 `0` 关闭）。关联项目不会给原生 Coding Agent 建立系统沙箱。Paseo 0.21.1 的 Copilot 不支持追加秘书提示词，也只能用作 Worker。自定义 Provider 需同时支持上述两项能力。
- **工具与审批模式**：选择 Coding Agent 后，界面会检查 Paseo 工具状态。主机工具关闭时，去 Paseo 的 **设置 → 对应主机 → 工具与提示词 → 代理工具 → 启用工具**，然后点 **重新检测**。如果只有提供商的工具关闭，可明确点击 **为该提供商启用工具**，作用于所选主机上该提供商的所有会话，保留单项工具限制。新会话在宿主支持时推荐 Codex `auto-review` 或 Claude `auto`，并保留显式选择。切换模型或权限前，请处理待审批请求并等当前回复结束。
- **原生秘书的项目读取**：发送时明确引用已关联的项目或任务，可通过秘书工具读取或搜索范围内的普通文本文件。项目目录及文件须满足路径和链接检查，隐藏路径及常见密钥文件不在自动读取范围内。
- **独立 API**：支持 **OpenAI Chat Completions**、**OpenAI Responses** 和 **Anthropic Messages**。远程地址要求 HTTPS 和 API Key，不能含凭据、查询参数或片段；本机回环地址（`localhost`、`[::1]`、`127.x.x.x`）可用 HTTP 且可留空密钥。支持按需从本机 PI（`$PI_CODING_AGENT_DIR`，默认 `~/.pi/agent`）导入显式配置的上述三种协议及标准认证模型；不执行 `!` 凭据命令，不支持 OAuth 或任意自定义请求头。
- **独立 API 工具权限**：项目文件工具默认只读（单文件 ≤ 1 MiB，拒绝符号链接和硬链接），**允许修改文件**和**允许执行 Shell 命令**在设置页分别授权。Shell 仅支持 macOS 的 `/usr/bin/sandbox-exec`，限制在当前项目目录内、禁止联网、30 秒超时、输出上限 64 KB、不继承宿主环境，启动前扫描项目并拒绝含硬链接的目录。只关联可信项目，模型可以看到授权工具返回的内容。
- **数据存储与明文密钥**：每位秘书的数据位于 `$PASEO_HOME/plugin-data/paseo-secretary/<id>/`（日常宿主默认 `$PASEO_HOME` 为 `~/.paseo`）。目录权限 `0700`；对话、任务、设置和独立 API 密钥保存在权限为 **`0600`** 的 `state.json` 中，密钥不回传前端，但**磁盘上为明文（未加密）**。长期记忆在 `memory/`（Markdown 文件），Coding Agent 工作目录在 `coding/`。

### 任务与工作区

- 一项委派对应一个侧栏可见的工作区，同一工作区可容纳多位 Agent 各自的会话，供并行执行、复审或讨论。停止 Worker 前会核对关联、活动回合和最新指令，需要宿主提供绝对路径 `PASEO_CLI` 与 `PASEO_HOME`。未确认停止时请打开原生会话核对；停止不会撤销已有操作。
- 已完成或取消的任务默认 `72` 小时无新活动后归档（设 `0` 关闭），聊天记录仍可查看。Local 工作区仅在确认空闲、无打开终端且无未托管会话时才交宿主归档。Worktree 任务仅归档任务记录，保留原生工作区、工作树和分支。Local 工作区已归档后续办时会保留历史关联并新建工作区。

## 本地开发与验证

以下命令在源码仓库根目录运行（无需启动 daemon）。本地开发验证环境为 macOS、Node.js `24.16.0`、npm `11.19.0` 与安装在 `/Applications/Paseo.app` 的 Paseo `0.21.1`：

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
```

`npm test` 会先执行 `npm run build`，调用桌面版内部编译器校验 `paseo-plugin.json` 并生成 `dist/client.js` 和 `dist/server.js`。升级 Paseo 后需复核 `scripts/build.cjs` 中的编译器路径。单元测试使用临时数据和模拟的宿主与模型响应，React 19 会提示测试用的 `react-test-renderer` 已弃用。

核心入口：`shared/secretary.ts` 定义 RPC 与订阅契约，`index.client.tsx` 注册侧栏与页面，`index.server.ts` 组装存储、对话、模型、工具与任务服务。

### 独立 Paseo Web 联调

在源码根目录的终端 1 启动隔离实例（示例使用 `$HOME/paseo-secretary-test` 和端口 `39871`，可换任意全新的非符号链接路径和空闲端口；同端口重建实例时浏览器若因缓存旧主机 ID 显示离线，换新端口即可）：

```sh
(
  set -e
  PASEO_TEST_ROOT="$HOME/paseo-secretary-test"
  PASEO_TEST_HOME="$PASEO_TEST_ROOT/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  [ ! -e "$PASEO_TEST_ROOT" ]
  umask 077
  mkdir -p "$PASEO_TEST_ROOT/home" "$PASEO_TEST_ROOT/tmp" "$PASEO_TEST_HOME"
  exec env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin LANG=en_US.UTF-8 \
    HOME="$PASEO_TEST_ROOT/home" TMPDIR="$PASEO_TEST_ROOT/tmp/" \
    PASEO_HOME="$PASEO_TEST_HOME" PASEO_LISTEN=127.0.0.1:39871 \
    PASEO_CLI=/Applications/Paseo.app/Contents/Resources/bin/paseo \
    PASEO_RELAY_ENABLED=false PASEO_WEB_UI_ENABLED=true \
    PASEO_WEB_UI_DIST_DIR=/Applications/Paseo.app/Contents/Resources/app-dist \
    /Applications/Paseo.app/Contents/Resources/bin/paseo daemon run --home "$PASEO_TEST_HOME"
)
```

在源码根目录的终端 2 安装到上述测试实例：

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  [ -f "$PWD/paseo-plugin.json" ]
  paseo daemon config set pluginsEnabled true --home "$PASEO_TEST_HOME"
  paseo plugin install "$PWD" --home "$PASEO_TEST_HOME"
  paseo plugin ls paseo-secretary --home "$PASEO_TEST_HOME"
)
```

打开 `http://127.0.0.1:39871`，核对主机并允许 **Paseo Secretary**。隔离实例清空了环境变量，不会继承日常凭据，如需对话请另配测试模型。修改源码后重载测试实例：

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin reload paseo-secretary --home "$PASEO_TEST_HOME"
)
```

### 已实测与待核验范围

- **既有版本实测**：本地构建、类型检查与单元测试；macOS 下独立 daemon、Qwen3-4B 本机 OpenAI 兼容服务、PI 导入、Codex Harness 本机推理、PI Worker 交付；Web 端创建与切换秘书、附件、设置建议确认和撤销、错误暂停、重载恢复及窄屏任务面板。
- **跨项目联调**使用隔离实例、脚本控制的秘书工具调用和两个真实 PI Worker。收窄一项任务的范围后对应回合停止，另一项任务保留原生会话中的补充指令供核对，两项任务均未把旧版结果当作新版交付。
- **仍需实际环境核验**：付费云端模型端到端、原生审批交互、长时间自动归档，以及非 macOS 平台。
