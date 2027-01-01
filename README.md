# BrainCode

BrainCode is a desktop and local web workspace for coding agents. Keep conversations beside the project files, review a proposed edit, run a terminal command or compare answers in separate Git worktrees.

![A conversation about keyboard navigation, with projects and Git changes alongside it](docs/images/conversation.png)

## Install

BrainCode targets x64 Linux and Windows. It works with locally installed Codex, Claude Code, Antigravity, GitHub Copilot and compatible ACP agents. Install and sign in to the agents you want separately. You can explore a project without one.

When v0.1.0 is available on [GitHub Releases](https://github.com/erennays/braincode/releases), download the installer for your system. Until then, [build from source](#build-from-source).

- **Linux** on a compatible Debian or Ubuntu system, run `sudo apt install ./BrainCode_0.1.0_amd64.deb` in the download directory.
- **Windows** run `BrainCode_0.1.0_x64-setup.exe` for your account. The installer is unsigned and Windows may warn about an unknown publisher. Check the download source and SHA256SUMS before running it. Setup downloads WebView2 if needed.

## First steps

1. Choose **Open folder** or **New project**, then **New conversation**.
2. Use the model button beside **Send** to select an agent. Review the folder and permissions. Start with **Read-only** to explore the code.
3. Ask a question. Review requests for access before approving them. Open **Usage** at the bottom of the sidebar to inspect token counts and cost estimates.

![Usage by day and provider with example token counts](docs/images/usage.png)

## Privacy and limits

Projects, conversations and task state stay on your computer. Agents can send prompts, attachments, file contents and tool output to their providers. Check each agent’s access and billing settings. BrainCode sends no diagnostic reports. By default it checks GitHub for new releases at startup and every six hours. You can disable this under **Settings → Updates**.

Use a trusted single-user computer and keep the local host port private. Permissions and usage reports vary by agent. Project server discovery is Linux-only. macOS is experimental. See the [guide](docs/guide.md) and [0.1.0 release notes](docs/release-notes/0.1.0.md) for details.

Agents can make mistakes. Check answers, commands and file changes before relying on them. Each agent runs with your own account under its provider’s terms, privacy rules and charges. BrainCode comes without warranty.

## Update or remove

Choose **Settings → Updates → Check for updates**. Review the version before confirming installation. The desktop updater verifies signed packages. On Linux, reopen the app after installation.

Quit completely from the tray before uninstalling. Run `sudo apt remove brain-code` on Linux or use **Installed apps** on Windows. Project files and conversations remain by default. The optional Windows data removal also deletes saved conversations.

## Build from source

Install Node.js 26, npm, stable Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). From the checkout run

```sh
npm ci --ignore-scripts
npm run desktop
```

For the local web client, run `npm run build` and `npm start`, then open the printed address. See the [guide](docs/guide.md#build-an-installer) for packaging.

## License

[MIT](LICENSE) © 2026 Berat Eren Nay. See [third-party licenses](THIRD_PARTY.md).

BrainCode is independent and is not affiliated with or endorsed by Anthropic, OpenAI, Google or GitHub.
