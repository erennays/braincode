# BrainCode project handoff

Read [AGENTS.md](AGENTS.md) first. This is the current engineering handoff. [README.md](README.md) covers setup, supported workflows and product decisions. The owner's separate specification defines the full target.

## Next milestone — Git worktrees

**Ready to scope.** The current conversation branch feature copies messages in the same project folder. A Git worktree needs a separate directory and branch. Worktree support has not been implemented yet.

Start with **Projects, isolation and storage** in `../braincode-spec/features.md`. Review `architecture-needs.md` and `data-and-protocols.md` for checkout identity and storage requirements.

Proposed first slice for discussion with the owner:

- Let the user choose an existing checkout or a new worktree from a selected local base. Confirm the branch and location rules before writing code.
- Trace project and folder validation in [workspace](host/workspace.rs), [files](host/files.rs) and [Git](host/git.rs). Check how [agents](host/agent.rs), [terminals](host/terminal.rs), [drafts](host/outbox.rs) and [restore points](host/checkpoint.rs) bind to the folder.
- Verify that an isolated task uses the selected directory after restart. Test conflicting branches, occupied paths, active sessions, failed creation and a dirty source checkout using disposable repositories. Preserve manual edits and existing worktrees.
- Keep remote refresh, moving active conversations, multi-repository layouts, cleanup and full history rewind as separate decisions. Do not create a worktree for the development agent as part of this handoff.

## Implemented baseline

The latest feature at this handoff is `271ab09` on `main`. Use Git history and the CI run for the current commit to check subsequent changes.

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
- The local suite uses fixtures. Live provider behavior requires separate verification. The last feature passed 31 web, 22 Rust, 27 integration and 1 desktop tests locally. Both [Linux and Windows CI](https://github.com/erennays/braincode/actions/runs/52014920363) passed for that feature.

## Conversation order

Use one fresh conversation per major feature. After Git worktrees, the agreed order is parallel subagents, GitHub integration, shared Brain memory, automation, then installers and updates. Revisit the scope at each handoff. Keep personal memory and private project notes outside this public repository.
