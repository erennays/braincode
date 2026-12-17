# CLI reference (`braincode`)

The `braincode` command runs and manages BrainCode servers, background services, remote access, threads, workflows, and diagnostics. Run `braincode --help` or `braincode <command> --help` for full flags.

See [Install BrainCode](./install.md#command-line): the desktop app sets the command up for you.

## Running and connecting

| Command                                | Description                                                                                                                      |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `braincode [path]` / `braincode start` | Start a foreground server and open the web app (optionally in a project directory).                                              |
| `braincode serve`                      | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                     |
| `braincode app [path]`                 | Open a directory as a project/thread in the running desktop app.                                                                 |
| `braincode up`                         | Interactive setup for remote access (T3 Connect and/or LAN) plus background service (`--connect`, `--lan`, `--no-lan`, `--yes`). |
| `braincode connect`                    | Manage T3 Connect (`braincode connect`, `--for <email>`, `request`, `status`, `login`, `logout`, `link`, `unlink`).              |
| `braincode status`                     | Show how other devices can reach this host (`--json`).                                                                           |
| `braincode pair`                       | Generate a one-time pairing URL / QR code (`--tailscale`, `--scope <scope>`).                                                    |

## Background service and updates

| Command                                     | Description                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `braincode service`                         | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `braincode update [version]`                | Update the command, and the background service if one is installed. See [Updating BrainCode](./updating.md).                                        |
| `braincode install` / `braincode uninstall` | Install or remove the `braincode` launcher and background service (keeps `~/.braincode/userdata`).                                                  |

## Threads, projects, and workflows

| Command              | Description                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `braincode thread`   | Script threads on the host (`start`, `send`, `show`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-t3-thread). |
| `braincode project`  | Manage projects on the host (e.g. `braincode project add <path> --track <folder>`).                                                                                                                           |
| `braincode workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                        |

## Environments, auth, themes, and policy

| Command                 | Description                                                                                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `braincode environment` | Name this environment on every device (`braincode environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`). |
| `braincode auth`        | Manage pairing codes, sessions, and T3 Connect device approvals (`pairing create`, `session list/revoke/issue`, `connect-device list/approve/revoke`).                                       |
| `braincode theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                          |
| `braincode policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                                                    |

## Diagnostics and maintenance

| Command                   | Description                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `braincode doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `braincode browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `braincode trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `braincode triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the T3 triage playbook.                    |
| `braincode feedback`      | Send or inspect agent feedback reports (`list [--json]`, `--kind`, `--subject`, `--expected`, `--actual`). |
