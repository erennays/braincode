# Install BrainCode

BrainCode runs coding agents on your computer (or server) and lets you control them from the desktop app or a browser, including the one on your phone. Install BrainCode on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch BrainCode first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Desktop app

Download BrainCode from [Releases](https://github.com/erennays/braincode/releases):

| System  | File                                                                                                                                          |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux   | **AppImage**: `chmod +x BrainCode-*.AppImage`, then run it. **.deb**: `sudo apt install ./BrainCode-*.deb`. Needs Ubuntu 24.04 or newer, x64. |
| Windows | **.exe** installer, x64. It isn't signed yet, so Windows warns on first launch: choose **More info → Run anyway**.                            |
| macOS   | No ready-made app yet. [Build from source](#build-from-source) and use BrainCode in your browser.                                             |

### Command line

The command is called `braincode`. The desktop app bundles it and sets it up on first launch (manage anytime under **Settings → About → braincode command**). Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `braincode app` (or `braincode app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.
- **Start a server without the desktop window**: Run `braincode serve`, or `braincode` to open the web app too. Run `braincode --help` for all commands, or see the [CLI reference](./cli.md).

On a machine without the desktop app, install the command by itself (Linux and Windows, x64):

```bash
# Linux
curl -fsSL https://raw.githubusercontent.com/erennays/braincode/main/scripts/install.sh | sh
```

```powershell
# Windows
irm https://raw.githubusercontent.com/erennays/braincode/main/scripts/install.ps1 | iex
```

> Don't use `npx braincode` or `npm install -g braincode`: the npm package with that name is not ours. On a Mac or an ARM machine, [build from source](#build-from-source). If you still have a `t3` command from T3 Code, it keeps starting T3 Code.

### Build from source

This starts a server you use in the browser. It also covers Macs and ARM machines. Install [Vite+](https://viteplus.dev/guide/) first, then:

```bash
# On Windows, add: -c core.longpaths=true
git clone https://github.com/erennays/braincode
cd braincode && vp i && vp run --filter t3 build
node apps/server/dist/bin.mjs
```

To use it from other devices, start it with `node apps/server/dist/bin.mjs serve --lan`, then run `node apps/server/dist/bin.mjs pair` in a second terminal, also from the `braincode` folder, for a pairing link. Only do this on a network you trust: the connection is plain HTTP, so others on the network could read the traffic. For an encrypted connection, see [remote access](./remote-access.md).

Wherever these docs say `braincode`, use `node apps/server/dist/bin.mjs`. Outside the `braincode` folder, write the full path to `bin.mjs`.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). BrainCode manages its own server runtime inside WSL automatically.

## Mobile app

BrainCode has no app in the App Store or Google Play yet. On a phone or tablet, open BrainCode in the browser through [remote access](./remote-access.md). On an iPhone or iPad, tap **Share → Add to Home Screen** in Safari so it opens like an app; Android browsers have the same option in their menu.

## Providers

Open **Settings → Providers** (web or desktop), select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**.

| Provider         | Install and authenticate                                                                                                                | Guide                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**        | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**       | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**   | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**  | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**     | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**         | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**           | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**    | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**           | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **ACP Registry** | Add GitHub Copilot and other agents in **Settings → Providers → Add provider → Show more**.                                             | [ACP](./providers-acp.md)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during BrainCode's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
T3CODE_CODEX_PROBE_TIMEOUT_MS=60000 T3CODE_CLAUDE_PROBE_TIMEOUT_MS=60000 braincode serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `T3CODE_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `T3CODE_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `T3CODE_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `T3CODE_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `T3CODE_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `T3CODE_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `T3CODE_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `T3CODE_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `T3CODE_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `T3CODE_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how BrainCode works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating BrainCode](./updating.md): keep apps, servers, and providers up to date.
