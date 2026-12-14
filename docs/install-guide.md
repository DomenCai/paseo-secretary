# Paseo Secretary 安装教程

这篇教程一步一步带你装好 **Paseo Secretary** 并完成首次配置，大约需要 5–10 分钟。截图与命令以 macOS 为例。想让 coding agent 代装，把 [agent 安装手册](install-agent.md) 发给它即可。English: [install-guide.en.md](install-guide.en.md).

> 本文介绍尚未发布的 `0.2.0` 开发版，请从当前本地源码目录安装。已发布的 `v0.1.3` 仍可下载，界面与本文有差别。插件界面随 Paseo 当前语言切换，消息、项目名和模型回答保持原文。

## Paseo Secretary 能做什么

Paseo Secretary 是 Paseo 里的多项目工作秘书。你可以按用途创建多位秘书（如 `Work`、`Personal`），在一个对话里交代事情、补充要求和接收成果，需要时进入 Paseo 原生工作区或会话查看与接手。

| 称呼 | 意思 |
|---|---|
| **秘书** | 持续存在的对话身份，各自独立保存设置、偏好、记忆、聊天记录和任务 |
| **任务** | 你交办的一件事，一次委派对应一个侧栏可见的 Paseo 工作区 |
| **Worker** | 实际执行任务的 Paseo 原生 Agent；一项任务里可以有执行、审查、讨论等多位 Worker |

---

## 准备工作

### 1. 确认 Paseo 版本

需要 **Paseo 0.21.1 或更新版本**。打开 Paseo App →「设置」→「关于」，或在终端运行：

```sh
paseo --version
```

低于 `0.21.1` 时，先升级 Paseo。

### 2. 准备好插件目录

插件运行依赖由 Paseo 宿主提供，**不需要**在插件目录里运行 `npm install`。

