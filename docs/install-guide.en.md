# Paseo Secretary installation guide

This guide walks you through installing **Paseo Secretary** and completing initial setup in about 5–10 minutes. Commands and screenshots are based on macOS. To have a coding agent install it for you, send it the [agent install manual](install-agent.en.md). 中文版：[install-guide.md](install-guide.md)。

> This guide covers the unreleased `0.2.0` development version. Install it from the current local source directory. The released `v0.1.3` remains available with an earlier interface. The interface follows the Paseo language. Messages, project names, and model replies stay in their original language.

## What Paseo Secretary does

Paseo Secretary is a multi-project work assistant inside Paseo. You can create separate secretaries (such as `Work` and `Personal`), hand off requests, add follow-ups, and review results in one conversation, while opening native Paseo workspaces or sessions whenever you want to inspect or take over.

| Term | Meaning |
|---|---|
| **Secretary** | A persistent assistant with its own settings, preferences, memory, chat history, and tasks |
| **Task** | A piece of work you hand off; each delegated task corresponds to a visible Paseo workspace |
| **Worker** | A native Paseo agent that performs the work; one task can involve execution, review, or discussion |

---

## Before you start

### 1. Check your Paseo version

You need **Paseo 0.21.1 or later**. Check in the Paseo app (**Settings** → **About**) or run:

```sh
paseo --version
```

If older than `0.21.1`, update Paseo first.

### 2. Prepare the plugin directory

Runtime dependencies are provided by the Paseo host—you **do not** need to run `npm install`.

- **Try `0.2.0`** from the current local source directory.
- **Install the released `v0.1.3`** by downloading the [GitHub source archive](https://github.com/DomenCai/paseo-secretary/archive/refs/tags/v0.1.3.zip), extract it and note the folder path.
- **Existing `v0.1.3` package**. Extract it into a new folder and open the extracted root, usually `paseo-secretary-pkg/package`.

  ```sh
  mkdir paseo-secretary-pkg && tar -xzf paseo-secretary-0.1.3.tgz -C paseo-secretary-pkg
  ```

Confirm the root directory contains `paseo-plugin.json`, `index.client.tsx`, and `index.server.ts`.

### 3. Choose your target: isolated test instance vs. daily Paseo

| Target | Scope | Best for |
|---|---|---|
| **Isolated test instance** (recommended for a first look) | Uses a dedicated test folder, leaving your daily Paseo and `~/.paseo` untouched. The sample isolated launch clears environment variables, so **it cannot see your daily models or credentials**—use it to verify loading and UI, and configure a test model if you want to chat | First-time trial, UI checks |
| **Daily Paseo host** | Installs into `~/.paseo`, appearing in your regular Paseo app / Web UI with your configured providers | Everyday use |

---

## Step 1: Turn plugins on and install

Run **only the section** for the target you chose.

### Option A: Isolated test instance (leaves daily Paseo untouched)

> The example below uses `$HOME/paseo-secretary-test` and local port `39871`; you can substitute any fresh absolute directory and unused port. Avoid symlinked paths such as `/tmp` on macOS.

1. **In Terminal 1, create a fresh test folder and start the isolated daemon** (wrapped in a subshell with `set -e` so it stops immediately if the folder already exists):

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

2. **In Terminal 2, enable plugins and install** (new Paseo 0.21.1 instances have plugins off by default; replace `PLUGIN_DIR` with your plugin root path):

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
     paseo plugin ls paseo-secretary --home "$PASEO_TEST_HOME"
   )
   ```

   Right after enabling or installing, `plugin ls` may briefly report `disabled` or `failed` while the host compiles/reloads—wait a few seconds and re-run `plugin ls` to confirm it is running.

3. **Open the Web UI and allow the plugin**: open `http://127.0.0.1:39871`, verify the host, and **allow Paseo Secretary** when prompted. If you previously ran another test instance on the same port and the browser shows offline (cached old host ID), restart the test instance on a new unused port. Press `Ctrl + C` in Terminal 1 to stop the test instance.

