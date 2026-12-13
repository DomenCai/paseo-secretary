# Paseo Secretary Design Discussion Notes

2026-12-13 · Compiled by topic from product interviews and model discussions. To support later lookup, shifts in thinking, examples, and rationale are preserved while repeated Q&A and unrelated ops details are omitted. See [Product Consensus](product.en.md) for the resulting product agreement.

## Starting from real problems

Users juggle multiple projects and different models at the same time. Work scatters across many sessions, forcing people to remember who owns which task, which revision is the latest requirement, and what to check first when returning. The opposite pitfall is over-delegation: handing context to a brand-new Agent just to tweak a simple piece of copy is slower than doing it directly.

[DeepSeek Harness Team's "Super-agent Design Exploration: Toward More Autonomous Agent Systems"](https://mp.weixin.qq.com/s/zoS7GlReWPhfCjENGxXCdg) proposes using a lightweight Router for interaction with isolated Workers running in parallel, routing clearly correlated events directly back to their tasks. The article's experiments use synthetic workloads, so it serves as a scheduling idea rather than a prediction of measured gains for this plugin. The initial release keeps only what directly reduces user overhead.

| Reference | Commit inspected | Valuable mechanisms | Tradeoffs |
|---|---|---|---|
| [Paseo Bots](https://github.com/zwmmm/paseo-bots-plugin) | `611cd0e` | Sidebar entry, session tool and prompt injection, delegation callbacks | Keep native execution workspaces while giving the secretary its own chat screen |
| [Remote Hand](https://github.com/DomenCai/paseo-remote-hand) | `5285779` | Session ownership, MCP tools, result correlation, reconnect reconciliation | Used to understand plugin mechanics; no need to replicate cross-device proxy protocols for secretary chat |

## How the 22 questions converged

### Identity, models, and UI

1. **What product to build.** Among a native work secretary, a global session supervisor, and a multi-user portal, the user chose something closest to the first. Success means being able to hand off work directly and receive trustworthy results, with opening a specific session remaining optional.
2. **Management scope.** All three models initially suggested a single entry point. The user gave the example of separating personal projects from six company projects, shifting the design to multiple secretaries that each pick their own projects, without an extra higher-level meta-secretary.
3. **Where models come from.** Support both reusing existing Coding Agents and lightweight Standalone APIs with PI model import. The user emphasized keeping the model fixed in Settings. Scheduling, authorization checks, and task records are shared; model invocation and tool wiring are adapted per mode.
4. **Screen and composer.** Early inclination was to reuse native chat. The user specifically noted that the secretary screen and bottom composer should differ from an Agent screen. Reviewing Paseo Bots screenshots and source confirmed its UI jumps straight into native chat. Settled on a custom screen centered on chat with an expandable task panel, without replicating terminals, diffs, or model control bars. Workers stay on native screens.
5. **Project routing.** The user chose automatic inference with clarification on ambiguity, plus optional explicit references to one or more projects—no manual project switcher on every message.
6. **Worker selection.** The user preferred a prose block of model preferences describing division of labor, with per-project supplements, avoiding rigid task-type-to-model tables. User-named workers take priority.

### Creation, preferences, and collaboration

7. **Creation flow.** The user chose minimal creation and emphasized telling the secretary what is needed later via chat. Settings and chat must read and write the same configuration.
8. **When to save preferences.** "Use Claude this time" affects only the current task; "Give frontend to Gemini from now on" can be recorded with undo support. Separate experience notes, time-limited conditions, and long-term rules; ask when ambiguous. Preferences never grant permissions.
9. **Who coordinates multiple Agents.** Simple parallelism is organized directly by the secretary; complex implementations can be delegated to a lead Agent. The user wants lightweight models to stay responsive, so heavy reasoning inside a task can be delegated downward.
10. **Whether discussions need an extra moderator.** The user pointed out that exchanging verbatim views, summarizing disagreements, and collecting confirmation usually does not need another heavy model. Routine discussions are moderated by the secretary while participants think independently and verify the same conclusion. On deadlock, support asking the user (default), inviting a third party, or following preferences.
11. **Whether the secretary can act directly.** Briefly considered dispatch-only. The user noted that delegating simple copy edits is too costly, so the secretary judges by capability and preference. Standalone API includes file tools with Shell as a separate checkbox. The user further clarified that Coding Agent mode only appends prompts and tools without altering native limits.
12. **Workspace ownership.** The user required every delegated task to have a visible workspace, rejecting hidden execution environments. Users should be able to open, inspect, and step in from the sidebar. Discussions and rework for the same task should not spawn a trail of unrelated workspaces.
13. **File isolation.** Default to Local, using Worktree when needed. Separate workspaces do not guarantee file isolation. Parallel writes to the same file require conflict awareness; non-code projects should not be forced into Git branches.
14. **Archiving.** Auto-archive after 72 hours of inactivity once completed or cancelled, adjustable, toggleable off, or triggerable in chat. Archiving does not mean deleting branches or discarding deliverables.

### Completion, recovery, and initial scope

15. **Who judges completion.** The user felt the secretary holds the original intent and follow-up feedback and is best placed to judge delivery. When wrong, send it back to the original worker without requiring the secretary to re-verify everything. When the user specifies Gemini for implementation and Codex for review, the secretary coordinates handoff, fixes, and re-review.
16. **Watchdog.** The user explicitly excluded periodic polling from the initial release. Rely on Paseo events and on-demand user queries to avoid continuous model calls for every Worker.
17. **Failure policy.** Stop and ask the user on errors; do not auto-retry or switch models. Incomplete work can be reworked, while actions with unknown outcomes must not be blindly resent.
18. **Memory.** The user proposed one directory per secretary, writing Markdown directly under `memory/` with simple read, write, search, edit, and delete tools—avoiding external memory services and vector search.
19. **Context.** Standalone API rebuilds per turn; Coding Agent keeps native compaction. The user cited Hermes opening a new session after idle time. Discussion suggested 24 hours, triggered on the next real interaction, keeping session rotation separate from task archiving.
20. **Automation.** Initial release handles handoffs and task-related events only. The user asked about receiving Paseo scheduled tasks; after checking, this was left as a future direction outside the initial scope.
21. **Project sharing.** The same project can be assigned to multiple secretaries while keeping their memory, tasks, and chats independent. No secretary-to-secretary messaging in the initial release.
22. **External channels.** The user chose Paseo-only interaction, with no Feishu/Lark, Telegram, WeChat, or placeholder channel framework.

From the candidate names Butler, Steward, and Secretary, the product settled on **Paseo Secretary** in a dedicated `tools/paseo-secretary` repository. "Butler" in early notes was only a candidate name.

## Three key discussions

### How to know when something is "done"

Claude Opus emphasized three signals: items needing user decisions, items awaiting acceptance, and errors. Gemini Neon emphasized compressing multiple sessions into a single goal-level summary. Codex emphasized preserving the user's original words, subsequent requirement changes, and execution evidence. All three tested the design against the same case: a task has already edited six files when the user asks to preserve backward compatibility. Auto-cancelling and re-dispatching leaves half-finished work, wastes context, and risks stale results overwriting new requirements.

This converged on continuing in place for ordinary follow-ups, waiting for actual confirmation on stop requests without assuming side effects were undone, and still summarizing after the user speaks in the native session while checking only on conflicts. If every task gets flagged "needs verification", users are back to reading logs—an area to validate closely in the initial release.

### Why a custom screen won

A built-in subagent checked Paseo's plugin APIs and Remote Hand's Provider protocol, and Opus, Neon, and Codex compared three options.

| Option | Strengths | Costs |
|---|---|---|
| Custom Screen sharing one chat UI across both backends | Tailored secretary messages, composer, and task references | Must handle message rendering, input, attachments, and session linking |
| Standalone API registers a Provider; Coding Agent opens native sessions directly | Reuses native streaming and approvals | Keeps the native composer; history splits across sessions |
| Wrap both backends inside an outer Provider | Native chat stays linked across rotated inner sessions | Extra layer for stop, reconnect, permissions, and turn ownership, while still keeping the native composer |

When native interaction seemed acceptable, all three initially leaned toward the second option. Once the user clarified the need for a custom composer, the first option fit best, avoiding nested Providers just to unify the UI. Exact server-side bridging still required technical verification.

### Sharing one secretary design between fast and strong models

Discussed by Codex and Gemini Neon. Early ideas included a global "dispatch-only / can-edit" switch and splitting by file count. Counterexamples: changing one line of production permissions can be high-risk, while editing an unrelated README while a Worker reads logs is lightweight. Settled on no hard thresholds, natural-language division of labor, and a separate Shell toggle only for Standalone API. Native Coding Agents cannot guarantee disabling built-in tools through appended prompts alone.

## Technical evidence and unverified points

All notes below came from static source inspection at the time and must be re-checked as versions change. They explain implementation constraints and do not indicate that the plugin has passed integration testing.

- **Paseo 0.21.1** plugin docs and client code provide `addScreen`, sidebar items, message rendering, and composer extensions. No public API was found to completely replace the native composer. Paseo Bots' `client/sidebar.tsx` and `index.client.tsx` open host sessions via `openAgent`.
- **Tools and prompts.** Paseo Bots' `index.server.ts` appends tools and role prompts inside `agent.open.before` after verifying identity. Remote Hand's `server/brain/index.ts` demonstrates attaching MCP per session. Injection on open differs from per-turn injection, and Provider support must be tested empirically.
- **Model and data scope.** Host `agent-manager.js`'s `setAgentModel` can mutate live sessions directly, and PI model references may also change upstream providers. Keeping settings fixed means the plugin does not switch models itself; it cannot claim hard pre-send isolation across every native entry point.
- **Message ownership.** Paseo Bots' `server/delegations.ts` shows idempotent creation and timeline correlation; Remote Hand's `server/brain/timeline.ts` and `server/provider/index.ts` show streaming, stop, and reconnect. Creation deduplication differs from business-action deduplication. Dual secretaries, mid-run requirement changes, lost acknowledgments, and reconnects all require live testing.
- **PI import and context.** Import once and rebuild context for each turn. The existing importer handles only a subset of protocols and auth schemes and cannot be treated as full PI compatibility.
- **Scheduled tasks.** Paseo 0.21.1's `schedule/service.js` shows Schedules create new Agents while Heartbeats bind to an existing Agent ID. Targets can fail when busy, and archiving or session rotation affects bindings. The Standalone API backend has no native Agent ID.
- **Idle session rotation.** Earlier Hermes versions supported an idle policy; after commit `1d5d059410`, core stopped rotating on time and moved that behavior to an optional plugin. Only the interaction idea is borrowed here, with no dependency on Hermes.
