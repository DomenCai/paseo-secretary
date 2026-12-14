Paseo Secretary adds multi-project personal assistants to Paseo. Create separate secretaries (such as `Work` and `Personal`), hand off work, add follow-ups, and review results in one conversation, while opening native Paseo workspaces or agent sessions whenever you want to inspect or take over.

Each secretary keeps its own settings, preferences, Markdown memory, chat history, and tasks. Linking the same project to multiple secretaries shares project files only—never a secretary's private conversation or memory.

The plugin UI follows Paseo's display language (Chinese for Chinese locales and regional variants, English for all other locales). Your messages, project names, and model replies stay in their original language.

## Setup

- Requires Paseo **0.21.1 or later** with plugins enabled. Runtime dependencies are supplied by the host, so no `npm install` is needed.
- Install the unreleased `0.2.0` development version from its local source directory. The released `v0.1.3` is available separately. Allow **Paseo Secretary** when prompted in Paseo Web.
- Choose **New secretary** next to a host in the sidebar. Each host lists its own secretaries. Click a name to open that chat.
- See the [illustrated installation guide](docs/install-guide.en.md) or the [coding agent install manual](docs/install-agent.en.md) for step-by-step instructions, including isolated test setups.

## Models and modes

- **Paseo Coding Agent**: runs on a configured Paseo provider and model in the background, keeping that harness's native permissions and approvals. The harness must support both appending system prompts (`appendSystemPrompt`) and injecting tools (`tools`), such as a signed-in **Codex** provider. Paseo 0.21.1's built-in `pi` does not support tool injection (the UI notifies you) and cannot run as a Coding Agent secretary, though it works as a delegated worker. Copilot in Paseo 0.21.1 cannot append the secretary prompt and is also limited to Worker use. Custom providers must support both capabilities.
- The Coding Agent setup checks tools on the host and provider. New sessions recommend Codex `auto-review` or Claude `auto` when available and keep explicit choices.
- **Standalone API**: supports **OpenAI Chat Completions**, **OpenAI Responses**, and **Anthropic Messages**. Remote endpoints require HTTPS and an API key; loopback endpoints (`localhost`, `[::1]`, `127.x.x.x`) allow HTTP and an optional key. You can also import explicitly configured models for these three protocols with standard authentication from local PI (`$PI_CODING_AGENT_DIR`, default `~/.pi/agent`); `!` credential commands, OAuth, and arbitrary custom headers are not supported.

## Tasks, workspaces, and archiving

- Select a task row or status pill in the ongoing conversation to open the task panel on the right. Each delegated task has one Paseo workspace with separate participant sessions.
- Chat supports approvals for certain read-only requests from the current turn. Open the native session for writes, commands, plans, and other complex requests.
- Setting changes proposed in chat require confirmation before applying and can be undone while settings have not changed further. Model and tool permissions can only be changed on the settings page.
- On errors, quota limits, or uncertain delivery, affected tasks pause for your review instead of auto-resending or switching models.
- Completed or cancelled tasks auto-archive after 72 idle hours by default (configurable or disabled with `0`). Chat history remains available. Local workspaces archive through Paseo only when confirmed idle with no open terminals or unmanaged sessions. Worktree tasks archive only the task record and keep the native workspace, worktree, and branch intact.

## Data and permissions

- Native secretaries can read and search ordinary text files within an explicitly referenced project or task.
- Standalone API project tools default to read-only (regular text files up to 1 MiB; symlinks and hard links rejected). **Allow editing files** and **Allow shell commands** are enabled separately in Settings.
- Standalone API Shell is **macOS-only** (`/usr/bin/sandbox-exec`), restricted to the linked project directory, network-disabled, capped at 30 seconds and 64 KB output, and rejects directories containing hard links.
- Linking a project does **not** add an OS sandbox around a native Paseo Coding Agent. Link only trusted projects.
- Each secretary's data is stored locally in `$PASEO_HOME/plugin-data/paseo-secretary/<id>/` (directories `0700`, `state.json` `0600`). Standalone API keys are stored in **plaintext (unencrypted) on disk** in `state.json` and are never returned to the frontend. Markdown memory lives in `memory/`.

## Limitations

- Works inside Paseo only (no external chat bridges).
- Attachments are supported on Web and desktop (up to 5 files, 6 MB each); native mobile does not support attachments yet.
- Stopping a running worker requires the host to provide absolute `PASEO_CLI` and `PASEO_HOME` paths and does not undo completed actions.
- Earlier versions were tested on macOS with an isolated daemon, a local Qwen3-4B OpenAI-compatible server, PI import, local Codex harness inference, and PI worker delivery. Paid cloud models end-to-end, native approval prompts, long-term auto-archiving, and non-macOS hosts have not yet been live-tested.