- **试用 `0.2.0`**。进入当前本地源码目录。
- **安装已发布的 `v0.1.3`**。下载 [GitHub 源码包](https://github.com/DomenCai/paseo-secretary/archive/refs/tags/v0.1.3.zip)，解压并记下目录路径。
- **已有的 `v0.1.3` 安装包**。解压到新目录，再进入解压后的根目录，通常为 `paseo-secretary-pkg/package`。

  ```sh
  mkdir paseo-secretary-pkg && tar -xzf paseo-secretary-0.1.3.tgz -C paseo-secretary-pkg
  ```

确认根目录内包含 `paseo-plugin.json`、`index.client.tsx` 和 `index.server.ts`。

### 3. 选择安装目标：独立测试实例 vs 日常 Paseo

| 目标 | 说明 | 适合 |
|---|---|---|
| **独立测试实例**（推荐先试用） | 使用独立的测试专用目录，**不动日常 Paseo 和 `~/.paseo`**；示例启动方式会清空环境变量，因此**看不到日常已登录的模型和凭据**，用来验证加载与界面，如需对话可另配测试模型 | 首次试用、检查界面 |
| **日常 Paseo 宿主** | 安装到默认 `~/.paseo`，直接出现在日常使用的 Paseo App / Web 中，可使用已配置的 Provider | 正式日常使用 |

---

## 第一步：开启插件并安装

按你选好的目标，**只执行下面对应的一节**。

### 方式 A：装到独立测试实例（不动日常 Paseo）

> 示例使用 `$HOME/paseo-secretary-test` 和本机端口 `39871`，你可以换成任意全新的绝对路径和未占用端口。注意避开符号链接路径（如 macOS 的 `/tmp`）。

1. **在终端 1 创建全新测试目录并启动隔离实例**（命令包在子 shell 中，若目录已存在会直接中止，避免覆盖）：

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

2. **在终端 2 开启插件总开关并安装**（Paseo 0.21.1 新实例默认关闭插件；请先将 `PLUGIN_DIR` 替换为你的插件根目录）：

   ```sh
   (
     set -e
     PLUGIN_DIR="/你的/paseo-secretary/目录"
     PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
     [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
     cd "$PLUGIN_DIR"
     [ -f "$PWD/paseo-plugin.json" ]
     paseo daemon config set pluginsEnabled true --home "$PASEO_TEST_HOME"
     paseo plugin install "$PWD" --home "$PASEO_TEST_HOME"
     paseo plugin ls paseo-secretary --home "$PASEO_TEST_HOME"
   )
   ```

   刚开启或安装完时，`plugin ls` 可能短暂显示 `disabled` 或 `failed`，等几秒重新查一次确认已运行。

3. **打开 Web 并允许插件**：浏览器访问 `http://127.0.0.1:39871`，核对主机并按提示**允许 Paseo Secretary**。如果此前在同一个端口跑过旧测试实例，浏览器可能因缓存旧主机 ID 显示离线，换一个未使用的端口重启测试实例即可。结束测试时在终端 1 按 `Ctrl + C`。

### 方式 B：装到日常 Paseo 宿主

1. 确保日常 Paseo App 正在运行。
2. 开启插件总开关（已开启可跳过）：在 Paseo App 打开「设置」→「主机」下的本机 →「插件」点「开启」，或在终端运行：

   ```sh
   paseo daemon config set pluginsEnabled true
   ```

3. 将 `PLUGIN_DIR` 替换为包含 `paseo-plugin.json` 的插件根目录后安装：

   ```sh
   (
     set -e
     PLUGIN_DIR="/你的/paseo-secretary/目录"
     cd "$PLUGIN_DIR"
     [ -f "$PWD/paseo-plugin.json" ]
     paseo plugin install "$PWD"
     paseo plugin ls paseo-secretary
   )
   ```

   如短暂显示 `disabled` 或 `failed`，等几秒再查一次 `paseo plugin ls paseo-secretary`。
4. 如通过 **Paseo Web** 打开，按提示**允许 Paseo Secretary** 后侧栏入口即出现。

打开「设置」→ 本机 →「插件」，已安装列表中可见 **Paseo Secretary** 且开关处于打开状态：

![已安装的 Plugins 设置页](images/install/01-plugins.png)

Paseo 0.21.1 的「已安装」列表会显示本地插件的默认英文简介。打开秘书页面后，界面会跟随 Paseo 的语言设置。

---

## 第二步：新建第一位秘书

在侧栏找到目标主机，点击旁边的 **新建秘书**。手机上先打开菜单，展开 **插件**。已连接、安装并允许加载插件的主机会分别列出各自的秘书。主机同名时会附上主机 ID 末四位，点秘书名直接进入所属主机的对话。

填写 **名称**，确认 **运行方式** 与模型。可在创建时选择关联项目，也可之后在设置中补充。下方创建和设置截图为 `v0.1.3` 界面，供参考。

### 选择 1：Paseo Coding Agent（使用 Paseo 已配置 Provider）

1. 填写 **名称**，**运行方式**保持 **Paseo Coding Agent**。
2. 选择同时支持追加角色与注入工具的 **Provider**（例如已登录的 **Codex**）和 **模型**，点 **创建秘书**。

![新建秘书：选择 Paseo Coding Agent](images/install/02-create.png)

> ⚠️ **关于 PI**：作为秘书运行的原生 Harness 必须同时支持追加角色提示词（`appendSystemPrompt`）与注入工具（`tools`）。**Paseo 0.21.1 默认内置的 `pi` 不支持工具注入，在列表里会标为 `pi（仅可作 Worker）`，选中后无法保存并提供「改用独立 API」按钮。** 要复用 PI 里配置的模型，点 **改用独立 API**（或切换到下方的 **独立 API**）再点 **从 PI 导入** 即可；`pi` 本身仍可作为秘书派发的 **Worker** 执行任务。Paseo 0.21.1 的 Copilot 不支持追加秘书提示词，也只能用作 Worker。自定义 Provider 需同时支持上述两项能力。

选择 Coding Agent 后，界面会检查 Paseo 工具。

- 如果主机工具关闭，在 Paseo 的 **设置 → 对应主机 → 工具与提示词 → 代理工具 → 启用工具** 打开开关，回秘书页点 **重新检测**。
- 如果提供商单独关闭工具，明确点击 **为该提供商启用工具** 会影响所选主机上该提供商的所有会话，并保留单项工具限制。若个别必需工具被屏蔽，联系主机管理员检查提供商设置。

新会话在宿主支持时推荐 Codex `auto-review` 或 Claude `auto`，保留显式选择。你可在 **进阶设置** 或创建后的设置页调整权限模式和思考等级。切换模型或模式前，先处理待审批请求并等当前回复结束。

### 选择 2：独立 API（手工填写或从 PI 导入）

切到 **独立 API**，可手动填写或从本机 PI 导入：

1. **手动填写**：
   - **协议**：**OpenAI Chat Completions**、**OpenAI Responses** 或 **Anthropic Messages**。
   - **Base URL**：远程地址必须以 `https://` 开头，不能含账号密码、`?` 参数或 `#` 片段；本机服务（`localhost`、`[::1]`、`127.x.x.x`）可用 `http://`。
   - **模型 ID**：填写对应接口的模型 ID。
   - **API Key**：远程地址必填，本机地址可留空。保存后不回传前端；地址和协议不变时留空沿用旧密钥，更换任一项须重新提供。
2. **或点「从 PI 导入」**：
   - 读取 `$PI_CODING_AGENT_DIR`（默认 `~/.pi/agent`）下的 `models.json` 与 `auth.json`。
   - 支持显式配置的 OpenAI Chat Completions、OpenAI Responses 和 Anthropic Messages 标准认证模型（OpenAI `Authorization: Bearer`、Anthropic `x-api-key`、普通 API Key 或 `$ENV` 环境变量引用）；**不执行 `!` 凭据命令，不支持 OAuth 和任意自定义请求头**。
3. 点 **创建秘书**。独立 API 工具默认只读，如需开启写入或 Shell，创建后在设置页的 **工具权限** 中勾选。

![独立 API 设置](images/install/03-api.png)

---

## 第三步：关联项目与调整设置

不关联项目也能聊天；需要秘书查看项目、改文件或派发 Worker 时，先关联项目：

1. 点对话页右上角的 **设置** 图标，进入 `<名称> · 设置`。
2. 在 **项目** 区块勾选已有 Paseo 项目（可多选；共享项目只共享文件，不共享秘书各自的对话和记忆），按需填写 **项目说明** 和 **项目偏好**。
3. 如项目尚未加入 Paseo，在 **添加本地项目目录** 输入本机绝对路径点 **添加**，会在 Paseo 中打开该项目的原生工作区。
4. 按需补充 **基本信息**（头像、说明）、**偏好**（工作偏好、讨论轮次上限默认 `3`、讨论僵局时默认「请我决定」）、**会话与归档**（空闲后开启新会话默认 `24` 小时、自动归档默认 `72` 小时，`0` 为关闭）。
5. 点底部 **保存设置**。

![秘书设置：关联项目](images/install/04-projects.png)

---

## 第四步：开始对话与跟进任务

### 1. 对话与发送框

点击侧栏中的秘书名称，就能回到同一条长期对话。首次打开可点击一条例子填入发送框，也可直接打字交代。秘书可以直接回答或派发任务，派发后的任务行会更新进展。

- **项目**（`@`）限定本次工作的范围，**任务**（`#`）引用已有任务。
- **附件**在 Web 与桌面端支持选择和粘贴，每条最多 5 个，单个最多 6,000,000 字节，文件须非空。手机原生端暂不支持。
- 桌面与宽屏 Web 用 `Enter` 发送，`Shift + Enter` 换行。窄屏使用发送按钮，回复中可点停止图标。

![对话和发送框](images/install/05-chat-v2.png)

### 2. 跟进任务与审批

点击对话内的任务行，或用顶部的 **运行中**、**待处理**、**已完成** 胶囊筛选。**全部任务** 可浏览各类任务。右侧面板展示成果、参与者和执行过程，手机上全屏打开。

- 一项派发任务对应一个工作区。多个 Agent 在同一工作区各有会话。可以打开工作区、进入指定参与者的会话，或从详情点 **回对话补充** 续办。
- 输入框上方会显示审批和配置建议。部分当前回合的只读审批可直接 **允许** 或 **拒绝**，例如查询秘书记忆或读取工作区文件。写入、命令和计划等复杂请求通过 **打开会话处理** 进入原生会话。
- 展开详情中的相关区块可看原始要求、历史记录和技术细节。**核对状态**用于查看执行现场，系统不会自动重发。

![任务面板与任务详情](images/install/06-tasks-v2.png)

---

## 权限、安全与已知限制

### 1. 工具权限

| 运行方式 | 默认权限 | 额外权限与说明 |
|---|---|---|
| **独立 API** | 关联项目内普通文本文件**只读**（单文件 ≤ 1 MiB，拒绝符号链接和硬链接） | 在设置页「工具权限」分别勾选 **允许修改文件**、**允许执行 Shell 命令** |
| **Paseo Coding Agent** | 沿用所选原生 Harness 的权限与审批 | 发送时明确引用关联项目或任务，可读取、搜索范围内的普通文本。关联项目不会给原生 Coding Agent 建立系统沙箱 |

- **只关联可信项目**：模型能看到授权工具返回的内容。
- **独立 API 的 Shell 仅支持 macOS**：通过 `/usr/bin/sandbox-exec` 限制在项目内、**禁止联网**、30 秒超时、输出上限 64 KB、不继承宿主环境；启动前扫描项目，**含硬链接的目录会被拒绝**。未勾选「允许修改文件」时 Shell 也不可写。

### 2. 数据与明文 `0600` 密钥

每位秘书的数据存于 `$PASEO_HOME/plugin-data/paseo-secretary/<秘书ID>/`（日常宿主默认 `~/.paseo`，独立测试实例为 `$PASEO_TEST_HOME`）：

- 目录权限 `0700`，状态文件 `state.json` 权限 **`0600`**（仅当前用户可读写）。
- **重要**：独立 API 密钥以**明文（未加密）**保存在 `state.json` 中，不回传前端。请勿将 `plugin-data/paseo-secretary/` 同步到网盘或提交到 Git，也不要在共享系统账号的机器上存放高权限密钥。
- 长期记忆为 `<秘书ID>/memory/` 下的 Markdown 文件；Coding Agent 工作目录在 `<秘书ID>/coding/`。

### 3. Worktree 归档与停止限制

- 自动归档后仍可查看秘书的聊天记录。
- **Worktree 仅归档任务，不清工作树**：Local 工作区在确认空闲、无打开终端且无未托管会话后才交宿主归档；Worktree 任务无论自动还是手动归档，都**只归档任务记录**，保留原生工作区、工作树和分支。
- **停止不撤销已发生操作**：停止 Worker 需要宿主提供绝对路径 `PASEO_CLI` 和 `PASEO_HOME`；未确认停止时请点 **打开会话** 到原生现场确认。

---

## 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| `Plugins are globally disabled` | 新实例插件总开关未开启 | 回到第一步开启 `pluginsEnabled` |
| 创建或发送时提示 Paseo 工具关闭 | 主机工具开关、提供商开关或个别工具限制 | 按 **代理工具检查** 指引处理，再点 **重新检测** |
| 安装后 `plugin ls` 短暂显示 `disabled` 或 `failed` | 宿主仍在加载或编译插件 | 等几秒重查 `plugin ls`；仍异常时看下方日志 |
| 选 `pi` 做 Coding Agent 秘书提示不支持 | Paseo 0.21.1 内置 `pi` 不支持工具注入 | 改选 Codex 等支持的 Provider，或切「独立 API → 从 PI 导入」；`pi` 可作 Worker |
| 同端口新建测试实例，浏览器显示离线 | 浏览器缓存了旧测试实例的主机 ID | 换一个未使用的端口重启测试实例 |
| Web 侧栏看不到 Paseo Secretary | 首次进入未允许加载插件 | 刷新页面并在提示中允许 **Paseo Secretary** |
| 独立测试实例找不到日常模型，或符号链接目录报错 | 示例隔离启动清空了环境变量；macOS 的 `/tmp` 是符号链接 | 测试目录避开符号链接；测试实例内需另配测试模型 |
| 找不到 `paseo-plugin.json` 或版本不满足 | 未进插件根目录 / 未解压 `.tgz` / Paseo < `0.21.1` | 升级 Paseo ≥ `0.21.1`，解压 `.tgz` 并进入含 `paseo-plugin.json` 的目录 |
| 独立 API 保存或 PI 导入失败 | 远程未用 HTTPS / 缺密钥 / URL 含参数；PI 用了 `!` 命令、OAuth 或自定义请求头 | 远程须 HTTPS + API Key（仅本机回环可用 HTTP）；不支持的 PI 配置请手动填写 |
| 独立 API 执行 Shell 报错 | 非 macOS、目录含硬链接，或超时/输出超限 | 仅 macOS 支持受限 Shell；复杂或含硬链接项目改派 Worker |

### 查看日志

独立测试实例（将路径替换为你的测试目录）：

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin logs paseo-secretary --home "$PASEO_TEST_HOME"
)
```

日常宿主：

```sh
paseo plugin logs paseo-secretary
```

---

## 重载与卸载

以下按目标环境分开，**只复制你对应环境的命令**。

### 独立测试实例

重载本地源码改动：

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin reload paseo-secretary --home "$PASEO_TEST_HOME"
)
```

卸载插件（彻底清理请先 `Ctrl + C` 停掉测试 daemon，核对路径后再删测试目录）：

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin remove paseo-secretary --home "$PASEO_TEST_HOME"
)
```

### 日常宿主

重载本地源码改动：

```sh
paseo plugin reload paseo-secretary
```

卸载插件（不自动删除 `~/.paseo/plugin-data/paseo-secretary/` 中的数据与 `state.json`）：

```sh
paseo plugin remove paseo-secretary
```
