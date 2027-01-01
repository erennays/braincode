# BrainCode project handoff

Read [AGENTS.md](AGENTS.md) first. This is the current engineering handoff. [The guide](docs/guide.md) covers setup, supported workflows and product decisions. The owner's separate specification defines the full target.

## Provider marks and responsibility

The owner chose plain letters over provider logos because no owner has granted permission for them. `web/Logo.tsx` draws CC, CX, AG and CP on BrainCode's own colors, shared with the Usage charts. Do not add provider artwork without written permission. `web/responsibility.ts` holds the notice that agents can make mistakes and that each provider's terms apply. The short form sits under a new conversation. The full form is on the welcome screen, under Settings → General and in the README. WebKitGTK checks used fixtures at 1440 px dark and 390 px light. Questions to the providers are drafted for the owner to send. Publication waits for the owner.

## Public documentation

The [overview](README.md) links to the [manual](docs/guide.md) and [0.1.0 notes](docs/release-notes/0.1.0.md). Both 1440×900 dark WebKitGTK screenshots use English fixture data. Billing cancellation and confirmation were checked at 390 and 1440 px. Local checks passed with 199 web, 58 Rust and 86 smoke tests. One release signature test needs owner-signed files. No push, tag, workflow or release. Next are owner review of Claude settings isolation and branding, then disposable runner verification before publication.

## Upgrade rehearsal

