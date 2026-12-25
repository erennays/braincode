# BrainCode

An independent desktop and web workspace for coding agents.

## Try the local host

The desktop app and the standalone host share a local status page. Check the operating system, architecture and host version, switch between English and Turkish, or search dependency notices. The host listens on IPv4 loopback only. It does not run agents, access project files or transmit diagnostics.

Use Node.js 26 with npm and a current stable Rust toolchain. In a fresh checkout run the following commands.

```sh
npm ci --ignore-scripts
npm run build
npm test
npm start
```

Open http://127.0.0.1:4317 in your browser. Set `BRAINCODE_PORT` to another port if needed. Use `0` to request a free port and open the address printed at startup. Stop the host with Ctrl+C.

The build compiles the web assets first and embeds them into the Rust executable. Run `npm run build` after editing the web client. Run `node scripts/notices.mjs` after dependency changes and review [third-party licenses](THIRD_PARTY.md) before building.

## Run the desktop app

Install the [desktop build prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. On Ubuntu, the build needs `libwebkit2gtk-4.1-dev`. After installing the npm dependencies, run `npm run desktop` to build the interface and open the native window.

The desktop app starts its own host on 127.0.0.1:4318. If that port is busy, the app uses a free port instead of connecting to the existing service. Browser storage is specific to each port. Closing the desktop app stops its embedded host. A standalone host started with `npm start` continues to run independently.

Run `npm run build:desktop` to produce the optimized executable in `target/release`. Run `npm run test:desktop` to test desktop navigation rules. Installers and signing are not part of this build.

## Product decisions

These decisions describe the intended product. They do not imply that a feature has shipped.

- Use the owner-provided BrainCode logo on the welcome screen when it becomes part of the desktop and web app. Keep the current wordmark until the logo is supplied.
- Build the first usable release in small steps. Keep experimental capabilities optional until their acceptance checks pass.
- Prioritize Windows and Linux, plus responsive web access. macOS is experimental. Reports and pull requests from macOS testers are welcome. Native phone apps are deferred.
- Run the workspace on the user's computer. Plan private network access with explicit pairing and revocation before adding hosted discovery, guest access or push notifications. Direct access requires a reachable, awake computer.
- Start with a fresh data store. Importing older histories or settings is outside the initial release.
- Ask before agent actions by default. Broader access needs an explicit choice and remains subject to host restrictions.
- Keep software projects outside protected note collections. Block recognized unsafe writes where supported, preserve conflicts and require confirmation for recovery.
- Allow automatic quota fallback only among preapproved accounts. Respect explicit account choices. Require confirmation for model or billing changes. Switching accounts alone must not replay a request.
- Keep projects, conversations and task state on the host. Keep appearance and other device preferences local.
- Keep usage analytics off. Plan local diagnostics and a separate technical error reporter with first-run disclosure, an off switch and a payload preview. Exclude user text, code, paths, credentials, raw logs and identifiers. Review privacy requirements before enabling automatic error transmission in a public release.

The architecture pairs a Rust host with a shared TypeScript and React interface. Both clients use the same host implementation. The first agent integration is proposed separately.

## License

MIT © 2026 Berat Eren Nay
