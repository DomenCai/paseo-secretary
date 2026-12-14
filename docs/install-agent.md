# Paseo Secretary 安装手册（给代装 agent 读）

> 本文写给代装 coding agent。用户要求安装 Paseo Secretary 时按步骤执行。图文教程见 [install-guide.md](install-guide.md)。English: [install-agent.en.md](install-agent.en.md)。

## 目标

从本地源码目录安装尚未发布的 `paseo-secretary` 开发版 `0.2.0`，确认启用并运行，再引导用户允许插件和完成首次配置。用户明确选择已发布的 `v0.1.3` 时可用其源码包或已解压的 `.tgz` 包安装。

## 执行规则

- **先确认目标再动手**：未获用户明确同意，严禁修改日常 daemon 或向 `~/.paseo` 安装。
- **测试目录守护**：独立测试目录使用非符号链接的全新专用绝对路径（如 `$HOME/paseo-secretary-test`，避开 macOS `/tmp`）；命令包在子 shell 中配合 `set -e`，校验 `PASEO_TEST_HOME` 非空、绝对路径、不覆盖已有目录且不指向 `~/.paseo`。
- **绝不混用日常与测试命令**：按目标只执行对应章节命令，不要在日常宿主上漏加或错加 `--home`。
- **不猜远端、不跑 `npm install`**：用户明确选择旧版时可下载 [GitHub v0.1.3 源码包](https://github.com/DomenCai/paseo-secretary/archive/refs/tags/v0.1.3.zip) 并解压，运行依赖由宿主提供。
- **不碰密钥与私有权限**：不要代填/读取/记录 API Key，不改动 `plugin-data/paseo-secretary/`，不擅自勾选「允许修改文件」或「允许执行 Shell 命令」。
- **诚实汇报**：只汇报实际运行过的验证；隔离实例清空环境变量后看不到日常模型与凭据，未实测的对话或审批流程不要报成已通过。

## 第 0 步：确认两件事

1. 本地源码目录路径或 `.tgz` 包路径。
2. 安装目标：**独立测试实例**（不动日常 Paseo，用于查加载与界面）还是**日常 Paseo 宿主**（`~/.paseo`）。

## 第 1 步：检查环境与插件目录

1. 核对 Paseo 版本（要求 **`>= 0.21.1`**）：

   ```sh
   paseo --version
   ```

2. 若来源是 `.tgz`，解压到新目录，确认插件根目录包含 `paseo-plugin.json`、`index.client.tsx`、`index.server.ts`：

   ```sh
   (
     set -e
     ARCHIVE="/path/to/paseo-secretary.tgz"
     DEST="/path/to/extract-dir"
     [ ! -e "$DEST" ]
     mkdir -p "$DEST"
     tar -xzf "$ARCHIVE" -C "$DEST"
   )
   ```

## 第 2 步：安装并核对状态（二选一）

### 选项 A：独立测试实例

1. 如尚未启动测试实例，在单独终端启动（下面以 `$HOME/paseo-secretary-test` 和端口 `39871` 为例，可按需换全新路径与空闲端口；同端口重建新实例会让浏览器因缓存旧主机 ID 显示离线，换新端口即可）：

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

2. 开启插件总开关、进入插件根目录安装并核对状态：

   ```sh
   (
     set -e
     PLUGIN_DIR="/path/to/paseo-secretary"
     PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
     [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
     cd "$PLUGIN_DIR"
     [ -f "$PWD/paseo-plugin.json" ]
     paseo daemon config set pluginsEnabled true --home "$PASEO_TEST_HOME"
     paseo plugin install "$PWD" --home "$PASEO_TEST_HOME"
     paseo plugin ls paseo-secretary --home "$PASEO_TEST_HOME" --json
   )
   ```

   刚配置完时 `plugin ls` 可能短暂返回 `disabled` 或 `failed`，等几秒再查；仍未 `running` 时看日志：

   ```sh
   (
     set -e
     PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
     [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
     paseo plugin logs paseo-secretary --home "$PASEO_TEST_HOME"
   )
   ```

### 选项 B：日常 Paseo 宿主（须用户明确确认）

1. 确认日常 daemon 正在运行（未运行时请用户先打开 Paseo App）：

   ```sh
   paseo daemon status
   ```

2. 开启插件总开关（0.21.1 新实例默认关闭）、进入插件根目录并安装核对：

   ```sh
   (
     set -e
     PLUGIN_DIR="/path/to/paseo-secretary"
     cd "$PLUGIN_DIR"
     [ -f "$PWD/paseo-plugin.json" ]
     paseo daemon config set pluginsEnabled true
     paseo plugin install "$PWD"
     paseo plugin ls paseo-secretary --json
   )
   ```

   确认输出中 `enabled` 为 `true` 且 `status` 为 `running`。刚配置完短暂显示 `disabled`/`failed` 时，稍等几秒重查；仍异常则看日志：

   ```sh
   paseo plugin logs paseo-secretary
   ```

## 第 3 步：交回用户完成首配

向用户汇报实际安装结果，并给出下一步最小操作（插件界面随 Paseo 语言自动切换中文或英文）：

1. **允许插件**：Web 访问时先核对主机并**允许 Paseo Secretary**。
2. **新建秘书**。在侧栏找到目标主机，点旁边的 **新建秘书**，填写 **名称**，确认 **运行方式** 和模型。可同时关联项目。
   - **Paseo Coding Agent**：须选同时支持 `appendSystemPrompt` 与 `tools` 注入的 Provider（例如已登录的 **Codex**）。**提醒用户：Paseo 0.21.1 默认内置 `pi` 不支持工具注入，列表会标为 `pi（仅可作 Worker）` 且无法保存**；要复用 PI 模型请点 **改用独立 API** → **从 PI 导入**，`pi` 可用作 Worker。Paseo 0.21.1 的 Copilot 不支持追加秘书提示词，也只能用作 Worker。自定义 Provider 需同时支持上述两项能力。
   - **独立 API**：支持 **OpenAI Chat Completions**、**OpenAI Responses**、**Anthropic Messages**，或点 **从 PI 导入**（仅标准认证，不执行 `!` 命令、不支持 OAuth 或自定义请求头）。独立测试实例清空了环境，如需对话须另配测试模型。
3. **检查工具**。Coding Agent 的工具检查会提示主机或提供商配置问题。主机关闭工具时，指引用户进入 **设置 → 对应主机 → 工具与提示词 → 代理工具 → 启用工具**，然后 **重新检测**。仅在提供商关闭工具时可由用户明确点击启用，影响该主机上该提供商的所有会话。宿主支持时推荐 Codex `auto-review` 或 Claude `auto`，保留显式选择。
4. **开始对话**。输入框的 **项目**（`@`）可限定范围，**任务**（`#`）可续办。任务行和顶部胶囊打开右侧面板，同一工作区可容纳多个 Agent 会话。部分当前回合的只读请求在对话中审批，复杂请求打开原生会话。
5. **权限与数据**。对话页右上角的 **设置** 可追加项目。向用户说明以下限制。
   - 独立 API 默认只读；「允许修改文件」「允许执行 Shell 命令」在设置页单独勾选，Shell **仅 macOS 受限**（`sandbox-exec`，禁网、拒硬链接）。
   - 原生秘书读取、搜索普通文本时须明确引用关联项目或任务。Coding Agent 沿用原生权限。切换模型或权限前，先处理待审批请求并等当前回复结束。自动归档保留聊天记录，Worktree 归档也保留工作树和分支。
   - 独立 API 密钥以**明文**存于 `$PASEO_HOME/plugin-data/paseo-secretary/<id>/state.json`（权限 `0600`）。

## 排错速查

| 现象 | 处理 |
|---|---|
| `Plugins are globally disabled` | 对目标实例执行 `paseo daemon config set pluginsEnabled true` |
| `plugin ls` 短暂 `disabled` / `failed` | 等几秒重查，再看对应实例的 `paseo plugin logs paseo-secretary` |
| 选 `pi` 做 Coding Agent 秘书提示不支持 | 0.21.1 内置 `pi` 不支持工具注入；换 Codex 等支持的 Provider，或改用「独立 API → 从 PI 导入」 |
| 同端口新测试实例浏览器离线 | 浏览器缓存了旧主机 ID，换未使用的本机新端口 |
| Web 侧栏无入口 | 刷新并在 Web 弹窗中允许 **Paseo Secretary** |
| 符号链接目录报错（如 macOS `/tmp`） | 改用非符号链接的全新绝对路径 |
| 独立 API 报错或 PI 导入为空 | 远程须 HTTPS + API Key（仅本机回环可用 HTTP）；PI 不支持 `!` 命令/OAuth/自定义请求头，请手动填写 |

## 重载与卸载（按环境分开，勿混复制）

独立测试实例重载：

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin reload paseo-secretary --home "$PASEO_TEST_HOME"
)
```

独立测试实例卸载：

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin remove paseo-secretary --home "$PASEO_TEST_HOME"
)
```

日常宿主重载：

```sh
paseo plugin reload paseo-secretary
```

日常宿主卸载（保留 `plugin-data/paseo-secretary/`）：

```sh
paseo plugin remove paseo-secretary
```
