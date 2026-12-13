# Paseo Secretary Product Consensus

2026-12-13 · Initial release scope

Users should be able to hand the same project to different secretaries, drop in new requests at any time, and quickly see on return what needs a decision and which results are ready to review. A secretary remembers commitments and task ownership for the user, while native Paseo sessions preserve the execution workspace.

"Secretary" in this document corresponds to "Butler" in earlier discussions. The product name is **Paseo Secretary**. A Secretary is a persistent identity, a Task is a single piece of work handed off by the user, and a Worker is the Agent that actually executes the work. One Task may go through multiple runs, reviews, and reworks. An underlying session ending does not mean the task is complete.

## 1. Entry points and everyday experience

- Show multiple secretaries in the Paseo sidebar. Creating one only requires a name and a model; avatar, description, projects, and preferences can be filled in later. Chatting works even before any projects are linked; when project work is needed, ask the user to choose.
- Clicking a secretary opens a custom plugin screen that follows the Paseo theme. Chat takes center stage, and the task panel expands on demand. Highlight items that need a user decision and new results; in-progress work can stay collapsed. Normal progress should not spam the view.
- The composer is rendered by the plugin and kept minimal. It supports natural language, attachments, and optional `@project` and `#task` references. Model, thinking level, permissions, and other configuration stay in Settings.
- Task cards show progress, results, and evidence, and link into native Worker sessions. Users can talk to Workers directly. Viewing or approving permissions does not automatically drop secretary tracking. When new instructions appear in the native session, verify before any further dispatch or delivery, and ask the user if conflicts cannot be resolved.
- The initial release tracks tasks dispatched by the secretary itself. Inspect agent activity in authorized projects on demand without automatically turning other sessions into managed tasks.

## 2. Projects and information boundaries

Users can pick existing Paseo Projects or add one from a local project folder. One secretary can cover multiple projects, and the same project can be assigned to multiple secretaries. For example, a user can create separate Personal and Work secretaries and assign six company projects to Work at once.

- Explicit project references take priority. When unspecified, infer from project descriptions, recent conversation, tasks, and memory, and ask when ambiguous. A single request may span multiple linked projects.
- Each secretary stores its own settings, preferences, conversations, memory, and tasks separately. Sharing a project means sharing actual files, not automatically sharing a secretary's private context.
- Dedicated tools validate against the current secretary and project ownership. Linking a project does not create an OS sandbox for a native Coding Agent. Delegation must never be used to bypass user restrictions such as no-write or no-push rules.

## 3. Models and tools

For each secretary, the user chooses the runtime mode, harness, and model in Settings; normal requests, background follow-ups, and session rotations all stick to that choice. When unavailable, explain and wait for the user to decide instead of switching models automatically. The secretary's model is chosen separately from project workers.

| Capability | Standalone API | Paseo Coding Agent |
|---|---|---|
| Model source | Configured manually, with import of configured models from local PI | Uses existing Paseo Providers and models |
| Role and tools | Custom system prompt with secretary tools plus file reading, search, creation, editing, etc. | Only appends the role prompt and injects secretary tools, keeping existing file and command capabilities |
| Shell | Separate checkbox in Settings, off by default | Follows the underlying harness configuration, with no separate plugin toggle |
| Permissions | Enforces authorization checks on plugin-provided tools | Follows native permissions and approvals; role boundaries are guided by prompts without tampering with native limits |
| Context | Rebuilt per turn within a budget | Relies on the harness's own context management and compaction |

Both modes share the same task, memory, scheduling, and preference logic. A secretary can query projects, workspaces, workers, models, activity, pending approvals, and visible timelines, and send instructions or request stops as needed. Fetch detailed records only when needed. Exact tool names and compatibility boundaries are verified during implementation.

## 4. Preferences and chat-based configuration

Keep Settings to a small number of clear fields. Work preferences are written in free text, and each project can add supplements or overrides. Allow managing projects, descriptions, working habits, model division of labor, and archiving through chat; Settings and chat read the same effective configuration. When preferences are blank, built-in general rules apply.

| User expression | Expected behavior |
|---|---|
| "Use Claude this time" | Applies only to the current task |
| "Give frontend work to Gemini from now on" | Updates long-term preferences, announces the change, and supports viewing and undoing |
| "Claude seems to work better on this project" | Saved as a reference note rather than a strict rule |
| "Use Claude less this week" | Saved as a time-limited constraint that expires automatically |
| "Add that other company project too" | Identifies the target and confirms expanding management scope before taking effect |

Preferences express division of labor and cannot grant extra permissions. Ask first when intent is unclear. Changes involving credentials, permissions, or expanding managed scope require confirmation. Workers explicitly named by the user take priority, followed by project preferences, secretary preferences, and actual available capabilities.

## 5. Handling directly, delegating, and collaborating

