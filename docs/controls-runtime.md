# Runtime and operations control audit

Inspected screenshots: 05–06, 15–16, 50–72, 115–126, 172–183, 340–347, 608–629, 774–776 (filenames inventoried; detailed visual inspection of 58, 69 and 608). This is a focused implementation audit, not a claim that every control in those screenshots has been reproduced.

## Controls supported in the current implementation

- Agent settings: instructions and profile editing, runtime model and permission selection, workspace mode and directory, turn timeout, inherited MCP connections, skill library/runtime/file selection and removal. Runtime lists are read from the local Codex environment and report loading failures.
- Automation: create and edit a rule with agent, prompt, manual/daily/task-status trigger, time zone or task status; pause/resume, run immediately, view run history and open a run. Added search by name, instructions or agent, and deletion with confirmation. Only the rule owner now sees editing, pause and delete controls, matching server authorization.
- Crew: create/edit name, description, visibility, roster, leader and instructions; search and filter archived crews; archive/restore; start a run with optional task and hand off completed runs to another eligible member.

## Explicitly unresolved

Screenshots 608–625 show machine-level concurrency, session lifetime, memory/load guards, workflow execution, proxy, storage and multiple runtime configuration. The current Codex runtime does not implement those semantics; controls were not added as nonfunctional settings. Screenshots 172–174 and 181–183 show variant inheritance and restoration; no claim of full equivalent behavior is made. CLI onboarding (774–776), third-party messaging triggers and fine-grained runtime alternatives also remain outside this focused change. Other screenshot controls need individual verification before claiming complete parity.

Verification: `npm run typecheck` passed after the automation control changes. UI interaction and full regression testing remain to be run by the integrating agent.

## Additional Agent history pass

Viewed 120, 597 and 598 at full size. The Agent detail now has settings and run-history tabs. The history lists conversations accessible in the current snapshot for that Agent, newest first, with updated time, turn count and latest turn state; selecting one opens it. Empty history is explicit. This does not yet expose a distinct task tab (121), operation source or task association in each history row, or history detail for Agent users who lack management access. The inherited skill list and real-time parent synchronization shown in 597–598 remain unresolved: skill paths are machine-local and are absent from the portable AgentConfig, so a functional cross-machine inheritance model requires additional storage and authorization design. No imitation toggle was added.

Typecheck after the history edit reported the pending App.tsx `openConversation` integration and simultaneous Inbox.tsx command typing changes; the integrating agent is handling those shared files.

## Task comment automation

Viewed screenshot 64 at full size: its trigger menu includes scheduled execution, task status changes, new task comments and webhook. Added the new-comment trigger for comments and replies in the rule's space. Events are claimed once, scoped to an enabled owner's writable space and an available Agent, and automatic execution uses the existing read-only enforcement. Comment text is bounded to 8,000 characters, passed as untrusted data, and the pending queue is capped at 100 per rule (additional events while full are dropped). Pausing, deleting or editing a rule clears its pending events. Added a targeted test for authorized claim, single use, task binding, read-only mode and pause. Webhooks, multiple triggers per rule, notification recipients and delivery remain unresolved.

Typecheck after this pass only reported concurrent App wiring for Agent history and Inbox document navigation. The targeted test requires the integrating agent's team build before execution.