### Option B: Daily Paseo host

1. Make sure your daily Paseo app is running.
2. Enable plugins (skip if already on): in Paseo **Settings** → this machine under **Host** → **Plugins** → **Turn on**, or run:

   ```sh
   paseo daemon config set pluginsEnabled true
   ```

3. Replace `PLUGIN_DIR` with the root directory containing `paseo-plugin.json` and install:

   ```sh
   (
     set -e
     PLUGIN_DIR="/path/to/paseo-secretary"
     cd "$PLUGIN_DIR"
     [ -f "$PWD/paseo-plugin.json" ]
     paseo plugin install "$PWD"
     paseo plugin ls paseo-secretary
   )
   ```

   If `plugin ls` briefly shows `disabled` or `failed`, wait a few seconds and check `paseo plugin ls paseo-secretary` again.
4. In **Paseo Web**, click **Allow** when prompted to trust **Paseo Secretary**.

In **Settings** → this host → **Plugins**, **Paseo Secretary** appears under installed plugins with its toggle switched on:

![Installed Plugins settings page](images/install-en/01-plugins.png)

Paseo 0.21.1 shows the default English description for locally installed plugins in the Installed list. Open the secretary to see the interface in the selected language.

---

## Step 2: Create your first secretary

In the sidebar, choose **New secretary** next to a host. Each connected host that has the plugin installed and allowed shows its own list. If two hosts share a name, the last four characters of the host ID appear beside it. Selecting a secretary opens its chat on that host. On phones, expand **Plugins** in the menu.

Enter a **Name**, confirm what it **Runs on**, and choose a model. You can link projects during creation or add them in Settings later. The setup screenshots below show `v0.1.3` for reference.

### Choice 1: Paseo Coding Agent (use Paseo's configured providers)

1. Enter a **Name** and keep **Runs on** set to **Paseo Coding Agent**.
2. Pick a **Provider** that supports appending system prompts and injecting tools (for example, a signed-in **Codex** provider) and a **Model**, then click **Create secretary**.

![Create secretary with Paseo Coding Agent](images/install-en/02-create.png)

> ⚠️ **About PI:** A native harness running as a secretary must support both `appendSystemPrompt` and `tools` injection. **Paseo 0.21.1's built-in `pi` does not support tool injection—it appears as `pi (Worker only)`, cannot be saved as a native secretary, and offers a "Use Standalone API" button.** To use models configured in PI, switch to **Standalone API** below and click **Import from PI**. `pi` still works as a delegated **Worker**. Copilot in Paseo 0.21.1 cannot append the secretary prompt and is also limited to Worker use. Custom providers must support both capabilities.

The setup checks Paseo tools for the selected Coding Agent.

- If tools are off for the host, turn them on under **Settings → this host → Tools & Prompts → Agent Tools → Enable tools**, then select **Check again**.
- If tools are off for the provider alone, explicitly selecting **Enable tools for [provider]** affects all sessions using that provider on the selected host and preserves individual tool exclusions. If a required tool is blocked, ask the host administrator to check the provider settings.

New sessions recommend Codex `auto-review` or Claude `auto` when the host offers them and respect explicit choices. Open **Advanced settings** or the secretary's Settings page to change the permission mode or thinking level. Resolve approvals and wait for the current reply before changing models or modes.

### Choice 2: Standalone API (manual or Import from PI)

Switch **Runs on** to **Standalone API**:

1. **Configure manually**:
   - **Protocol**: **OpenAI Chat Completions**, **OpenAI Responses**, or **Anthropic Messages**.
   - **Base URL**: remote endpoints require `https://` with no embedded credentials, `?` query parameters, or `#` fragments. Local loopback addresses (`localhost`, `[::1]`, `127.x.x.x`) may use `http://`.
   - **Model ID**: model identifier for that endpoint.
   - **API Key**: required for remote endpoints; optional for local loopback endpoints. Saved keys are never shown back in the UI; leaving the field blank keeps the existing key while URL and protocol remain unchanged.
