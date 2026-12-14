# Paseo Secretary install manual (for coding agents)

> This document is written for coding agents installing Paseo Secretary for a user. Follow the steps in order. Illustrated guide for people: [install-guide.en.md](install-guide.en.md). 中文版：[install-agent.md](install-agent.md)。

## Goal

Install the unreleased `paseo-secretary` development version `0.2.0` from its local source directory. Confirm it is enabled and running, then guide the user through allowing the plugin and completing first-time setup. If the user chooses released `v0.1.3` explicitly, install from its source archive or extracted `.tgz` package.

## Rules

- **Confirm the target first**: never modify the daily daemon or install into `~/.paseo` without explicit user approval.
- **Guard test paths and commands**: use a fresh non-symlinked absolute directory (e.g., `$HOME/paseo-secretary-test`; avoid macOS `/tmp`). Wrap multi-step blocks in a subshell with `set -e` so placeholder paths, existing folders, or empty/invalid `PASEO_TEST_HOME` values abort immediately and never touch `~/.paseo`.
- **Never mix daily and test commands**: run only the section for the chosen target; never omit or misapply `--home`.
- **Do not guess remotes or run `npm install`**: use the [GitHub v0.1.3 source archive](https://github.com/DomenCai/paseo-secretary/archive/refs/tags/v0.1.3.zip) if the user explicitly chooses that release. The host supplies runtime dependencies.
- **Never touch secrets or extra permissions**: do not read, enter, or log API keys, do not edit or delete `plugin-data/paseo-secretary/`, and do not enable Standalone API file editing or shell commands.
- **Report only verified checks**: the sample isolated launch clears env vars and cannot see daily models or credentials; never claim unrun flows passed.

## Step 0: Confirm two things

1. Path to the local source directory or `.tgz` archive.
2. Target: **isolated test instance** (leaves daily Paseo untouched; checks loading and UI) or **daily Paseo host** (`~/.paseo`).

## Step 1: Check Paseo and plugin directory

1. Check Paseo version (**`>= 0.21.1`** required):

   ```sh
   paseo --version
   ```

2. If given a `.tgz`, extract into a fresh folder and confirm the plugin root contains `paseo-plugin.json`, `index.client.tsx`, and `index.server.ts`:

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

## Step 2: Install and verify (choose one target)

### Option A: Isolated test instance

1. If the test instance is not running yet, start it in a separate terminal (the path and port below are examples—pick any fresh non-symlinked directory and free port; recreating a fresh instance on the same port makes browsers show offline due to a cached old host ID, so switch to a new port if needed):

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

2. Enable plugins, install from the plugin root, and check status:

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

   `plugin ls` may briefly report `disabled` or `failed` right after configuration; wait a few seconds and re-check. If still not `running`, inspect logs:

   ```sh
   (
     set -e
     PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
     [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
     paseo plugin logs paseo-secretary --home "$PASEO_TEST_HOME"
   )
   ```

### Option B: Daily Paseo host (requires explicit user approval)

1. Confirm the daily daemon is running (ask the user to open Paseo if not):

   ```sh
   paseo daemon status
   ```

2. Enable plugins (fresh 0.21.1 instances have plugins off), install from the plugin root, and check status:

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

   Confirm `"enabled": true` and `"status": "running"`. If it briefly reports `disabled`/`failed`, wait a few seconds and re-check; if it persists, inspect logs:

   ```sh
   paseo plugin logs paseo-secretary
   ```

## Step 3: Hand off initial setup to the user

Report what you verified and give the user the minimal next steps (the plugin UI follows Paseo's display language—Chinese for Chinese locales and English otherwise):

1. **Allow the plugin**: in Paseo Web, verify the host and **allow Paseo Secretary**.
2. **Create a secretary**: choose **New secretary** next to the target host in the sidebar. Enter a **Name**, confirm what it **Runs on**, and choose a model. Projects can be linked during creation.
   - **Paseo Coding Agent**: requires a provider supporting both `appendSystemPrompt` and `tools` injection (e.g., signed-in **Codex**). **Warn the user: Paseo 0.21.1's built-in `pi` does not support tool injection (listed as `pi (Worker only)` and blocked from saving) and cannot run as a Coding Agent secretary**—click **Use Standalone API** → **Import from PI** instead, or keep `pi` as a delegated worker. Copilot in Paseo 0.21.1 cannot append the secretary prompt and is also limited to Worker use. Custom providers must support both capabilities.
   - **Standalone API**: supports **OpenAI Chat Completions**, **OpenAI Responses**, **Anthropic Messages**, or **Import from PI**—standard auth only, no `!` credential commands, OAuth, or arbitrary headers. Note that an isolated test instance has no daily credentials and needs a test model configured separately to chat.
3. **Check tools**. For Coding Agent setup, follow the readiness message. If host tools are off, point the user to **Settings → this host → Tools & Prompts → Agent Tools → Enable tools**, then **Check again**. If tools are off for the provider alone, the user can explicitly enable them for all sessions using that provider on the selected host. Recommend Codex `auto-review` or Claude `auto` when available and preserve explicit choices.
4. **Start a conversation**. In the composer, **Project** (`@`) sets the scope and **Task** (`#`) follows up on work. Task rows and status pills open the right-hand panel. One workspace can hold multiple agent sessions. Approve supported read-only requests in chat and open the native session for complex requests.
5. **Permissions and data**. The user can link more projects under **Settings** at the top right of chat. Explain the following limits.
   - Standalone API defaults to read-only; **Allow editing files** and **Allow shell commands** are toggled in Settings, and Shell is **macOS-only** (`sandbox-exec`, no network, rejects hard links).
   - Ordinary text reads and searches through native secretary tools require an explicit reference to a linked project or task. Coding Agents use native permissions. Resolve approvals and wait for the current reply before changing models or permissions. Automatic archiving preserves chat history, and Worktree archiving also preserves the worktree and branch.
   - Standalone API keys are stored in **plaintext** in `$PASEO_HOME/plugin-data/paseo-secretary/<id>/state.json` (mode `0600`).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Plugins are globally disabled` | Run `paseo daemon config set pluginsEnabled true` for the target instance |
| `plugin ls` briefly shows `disabled` / `failed` | Wait a few seconds, re-run `plugin ls`, then check `paseo plugin logs paseo-secretary` for that instance |
| `pi` shows unsupported as a Coding Agent secretary | Built-in `pi` on 0.21.1 lacks tool injection; use a supported provider such as Codex, or **Use Standalone API → Import from PI** |
| Browser shows offline on rebuilt test instance | Cached old host ID on that port; switch to a fresh unused local port |
| Missing from Web sidebar | Reload and allow **Paseo Secretary** in the Web prompt |
| Symlinked path error (e.g., macOS `/tmp`) | Use a fresh non-symlinked absolute directory |
| Standalone API error or empty PI import | Remote needs HTTPS + API key (HTTP only for loopback); configure `!` commands / OAuth / custom headers manually |

## Reload and uninstall (separate blocks—never mix targets)

Isolated test instance — reload:

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin reload paseo-secretary --home "$PASEO_TEST_HOME"
)
```

Isolated test instance — uninstall:

```sh
(
  set -e
  PASEO_TEST_HOME="$HOME/paseo-secretary-test/paseo"
  [ -n "$PASEO_TEST_HOME" ] && [ "${PASEO_TEST_HOME#/}" != "$PASEO_TEST_HOME" ] && [ "$PASEO_TEST_HOME" != "$HOME/.paseo" ]
  paseo plugin remove paseo-secretary --home "$PASEO_TEST_HOME"
)
```

Daily host — reload:

```sh
paseo plugin reload paseo-secretary
```

Daily host — uninstall (keeps `plugin-data/paseo-secretary/`):

```sh
paseo plugin remove paseo-secretary
```