The separate manual workflow exercises the updater in disposable builds. Local Linux extraction verified 0.1.0 to 0.1.1, schema 36, saved project and chat, both backups and rejection of modified bytes and a mismatched signed version. No system install or Windows run here. See [release instructions](docs/releasing.md#rehearse-an-upgrade) for the substituted installer boundary and outstanding checks.

## Manual release preparation

The dispatch-only workflow validates the branch, version and existing releases, then builds unsigned installers. Local signing and publication remain owner steps in [Releasing BrainCode](docs/releasing.md). Workflow execution and runner compatibility remain unverified.

## Release readiness

[Rehearse desktop upgrade](https://github.com/erennays/braincode/actions/runs/53130154035) passed on Ubuntu 22.04 and Windows at `e095e9b`: install, 0.1.0 to 0.1.1, data and backups, refusal of modified and mismatched packages, removal. The draft release workflow has not run. Waiting for the owner: answers from the providers about their terms, a backup of the signing key and approval to publish. Child processes inherit the host environment as before, so a terminal or another agent sees the same variables as the app.

## Claude billing

The host requires confirmation per non-subscription connection before accepting a prompt. Separate background connections cannot consent. Restricted mode stays enabled and skips helpers defined only in ordinary settings. Subscription, API key, cloud, cancellation, stale confirmation and scheduled sends use offline fixtures. No live authentication or billing checks. Schema remains 36.

## Model menu and folder trust

The owner asked for the previous app's agent rail: a filled star, coloured marks, a bar beside the selected agent and a plus button that opens Accounts and models. The profile picker appears only when an agent leaves something to choose, and lists that agent's profiles alone. Folder trust is asked in a centred dialog, both when sending and when connecting from the menu. Cancelling keeps the draft. A fixture agent covered trust, cancel, send and profile switching in WebKitGTK.

## Usage

Schema 35 stores cache writes, one-hour writes and conversation numbers. The Usage dialog remembers its filters and calculates API estimates locally. Codex refresh only initializes its default app server and reads account information. Antigravity refresh uses the CLI usage command. Quota groups do not block model selection. Interactive quota panels are not scraped. Synthetic WebKitGTK checks exercised 390, 900 and 1440 px. No live provider checks. Schema 36 adds owner-only opt-in Claude and Codex history import. The dedicated scanner commits batches, deduplicates copied events, filters known native session hashes and resumes from per-file offsets. Earlier ephemeral sessions have no stored provider ID. Antigravity history is excluded. Fixture tests covered grants, growth, truncation, replacement, duplication, overlap and deletion. A 1 GB synthetic run used 100 files and 100,000 assistant records. Next is owner verification with real histories and CLI versions.

## Information card and shared folders

The owner chose the information card as the only place for Pull requests and Issues, besides the command palette. The sidebar's bottom row no longer repeats them. The card stays clear of the scrollbar. Projects with a shared folder show a layers icon, and marks and counts align at the right of the row. The Projects heading has no buttons: the folder beside Search creates a conversation group, and Settings holds the sidebar options.

## Startup with a broken accessibility bus

On Linux the app compares the identity of the accessibility bus with the advertised one before GTK starts, and runs without the bridge when they differ. Such a mismatch crashed WebKitGTK during page load. A working bus is untouched. The crash and the fix were both reproduced with the packaged binary in a private headless session.

## Settings navigation

The desktop dialog fits within a 24 px margin and caps the content width. All 13 sections retain their order and settings. The slash key focuses search outside text fields on wide screens. Phones keep the existing list and detail navigation.

## Pull requests and Issues

The two pages share a toolbar, local sorting, repository selection and validated device views. Only the state filter changes the requested list. Sidebar Back closes a review before leaving the inbox. WebKitGTK uses fixture responses for GitHub. Live reviews and writes remain unverified.

## Project menu and sources

Filtering is device-local and leaves the open conversation in place. The badge reports pending questions or approvals elsewhere. Add project chooses a source before opening the form. Only the new-project source requests Git initialization in a freshly created folder. First-run setup keeps its existing behavior. GitHub shorthand validation is covered without external access. Live clones remain unverified.

## Project picker for new conversations

The global new conversation actions open a local picker in the palette. Named project actions keep their direct path. The new shortcut is added when loading older device bindings unless it conflicts with an existing binding. WebKitGTK fixtures cover desktop and narrow widths. Native OS shortcut interception is unverified.

## Sidebar search and updates

Recent searches are saved only on result selection. Startup checks default on unless explicitly disabled and repeat every six hours in the owner workspace. Automatic failures are silent. The update menu reuses the installer checks. WebKitGTK fixtures intercept GitHub with a simulated release. Real downloads and installation remain unverified.

## Project servers

Linux follows live provider and terminal roots through /proc, matching listening TCP inodes to their file descriptors on a blocking worker. The owner route excludes both host ports. Windows lacks the process and TCP table features here and returns unsupported. Two local listeners measured 3.28 ms median over 25 optimized scans. Tests cover an unrelated listener, another project and the paired device boundary. WebKitGTK displayed the terminal fixture. Live providers and the Windows runtime remain unverified.

## Information card menus and Subagents

Menus overlay the scrollable card. Changes uses tracked totals against HEAD. The card and panel share the live composer state. Finished reply times use messages.created and agent_replies.updated without migration. Interrupted replies have no duration. Card disconnect rejects a running session even if it started after the menu opened.

Fixture checks cover timing, ordering and staged plus unstaged totals. WebKitGTK checked the menus with fixture editors. Live providers, GitHub writes and Windows runtime remain unverified. Next is project server discovery.

## Information card and scrollbar

Pull requests and Issues moved from the sidebar to the information card. + sits beside Sidebar settings, and the shortcut badge left Search. The card reserves its room as padding inside whatever scrolls, so the scrollbar stays at the window edge. The card's width observer now follows the stage when it is mounted again. Before, the card stayed hidden after returning from Pull requests.

## Model menu

The open tab determines the profile and permission help. Favorites follows the selection, Effort stays with the selected model, and Disconnect names the connected agent. WebKitGTK at 1440×931 measured 849 → 465 px. At 360 and 320 px tall the list scrolls above the footer. Other menus showed no stretching.

Chromium fixture checks covered tab changes, Favorites, disconnecting and picking models and profiles. Passed 59 web, 55 Rust and 84 smoke tests, TypeScript, formatting, notices and Linux/Windows Clippy. One signed-package test ignored. Windows runtime and live agents remain unverified. Next step is CI after an approved push.

## Desktop tray

The desktop shell owns a per-data-directory file lock. A second launch requests focus through a marker file, without probing the host port. Close hides only with an enabled, initialized tray and a live Linux watcher. The desktop releases open-conversation protection while hidden. Quit asks before cancelling active conversations and gives workers up to four seconds to persist partial replies. The updater exits directly after installation.

Verified with 59 web, 54 Rust and 84 smoke tests, TypeScript, formatting, notices and Linux/Windows Clippy. One signed-package test ignored. Chromium checked Turkish fixture layouts at 390, 900 and 1440 px with a simulated desktop bridge. The packaged Linux binary also passed 18 steps in a private headless GNOME Shell with Ubuntu's AppIndicator extension: icon and Turkish menu, first and later close, Open, relaunch, quit with and without a running agent, SIGTERM, the setting off, and no tray host. Tray on a real Windows machine and the update restart remain unverified.

## Quota continuation

The desktop and web composer offer a separate, explicit continuation action. The host reserves the conversation while connecting and changes the profile and queue in the prompt transaction. The paired phone controls remain limited to their approved session and cannot authorize another profile. Sensitive drafts and queue entries require editing first.

Verified with 58 web, 52 Rust and 84 smoke tests, Linux and Windows Clippy, TypeScript, notices and Turkish browser fixtures. One signed-package test ignored. No live provider, Windows runtime or CI checks. Next is the desktop tray.

## Automatic completion

Settings → Sidebar can move idle conversations to Done. The policy is stored on the host in schema 34 and is off by default. `host/agent/idle.rs` sweeps 30 seconds after start, so that restored windows can report their open conversations, and then every 30 minutes. It does no work while off. Browsers may freeze a hidden page, so a window reports being hidden once and keeps its conversations protected until it is shown or closed. Taking a conversation back restarts its interval.

Verified with 57 web, 52 Rust and 82 smoke tests and TypeScript. Next are one-click quota switching and the tray icon.

## Project navigation and conversation groups

The folder beside Search opens a searchable project filter with edit and pin actions. The group form suggests distinct active folders and the connected Brain location. Sharing defaults on and the accent is local to this device. The filter lasts until cleared, a project is added or the page reloads.

Verified with 57 web, 50 Rust and 81 smoke tests, both Clippy targets, TypeScript and isolated WebKitGTK at 390/900/1440 px. Chromium verified filtering and saved color. Windows runtime, signed packaging and CI remain unverified.

## MCP servers and Skills settings

Settings → MCP uses the same compact availability rows as Skills. Schema 33 stores server settings and project overrides through the verified backup migration. Imports are opt-in. Environment and header values are hidden unless they are references. Literal storage and backups are unencrypted. Read-only and Brain sessions get no BrainCode servers. The host limits each session to 32 servers.

Claude gets a temporary private configuration and a strict server check. Codex, generic ACP and Copilot get a stdio relay for one-time tool approvals. HTTP is limited to Claude and Antigravity MCP is unsupported because the remaining routes cannot guarantee per-call approval. The Codex importer accepts a subset of TOML. Codex starts the servers in its own settings unless each one is disabled at thread start, and it merges entries that share a name. BrainCode therefore reads their names first, disables them and sends its own with a `braincode_` prefix. Copilot and Antigravity integrations are outside these switches.

Verified with offline fixtures (57 web, 50 Rust, 81 smoke, one signed-package test ignored), Linux and Windows Clippy, and WebKitGTK at 390/900/1440 px with dark, light and custom themes. No live provider prompts, real HTTP connections, Windows runtime, signed packages or CI. Next, verify provider compatibility with isolated accounts before expanding HTTP support.

## Shared skill collection

Settings → Skills copies packages into host storage on request. Project entries win per provider. Enabled metadata is sent once outside saved messages. Existing name switches also govern shared copies. Verified with isolated fixtures (57 web, 50 Rust, 80 smoke, one signed-package test ignored), both Clippy targets and WebKitGTK at 390/900/1440 px. Real provider file access, Windows runtime, desktop packaging and CI remain unverified.

## Usage redesign and sidebar drag

Usage opens on Limits. Cost and Tokens show host-local daily provider charts and model/day breakdowns for up to 90 days. Only reported USD counts. The type bar uses tokens on both tabs because no per-type prices are stored. The desktop sidebar reserves 640 px when possible, holds at 326 px and previews closing below 163 px (the recording does not show the pointer). Release commits the toggle. Reversing or cancelling the drag keeps the sidebar available.

Local checks passed (57 web, 50 Rust, 79 smoke, one signed-package test ignored), including both Clippy targets and unused-local checking. Isolated WebKitGTK fixtures covered 390/900/1440/1920 px, English and Turkish, light, dark and custom palettes, and GDK drags. Chromium verified keyboard details and persisted Ctrl+B toggling. Next is owner review. Packaged desktop, Windows runtime and CI remain unverified.

## Sidebar resizing — owner report

Dragging a resize handle in the desktop window selected the text behind it. WebKit does this even though the handle is not selectable, so handles now cancel `mousedown`. Chrome does not show the problem. The sidebar stops at 326 px, measured from the legacy app, so the brand name always fits beside the window controls.

## Title strip network — owner approved

The blue strip above the sidebar draws a white dot network behind its buttons (`web/network.ts`). It follows the mouse and stops its frame loop once settled. Touch and the system's reduced-motion setting keep it still. The canvas ignores pointer events, so buttons and window dragging are unaffected.

## Turkish terms — owner approved

Turkish text now keeps the established English terms listed in AGENTS.md. Old Turkish words still find Pull requests and Issues in the palette. No behavior change. The terminal smoke test failed once on Windows and passed on a rerun of the same commit. It now waits longer there and prints the terminal output on failure.

## Usage and quota pace — D3 C

Usage includes expired windows solely to display the waiting state. Quota enforcement still uses active windows only. The visible page updates its clock and rereads the local records once a minute. Projections use reports up to 15 minutes old. Daily totals use host-local midnight and the same rolling cutoff as the model table. No schema changes, new dependencies or provider requests. Chrome fixtures covered both languages and three sizes, including custom palettes and partial cost coverage. Next is owner review and native desktop verification.

## Device themes — D3 B

Appearance stores validated custom palettes alongside the existing choices. Five legacy themes keep their styling. Three new presets and custom themes derive secondary colors. The built page blocks first paint until the app module applies preferences. Chrome fixtures exercised both languages at three sizes, including duplication, contrast repair and custom colors. Native window rendering remains unverified. Next is usage.

## Device shortcuts — D3 A

Settings shares the available palette actions. Versioned bindings include local save and desktop jumps. Default shell passthrough is explicit. Changing a project command invalidates its binding because action IDs can be reused. No schema change. Next is theme creation.

## GitHub review corrections — D2

A definite refusal by GitHub (403, 404, 405, 409, 410, 422, missing sign-in or rate limit) is reported as refused, not uncertain. Only failures that may have reached GitHub stay uncertain. Descriptions and comments hide HTML comments outside code. The list, detail, timeline and code views were read in Chrome against a public repository. No live write was made. Next is part D3: shortcuts, themes and usage.

## GitHub actions — D2 C

Owner requests use the validated origin and submit bodies through stdin. Merge checks the head and repository settings again before sending a SHA-guarded request. The host rejects recycled confirmation IDs for its lifetime. The device retains drafts and marks an interrupted request uncertain until the user refreshes. Checkout fetches the PR ref into a new local branch. The project-folder option holds Git's folder reservation and checks cleanliness before and after fetch. Worktree creation and opening the draft conversation are separate operations. If conversation creation fails, the checkout remains and the UI reports the path.

Linux fixture checks cover dirty checkout, clean checkout, worktrees, head changes and uncertain results. Chrome exercised the two languages, two themes and three viewport sizes, 300 rows, 100 files, link confirmation, merge preview and unsent conversations. No live writes, agent prompts or schema changes. Windows runtime and live GitHub behavior await owner review.

## Shared GitHub detail — D2 B

The list and Pull request panel share one detail component. The owner host requests GitHub timeline, checks and metadata through GraphQL and pages REST file changes in batches of 25. Responses remain capped at 1 MiB. Recent events, commits, checks and issue comments are limited to 100 each, inline comments to 50 per review. Viewed state uses the file blob SHA. Ignore whitespace matches corresponding lines in replacement blocks.

## External links — D2

The browser and desktop share a confirmation dialog for external HTTPS links outside GitHub.com. Desktop also filters literal IP addresses and local hostnames without resolving DNS. The app window stays on its original page.

## Cross-project GitHub inbox — D2 A

The owner page groups active project origins, loads four at a time and caches results in memory. Filters and ordering apply to loaded pages. GitHub supplies state filtering and updated-first pagination. Named views stay on the device. No database change. Fixture coverage includes errors, paging, shared projects and phone exclusion.

## Conversations without a project — part D1, slice B

Schema 32 already supports per-chat folders. Project ID -1 is reserved for the group. Its empty root cannot serve a folder request. Selecting it before the first send only adds a virtual choice to the snapshot. The first message creates a private checkout under the data directory and the last move or deletion removes the empty group. Moves use the destination folder. Deletion uses nonrecursive directory removal after commit. The folder trust question is asked once per agent profile for the whole group.

The fixture smoke test covers first send with an attachment, retry, file access, restart, move, folder isolation and both deletion outcomes. The browser matrix uses English and Turkish in dark and light modes. Windows runtime and real agent sessions remain untested. Next step is owner review.

## Repository cloning — part D1, slice A

One owner-only job runs at a time. Git runs in a private process group or Windows job. A successful checkout is published by exclusive rename, then the database transaction commits. A host crash can leave an unregistered hidden sibling. The host never sweeps unknown folders on startup. The browser tracks the job in memory, so a reloaded page does not show a running clone. For GitHub addresses Git may use the sign-in of `gh`. GitHub CLI discovery is optional.

A local bare repository covered completion, refusal, cancellation, a racing destination and restart. Chrome exercised the welcome form with fixtures, both languages and themes at three sizes. A real public clone, its percentage and its cancellation were tried in Chrome. Windows runtime and a private repository remain untested.

## Fixes from the review of parts 1 to 3

An independent review of `cbd99a0..1ef6c57` led to these rules:

- **Commit suggestions:** if a staged or tracked secret file goes away, no patch is sent at all, because its text may continue under another name. The folder check is the same as for the other Git requests.
- **Name suggestions** read the first request and answer of the selected profile. Notes that were only saved, and text that went to another profile, stay local. Only providers with verified read-only access write suggestions (Codex, Claude, Copilot).
- **Session approvals:** ACP folders are part of the compared text. Claude's shell keeps its folder between commands without reporting it, so after a command that may change it, `strays` turns repeated approval off until the session ends.
- **Continuing after a limit** resumes only the interrupted request. If another one moved ahead or it was removed, the queue waits for the user.
- **Messages for a running turn:** the reply and the removal of the queued copy are one transaction. If the agent never confirms a message, it stays in the queue and nothing advances on its own.
- **Files and Git:** `git::still` and `Reserved` keep an agent from starting while Git switches or pulls in the same folder. `files::replace` checks and replaces one file at a time.
- **Project commands** reuse a terminal only on Linux and only while its shell is still in the project folder.

The review also suggested blocking clicks on older `@` results. That was not changed: a click inserts the file that was visible.

A short trial with a real Claude Haiku session passed for repeated approvals, a message to a running turn, a name and a commit suggestion. The same with Codex, and a real limit reset, are still untested.

## Short texts from the agent — part 3, last slice

`host/agent/brief.rs` asks for one name or commit message in a separate, short-lived session. It uses only the profile already selected for the conversation, read-only access, an empty folder under the data directory and the smallest known model (Haiku, Luna, mini or Flash, else the current one). One request runs at a time, for at most a minute after connecting. The conversation, its session and its queue are not touched. Commit suggestions send the patch without `.env*`, `*.pem` and `*.key` files, clipped to 24,000 characters. Names are shortened on request; doing it for every new long name is a device setting that is off by default because it uses allowance. No real provider was used for this yet.

## Session approvals, file names, alerts and the welcome screen — part 3, fifth slice

**Allow for this session** is decided by the host, not by the agent's own permission memory, so it means the same for every provider: exactly the same command in the same folder, until the agent session ends. `Approval.repeats` marks the requests that offer it. Edits, network requests and ACP commands that name paths never do. The guard still runs before it.

`web/Mention.tsx` completes a path after `@` and inserts plain text, which each agent resolves itself. `web/Alerts.tsx` compares consecutive activity answers and shows a note for conversations that are not open. It is not an operating system notification. The welcome screen uses the same discovery scan as the model menu and sends nothing to a provider.

## Continuing after a limit and staying awake — part 3, fourth slice

A turn that ends with a usage limit no longer closes its agent when the reset time is known and at most a day away. The session stays `ready` with the error `quota` and `renews`, so the agent still has the work it did. `Pool::renew` resumes the queue head after the reset, only for sessions the user marked with `renew` or through the **Continue when the limit resets** setting (off by default, since it spends allowance). It checks every other window of the account first and stops after three continuations without a finished turn. The agent gets a note that its previous turn was interrupted; the stored message stays as written. Subagents, scheduled runs and restarts keep the old behavior: the queue stays paused.

`host/awake.rs` holds automatic sleep off while an agent works and is not waiting for the user (schema 32, `preferences`, on by default). GNOME gets `gnome-session-inhibit --inhibit=suspend`, other Linux desktops `systemd-inhibit`. Both run `cat` on a pipe, so the lock also ends when BrainCode disappears. Windows uses `SetThreadExecutionState`; that part was compiled but not tried on a real machine. No real provider limit has been waited out yet.

## Project commands, split terminal and a shorter list — part 3, third slice

Schema 31 adds `shelf` and `actions` (`host/desk.sql`). A shelf row stores the newest message ID of its conversation, so any later message ends the state without cleanup code. A conversation with activity (working, approval, question, unread reply) always stays in the list. Opening a conversation clears the unread mark and a snooze that has ended.

A project command is one line, stored in the database and sent to the host by ID. The host types it into a shell. It waits for the first prompt and the size of the view, because a shell that is resized after the command redraws its prompt over the output. Windows cannot report whether a shell is idle, so each run opens a new terminal there.

## Steering a running turn — part 3, second slice

A message meant for the running turn is always queued first. `Control` carries its row ID to the adapter, and the row is deleted only after the agent accepts it and the reply that shows it is stored. A refusal, a late arrival or a crash therefore leaves it in the queue. Codex uses `turn/steer` with the expected turn ID. Claude gets another stream-json user message with a UUID and confirms it through `--replay-user-messages`. If a result arrives before that confirmation, the CLI starts another turn, so the adapter keeps reading. After 20 silent seconds it cancels the message. Joined messages are reply steps of kind `message`: handoffs include them, search and the phone reader do not.

Only fixture agents were used. A real Claude or Codex turn has not been steered yet.

## Conversation and Git gaps — part 3, first slice

Text size and width are CSS variables on the root element. `files::replace` is the only way the host overwrites a project file: it checks the expected text again right before the rename, and both the file editor and restore points use it. The browser sends the text it opened, so a file that changed on disk is never overwritten. Unsaved text stays in session storage per folder and path. Files that mix line endings cannot be edited, because a text area would normalize lines nobody touched.

`git/write` gained `pull` (fast-forward only) and `switch`. Both are refused while an agent works in the same folder. `editor.rs` finds programs on `PATH`; on Windows it looks for the program above the batch file. Windows editors other than VS Code were not tried on a real machine.

## Command palette, shortcuts and find

`web/shortcuts.ts` is the only table of key combinations: the key handler, tooltips, palette and Settings read it. AltGr combinations are left alone because Windows reports them as Ctrl+Alt. The terminal lets only the two shortcuts that leave it reach the workspace. The palette is part of the main bundle on purpose, since a late chunk lost the first typed letters.

Find in conversation uses the CSS Custom Highlight API, so React's message markup stays untouched. Older webviews without it still scroll to the match but do not color it. The files endpoint gained a `names` mode that ranks paths and never reads contents.

Chrome checks covered every shortcut, focus return, keys typed inside a shell, and both views at the four sizes used for part 2. Sidebar numbers (Ctrl+1 to Ctrl+9) work only in the desktop app and were not checked in its window.

## Side panel, settings and turn summary — part 2

The side panel opens on a list of surfaces and keeps them as tabs (`web/panels.ts` holds the pure state, `web/usePanel.ts` stores it per conversation in local storage). Hidden tabs stay mounted so drafts and terminals survive, and they stop polling. The terminal has one owner at a time: the panel or the drawer. Subagents render through a portal from the composer, which keeps one source of state.

Settings is one lazily loaded dialog (`web/Settings.tsx`). `web/settingsIndex.ts` lists what search can find, in both languages. Visited sections stay mounted. A form that holds unsaved text sets `data-draft`, and closing asks first. Automation, the archive, sidebar settings and device pairing moved here from their own dialogs. Their old buttons open the matching section.

Finished turns show their duration, changed files and commands, with the steps folded. The host derives the duration from message timestamps and leaves it out for interrupted turns. Provider marks come from Lobe Icons (MIT, in the notices).

Two agents that connected at the same moment could fail with a storage error: the connection was saved in a deferred transaction that read before it wrote, and SQLite refuses that upgrade at once if another writer got in between. It now takes the write lock first. The parallel subagent test failed 2 of 192 runs under load before the fix and 0 of 384 after it.

Linux passed 42 web, 42 Rust, 70 integration and 3 desktop tests (the signed-package test lacked signed inputs), formatting, notices and Clippy for Linux and Windows GNU. Chrome checks with the fixture agent covered every settings section and panel surface (side chat only at 1240×740) at 1920×1080, 1240×740, 900×700 and 390×844 in Black, Slate, Paper and Linen across English and Turkish without horizontal overflow, plus keyboard-only search, focus return, kept drafts and restoring from the archive. The main bundle is 565 kB, down from 590 kB. Real providers, physical phones and the packaged desktop window were not checked for this part.

## Visual foundation and everyday fixes — part 1

The owner and phone pages use local Inter Variable 6.0.1 (Latin and Latin Extended). The composer groups tools under + and session actions under More actions. A new project draft lives in browser IndexedDB until submission. Submission saves the conversation, working folder choice and first draft together. Schema 30 uses the backed-up migration path from 29 and tracks first requests and read results. A draft version can be claimed only once. After a reload during connection, review the saved draft and retry manually. A local note can also start a conversation.

One sidebar poll covers visible-page activity. Opening a conversation acknowledges a finished or failed reply after rendering it. Approvals and questions remain until resolved. Chrome fixture checks covered all five states, stop, restart, keyboard menus and seven first-send scenarios including double clicks and a lost response. Each successful scenario produced one conversation with one user message and one reply.

Checked English and Turkish in Black, Slate and Paper with 40 conversations, a 200-message history and long paths. Owner sizes were 1440×900, 1240×740, 900×700 and 390×844. Paired management sizes were 390×844 and 820×1180. No horizontal page overflow was observed. Approval cards grow to show long commands and paths.

Linux passed 39 web, 41 Rust, 70 integration and 3 desktop tests. Formatting, build, Linux and Windows GNU Clippy, notices and Debian package inspection passed. The signed-package test lacked signed inputs. Vite warned about the 590.06 kB main bundle. Physical phones and soft keyboards, native window controls, Windows runtime, real providers and live Tailscale were untested. Next step is independent review before pushing and running CI.

## Phase 5.2 — Manage from a phone or tablet

Schema 29 adds an opt-in switch for each paired reader. The computer controls the switch. Management also requires phone access to be enabled. The reader exposes only send, stop, one-time decisions, answers and reconnect for existing active conversations. The agent pool serializes session selection and dispatch. An immediate SQLite transaction rechecks the grant and folder and records each send ID alongside its message or queue entry. The retry window is 30 days per device.

A live prompt inherits the session settings. Browser trust is local, so the host records a successful interactive connection for the exact profile, project and working folder. Reconnect requires that match and caps access at Ask. Older conversations may need a connection on the computer first. Drafts stay in the phone browser, including after revocation. The page shows one approval at a time and delays decisions for 800 ms on each new card. The host refuses oversized approval details.

Linux passed 38 web, 41 Rust, 68 integration and 3 desktop tests. Fixtures covered the verified schema 28 backup, read-only isolation, requests in flight during revocation, concurrent and restarted retries, child and Brain restrictions, stale decisions, queue order and stop. Browser checks covered English and Turkish at 360×780 and 820×1180, including the owner switch, a long command, two questions and polling while typing. Formatting, build, Clippy, Debian package inspection, notices and diff checks passed. Vite warned about the 577.34 kB main bundle. The signed-package test lacked signed inputs.

An independent check used a real tailnet and Claude in a phone-sized browser: send, approve, queue, stop, reconnect and switching management off. Stopping Claude during an approval ended its session, so the phone offered **Reconnect agent**. A failed reconnect now shows a reason. Physical phones, on-screen keyboards and Windows remain unchecked.

Next, review and verify on a real tailnet before pushing. Real providers, physical phones and tablets, software keyboards, native desktop interaction and Windows remain unverified for this slice. Push notifications are deferred to 5.3.

## Phase 5.1 — Watch from a phone

Schema 28 stores whether phone access is on and its port. `host/phone.rs` runs `tailscale serve` in the foreground for the paired reader port only. The process dies with the host through a parent-death signal on Linux and a job object on Windows, which closes the address. Never use `--bg`, `reset` or `funnel`, because other Serve entries on the computer belong to the user. The reader accepts the exact Tailscale Host and `https://` Origin only while that process lives. The owner router never does. The reader page is an installable web app that polls while visible and receives no body when the revision is unchanged. After a lost connection the host retries once a minute.

Linux passed 38 web, 41 Rust, 67 integration and 3 desktop tests. The signed-package test lacked signed inputs. Clippy also passed for the Windows GNU target. A live check used a real Tailscale address and a real Claude reply: the reply grew on the reader, owner routes returned 404, a foreign Origin 403, a reused invitation 401 and a revoked device 401. SIGKILL of the host closed the address and left the existing Serve configuration unchanged. Browser checks covered the dialog and reader in both languages at phone and tablet widths. A real iPhone, iPad or Android device, real Tailscale on Windows and native desktop interaction remain unverified.

A BrainCode account with a relay waits until other people use the app and needs separate approval.

## Phase 4.7 — Project skill switches

Schema 27 stores disabled names and explicit project overrides. The project wins across worktrees. Reset removes even overrides absent from the current checkout. The local owner API validates the checkout and inventory before setting a name. Project removal cascades. The menu uses the effective state. All Codex starts share one connection path. With disabled names it lists skills in the session folder and passes matching non-system paths, including personal matches, in ephemeral thread configuration. A failed list stops connection. Existing sessions stay unchanged. Other agents only see a menu change. File access remains possible.

Linux passed 38 web, 41 Rust, 64 integration and 3 desktop tests. Fixtures verified exact paths, no extra call at defaults, failure, a mid-run reset, worktree reconnect after restart and a checked schema 26 backup. English and Turkish browser checks at 360px covered grouping, overrides, reset, a failed save and slash filtering. Formatting, build, Clippy, Debian packaging and inspection, notices and diff checks passed. Vite warned about the 564.81 kB main bundle. The signed-package test lacked signed inputs. No dependency changes or publication. Independent review repeated the tests. With the real Codex CLI (Luna, Linux), eight of eight prompts matched the setting: on, off everywhere, on in one project and off in the other. Skill files and the personal Codex configuration kept their hashes. Real Copilot and Antigravity sessions and native desktop interaction remain unverified.

## Phase 4.6 — Compare models on one prompt

Schema 26 adds comparison groups and links each child to its original reply. The host checks the workspace revision, draft version, project, profile grants, available catalogs, quota and session capacity before creating worktrees at one pinned local commit. Two or three Codex or Claude runs share Read or Ask. The launch transaction saves child drafts and clears the parent. Each worker claims its draft in the message transaction. No startup worker replays unsent comparisons. Model IDs can be entered without a cached catalog and are checked against the live list before sending.

The parent groups approvals, questions and stop controls. Full Markdown and current Ask file counts load on demand. Confirmed cleanup verifies ownership, exclusive use, agent and terminal state, branch, base and Git status. It uses non-forced removal and keeps conversation history. Git and SQLite cannot commit atomically. Inspect partial Git changes manually after failure. External file or reference changes can race the Git checks. Avoid other writers during cleanup.

Linux passed 38 web, 41 Rust, 63 integration and 3 desktop tests. One signed-package test was ignored without signed inputs. Formatting, build, Clippy, Debian packaging and inspection, isolated notice regeneration and diff checks passed. Vite warned about the 561.75 kB main bundle. English and Turkish browser checks with fixture agents included three columns, stacking at 360px, Ask, Stop all, full insertion, draft overflow, cleanup confirmation and hidden entry points. No dependency changes or publication. Review replaced free-text model and effort fields with selects when a saved list exists. A live Linux check through the host API ran gpt-6-luna and Claude Haiku twice, in Read and in Ask with approvals, then cleaned an untouched worktree and refused a changed one. At low effort gpt-6-luna often claimed a file was missing without looking (0 of 8 read it without developer instructions, 5 of 8 with the earlier text). One added sentence raised that to 10 of 10, with approval requests at 6 of 6. Native desktop interaction remains unverified.

## Phase 4.5 — Objectives, supervision and stopping

Before the fix, a fixture grandchild wrote 12 more heartbeats in the 350 ms after cancellation. Stop now ends the provider process group on Linux and the session job on Windows. Force stop is available during the interrupt wait and checks the session and profile. Tests retain partial output, drafts and paused follow-ups without replay. [Windows and Linux CI](https://github.com/erennays/braincode/actions/runs/52472089408) passed on f058dfe. A live run then showed that Claude Code starts each command in its own session, so a running command survived Stop. The host now also ends every process carrying a per-session environment marker on Linux. The tree fixture covers both cases. A tool that clears its environment and leaves the group can still escape.

Codex and Claude children default to Read. Ask requires a registered worktree separate from project roots and other active chats. The host rechecks on connect, prompt, resume and automatic advancement. Edit is unavailable. The parent shows each child's folder and review card. Tests cover concurrent decisions, stale answers, loss of worktree exclusivity, cancellation and child history. The three permission descriptions now reflect adapter behavior in the model picker and schedules.

Schema 25 stores an optional 2,000-character objective per top-level chat and separate message and queue snapshots. Active objectives accompany interactive prompts only. Pause and Clear apply to new requests. No automatic turns or completion decisions. Tests verify the schema 24 backup, restart, queue, schedule and exact provider input using fixtures.

Linux passed 38 web, 41 Rust, 57 integration and 3 desktop tests. One signed-package test lacked signed inputs. Formatting, build, Debian packaging and package inspection, Clippy, notice regeneration with an isolated Cargo cache and diff checks passed. The main bundle warning remains at 551.49 kB. English and Turkish browser checks included simultaneous child requests, decisions, objectives, supervision and force stop at 360px. A short live check through the host API on Linux used Codex (gpt-6-luna) and Claude Code (Haiku). Objectives, declining a command and Stop worked on both, and Claude also completed an allowed file write. In Ask, gpt-6-luna reported a read-only folder instead of requesting permission (0 of 4 requests), while gpt-6.3-astra asked. A short developer instruction at thread start raised gpt-6-luna to 8 of 8, including threads started in Read, and Read still blocked writes. It takes the place of `developer_instructions` in the personal Codex configuration [uncertain]. AGENTS.md files still apply. Native desktop interaction and installation remain unverified. No new dependencies, push or publication. Claude reviews before pushing and checking both CI platforms.

## Phase 4.4 — Context continuity and session boundaries

Schema 24 adds a persistent divider after the last saved message when closing an idle session or connecting a fresh one. Restart closes and immediately reconnects with the same profile and access. New session leaves the chat offline. Both retain drafts, queues and saved history. Restricted ACP crash recovery remains separate. No adapter here has verified native compaction. Codex estimates usage, ACP peers can report it directly and Claude has no window measurement. Short excerpts remain local.

Connect the receiving profile before review. Handoffs bind the workspace revision, source selection, source and destination sessions, chat IDs and receiving profile. From the parent, **Return from branch** accepts a direct, active same-project branch only. The host rechecks the relation in the send transaction. Normal handoffs and explicitly confirmed manual resumes keep the new request separate. Recognized context overflows pause interactive work with the original attachments and Plan intent. No automatic retry. A changed workspace can require a new review even for unrelated edits. Common credential patterns are filtered, but free text still requires human review.

New branches preserve session dividers through the fork point. A manual resume with a reviewed handoff requires the same ready session and the queued access level. A mismatch leaves the queue untouched and requires another review. Browser fixtures verified both the blocked and successful paths.

Linux verification passed 38 web, 41 Rust, 53 integration and 3 desktop tests with isolated fixtures, including the schema 23 backup and upgrade. One signed-package test was ignored without signed inputs. Formatting, build, workspace Clippy, license notice and diff checks passed. Vite warned about the 546.92 kB main bundle. English and Turkish Chrome runs at 360px covered cancellation, restart, a persistent divider, branch review, draft retention and one explicit send. Debian packaging and content inspection passed. Live adapter error codes, native compaction, Windows and native desktop interaction remain unverified. No new dependencies. Await owner approval before push.

## Phase 4.3 — Quota-aware profile suggestions and confirmed switching

Schema 22 stores a preferred fallback per project and source binding and tracks chat selection changes. Recommendations group eligible profiles by provider and configured launcher, exclude the current source, ignore expired windows and rank known capacity before unknown. Preference requires confirmation. Other providers require manual selection. Confirmation rechecks the binding, grant, executable, allowance and available host catalog. A switch leaves the target disconnected and never submits work. Unknown catalogs require connection and model review. A quota-rejected interactive request remains paused on the original profile. Schedules skip blocked occurrences. Item 279 covers reset indication and manual resume only.

Linux verification passed 37 web, 40 Rust, 49 integration and 3 desktop tests, including schema 21 backup and upgrade, stale reports, concurrent confirmations, queue protection and schedule skips. Build, formatting, workspace Clippy, diff checks, Debian packaging and package inspection passed. The main JS bundle is 543.21 kB. Chrome with fixture CLIs exercised English and Turkish at 360px and conflicting selections in two windows. One signed-package test lacked signed inputs. Notice files are unchanged. No new dependencies. Windows, native desktop interaction, live provider reports and independent logins remain unverified. Distinct executable paths can still use one login. No automatic replay, cross-host pooling, external aggregators or reset credits. No push or release. Phase 4.4 needs separate approval.

The Phase 4.3 follow-up reproduced a quota-paused Plan prompt resuming with `planning: false` as a normal turn. Schema 23 adds a `plan` flag (default `0`, checked `0`/`1`) to `followups` via the existing atomic backup migration, preserving legacy normal entries, profile/model bindings, drafts and attachments across restarts. `host/agent.rs` records `plan` on recovery entries, blocks automatic advancement of plan rows and revalidates current provider Plan support and read-only access on manual resume without running or removing unsupported entries. `web/Followups.tsx` and `web/Composer.tsx` show the Plan tag, allow resuming paused Plan entries while Plan mode is active and block unsupported providers before sending.

Linux retest passed 37 web, 41 Rust, 50 integration and 3 desktop tests (1 signed-package test ignored without signed inputs), including the quota-plan resume regression, restart persistence, unsupported-provider/non-read-only rejection and schema 22-to-23 backup upgrade. The build (543.35 kB main bundle), formatting, workspace Clippy with warnings denied, notice diff and whitespace checks passed. No new dependencies, no live providers, no packaging run, no manual browser/UI walkthrough, no Windows CI, no push or release. Phase 4.4 followed in a separate session.

## Phase 4.2 — Named profiles and project eligibility

The five slices cover profile management and schema 21, session binding, background work, bilingual selection and safe launcher overrides. Default presets can be disabled and scoped, never removed. A custom preset needs explicit projects or the all-projects grant including future projects. Removal keeps history and external logins. Renaming preserves identity. A new preset with a reused name gets a new ID. The host enforces grants by project ID and checks the selected profile and configuration before accepting work. Revocation pauses affected schedules and follow-up batches. Running work can finish. Switching requires confirmation and clears prepared transfers without sending or replaying prompts.

Upgrade uses the existing backup and transaction. Exact legacy provider strings map pending work and usage to defaults. Ambiguous chats stay unbound. Old recovery records without a verified binding cannot reconnect. Trust must be granted again. Model preferences, launcher revisions and folder trust are scoped locally. Host chat bindings persist on connect. The optional executable must be absolute and trusted. No arbitrary arguments, secret fields, profile directory manipulation, provider installation or automatic updates were added.

Codex verifies ChatGPT account type. Claude checks the sign-in method reported by the CLI. Antigravity and Copilot check their respective ACP permission settings. Generic ACP checks protocol and advertised capabilities. None proves independent account identity. The UI identifies shared launchers and unverified isolation. Numeric versions are shown only when reported during connection. Allowance reports group matching launchers. Separate paths can still share one login. External account switches and executable replacement at an unchanged path cannot be reliably detected. Independent account support needs separate authorization and adapter evidence.

Linux verification passed 37 web, 38 Rust, 46 integration and 3 desktop tests. One signed-package test was skipped without signed inputs. The web and host build, Debian packaging and package inspection, formatting, workspace Clippy and diff checks passed. The main JS bundle is 540.09 kB. Chrome with a temporary profile exercised profile creation, project selection and an ACP fixture connection in English and Turkish at 360px for Turkish. No new dependencies. Notice files are unchanged. Regeneration was omitted because it traverses external crate sources. Windows, native desktop interaction, signed release checks and real provider accounts remain unverified. No push or release. Phase 4.3 requires separate approval.

The Phase 4.2 follow-up reproduced a delayed cancel from profile A returning 200 while B was running. Cancel, disconnect and fresh now reject stale profile keys or launcher revisions with 409 before touching sessions, children or recovery records. Only unbound chats and original built-in bindings accept omitted keys. Composer and Subagents send the live session key. Disabling a profile blocks new work while preserving stop controls for existing work.

Linux retest passed 37 web, 38 Rust, 47 integration and 3 desktop tests using fixture providers. One signed-package test was skipped. The build (540.36 kB main bundle), formatting, workspace Clippy with warnings denied, notice diff, whitespace checks, Debian packaging and package inspection passed. The changed controls were tested through the host API. Manual UI verification and Windows CI remain pending. Keep Phase 4.3 separate.

## Phase 4.1 — Provider integration, readiness and capabilities

Completed the five approved Phase 4.1 slices across Codex, Claude Code, Antigravity, GitHub Copilot and generic ACP without adding dependencies or changing the database schema.

- **Transport, permissions and partial replies** — `host/transport.rs` now separates malformed JSON (`protocol`), oversized frames (`tooLarge`) and process exit (`disconnected`), checks Unix execute permissions (`+x`) during PATH/env discovery and reports `permissionDenied` on launch or discovery. Windows keeps its `.exe`-only restriction. Adapters write directly into the host's `Reply` buffer so partial text, tool steps and answer files survive immediate disconnect, cancel, timeout and protocol errors with a single final DB write and no ignored save failures.
- **Connection lifecycle and race isolation** — `host/agent.rs` rejects conflicting concurrent `connect` calls with `409 running`, cancels and detaches `connecting` sessions cleanly on `disconnect`/`cancel` so late finishes cannot disturb a replacement session, returns the disconnected provider ID, and checks optional `provider` on `prompt` (`409 stale` on mismatch). `web/Composer.tsx` guards mutations against overlapping background `status` polls and waits for offline state before switching.
- **Per-provider error classification and explicit model selection** — Codex classifies `codexErrorInfo` (`quota`, `codexLogin`, `networkError`, `modelUnavailable`), reads optional `inputModalities` for per-model image support, and keeps `modelUnavailable` on an empty model list. Claude and ACP allow CLI defaults when supported (`default` or empty list), never auto-select the first listed model when no default is declared (`400 modelRequired`), and classify auth/network/model/compatibility errors without leaking raw provider output or tokens. Copilot detects `#plan` support at `session/new`.
- **Cached readiness and verified capabilities contract** — `host/agent.rs` caches local CLI discovery for 15 seconds (avoiding repeated PATH scans on `status` polling) with explicit `rescan` refresh and no automatic provider process spawning. `Status` exposes `providers` (`install`, `auth` starting `unknown` until user-initiated connection, `error`, `capabilities`) and active `capabilities` separating provider/protocol support, verified read-only/plan guarantees and BrainCode-layer features. Switching from Plan mode to an unsupported provider automatically disables Plan while keeping `read` access and showing a notice; unverified read-only protection is surfaced explicitly.
- **Model menu and bilingual copy** — `web/ModelMenu.tsx` keeps connect/refresh available offline even with cached models, shows unverified/required sign-in status, highlights stale or required model selections with one-click reset, and explains empty live model lists. Added English and Turkish messages in `web/agentCopy.ts`.

Linux verification passed 36 web, 37 Rust, 43 integration (`scripts/smoke.mjs`) and 3 desktop tests (1 signed-package test skipped), `npm run build` (main bundle remains above 500 kB), `cargo fmt --all --check`, `cargo clippy --workspace --locked --all-targets -- -D warnings`, `git diff --check`, and unchanged `THIRD_PARTY.md` / `NOTICES.txt`. No push, CI run or release yet.

Unverified / known limits: Windows runtime and CI checks (pending push approval), live provider CLIs and accounts, manual browser/native desktop UI walkthrough, and grandchild process cleanup when a CLI spawns detached subprocesses.

Follow-up review reproduced two failures before the fix. The queue accepted an image on a text-only model, and the web client treated unknown plan support as available. Queue checks now use the running model in both the client and host. Plan selection requires explicit support for planning and verified read-only access. The updated tests passed in the full local suite above.

Next, verify Linux and Windows CI for the approved push, then proceed to Phase 4.2 (account and profile management). Keep item 125 (automatic completion) separate until searchable completion/reopening (122) and persisted review links (231) are designed.

## Phase 3 independent review and Phase 4 proposal

Reviewed b027e3c through 9488fbd. A fixture that exited immediately after receiving a question answer reproduced missing history. Codex, Claude and ACP now flush the answer and attachments to the host before waiting for more output. This records local submission, without guaranteeing provider delivery. Single and bulk chat archive and move actions reject an unsaved draft in the current client. Shelf transfers prevent a competing reload on remount. Added coverage for a missing bulk source followed by retry.

Linux passed 34 web, 35 Rust, 39 integration and 3 desktop tests, web and host build, Debian packaging and content inspection, formatting, Clippy and diff checks. Chrome exercised Turkish save and restore, a failed draft write blocking bulk archive and a successful retry. One signed-package test was skipped. The main bundle exceeds 500 kB. No dependency changes. Notice files were unchanged and regeneration was omitted because it scans external dependency sources. Live providers, other windows' unflushed edits and manual native UI interaction remain unverified.

The five approved Phase 3 commits through 0fd80be were pushed to main. [Windows and Linux CI](https://github.com/erennays/braincode/actions/runs/52246020166) passed on that revision, including package installation checks, desktop tests, Clippy and notice verification. No release was published.

Phase 4 is a proposal only. Start with five-connection readiness and negotiated capabilities, then project-scoped accounts, usage and quota fallback, reviewed context and recovery, plan and permission boundaries, skills and parallel work. Preserve opt-in Brain transfer, default supervision and zero automatic replay. Evaluate 125 separately after searchable completion and reopening (122), with review linkage (231) before review-based rules. Await implementation approval.

## Daily workflows (008–010, 143–144, 159–160)

The final review widened the project selector to all active projects on this host when requested. Bulk moves skip the destination, children, parents with children, fixed schedules and running chats. The host also checks the original folder before adopting another one. In a three-project browser exercise at 320px, one unavailable source failed, the other moved and the existing destination row stayed in place. Restoring the source allowed retry of only the failed row.

Final Linux checks passed 34 web, 35 Rust, 38 integration and 3 desktop tests, both builds, Debian package inspection, formatting, Clippy and diff checks. Chrome also exercised exception toggles, bulk archive, prompt recall, restored attachments, Codex questions and asynchronous ACP progress. All provider interactions used fixtures. The signed-package test was skipped. Windows, native UI interaction and live compatibility remain unverified. The web build warns about the main bundle exceeding 500 kB. No dependency changes or external notice scan. No push, publication or CI.

Next, review the next milestone with the owner. The automatic completion engine belongs to item 125.

## Question responses (159–160)

The owner chose text file contents and an explicit asynchronous path. Free responses accept eight UTF-8 files totaling 256 KiB per form. The host validates and sends the text, keeps file names with the corresponding activity and stores the files on the reply. Choices cannot include attachments. Ordinary Codex and Claude questions keep their existing semantics.

The optional BrainCode ACP extension requires an advertised capability, current session and matching prompt ID. A peer can continue streaming independent work until the answer directs the same turn. The peer must keep the prompt open. Cancellation and turn completion retire unanswered requests. No automatic new turn or crash reconnection for these peers. See the README for the contract.

Linux passed 34 web, 35 Rust, 38 integration and 3 desktop tests, formatting, Clippy, both builds and Debian inspection. Chrome exercised Turkish ACP and English Codex fixtures at 320px and desktop widths, including progress before answering, removing an attachment and reopening the sent file. The integration suite also covers Claude, invalid attachments, unsupported peers, stale IDs and cancellation. No live provider, dependency change, push or CI. Signed-package verification was skipped. Notice regeneration would inspect external sources and was omitted. Windows, native UI interaction and third-party ACP implementation support are unverified.

## Prompt history and saved drafts (143–144)

Up and Down browse sent requests in the loaded conversation. The host already sends all messages. The editor loads attachment contents on demand. SQLite 20 moves a versioned draft into a host-local collection of 100 entries and restores it once into an empty draft. Random identifiers stay within one store. Expired file contents are cleared on the next collection access, with filenames retained for the replacement prompt. Saved entries survive deleting the originating chat.

Linux passed 34 web, 35 Rust, 37 integration and 3 desktop tests, both builds, formatting, Clippy and Debian package inspection. Fixture tests cover stale versions, capacity, unknown identifiers, expiry and duplicate restore. Chrome exercised English recall, editing and saving and restoring attachments at desktop and 320px widths. Signed-package verification was skipped. No external notice scan, dependency changes, live providers, push or CI. Windows and native interaction are unverified.

## Conversation management (008–010)

Manage conversations extends the existing per-project label selector. Moves and archives reuse host checks and revision guards per item. Only failures stay selected for retry. SQLite 19 stores pins and automatic completion exceptions. The owner deferred the policy engine to 125. Folder availability, terminal and linked-task conflicts are checked by the host on submission. Older databases keep their schedule tables during migration.

Linux passed 34 web, 35 Rust, 37 integration and 3 desktop tests, formatting, Clippy, both builds and Debian package inspection. Chrome exercised Turkish labels, pinning and moves at 320px and an English simulated partial failure with a retry of only the failed row. Signed-package verification was skipped. Windows and native interaction are unverified. No dependency changes, live prompts, push or CI. Notice regeneration was omitted to stay within the checkout.

## Brain attachment protection

Periodic and final scans now keep regular photo and PDF files and numbered private receipt sidecars. This does not expand agent write permissions. The guard identifies attachments by extension and cannot determine who added them. Sealed folders still move as a unit.

The isolated integration test reproduced a missing receipt before the fix and verified unchanged contents during and after the run after the fix. Linux passed 33 web, 35 Rust, 37 integration and 3 desktop tests, the web and host build, formatting and Clippy. The signed-package check was skipped. No live vault was used. Packaging and Windows checks remain unverified for this fix.

## Brain folder protection

Reviewed items 34–41 (the conversation and protection rows of *Local notes and separation of code*) against revision 3aba11b. The previous guard swept only after a run, moved mixed folders together with their notes and could not forward entries.

- **Advance checks** — `host/guard.rs` also recognizes `pip`, `uv`, `git -C`, PowerShell writes and downloads and common archive tools. ACP edits include patch and move targets.
- **Relocation** — A sweep runs about every two seconds during a run, less often in a large folder, and once at the end. A periodic pass moves an entry only after seeing it twice, so the short-lived file behind an atomic note save is left alone. Notes, existing entries and files from the upstream branch stay. Hidden folders and `node_modules` move whole.
- **No replacement** — `host/relocate.rs` uses the operating system's no-replace rename. Between disks it copies, compares, publishes, records and only then removes the original. Periodic passes never copy.
- **Records** — SQLite version 18 adds the owning project, conversation and reply, an entry identity and the forwarded location. Restore checks all of them and refuses an occupied name. The identity omits the device number because it can change after a restart.
- **External code folder** — The owner chose selection in the Brain dialog, per project, with confirmation before moving held entries. Locations that overlap the Brain folder or private data are refused.
- **Codex** — The owner deferred the account hook in item 36. The read-only sandbox, approval checks and sweeps remain.
- **Repeated refusals** — Identical refusals in one reply appear once. Every move stays listed with its reply.

Linux passed 33 web, 35 Rust, 37 integration and 3 desktop tests, both builds, Debian content inspection, formatting and Clippy. The signed-package test was skipped. Clippy also passed for the Windows GNU target. Chrome exercised refusal, selection, forwarding, unlinking, an occupied name and restore in Turkish at desktop width and English at phone width with a fixture agent. No new packages. Notice regeneration was omitted because dependencies are unchanged.

Limits: earlier overwrites cannot be recovered. Command checks are heuristics. Entries created just before a host crash are treated as existing on the next run. Entries whose names are not valid Unicode are reported and stay. A filesystem without no-replace rename also leaves entries in place. The copy path between disks is covered by a unit test on one disk. Windows runtime and macOS are unverified for this revision. No live provider was used. Revision e2fff09 passed [Linux and Windows CI](https://github.com/erennays/braincode/actions/runs/52165720790).

## Update safeguards and crash recovery

Reviewed audit items 291, 293 and 294 against the specification and revision 90d86a5. The existing signed installer lacked an activity gate, migration snapshots did not restore a runtime and expired replies had no session recovery.

- **291** — Hosts sharing a data directory use a shared activity lock through connection, prompt, automatic queue advancement and scheduled claim through launch. The installer needs exclusive ownership and rechecks SQLite before staging. Dirty drafts block confirmation. Pending follow-ups stay paused and due occurrences during installation are marked missed. This covers one local desktop target. Multi-target host and provider upgrades remain outside this milestone.
- **293** — Stage a verified SQLite snapshot and fingerprinted copy of the previous executable. Keep the trial marker across restarts. Keep the exclusive activity lock until the window exists and the running owner and guest servers both return the bundled entry page over HTTP. Only then commit migration, database checks and the verified marker together. On failed validation or interrupted startup, retain the compatible database including post-snapshot edits and start the verified previous executable. The owner chose manual package reinstallation. Host information shows versions and snapshot name. A changed runtime, incompatible schema or failed integrity check blocks unsafe fallback. Keep the data directory private and preserve the whole folder for manual recovery.
- **294** — Retire orphaned runs under exclusive ownership and keep saved partial replies, attachments, drafts and queue entries. Only read-only generic ACP sessions advertising loadSession with an unchanged command and active folder qualify. Consume the recovery record once and attempt session/load at most three times. Never repeat a prompt or create a new session during recovery. A crash during recovery stops retries. Approval waits, stopped, queued and scheduled turns and other adapters use manual continuation. Unflushed edits and provider output not yet saved cannot be recovered.

The readiness correction for 9be8145 uses a shared ten-second deadline for both loopback requests. A startup error, invalid response or timeout takes the previous-runtime recovery path. Only static entry pages are available during the probe. Defer agent recovery and scheduling until successful activation. The regression tests exercise both real routes, early failure and bound sockets that never respond. They check that an unsuccessful probe preserves a newer draft and chooses the previous runtime. Existing Tokio features provide async I/O, synchronization and timeouts. No new packages or lockfile changes.

Linux passed 33 web, 34 Rust, 37 integration and 3 desktop tests, formatting, Clippy, both builds, Debian content inspection and diff checks. One signed-package test was skipped because no fresh signed release was prepared. The packaged executable launched a local fixture after a simulated interrupted trial. Chrome exercised busy and rollback notices in English and Turkish with a mock updater. No installed package, personal data or live provider was used. Package versions and notice files are unchanged. Notice regeneration was omitted because it traverses dependency sources outside the authorized checkout.

Next, test two actual signed versions on disposable Debian and Windows installations, including OS installer failure and fallback after a broken trial. Windows, live service behavior, a binary that cannot enter startup at all and failures after successful activation remain unverified. No push, CI run or publication.

## Signed desktop updates

The fourth slice adds confirmed installation in Settings for packaged x64 Debian and Windows NSIS builds. The native command checks the requested version and official asset URL. Tauri verifies the signature and signed version. Linux uses pkexec with dpkg, Windows uses the updater's NSIS installer. The web client keeps the manual link. Only the public key belongs in this repository.

Linux passed 33 web, 29 Rust, 33 integration and 3 desktop tests, plus the separate signed-package test. The latter accepted the local Debian package and rejected modified bytes and a mismatched version. English and Turkish browser checks used a simulated desktop bridge for confirmation, cancellation, failure and retry. See the README for release preparation and [CI](https://github.com/erennays/braincode/actions/workflows/ci.yml) for platform checks.

At that revision there was no published release, live replacement, automatic rollback or active-task detection. Verify an upgrade between two builds on disposable Linux and Windows machines before rollout. Resolve Claude Code distribution terms and obtain publication approval first.

## New version notice

Settings offers a manual GitHub check and an optional check on startup, off by default. The owner page can query the public latest release endpoint. Stable tags use X.Y.Z with an optional v prefix. Only a higher version shows a dismissible banner. Desktop allows the fixed official downloads page. No dependency changes, publishing or installation.

Linux passed 33 web, 29 Rust, 33 integration and 1 desktop tests, builds, package inspection, formatting, Clippy and notices. English and Turkish browser checks covered the live no-release response and simulated newer releases, dismissal, opt-in and opt-out. There is no live release to download. See [CI](https://github.com/erennays/braincode/actions/workflows/ci.yml) for both platforms.

## Safe database upgrades

The second installer milestone uses the existing rusqlite backup feature under a writer lock. Before migrating a nonempty store, BrainCode verifies the snapshot and keeps it in the private data directory. The schema remains at 17. Backup failures stop migration, SQL failures roll back and newer stores are rejected. The scheduler can initiate an upgrade on headless startup but does not keep retrying it.

Linux passed 32 web, 29 Rust, 33 integration and 1 desktop tests, builds, package inspection, formatting, Clippy and notices. The host test covers concurrent opens, a WAL snapshot, a blocked backup and a newer schema. English and Turkish browser checks exercised all three errors and recovery with Refresh. See [CI](https://github.com/erennays/braincode/actions/workflows/ci.yml) for Linux and Windows results.

Limits: no automatic restore, backup pruning or application rollback.

## Installers

The owner approved four slices: installers, safe upgrades, a new version notice and in-app updates. The first slice builds a `.deb` package for Linux and an NSIS setup program for Windows with `npm run package`. Both use the existing Tauri CLI. The owner approved NSIS, which the CLI downloads on Windows.

`scripts/package-check.mjs` checks versions, package fields and files. With `--install`, CI installs the package, starts the application, reads the version from its host, removes it and confirms that data remains.

Decisions: nothing is published, and CI does not upload installers because this repository is public. The Linux package is named `brain-code` so it cannot replace the owner's earlier `braincode` package. Do not publish to that application's old package feed. The Windows setup installs per user and is unsigned.

Linux verification passed 32 web, 29 Rust, 32 integration and 1 desktop tests, the package content check, formatting, Clippy and notices. Check [CI](https://github.com/erennays/braincode/actions/workflows/ci.yml) for the install, start and removal checks on Linux and Windows.

Limits: the window itself is not inspected by the package check. Packages cover x64. An upgrade over an older installed version is untested. macOS has no installer.

## Scheduled messages

Users can schedule one message once or on weekdays from **Automation** in the sidebar, in a new conversation per run or in one fixed conversation. Create, edit, pause, resume, run now, delete and recent results work. No new dependencies.

`host/schedule.rs` checks for due entries every two seconds. SQLite computes local times. The next time is moved forward and the run recorded in one transaction before sending, and `start` links the run to its message in the same transaction, so a crash or a second host does not repeat a prompt. `Pool::launch` sends through the normal `Prompt` action, which keeps the Brain guard, permission and folder checks. SQLite version 17 stores schedules and the last 20 runs of each.

The owner decided that missed messages are only marked, never sent later. This also covers one-time entries, which differs from the specification. Scheduled approvals mark the conversation in the sidebar.

Linux verification passed 32 web, 29 Rust, 32 integration and 1 desktop tests, both builds, formatting, Clippy and notices. Browser checks with a fixture agent covered Turkish and English, a phone-sized window, an approval, a fixed conversation, a past date and deletion. No live provider was used. Check [CI](https://github.com/erennays/braincode/actions/workflows/ci.yml) for the current commit on Linux and Windows.

Limits: BrainCode must be running. There is no background service or desktop notification. Conversations created by a run appear after a refresh or window focus, or when they need an answer. Attachments, effort, webhooks and multi-step jobs are outside this slice.

## Shared Brain memory

The first slice connects one existing memory folder per host through its own `beyin.py` program. It is off by default. Search, project notes, conflict-checked saves, loading the committed copy and reviewed one-time handoff work from the **Brain** dialog. The interface name is **BrainCode Brain** in English and **BrainCode İkinci Beyin** in Turkish. Do not show the upstream project's name in the application. Search and storage stay in the connected program so its updates apply without a BrainCode release. No new dependencies.

Conversations can run inside the connected folder. `host/guard.rs` holds the single policy. Claude, Codex and ACP adapters apply it to every approval request, and a snapshot before each run lets the host move new files that are not notes to `moved/<reply>` in the data directory. SQLite version 16 records the moves for **Put back**. Codex uses a read-only sandbox there, so its account configuration needs no hook. A folder that contains the vault is refused. The command check is a heuristic. Changes to existing files cannot be recovered.

The policy is covered by fixtures for Claude, Codex, Antigravity and Copilot. See the README for the user-visible limits.

Shared groups have a sidebar shortcut and badge. Move one idle conversation at a time, keeping its folder or adopting the destination. Fixed schedules and parent/child links block moves. Setup needs an empty folder and a trusted extracted installer. Updates require confirmation. A live Codex test in a disposable vault wrote a Markdown note, blocked a Python file and refused Git initialization in the read-only sandbox. Browser checks covered shared-folder moves in English and Turkish, installation in an empty folder and a confirmed upgrade from 3.40.0 to 3.40.1. Local verification passed 32 web, 29 Rust, 32 integration and 1 desktop tests. Keep private content out of the public repository.

## GitHub integration

The owner can open **Git → GitHub** to browse up to 30 open PRs, inspect details and CI, refresh or choose **New PR**. Creation uses the current branch on the same GitHub.com origin. The host checks the published tip against local HEAD before editing and again on confirmation. The target defaults to the GitHub default branch and is editable. Title is required, description optional and draft enabled initially. Review and explicit confirmation precede the single create request. No automatic push or retry. The resulting link opens in the browser.

Linux verification passed 31 web, 23 Rust, 30 integration and 1 desktop tests, both builds, formatting, Clippy and notices. English and Turkish browser checks with a fixture CLI covered cancel, edit, changed remote tip, refresh, draft and ready submissions and the resulting link. No live PR was created. The successful CLI fixture integration test uses a POSIX executable and skips Windows. See [CI](https://github.com/erennays/braincode/actions/workflows/ci.yml) for platform results.

The existing signed-in GitHub CLI needs write access for creation. GitHub accepts a branch name, so a concurrent push after the final check can change the proposed commits. Check open PRs after an uncertain result. Forks across repositories, Enterprise hosts, automatic watching and comments are outside this slice. No new dependencies.

## Parallel subagents

Users can create local, one-level child conversations from the parent menu. Each has a separate session, an explicit task and a project folder or worktree. The host restricts child sessions to read-only Codex and Claude. The parent shows progress, supported questions and a 400-character result excerpt for manual insertion into its draft. Users can open, message and stop children. Cancelling a parent run cancels active children. SQLite version 14 preserves relationships across restarts. No new dependencies.

This slice covers user-directed tasks. Automatic model delegation, remote hosts, native provider child inspection, automatic result delivery and write-enabled children remain out of scope. Claude's restricted tool list does not include AskUserQuestion. Live providers were not exercised.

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
- Planning is enabled for Codex, Claude and restricted Copilot sessions. General ACP and Antigravity lack verified write restrictions. Structured questions cover Codex, supported Claude sessions and opt-in ACP peers. Only free responses accept text attachments. Secret entry is unavailable.
- Project skill discovery is read-only. It does not install packages or manage shared profile links. Agent commands appear when supported sessions advertise them.
- The local suite uses fixtures. Live provider behavior requires separate verification. Parallel subagents passed 31 web, 22 Rust, 29 integration and 1 desktop tests locally on Linux. Both builds, formatting, Clippy and notice checks passed. In a running browser, English and Turkish flows created a child, answered its fixture question from the parent and inserted its result into the draft. Check [CI](https://github.com/erennays/braincode/actions/workflows/ci.yml) for the current commit on Linux and Windows.

## Conversation order

Use one fresh conversation per major feature. After GitHub integration, the agreed order was shared Brain memory and automation, both done, then installers and updates. Revisit the scope at each handoff. Keep personal memory and private project notes outside this public repository.