2. **Or click Import from PI**:
   - Reads `models.json` and `auth.json` from `$PI_CODING_AGENT_DIR` (default `~/.pi/agent`).
   - Supports explicitly configured **OpenAI Chat Completions**, **OpenAI Responses**, and **Anthropic Messages** models with standard authentication (`Authorization: Bearer` for OpenAI, `x-api-key` for Anthropic, plain API key, or `$ENV` references). **Does not run `!` credential commands, and does not support OAuth or arbitrary custom headers.**
3. Click **Create secretary**. Standalone API tools default to read-only; enable file edits or shell later under **Tool permissions** in Settings.

![Standalone API settings](images/install-en/03-api.png)

---

## Step 3: Link projects and adjust settings

You can chat without linked projects; link projects when you want the secretary to inspect files or delegate workers:

1. Click the **Settings** icon at the top right of the chat view.
2. Under **Projects**, check existing Paseo projects (sharing a project across secretaries shares files only, never private chats or memory), and optionally fill in **Project description** and **Project preferences**.
3. To add a folder not yet in Paseo, enter its absolute path under **Add a local project folder** and click **Add**, which opens its native workspace in Paseo.
4. Optionally adjust **Basics** (avatar, description), **Preferences** (**Work preferences**, **Discussion round limit** default `3`, **When a discussion deadlocks** default **Ask me**), and **Sessions and archiving** (**Start a new session after idle (hours)** default `24`, **Auto-archive (hours)** default `72`; `0` disables either).
5. Click **Save settings**.

![Secretary settings: link projects](images/install-en/04-projects.png)

---

## Step 4: Chat and track tasks

### 1. Chat view and composer

Select the secretary by name to return to its ongoing conversation. You can select an example to fill the composer or enter your own request. The secretary can reply directly or delegate work. Delegated task rows update as work progresses.

- **Project** (`@`) sets the scope. **Task** (`#`) references existing work.
- **Attachments** support selecting or pasting up to 5 non-empty files per message on Web and desktop, with a limit of 6,000,000 bytes per file. Native mobile apps lack attachments.
- Press `Enter` to send and `Shift + Enter` for a newline on desktop and wide Web screens. Use the send button on compact screens. Use the stop icon to stop a streaming reply.

![Chat view and composer with the Chinese interface](images/install/05-chat-v2.png)

### 2. Follow up on tasks and approvals

Select a task row in chat or use the **Running**, **Needs attention**, or **Completed** pills at the top to filter. **All tasks** shows every category. The panel on the right shows results, participants, and execution details. On phones it opens full-screen.

- A delegated task has one workspace with separate sessions for each participant. Open the workspace, enter a participant’s session, or choose **Follow up in chat** from the details.
- Respond to approvals and settings suggestions above the composer. You can **Allow** or **Deny** some read-only requests in the current turn, such as querying the secretary's memory or reading a workspace file. Choose **Open session to respond** for complex requests such as writes, commands, and plans.
- Expand the relevant blocks in task details to see original requirements, history, and technical details. **Check status** inspects the current run without resending instructions.

![Task panel and task details with the Chinese interface](images/install/06-tasks-v2.png)

---

## Permissions, security, and known limits

### 1. Tool permissions

| Runs on | Default access | Extra permissions & notes |
|---|---|---|
| **Standalone API** | **Read-only** regular text files in linked projects (≤ 1 MiB per file; symlinks and hard links rejected) | Separately enable **Allow editing files** and **Allow shell commands** under **Tool permissions** in Settings |
| **Paseo Coding Agent** | Inherits the selected native harness's permissions and approvals | Explicitly reference a linked project or task to read and search ordinary text files through secretary tools. Linking a project does not add an OS sandbox |

- **Only link trusted projects**: the model sees authorized tool output.
- **Standalone API Shell is macOS-only**: runs via `/usr/bin/sandbox-exec`, confined to the project directory, **network disabled**, 30 s timeout, 64 KB output cap, clean environment; scans before launch and **rejects directories containing hard links**. Shell is read-only unless **Allow editing files** is also checked.

