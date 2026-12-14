# Paseo Secretary

[中文](README.md) | English

A multi-project personal assistant plugin for Paseo (unreleased development version `0.2.0`, requires Paseo `>= 0.21.1`). Hand off requests, send follow-ups, and review results in one conversation, while opening native Paseo workspaces or agent sessions whenever you want to inspect or take over. The plugin UI follows Paseo's display language (Chinese for Chinese locales and regional variants, English for all other locales); your messages, project names, and model replies remain in their original language.

![Conversation and task updates in the Chinese interface](docs/images/install/05-chat-v2.png)

## Documentation

All documents below are included in the release package and can be read directly after extraction:

- **Installation guide**: [docs/install-guide.en.md](docs/install-guide.en.md) (中文: [docs/install-guide.md](docs/install-guide.md))
- **Agent install manual**: [docs/install-agent.en.md](docs/install-agent.en.md) (中文: [docs/install-agent.md](docs/install-agent.md))
- **Plugin overview**: [OVERVIEW.md](OVERVIEW.md) (中文: [OVERVIEW.zh-CN.md](OVERVIEW.zh-CN.md))
- **Product consensus**: [docs/product.en.md](docs/product.en.md) (中文: [docs/product.md](docs/product.md))
- **Design discussion notes**: [docs/discussion.en.md](docs/discussion.en.md) (中文: [docs/discussion.md](docs/discussion.md))

> Note: Product consensus and design discussion notes capture the initial product design; actual available scope follows the current code and verification status below.

## Installation