The secretary decides based on the user's request, its own capabilities, risk, verification cost, and concurrency conflicts. Prioritize keeping the foreground responsive. Clear, local, low-risk small items can be handled on the spot, such as reading a README or tweaking copy. Deeper exploration, long-running execution, or independent judgment goes to Workers. Do not split work by hard thresholds such as file count or duration. If a small task grows complex, hand off progress at a safe point. Follow-ups on an existing task go to the original worker first.

| Pattern | How it is organized |
|---|---|
| Parallel delegation | The secretary dispatches independent pieces of work to suitable Agents in parallel |
| Multi-party discussion | The secretary can act purely as moderator: let participants form views independently, exchange verbatim responses, extract consensus and disagreements, continue discussion around disagreements, and finally ask everyone to verify the same conclusion |
| Delegating a lead | For complex design, decomposition, integration, or specialist judgment, designate one lead Agent to coordinate other Agents |
| Execution and review | Assign executor and reviewer as requested; issues found in review return to the original executor and are re-checked by the original reviewer. When independent review is requested, judge by underlying model identity |

Discussions need a round limit, and a moderator's summary cannot substitute for participant agreement. Deadlock handling is configurable in Settings: default to asking the user, with options to invite a third-party judge or follow natural-language instructions. Participants, moderators, and judges named by the user take priority.

## 6. Tasks, workspaces, and delivery

1. Each delegated task corresponds to one sidebar-visible Paseo Workspace. Execution, discussion, review, continuation, and rework for that project task happen in that workspace. Lightweight actions handled directly by the secretary do not create a workspace. Cross-project work executes within each project's scope, and results can be summarized under one user goal.
2. Default to Local, using Git Worktree as needed. Consider concurrent write risk, task nature, and project preferences. Local workspaces may share the same working tree.
3. Record the user's original request, latest requirements, authorization, execution links, progress, and evidence for results. When requirements change, distinguish unsent, sending, and received/executed. When the user explicitly asks to stop or narrow scope, request a stop; never claim execution has stopped or side effects were undone before confirmation. Late results from an older version must not be delivered as the new version.
4. The secretary judges completion against the full handoff context and the Worker's actual report without having to repeat every verification itself. If results are wrong or incomplete, ask the original Agent to continue. Organize reviews or wait for acceptance as agreed with the user; routine tasks do not require clicking through item-by-item acceptance. Delivery states results, verification, and gaps. Delivery is separate from publishing/release.
5. On quota exhaustion, expired login, execution failure, connection errors, or unclear state, pause the affected task and ask the user. Do not auto-retry, switch workers, resend uncertain actions, or auto-resume execution. After a restart, check records instead of auto-redispatching from history. Normal rework and re-review are part of the authorized flow.
6. Handle results, approvals, and errors from Paseo events. Query on demand when the user asks for progress, with no periodic model polling.
7. Completed or cancelled tasks auto-archive their workspaces after 72 hours of inactivity. Settings can adjust or disable this, and archiving can also be triggered in chat. Running, waiting, and failed tasks do not auto-archive. Keep history and links so work can continue later. Normal archiving does not authorize deleting branches or cleaning up worktrees.

## 7. Memory and sessions

- Each secretary has its own directory, with long-term memory stored as Markdown files inside `memory/`. Provide list, search, read, write, edit, and delete tools. Users can edit files directly; tools may access only the current secretary's memory directory. A short `MEMORY.md` can serve as an optional index.
- The secretary proactively maintains reusable memory. Settings and task facts live in their own records so Markdown does not become a second copy of configuration. No external memory service, vector database, or per-turn extra model extraction is needed.
- Full conversation history is searchable. Standalone API mode brings in only essential rules, the memory index, relevant active tasks, recent conversation, and current events, reading longer material on demand. Coding Agent mode follows native context strategies.
- Support starting a new underlying session after an idle period. Suggested default is 24 hours, adjustable and toggleable off, triggered on the next real interaction rather than passive browsing. Keep the secretary's identity, settings, memory, history, and tasks, without interrupting an active turn or Worker. The 24-hour suggestion is independent from the 72-hour workspace archiving default.

## 8. Initial release boundaries

Interact only through Paseo. No external channels such as Feishu/Lark, Telegram, or WeChat; no cross-secretary delegation, automatic takeover of old sessions, Watchdog, auto-retry, or automatic failover to another model/worker. The initial release does not build its own scheduler, does not accept external webhooks, and does not promise native Heartbeat integration. If needed in the future, evaluate reusing Paseo directly first.

## 9. Verifying that the product is useful

A user hands off two projects under Work at the same time, narrows one mid-way to root-cause investigation only, and then adds a detail directly in the native session. When the user returns, they should know the status of each item, which version of the requirements each result matches, and what still needs a decision without digging through multiple logs. If work is dispatched twice, stale results are delivered as current, on-site instructions are overwritten, or company information leaks into Personal, the goal has not been met.