### 2. Data storage and plaintext `0600` keys

Data lives under `$PASEO_HOME/plugin-data/paseo-secretary/<secretary-id>/` (`~/.paseo` on daily hosts, or `$PASEO_TEST_HOME` on test instances):

- Directories use mode `0700`; `state.json` uses mode **`0600`** (owner read/write only).
- **Important:** Standalone API keys are stored in **plaintext (unencrypted)** inside `state.json` and never sent back to the frontend. Never sync `plugin-data/paseo-secretary/` to cloud storage or commit it to Git, and avoid storing high-privilege keys on shared OS accounts.
- Long-term memory is stored as Markdown in `<secretary-id>/memory/`; Coding Agent sessions run in `<secretary-id>/coding/`.

### 3. Worktree archiving and stopping workers

- Chat history remains available after automatic archiving.
- **Worktree tasks archive the task only (never clean the worktree)**: Local workspaces are archived through Paseo only when idle with no open terminals or unmanaged sessions. Git Worktree tasks **archive only the task record** and keep the native workspace, worktree, and branch intact.
- **Stopping does not undo side effects**: stopping a worker requires the host to provide absolute `PASEO_CLI` and `PASEO_HOME` paths. If stopping cannot be confirmed, open the native session directly to inspect and stop it.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Plugins are globally disabled` | Plugins toggle is off on a fresh instance | Enable `pluginsEnabled` in Step 1 |
| Setup or sending reports that Paseo tools are off | Host or provider settings, or individual tool exclusions | Follow **Agent tools check** and select **Check again** |
| `plugin ls` briefly shows `disabled` or `failed` | Host is still compiling or reloading the plugin | Wait a few seconds and re-run `plugin ls`; check logs below if it persists |
| Choosing `pi` as a Coding Agent secretary shows unsupported | Paseo 0.21.1's built-in `pi` does not support tool injection | Pick a supported provider such as Codex, or click **Use Standalone API** → **Import from PI**; `pi` still works as a worker |
| Rebuilt test instance on the same port shows offline in browser | Browser cached the old host ID | Restart the test instance on a new unused port |
| Paseo Secretary missing from Web sidebar | Plugin not yet allowed in Web UI | Reload and allow **Paseo Secretary** when prompted |
| Test instance lacks daily models, or symlinked path fails | Sample isolated launch clears env vars; macOS `/tmp` is a symlink | Use a non-symlinked folder; configure a test model in the test instance if chatting |
| Missing `paseo-plugin.json` or version mismatch | Wrong folder / unextracted `.tgz` / Paseo < `0.21.1` | Update Paseo ≥ `0.21.1`, extract `.tgz`, and enter the root containing `paseo-plugin.json` |
| Standalone API save or PI import fails | Non-HTTPS remote, missing key, URL query/creds, or PI uses `!` cmd / OAuth / custom headers | Remote requires HTTPS + API key (HTTP allowed only for loopback); configure unsupported PI entries manually |
| Standalone API Shell fails | Non-macOS, hard links present, timeout, or output cap | Restricted Shell is macOS-only; delegate heavier or hard-linked projects to a worker |

### Viewing logs

Isolated test instance (adjust the path if you used another folder):

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin logs paseo-secretary --home "$PASEO_TEST_HOME"
)
```

Daily host:

```sh
paseo plugin logs paseo-secretary
```

---

## Reloading and uninstalling

Commands are separated by target—**copy only the block for your target**.

### Isolated test instance

Reload after local source edits:

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin reload paseo-secretary --home "$PASEO_TEST_HOME"
)
```

Uninstall (to wipe test data completely, stop the test daemon with `Ctrl + C`, verify the path, then remove the test folder):

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin remove paseo-secretary --home "$PASEO_TEST_HOME"
)
```

### Daily host

Reload after local source edits:

```sh
paseo plugin reload paseo-secretary
```

Uninstall (keeps `~/.paseo/plugin-data/paseo-secretary/` and `state.json`):

```sh
paseo plugin remove paseo-secretary
```