For an isolated trial, follow the [illustrated guide](docs/install-guide.en.md). To install Paseo Secretary in your **daily Paseo host**, review the [source](https://github.com/DomenCai/paseo-secretary) first. Plugin code runs on the host with your account permissions. Run these commands from the local source directory containing `paseo-plugin.json`.

```sh
paseo daemon config set pluginsEnabled true
paseo plugin install "$PWD"
paseo plugin ls paseo-secretary
```

To install the released `v0.1.3`, use `paseo plugin install git:DomenCai/paseo-secretary --ref v0.1.3` or extract its [source archive](https://github.com/DomenCai/paseo-secretary/archive/refs/tags/v0.1.3.zip) and install from that directory. Paseo supplies the plugin runtime dependencies.

Right after enabling or installing, `plugin ls` may briefly report `disabled` or `failed`; wait a few seconds and re-check. In Paseo Web, verify the host and allow **Paseo Secretary** when prompted.

## Usage

To see multiple hosts together, install the plugin on each one and allow it on the current device. Expand **Plugins** in the phone menu. Chats, project access and credentials stay separate on each host. If host names match, the last four characters of each host ID distinguish them.

1. Choose **New secretary** next to the host that owns the project. Enter a name, confirm the model, and optionally link projects. Select the secretary by name to return to its ongoing conversation. New conversations include examples you can click to try.
2. In the composer, use **Project** (`@`) to set the scope and **Task** (`#`) to follow up. The secretary can reply directly or delegate work. Delegated task rows update as work progresses. Web and desktop let you select or paste up to `5` non-empty files per message, up to `6,000,000` bytes each. Attachments are unavailable in native mobile apps.
3. Select a task row or a **Running**, **Needs attention**, or **Completed** pill at the top to open the task panel on the right. Details show participants, progress, and results. Open the shared workspace or any participant’s session from there. The panel opens full-screen on phones.
4. Handle permission requests and settings suggestions above the composer. You can **Allow** or **Deny** some read-only requests for the current turn, such as reading a workspace file or querying the secretary's memory. For complex requests such as writes, commands, or plans, choose **Open session to respond**. You can undo an applied settings suggestion while the settings revision is unchanged.

### Models and permissions

- **Paseo Coding Agent**: runs on a configured host provider and model in the background, preserving native permissions and approvals. The harness must support both appending system prompts (`appendSystemPrompt`) and injecting tools (`tools`), such as a signed-in **Codex** provider. **Paseo 0.21.1's built-in `pi` does not support tool injection (listed as `pi (Worker only)` and blocked from saving) and cannot run as a Coding Agent secretary**; use **Standalone API → Import from PI** for PI-configured models, while `pi` still works as a delegated worker. After `24` idle hours by default (`0` disables), the next real message starts a fresh underlying session. Linking projects does not add an OS sandbox around a native Coding Agent. Copilot in Paseo 0.21.1 cannot append the secretary prompt and is also limited to Worker use. Custom providers must support both capabilities.
- **Tool readiness and approval modes**. Setup checks the Paseo configuration for the selected Coding Agent. If tools are off on the host, enable them in Paseo under **Settings → this host → Tools & Prompts → Agent Tools → Enable tools** and select **Check again**. When tools are off for the provider alone, explicitly selecting **Enable tools for [provider]** affects all sessions for that provider on the selected host and preserves individual tool exclusions. New sessions recommend Codex `auto-review` or Claude `auto` when the host offers them and respect explicit choices. Resolve approvals and wait for the current reply before changing models or permissions.
- **Native secretary project reads** require an explicit project or task reference. The secretary tools can read and search ordinary text files within that scope after validating paths and links. Automatic reads exclude hidden paths and common credential files.
- **Standalone API**: supports **OpenAI Chat Completions**, **OpenAI Responses**, and **Anthropic Messages**. Remote URLs require HTTPS and an API key, with no embedded credentials, query strings, or fragments; loopback addresses (`localhost`, `[::1]`, `127.x.x.x`) allow HTTP and an optional key. You can import explicitly configured models for all three protocols with standard authentication from local PI (`$PI_CODING_AGENT_DIR`, default `~/.pi/agent`); `!` credential commands, OAuth, and arbitrary custom headers are not supported.
- **Standalone API tool permissions**: project file tools default to read-only (≤ 1 MiB per file; symlinks and hard links rejected). **Allow editing files** and **Allow shell commands** are enabled separately on the Settings page. Shell is macOS-only (`/usr/bin/sandbox-exec`), confined to the project directory, network-disabled, capped at 30 seconds and 64 KB output, with a clean environment, and rejects directories containing hard links. Link only trusted projects; the model sees authorized tool output.
- **Data storage and plaintext keys**: each secretary stores data under `$PASEO_HOME/plugin-data/paseo-secretary/<id>/` (default `$PASEO_HOME` is `~/.paseo`). Directories use mode `0700`; chat history, tasks, settings, and Standalone API keys live in `state.json` with mode **`0600`**. Keys are never sent back to the frontend, but are stored in **plaintext (unencrypted) on disk**. Markdown memory lives in `memory/`, and Coding Agent working directories live in `coding/`.

### Tasks and workspaces

- Each delegated task maps to a visible workspace with separate agent sessions for parallel execution, review, or discussion. Stopping a worker verifies task ownership, active turn, and latest instructions, and requires the host to provide absolute `PASEO_CLI` and `PASEO_HOME` paths. If stopping is not confirmed, inspect the native session directly; stopping does not undo completed actions.
- Completed or cancelled tasks auto-archive after `72` idle hours by default (`0` disables). Chat history remains available. Local workspaces are handed to Paseo to archive only after confirming they are idle with no open terminals or unmanaged sessions. Worktree tasks archive only the task record and keep the native workspace, worktree, and branch intact. Continuing a task whose Local workspace was archived preserves history and creates a new workspace.

## Local development and testing

Run from the source repository root (no daemon required). Tested locally on macOS with Node.js `24.16.0`, npm `11.19.0`, and Paseo `0.21.1` installed at `/Applications/Paseo.app`:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
```

`npm test` runs `npm run build` first, invoking the desktop app's bundled plugin compiler to validate `paseo-plugin.json` and emit `dist/client.js` and `dist/server.js`. Re-check the compiler path in `scripts/build.cjs` after upgrading Paseo. Tests use temporary directories and mocked host/model responses; React 19 emits a deprecation warning for `react-test-renderer`.

Key entry points: `shared/secretary.ts` defines RPC and subscription contracts, `index.client.tsx` registers the sidebar and screen, and `index.server.ts` wires storage, chat, models, tools, and tasks.

### Isolated Paseo Web testing

Start an isolated daemon from the source root in Terminal 1 (the path and port below are examples—use any fresh non-symlinked folder and unused port; if rebuilding on the same port makes the browser show offline due to a cached host ID, switch to a new port):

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

Install into that isolated instance from the source root in Terminal 2:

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

Open `http://127.0.0.1:39871`, verify the host, and allow **Paseo Secretary**. Because the isolated instance clears environment variables, configure a test model inside it if you want to chat. After editing source files, reload the test instance:

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin reload paseo-secretary --home "$PASEO_TEST_HOME"
)
```

### Verification status

- **Verified in earlier versions**: local build, typecheck, and unit tests; macOS isolated daemon, local Qwen3-4B OpenAI-compatible server, PI import, local Codex harness inference, PI worker delivery; Web UI secretary creation/switching, attachments, setting proposal confirmation/undo, error pausing, reload recovery, and compact task panel.
- **Cross-project test** on an isolated daemon with scripted secretary tool calls and two real PI Workers. Restricting one task stopped its active turn. Direct instructions to the other Worker were recorded for review. Neither previous result was delivered as current.
- **Not yet verified in live environments**: paid cloud models end-to-end, native approval prompts, long-running automatic archiving, and non-macOS hosts.
