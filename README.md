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
- **Organizing threads.** Pin messages, tag threads, color projects, sort by recent activity, and use compact rows. Select several threads to pin, tag, move, or archive them together. Empty project folders show dimmed, so you can hide or remove them.
- **Prevent sleep** while an agent is working (desktop).
- **No telemetry by default.** BrainCode has no analytics service, and nothing is sent unless you [set up your own](./docs/user/telemetry.md).

## Download

BrainCode runs your agents on a computer. Your phone, tablet or another computer can connect to it and drive them. They don't need to share an operating system: an iPhone can drive a Windows PC, an Android phone a Mac, or a Linux laptop a Linux desktop.

### Computers

| System  | How to get it                                                                                                                                                                                                                                 |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux   | From [Releases](https://github.com/erennays/braincode/releases): the **AppImage** (`chmod +x BrainCode-x86_64.AppImage`, then run it; it updates itself) or the **.deb** (`sudo apt install ./BrainCode-*.deb`). Needs Ubuntu 24.04 or newer. |
| Windows | The **.exe** installer from [Releases](https://github.com/erennays/braincode/releases). It isn't signed yet, so Windows warns on first launch: choose **More info → Run anyway**.                                                             |
| macOS   | No ready-made build yet. [Build from source](#build-from-source), or open BrainCode in a browser from another computer (see below).                                                                                                           |

### Phones, tablets and other computers

Any device with a browser can use BrainCode running on one of your computers. Agents keep running there, so that computer has to stay on.

1. On the computer running BrainCode, turn on **Settings → Sharing & access → Network access** for devices on the same Wi‑Fi, or **Tailscale HTTPS** to reach it from anywhere.
2. Create a pairing link there and open it on the other device.
3. On an iPhone or iPad, tap **Share → Add to Home Screen** in Safari so BrainCode opens like an app. Android browsers have the same option in their menu.

[Remote access](./docs/user/remote-access.md) covers the details.

To connect an agent, install it and sign in first, for example `claude auth login` or `codex login`. [Provider setup](./docs/user/install.md#providers) has the steps for each agent.

## Build from source

Set up the toolchain with the [development runbook](./docs/operations/00_development.md#first-checkout), then start it:

```bash
vp i
vp run dev
```

## Contributing

Bug reports, fixes, and ideas are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md). Report security issues privately as described in the [security policy](./.github/SECURITY.md).

## Documentation

The [user docs](./docs/README.md) cover installing and using BrainCode. They come from T3 Code, so the features listed above are mostly described here instead.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE). It includes the T3 Code source code, Copyright (c) 2026 T3 Tools Inc., whose notice the license requires every copy to keep, and changes by the BrainCode contributors.

## Trademarks and forks

The MIT license applies **only to the source code**. It grants no rights to T3 Tools, Inc.'s trademarks, including the **T3 Code** name, wordmark, logos, and application icons. BrainCode uses its own name and icons, and it is not an official version of T3 Code. See [TRADEMARK.md](./TRADEMARK.md) for T3 Code's trademark policy.
