<p align="center">
  <img src="./apps/web/public/icon-192x192.png" width="80" height="80" alt="BrainCode logo" />
</p>

<h1 align="center">BrainCode</h1>

<p align="center">A coding-agent workspace with a built-in second brain.</p>

> **BrainCode is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code).** It is not affiliated with or endorsed by T3 Tools, Inc. See [Trademarks and forks](#trademarks-and-forks).

BrainCode runs the coding agents on your machine and gives them one interface. It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent you are already signed in to.

On top of T3 Code it adds:

- **Brain panel.** Read, edit, and revert the Markdown notes of your second brain (an Obsidian-compatible folder such as `~/Brain`) next to the chat. Each project opens its own note.
- **Chat groups.** Group chats in the sidebar while they share one working folder, and move a chat between groups with or without its files.
- **Turkish interface**, alongside the languages T3 Code ships.
- **Organizing threads.** Pin messages, tag threads, color projects, sort by recent activity, and use compact rows.
- **Prevent sleep** while an agent is working (desktop).
- **No telemetry by default.** Nothing is sent to T3's servers unless you set `T3CODE_TELEMETRY_ENABLED=true`.

## Build from source

BrainCode has no published builds yet. Set up the toolchain with the [development runbook](./docs/operations/00_development.md#first-checkout), then start it:

```bash
vp i
vp run dev
```

To connect an agent, install it and sign in first, for example `claude auth login` or `codex login`. [Provider setup](./docs/user/install.md#providers) has the steps for each agent.

## Documentation

The [user docs](./docs/README.md) come from T3 Code and still use its name. They describe BrainCode too, except for the features listed above.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE). It includes the T3 Code source code, Copyright (c) 2026 T3 Tools Inc.

## Trademarks and forks

The MIT license applies **only to the source code**. It grants no rights to T3 Tools, Inc.'s trademarks, including the **T3 Code** name, wordmark, logos, and application icons. BrainCode uses its own name and icons, and it is not an official version of T3 Code. See [TRADEMARK.md](./TRADEMARK.md) for T3 Code's trademark policy.
