# BrainCode project handoff

Read [AGENTS.md](AGENTS.md) first. This is the current engineering handoff. [README.md](README.md) covers setup, supported workflows and product decisions. The owner's separate specification defines the full target.

## Next milestone — Parallel subagents

Start a fresh conversation to agree on the first slice. Review the delegation scenarios in the owner's specification. Decide how the parent selects a provider, shares a folder or creates a worktree, monitors work and cancels a child. No subagent execution has been added.

## Git worktrees

New conversations default to the project folder. They can reuse a registered Git worktree or create a branch from a local branch under `<project>-worktrees/<branch>` beside the project. The stored checkout belongs to the conversation. Branching a conversation keeps its working folder. Deleting a conversation preserves its Git worktree. No new dependencies.

The host resolves the folder for agent sessions, terminals, files, the editor, skills, Git operations, drafts and restore points. A missing worktree stays unavailable. Existing terminal sessions must be closed before archiving or removing a worktree conversation. If Git fails partway through creation, inspect the local branch and worktree list before retrying. BrainCode does not delete Git state automatically.

Remote refresh, moving active conversations, custom layouts, multiple repositories, automatic cleanup and full history rewind remain separate decisions.

## Implemented baseline

Use Git history and the CI run for the current commit on `main` to check subsequent changes.

- **Application** — Rust host with Axum, Tokio and SQLite, React and TypeScript web client, Tauri desktop shell. Windows and Linux are primary targets. macOS is experimental.
- **Workspace** — Projects, conversations, search, pins, labels, split view, local drafts, attachments and follow-up queues. Markdown replies, code highlighting and table copying are available.
- **Agent sessions** — Codex, Claude, Copilot, Antigravity and generic ACP connections. Features depend on the adapter. Usage and quota warnings, reviewed context handoff and fresh sessions are available.
- **History** — Prepare a resend or branch from a message. Editing a sent request requires confirmation before removing later history and restore points. Project files stay unchanged. Individual file restoration is separately reviewed and limited to eligible unshared Git projects.
- **Tools** — Integrated terminal, file browsing, Git status, history, diffs, staging, commit and push. Device pairing and revocation support local read-only project and conversation access.
- **Recent additions** — Read-only planning with review and revision, structured questions, slash completion and a searchable project skill inventory.

## Boundaries to preserve

- Start from fresh local data. Keep telemetry off and diagnostics local. Hosted services, a domain, native phone apps, remote network exposure and microphone support are deferred.
- Default to asking before agent actions. Keep permissions scoped to the conversation. Offer a confirmed provider switch on quota exhaustion. Never replay a paid request automatically on a switch.
- Saved history and provider memory have different lifetimes. Share only reviewed handoff text. Context measurements can be unavailable. A short excerpt is generated locally.
- Planning is enabled for Codex, Claude and restricted Copilot sessions. General ACP and Antigravity lack verified write restrictions. Structured question handling covers Codex and supported Claude sessions. Question attachments and secret entry are unavailable.
- Project skill discovery is read-only. It does not install packages or manage shared profile links. Agent commands appear when supported sessions advertise them.
- The local suite uses fixtures. Live provider behavior requires separate verification. Git worktrees passed 31 web, 22 Rust, 28 integration and 1 desktop tests locally on Linux. Both builds, formatting, Clippy and notice checks passed. The English and Turkish forms created a worktree in a running browser. Check [CI](https://github.com/erennays/braincode/actions/workflows/ci.yml) for the current commit on Linux and Windows.

## Conversation order

Use one fresh conversation per major feature. After Git worktrees, the agreed order is parallel subagents, GitHub integration, shared Brain memory, automation, then installers and updates. Revisit the scope at each handoff. Keep personal memory and private project notes outside this public repository.
