# BrainCode

An independent desktop and web workspace for coding agents.

## Try the local host

The desktop app and the standalone host share a local workspace. The host listens on IPv4 loopback only. Saved messages stay on this computer. Connecting a trusted agent is optional. The host does not send diagnostic reports.

Use Node.js 26 with npm and a current stable Rust toolchain. In a fresh checkout run the following commands.

```sh
npm ci --ignore-scripts
npm run build
npm test
npm start
```

Open http://127.0.0.1:4317 in your browser. Set `BRAINCODE_PORT` to another port if needed. Use `0` to request a free port and open the address printed at startup. Stop the host with Ctrl+C.

The build compiles the web assets first and embeds them into the Rust executable. Run `npm run build` after editing the web client. Run `node scripts/notices.mjs` after dependency changes and review [third-party licenses](THIRD_PARTY.md) before building.

## Projects and conversations

Choose **Open folder** to register an existing folder or **New project** to create one. When you choose an existing folder, you can edit the suggested project name. **Default folder** changes where new projects are created. You can enter an absolute path or a home-relative path such as `~/Projects`. Reusing a folder requires an explicit sharing choice. Each project keeps its own conversations.

Choose **Add project → Git URL** for HTTPS or SSH, or **GitHub repository** for owner/name. During first-run setup choose **Clone a repository**. Signed-in GitHub CLI users can also pick from up to 1,000 repositories. Review the parent folder and name. Only clone trusted repositories. You can close the dialog while Git runs, cancel, or retry a failed download. The completed project opens automatically.

Select a project and choose **New conversation**. Write your first message, choose the folder and permissions below the composer and select **Send**. Before submission, the browser keeps a separate draft for each project, including prepared attachments. Leaving the screen creates no conversation or worktree. The first submission creates both the conversation and any requested worktree. The first nonempty line or attachment name becomes the title. Use **More actions → Rename** to change it.

If the connection fails or the page reloads while connecting, reopen the conversation and review its draft before trying again. BrainCode does not automatically replay a request on reload. Choose **More actions → Save as a local note** to keep text on this computer without sending it to a provider.

The sidebar shows work in progress, approvals, questions and unread results. Opening a conversation clears a finished or failed result when the reply appears. An approval or question stays until resolved. Stopped work returns to the relative time.

Choose **Without a project** on the welcome screen, in the command palette or in the project selector of a new conversation. Sending the first message creates a separate folder under the data directory. You can use agents, attachments, files, @ mentions and the terminal there. Git, pull requests, worktrees and project commands require a project. **Move conversation** switches to the destination folder and leaves files behind. Deleting the conversation removes only an empty folder. The confirmation shows where any files will remain.

By default, closing the desktop window keeps BrainCode in the system tray. Agents and automations continue. Choose **Open** from the BrainCode icon or launch the app again to restore the window. Choose **Quit completely** to exit. BrainCode asks before stopping active conversations. Turn off **Settings → General → Keep running in the tray when the window is closed** to exit on close. If the tray is unavailable, closing exits. On Linux the app checks for a StatusNotifierWatcher through `gdbus` when closing.

Reopen the app to continue. The desktop and browser share saved data under the same operating system account. To review changes from another window, return to the window or select **Refresh**. If a folder becomes unavailable, restore it or edit the project location.

Drag the sidebar edge to resize it. Drag farther left to hide it. Use the sidebar button or Ctrl+B to reopen it at its previous width.

Every project in the sidebar lists its latest conversations. Use the arrow beside a project to fold it, **Show more** to see the rest, and the pen icon to start a conversation there. Select **Projects** to see everything on one page. Enter sends a message and Shift+Enter adds a line. On macOS, use Command in place of Ctrl.

Use **Settings → Sidebar** to sort conversations by their latest message or agent activity. Creation order is the default. You can hide empty projects, show or hide an individual empty project, and restore it from **Hidden projects**. An active conversation always brings its project back to the sidebar. These preferences are local. The Projects page still lists every unarchived project.

Open **Manage conversations** on the project page or **More actions → Manage conversations** to preselect the current conversation. Enable **All projects** to include conversations from other projects on this host. Select one or more rows, choose an action and review the eligible count before applying it. Pins appear first. Restore archived conversations from **Archived**. Moves skip running conversations, entries already at the destination, linked agents and conversations with fixed schedules. Choose whether to keep each working folder or use the destination. Each change is independent. If any fail, review the reasons and retry the remaining selection. Conversations excluded from automatic completion stay on the list even when it is on.

Use the same dialog to add and remove labels. New labels are lowercase, use hyphens between words and are limited to 24 characters. Use the plus or remove button on an existing label to change it for the selected conversations. The label filter narrows the project list and its sidebar conversations. Choose **All labels** to clear it. Labels stay in local browser or desktop storage.

Use the pin icon beside a message to save its position on this device. The pinned message list above the conversation jumps to the original text. Its arrows cycle through pins in conversation order. Unpin the last message to hide the list.

Agent replies format Markdown, tables, lists and fenced code blocks with lazy-loaded syntax highlighting for labeled languages, in both the main workspace and the paired reader. Raw HTML and remote images are never rendered as active content. Use **Copy table** for tab-separated spreadsheet data. Formula-like cells are prefixed with an apostrophe. Each code block has a **Copy code** button, and completed replies offer **Copy Markdown** and **Show source**. Blocks over 32,768 UTF-16 units skip highlighting. Reply segments over 131,072 units use plain text. When clipboard access is blocked, a selection dialog opens so you can copy manually. GitHub.com HTTPS links open directly. Other HTTPS links show the complete address and ASCII host for confirmation or copying. The desktop shell blocks local and private addresses.

Open the **More actions** menu in a project or conversation to rename or archive it. The same menu opens when you right-click a conversation in the sidebar or select the title above a conversation. **Settings → Archive** lets you restore projects and conversations. Removing a project permanently removes its conversations from the database and leaves the working folder untouched.

The database is an unencrypted local SQLite file. Set `BRAINCODE_DATA_DIR` to a private directory to override the default location before starting either client. The default directory is `com.erennays.braincode` under the user's local data directory on Linux, LocalAppData on Windows or Application Support on macOS. Keep the host on a trusted machine. Other local applications can access the owner interface. Do not forward the listener or expose it to a network.

### Database upgrades

Before changing an existing database schema, BrainCode saves a verified SQLite snapshot in the data directory under `backups/workspace-v<schema>-<id>.sqlite3`. First use and normal restarts do not make copies. These files contain private history, are unencrypted and are kept until you remove them. They do not include project files. Allow space for a full copy.

If the backup fails, the upgrade stops. Check disk space and folder permissions, then select **Refresh**. If the upgrade itself fails, SQLite rolls back the changes and the snapshot stays available. If a newer app wrote the database, use that version or a newer one.

To inspect a backup, open a copy in a read-only SQLite viewer. Keep the original data directory intact. BrainCode does not restore backups automatically. Starting BrainCode on a restored workspace may run saved schedules.

## Work in a separate Git folder

Open a trusted Git repository with at least one commit. In **New conversation**, **Working folder** defaults to **Project folder**. You can share the files in an existing worktree or choose **New Git worktree**. Select a local base branch, enter an unused branch name and review the destination. For example, branch `feature/search` in a project folder named `shop` goes into the sibling folder `shop-worktrees/feature/search`. The destination must not exist.

The new branch starts at the selected local commit. BrainCode does not fetch or copy uncommitted changes. The agent, terminal, files, editor, project skills and Git panel use the conversation's folder. The worktree shares Git history and configuration with the original repository. Only use trusted repositories because Git can run filters and checkout hooks.

Reopen the conversation to return to the same folder. If it has moved, restore the worktree at its recorded path. Removing the conversation leaves its branch and files in place. Close any open worktree terminals before archiving or removing the conversation. Manage ordinary worktree cleanup separately with Git. Comparison runs have a separate cleanup command.

## Run parallel subagents

Open a conversation and choose **More actions → New subagent**. Name the task and check the working folder. The default is the project folder even when the parent uses a worktree. Select an existing or new worktree to use a different checkout. Pick Codex or Claude, choose a model and send instructions in the child conversation. No parent messages are copied. Subagents start with **Read-only**. **Ask first** requires a registered Git worktree separate from project roots and other active chats. The host checks it again for each prompt and queue continuation. **Allow edits** is unavailable. Local tools such as the terminal remain under your control.

Choose **Parent** to return while the task runs. Repeat to start another task. In **Subagents**, review the task name, folder and requested operation before allowing or declining it. Decisions appear in the child history. You can also answer supported questions, stop individual tasks or open a task for its full history and follow-ups. Stopping a running parent also stops its active children. **Stop all subagents** leaves the parent running.

The card keeps active tasks visible. Expand Previous agents for older tasks or open the Subagents panel to see results and reply times. The quote icon copies up to the first 400 characters of a completed reply to the draft. Choose **Add excerpt to draft** to review the text before sending it to the parent agent. Each task keeps its own conversation and provider session. Children cannot create further children. Finish or stop running tasks before archiving or deleting the parent. Restore an archived parent to resume its tasks. Deleting the parent leaves the children as independent conversations.

## Compare models on one prompt

In a top-level conversation for a trusted Git project, write a text draft without attachments and choose **+ → Compare**. Choose a local base branch and two or three Codex or Claude profiles and models. You can reuse a profile with another model. Pick a model from the last list saved on this device. If no list is saved yet, enter a model ID. Leave effort empty to use the model default. Opening this dialog does not connect an agent.

All runs use **Read-only** unless you select **Ask first** for the group. Check the run count before choosing **Start**. Each run uses its own allowance, and profiles may share a subscription. Each child gets the same prompt and a separate worktree at the same commit. Uncommitted files, parent history and the parent objective stay behind. This feature is unavailable inside the connected Brain folder.

Review approvals and questions in **Subagents**. **Stop all** within a group targets just that comparison. Open **Compare results** to read the full replies and see reported token usage. For Ask runs, the changed file count includes current differences from the base and non-ignored untracked files. **Add to draft** copies the model name and reply for review without sending it. A failed connection or missing model leaves the prompt in the child draft. After a host restart, open any paused child and review its profile, model and permissions before sending manually.

Choose **Clean up** in the results and confirm the folder to remove that worktree and its branch. History stays available. Finish running work and close the integrated terminal first. Changed branches, extra commits, modified files, untracked or ignored files and shared folders block cleanup. Git may keep a branch it cannot safely delete. If Git fails during creation or cleanup, inspect the repository before retrying. No automatic cleanup or merge runs.

## Revisit an earlier message

Hover over a message or focus its controls with the keyboard. On touch screens the actions stay visible.

- **Prepare to resend** loads a sent request and its attachments into the composer. Review them before sending. The history stays intact.
- **Edit message** shows how many later messages will be removed. Confirm to move the original request and attachments into the draft, permanently remove the later messages and their restore points, and disconnect the agent. Project files and external actions remain unchanged. Clear any draft and pending follow-ups first.
- **Branch here** copies the conversation through the selected message into a named conversation in the same working folder, including a selected worktree. Attachments and session dividers through the selected message are copied. The new conversation starts with an empty queue and no active agent session. Past usage and file restore points stay with the original conversation. Use **Review handoff** to choose what context to send.

## Choose commands and project skills

Type `/` at the start of an empty message and filter by name or description. Use Up and Down to navigate, Enter or Tab to select, and Escape to keep the text. Local actions open the model picker (`/model`), enable planning where supported (`/plan`), or leave planning with read-only access (`/chat`).

Connected Claude and ACP sessions can advertise commands. Choosing one inserts its invocation. Choosing a skill inserts a request to use its project-relative or shared descriptor. Review the draft before sending. The menu does not execute scripts, install skills or change agent profiles. The agent needs access to read the selected file.

Open **Settings → Skills** to refresh the inventory and search by name or description when at least five skills are available. BrainCode looks for `<name>/SKILL.md` in these folders in the current project:

- `.agents/skills` for shared project instructions
- `.claude/skills` for Claude
- `.github/skills` for Copilot
- `.agent/skills` for Antigravity

Use a simple folder name and a single-line `description` in the opening front matter. The catalog skips symbolic links and descriptors marked `user-invocable: false`. It inspects up to 256 entries per folder and reads up to 16 KiB per descriptor. To add a shared skill, choose a folder or select **Take from this computer**. Only opening that list scans Claude, Codex and ~/.agents skill directories, respecting CLAUDE_CONFIG_DIR and CODEX_HOME. Check the resolved source before copying a linked package. BrainCode copies into the data directory under `skills`, rejects nested links and limits each package to 512 entries, 24 levels and 16 MiB. Confirm replacement or removal of the shared copy. Agent profiles and originals stay untouched.

A matching project skill takes priority over a shared copy for that agent. On the first ordinary message of a new session the agent receives up to 8 KiB of enabled skill names, descriptions and absolute paths. Slash commands stay intact. A notice shows how many entries did not fit. Codex discovers project skills itself. Claude receives the collection as an additional directory. ACP peers can request individual file reads there, but their own sandbox may still restrict them.

Set **Everywhere** to **Off** to hide a skill across projects on this host. Choose **On** or **Off** under **In this project** to override that setting for the project and all its worktrees. **Default** follows **Everywhere**, which starts on. **Reset this project** clears all project overrides, including names missing from the current checkout. Entries with the same folder name share one setting across agent directories.

The slash menu updates immediately. Existing sessions keep their settings until the next connection. When any name is off, BrainCode asks Codex for the skills in the session folder and disables matching non-system paths for that session, including same-named personal skills. A failed lookup stops the connection. Claude starts without its own skills. Copilot and Antigravity may still discover the skill. Any agent can still read the files. BrainCode saves these choices in its database and leaves skill files and personal Codex settings untouched.

## Connect MCP servers

Open a project and choose **Settings → MCP**. Add a trusted local executable and one argument per line, or an HTTP endpoint. **Take from this computer** reads user servers from Claude’s `.claude.json` and Codex’s `config.toml` on demand. Check the launch settings before saving. The importer handles common string, array and table forms and skips unsupported entries. Source files stay unchanged.

Keep commands, arguments and URLs public. Put credentials in environment variables or HTTP headers. Use `${NAME}` or `Bearer ${NAME}` to read a host variable at session start. Literal values are hidden in the editor and require confirmation to store in the **unencrypted** local database and its backups. Changing a destination requires re-entering its hidden values. Use HTTPS for remote credentials. Browser sign-in is unsupported.

New servers start off. Use **Everywhere**, **In this project** or **Default**, then reconnect. Local commands run with your account permissions. BrainCode supplies no servers to read-only or Second Brain sessions. In Ask first and Allow edits, review the server, tool and arguments for every call. The per-session limit is 32 servers.

Claude receives local and HTTP settings through a private temporary file. When servers are enabled, restricted mode, empty setting sources and explicit memory restrictions replace safe mode. BrainCode checks the reported server list and ends the connection if isolation cannot be verified. Codex, ACP and Copilot receive local tools through a host relay that asks before forwarding each call. HTTP on those agents and Antigravity MCP are unsupported because this adapter cannot enforce approval there. Servers in Claude’s and Codex’s own settings stay off in BrainCode sessions until you import and enable them. Copilot and Antigravity may still start servers from their own settings.

## Answer an agent question

A question mark on a conversation or project means an agent needs input. Open the conversation, select an option or write your own response for each question, then choose **Send answers**. Checkboxes allow multiple selections. Entering text replaces the selection for that question. Switching conversations keeps unsent answers in this window until you reload. Stop the turn to cancel a pending request.

BrainCode handles structured Codex input requests and Claude's AskUserQuestion tool in **Ask first** and **Allow edits** sessions. Ordinary chat text stays in the conversation. Answering does not grant command or file permissions. Answers go to the active provider and appear in local activity history, subject to the usual activity size limits. Never enter credentials. Secret fields are unsupported.

For a free response, choose **Attach text files**. The form accepts up to eight UTF-8 files totaling 256 KiB. Wait for reading to finish. The provider receives the file names and contents as text. You can reopen the files on the reply. Remove attachments before switching back to a choice.

When **Work continues while you answer** appears, the agent can make progress on other parts of the same request. Send the answer before stopping the turn. A cancelled or closed request cannot receive a late answer. This requires an ACP agent supporting the BrainCode extension. Ordinary Codex and Claude questions keep their usual behavior.

## Plan before implementation

Select **+ → Plan** in the composer to request a read-only proposal. Codex must confirm its sandbox policy and Claude must confirm its restricted permission mode with read and search tools. Copilot must confirm native plan mode and manual permissions before each planning request. Generic ACP and Antigravity cannot confirm the required restrictions here. Use only trusted local executables.

Planning stays enabled in this conversation until you turn it off or prepare implementation. Turning it off leaves permissions at **Read-only**. Follow-ups cannot be queued during a planning turn. Completed proposals carry a number in the history. Open **+ → Review plan** to select one, then choose **Revise** or **Prepare implementation · Ask first**. Both prepend an editable quote to your draft and preserve attachments. Review the draft before sending. A permission change can require a fresh agent session.

## Manage agent context

The composer shows context use when available. Hover over the indicator for the request count and remaining capacity. ACP agents can report window usage directly. For Codex, the last model request and the reported context window give an estimate (≈). Missing or inconsistent measurements show as unavailable. Billing totals and subscription limits are separate.

Choose **More actions → New session** to close an idle connection without sending a message. Choose **More actions → Restart agent** to reconnect immediately with the same profile and permissions. Neither action sends work. A divider in saved history marks the session change. Saved history, pending follow-ups and the draft stay in the conversation. After connecting, use **Review handoff** to prepare context for the next request. **Short excerpt** selects the original task and up to two recent entries locally. Review and edit it before choosing **Include once**. It does not run a model or compress the provider session.

## Hand off a conversation

In the same conversation, select and connect the next profile, then choose **More actions → Review handoff**. Edit the first request and recent exchanges, remove sensitive details and add decisions, checks and remaining work. Choose **Include once**, type the new request and send. Switching agents clears the selection. Nothing is sent by opening the review.

The transfer is limited to 12,000 UTF-16 units. It excludes local-only notes, previous attachments, tool records and unfinished replies. Visible messages can still contain sensitive information. The preview masks common credential patterns. Check the text yourself before including it. The transfer is kept out of saved requests and automatic queue processing. If you manually resume with a handoff attached, confirm that you want to include it with the next queued request. Changes to history, profiles or sessions can require a new review. A new provider receives no personal notebook or native session state.

When a provider reports a recognized context overflow, the failed interactive request stays paused with its original text, attachments and Plan setting. Connect a new session, review a shorter excerpt if needed and choose **Resume queue**. No request is retried automatically. Context measurements are advisory. A request can still exceed the new window.

To bring work back from a branch, open its original conversation and connect the receiving agent. Choose **More actions → Return from branch**, select a direct branch in the same project, review the text and choose **Include once**. Your existing draft stays intact. Cancel to leave both conversations unchanged. This does not restore files. If resuming a queued request requires a different session or permissions, remove the handoff, connect with the queued permissions and review it again before resuming.

## Use Brain memory

BrainCode can work with a local Markdown memory folder that provides its own `beyin.py` program. The feature is off until you choose **Second Brain** in the side panel or **Settings → Second Brain**, enter the folder and select **Trust and connect**. This runs `beyin.py` with your account permissions, so connect only a folder you trust. Python 3 must be available on the host. For a new setup, create an empty folder and enter its path. Download the [official release](https://github.com/avenoxai/avenoxbeyin/releases/latest), verify its ZIP against the published SHA-256 and extract it. Choose **Set up a new Brain**, enter the extracted folder containing `scripts/install_v3.py` and confirm **Install and connect**. This runs the installer as you and can create local hooks and skills. BrainCode does not bundle the engine.

Search the memory, open the project note or enter a note path. Project notes are matched by name in `300-Projects`, `Projects` or `Projeler`. Only Markdown notes are available. Hidden folders and agent instruction files are excluded. **Save note** changes the local file and refuses to overwrite a note that changed elsewhere. **Load Git version** brings the last committed copy into the editor for review before saving.

Agents working elsewhere do not receive the memory automatically. **Review for handoff** opens an editable copy with the usual handoff limit, and **Include once** adds it to the next request only.

### Conversation groups

Open the folder beside Search to find, pin or edit a project, add one or filter the sidebar. The badge replaces the folder while filtered. Select **All projects** to clear the filter. Switching to another project also clears it. **Add project** offers a new Git repository, a local folder, a shared conversation group, a Git URL or a GitHub owner/repo. Choose **New conversation group** there or use + beside Projects. Name the group, choose a folder and optionally pick a color. Folder sharing starts on. Turn it off for a location no project uses. A folder icon marks shared groups. In a conversation choose **More actions → Move conversation**. For different locations you can keep the current folder or work in the destination folder. Files stay where they are. Close project terminals first. Changing folders requires clearing drafts and queued prompts. Conversations with subagents or fixed schedules cannot move.

### Conversations inside the Brain folder

Open the Brain folder or one of its subfolders as a project to keep conversations among your notes. Select the sharing choice to use the same folder for several projects. Agents can read everything there and may write `.md`, `.canvas` and `.base` files. With **Allow edits**, notes are saved without asking. Deleting or moving notes, shell commands and changes to support files such as `.claude` or `beyin.py` still need your answer.

BrainCode refuses other files, package installs, downloads, builds, `git clone` and `git init` in the folder, and tells the agent to use a project folder. It names the project's external code folder, or **Default folder** if none is chosen. During and after a run, BrainCode moves new disallowed entries to its data directory. Notes, numbered private receipt files (`receipts/<name>.md.private-<number>.json`), PDFs and photos (PNG, JPEG, WebP, GIF, AVIF, HEIC, HEIF, BMP and TIFF) stay in place. These exceptions use filenames, regardless of who added the file. They apply to regular files outside folders moved as a unit, such as new hidden directories and node_modules. Agent write permissions stay unchanged.

To keep that code, open **Brain → External code folder**, enter an absolute path outside the Brain folder and confirm. BrainCode creates the last folder if needed, remembers it for this project and moves the waiting entries there. An occupied name gets a number. Your conversation stays in the Brain folder. **Unlink** forgets the folder and leaves its files in place.

The reply lists what moved. **Review moved items** below it, or **Brain → Moved out of Brain**, returns an entry with **Put back**, even after it moved to the external folder. BrainCode refuses if something else now has the original name. Wait for running agents to finish first. Files that already exist in the upstream Git branch stay in place, so a pull is not undone.

Command checks recognize common tools and are not a sandbox. A command you approve can still change an existing file, and BrainCode cannot recover that earlier version. Files you add to the folder while an agent is running can be moved as well. If BrainCode itself stops during a run, files that were not yet moved stay in the Brain folder. Agents cannot start in a folder that contains the Brain folder, such as your home folder.

Use **Check for updates** and confirm **Update** to run the connected folder's updater. Save your edits and stop active agents first. **Disconnect** leaves every note in place.

## Review and restore one file

In an unshared Git project, select **Review file changes** under an agent reply. Choose a file, inspect the changed region or expand the full versions. Choose **Restore this file** and confirm the path. This restores the working copy as it was before that turn, including uncommitted text. Missing files can be recreated in an existing directory. New files are preview-only. The Git index, commits, external actions and conversation history are unchanged.

Each turn compares bounded snapshots of tracked and non-ignored untracked UTF-8 files. The local database retains changed text alongside the conversation. Changes from editors and terminals during the turn are indistinguishable from agent edits. Review carefully and avoid concurrent writes during restoration. The host checks the folder, branch, commit and current file content again before restoring. Overlapping turns in one project disable recovery for those turns.

Capture skips symbolic links, binary files, files over 256 KiB, and names such as .env*, .ssh, *.pem and *.key. Other text files may contain sensitive data. Each scan is limited to 10,000 entries, 16 MiB of retained contents and two seconds of file scanning. A partial or unavailable snapshot is marked under the reply. Capture does not create commits. Recovery covers file contents, not permissions or other metadata.

## Drafts and follow-ups

For existing conversations, BrainCode saves unsent text and prepared attachments in the host's local database. Wait for **Saving draft…** to disappear before closing the app. If another window saved a newer draft, copy any text you want to keep before reloading that draft. Drafts and queued messages belong to one conversation and its working folder. Clear them before changing the project folder. Deleting a conversation removes both.

Press Up in an empty message box to recall a sent request and its attachments. Continue with Up and Down until you find the request, then edit it. Down after the newest request returns to an empty box. Local notes are excluded.

Open **+ → Saved drafts** and choose **Save for later** after the draft finishes saving. The host holds up to 100 entries across projects, separately from the original conversations. Restore one into an empty message box to move it out of the list. Attachments expire 24 hours after saving. Confirm to restore only the text and select replacement files. Nothing is sent automatically.

With Codex and Claude a message you send during a turn joins the running work. It appears inside the reply. **Ctrl+Enter** queues it instead, and **Settings → Conversation** swaps the two. A message stays in the queue if the agent finishes first or does not accept it. Commands, attachments, very long messages and other agents always use the queue. **Send now** on a waiting message sends it to the running turn.

Choose **Shorten the name** in the conversation menu to let its agent write a short name. **Settings > Conversation > Shorten conversation names** does this after the first answer. In Changes, **Suggest a message** drafts a commit message from the staged changes, or from all changes if none are staged. Both send text to the agent of the conversation and use a little allowance. They work with Codex, Claude and Copilot, which can be held to read-only access. Nothing is committed until you confirm.

Type `@` and part of a name in the message box to insert the path of a project file.

When an agent asks to run a command, **Allow for this session** also allows exactly that command later, until the agent session ends. The button is missing when BrainCode cannot tell in which folder the command would run. File edits are always asked separately.

A short note appears when another conversation finishes, fails or needs you. Turn it off in **Settings > Conversation**.

To queue a follow-up, choose **Queue** while the agent works. You can edit the text, move an entry to the front or remove it without disturbing the current draft. Up to 100 entries can wait per conversation. Entries keep the running turn's profile, launch revision, model, effort and permissions. Each successful reply starts the next entry in the same batch, including when you are viewing another conversation. Each submission may consume provider quota.

Stopping a turn, a failed response or a host restart leaves the remaining entries paused. Choose the same profile and permissions and select **Resume queue** to continue. A fresh agent session does not inherit earlier messages. Refreshing the browser alone does not stop a running host.

## Schedule a message

Select the clock at the bottom of the sidebar to open **Settings → Automation**. A scheduled message goes to an agent once or on chosen weekdays at a fixed time. Times follow the clock and time zone of the computer that runs BrainCode. Choose the project, agent, model and permissions, then either a new conversation for every run or one existing conversation. Entries can be paused, edited, deleted or started with **Run now**. The last five runs stay visible with a link to their conversation.

BrainCode must be open and the computer awake. **Settings > General > Keep the computer awake** prevents automatic sleep only while an agent works, not while a schedule waits. Closing the lid still sleeps. A message that is more than a minute late is marked **Missed** and never sent afterwards. This applies to one-time and repeating entries, so opening the app does not use your allowance unexpectedly. Nothing is retried automatically. A run is also skipped when the previous one is still active, the agent is busy, the reported usage limit is reached, or the project, conversation or folder is unavailable.

New entries start as read-only. With **Ask first**, the run waits up to 30 minutes for your answer and its conversation is marked in the sidebar. Saving an entry authorizes that schedule for the selected profile. Interactive folder trust stays separate. The rules for the Brain folder apply as usual.

An idle agent disconnects after 15 minutes. A later run in the same conversation then starts a fresh session without the earlier messages. If you connected that conversation with another agent or with permissions the session cannot switch to, the run is skipped and your session is kept. Deleting a conversation or project also deletes the scheduled messages that target it. Attachments, reasoning effort, webhooks and multi-step jobs are not available.

## Work in two conversations

With a conversation open and at least two active conversations, choose **More actions → Open side by side**. The second conversation can belong to a different project. Each pane keeps its messages, draft and agent session. The highlighted heading shows the focused pane. Project tools and the main toolbar stay with the primary conversation. Opening the side panel or narrowing the window below 1050 pixels temporarily hides the second pane. To keep another conversation in the side panel instead, open **Side chat** there.

Use **Swap panes** to reverse the layout. Drag the divider or focus it and use the left and right arrow keys. Home and End choose 28% and 72%. Enter or a double-click restores equal widths. The device remembers the width. **Close second pane** leaves the other conversation and running agents intact. Refreshing the workspace removes an archived or deleted second conversation from the layout.

## Watch and manage from a phone or tablet

A paired phone or tablet can read projects and conversations and follow a reply while the agent works. Management is off by default, including for existing devices. Files, the terminal and settings stay on the computer. This uses your own [Tailscale](https://tailscale.com) network. There is no BrainCode account or server, and the address is not on the public internet.

1. Install Tailscale on both devices, sign in with the same account and enable HTTPS certificates for the network.
2. Open **Settings → Phone and tablet** and choose **Open to phone**. Enter a device name and choose **Create invitation**.
3. Scan the QR code with the phone. To pair in the browser, choose **Pair this browser**.
4. To use a home-screen app, choose **Copy invitation** first, add the page to the home screen, open it there, paste the invitation and pair. iPhone and iPad can keep a home-screen app's session separate from Safari.

The page refreshes while visible, about every two seconds during a reply. The computer must stay awake with BrainCode and Tailscale running. The address uses port 8443, or 8444 or 8445 if taken, and leaves other Tailscale Serve entries alone. It closes with **Close phone access** or when BrainCode stops. The choice is remembered, so it reopens the next time BrainCode starts. If the connection drops, BrainCode tries again about once a minute. Being on the Tailscale network is not enough: each device needs an invitation, and **Revoke access** ends it.

### Continue work from your phone

On the computer, refresh **Settings → Phone and tablet** after pairing. Turn on **Can manage** for a device with read access. Anyone holding that phone can direct the agent and approve commands on your computer. This applies to every active conversation in every active project. Turn the switch off to return to read-only access without pairing again. Closing phone access blocks management until you reopen it. Revoking a device ends its session. These changes do not undo accepted actions or stop work already running.

Open an existing conversation and go to its newest messages. **Send** uses the live agent, model, effort and permissions. During a run, **Add to queue** saves a follow-up. **Stop** leaves queued work paused. Review the entire request, scrolling inside long details, before choosing **Allow** or **Decline**. Each choice applies once. Answer questions with the available choices or text.

**Reconnect agent** starts a new session with the last connected profile in the same project and folder. Read stays Read. Ask and Edit reconnect with Ask. If the host has no record of a successful interactive connection here, connect on the computer first. A fresh session may lack earlier context.

Unsent message text stays in this browser's storage, separate from the computer's draft, even after revocation. Clear site data on a shared device. If a response is lost, retry without editing the message. The host remembers send IDs for 30 days per device. Editing creates a new ID. Check the conversation before retrying after pairing again or changing browsers.

## Test device pairing locally

Without phone access, invitations use a local link to test the lifecycle on one computer. The host listens on loopback only. The reader runs on a separate, automatically assigned loopback port. With phone access closed, the reader allows only pairing, reading and disconnection. The regular local owner interface remains accessible independently of pairing. This does not isolate other users of the same computer.

1. Open **Settings → Phone and tablet**. Enter a device name. Leave **Read active projects, conversations and their messages** checked for read-only access or clear it for connection status only. Choose **Create invitation**.
2. Copy the link before refreshing or closing Settings. It is shown once, works once and expires after ten minutes. Keep it private.
3. Open it in a second browser profile on the same computer and choose **Pair this browser**. The browser must accept secure cookies on loopback. Choose a project and a conversation to read saved messages. Use **Older messages** and **Newer messages** to page through long conversations. Refresh to check for updates.
4. On the host, refresh the device list. Choose **Revoke access** and refresh the paired page to verify that the session no longer works. You can also cancel unused invitations or disconnect from the paired page.

Read access covers all active projects and conversations, including their full saved message text. That text may contain sensitive information. The reader excludes archived items, folder metadata, files, drafts, terminal access and workspace changes. Status-only invitations and sessions keep their original access. Create a new invitation to grant read access.

The reader port can change when the host restarts. The paired browser remembers its device ID, so opening `/pair` at the same address resumes the session. For a local link whose port changed, open the new address followed by `/pair#device=` and the same device ID. The device ID alone does not authorize access. A session expires after 30 days of inactivity. The host stores SHA-256 digests of the credentials. Revocation clears the verifier immediately. Expired records are removed the next time the device list is accessed. Changing the data directory selects a different set of grants.

## Side panel

The button at the right end of the header opens the side panel. It asks what to open: Terminal, Files, Changes, Pull request, Second Brain, Subagents or another conversation as a side chat. Press the letter beside an entry to open it. Each one becomes a tab, and **+** adds more. Every conversation remembers its own tabs on this device. Drag the edge of the panel to resize it, or maximize it and press Escape to return. The terminal can sit in the side panel or below the conversation.

## Themes

Under **Settings → Appearance**, select a swatch for each mode. New theme and Duplicate start from the selected colors. Edit also lets you rename a saved theme. The preview checks both text colors against the background, sidebar and panel. Fix contrast may also bring an incompatible surface back to the background color. You can save without applying the fix.

Import or export the selected palette by copying JSON or using a file (2 KB maximum, name up to 40 characters, eight six-digit hex colors). Imported themes open for review before saving on this device. Deleting the selection restores Black or Paper.

### Local servers

On Linux, the owner's information card lists localhost listeners belonging to this project's agent and terminal process trees. Choose a port to open it in the browser. A server that detached from its parent may disappear. Discovery runs at most once every five seconds while the card is visible. Paired devices cannot request it.

## Command palette and shortcuts

Use Alt+N or the pen beside Search to choose a project for a new conversation. Enter chooses the first match. Ctrl+Alt+N starts without a project. In the desktop picker Ctrl+1 through Ctrl+9 choose a project. On macOS use Command instead of Ctrl. A conversation is saved only after the first message.

Press Ctrl+K to search actions, conversations, projects, settings and saved messages in one place. Choose a result with the arrow keys and Enter. Selecting a message jumps to the matching text. Message results show the latest 40 matches.

After you open a search result, the clock beside Search recalls up to eight queries saved on this device. Use Clear search history in that menu to remove them. Commands and file searches are excluded.

Press Ctrl+P to open a file of the current project by name. Separate parts of the path with spaces. Hidden and build folders are left out. Press Ctrl+F to find text in the open conversation. Case, accents and the difference between dotted and dotless i are ignored. Folded steps are not searched.

Press Ctrl+/ to see every shortcut, or open **Settings → Shortcuts**. In the desktop app, Ctrl+1 to Ctrl+9 open the conversations of the sidebar in the order shown. These are defaults. Search by action or press a combination in the filter. Select a binding or Add, press new keys, choose when it applies and save. Escape cancels. Moving a conflict removes the overlapping assignment. Reset a row or restore all defaults on this device. By default only the terminal and panel toggles leave the shell. Use Terminal focused for other shell overrides. The browser or operating system may reserve keys.

## Read and answer a conversation

Save the commands you use often with **Actions → Add a command** in the information card, for example `npm test`. One click runs the command in a terminal in the working folder with your system permissions, and the command palette lists it too. On Linux an idle terminal from the last run is used again. **Split terminal** shows two terminals side by side.

Right-click a conversation to keep the list short. **Mark as done** moves it under **Done** at the end of its project, **Snooze** hides it until the time you choose, and **Mark as unread** leaves a reminder. A new message brings a conversation back at once. To do this automatically, open **Settings → Sidebar**, turn on **Move idle conversations to done automatically**, choose 1–90 days and check how many would move now before saving. It is off by default and applies to the whole host. Pinned, snoozed, excluded, open and running conversations stay, as do those with a draft, a queued message, a waiting question or a scheduled message. Nothing is deleted, and a conversation you take back gets the full number of days again.

Select text in a reply and choose **Quote** to add it to your message. In a wide window, short lines at the left edge stand for the messages you sent. Hover to read one and select it to jump there. Text size and conversation width are in **Settings → Conversation**.

## Settings

Open **Settings** from the sidebar or the welcome screen. On wide screens, sections are listed on the left. Press **/** outside a text field to focus the settings search. Search covers every setting by name and description in English and Turkish. Settings asks before it closes with text you have not saved.

### Appearance

The host serves the Latin and Latin Extended subsets of Inter locally. The dark palette is black by default, with Charcoal and Slate as alternatives. Choose a light and a dark palette, then select a fixed mode or follow the system. Changes apply immediately, including to open terminals. You can change the message font, time format, file wrapping, sidebar density and motion. System reduced motion always takes precedence. These choices stay in local browser or desktop storage for the current origin.

## Manage agent profiles

Open **Settings → Accounts and models** to add a named preset for Codex, Claude, Antigravity, Copilot or ACP. Check individual projects or choose **All projects** to include future projects too. Projects sharing a folder have separate grants. Rescan checks launcher availability without starting a CLI. A connection can report a numeric CLI version and available models.

Leave the executable blank to use the existing host launcher. An override must be an absolute path to a trusted executable (an .exe on Windows). BrainCode supplies its own provider flags. A custom ACP executable must speak ACP without extra arguments. The profile editor accepts no additional flags, environment variables or credentials. The CLI inherits the host environment subject to BrainCode's launcher filtering. Keep secrets out of names and paths.

Profiles can share a CLI login. None of the five adapters verifies independent accounts across presets. A separate process or executable does not prove a distinct login. Check the CLI identity externally before connecting. If you change an external login or replace a launcher outside BrainCode, stop pending work first. BrainCode cannot reliably detect these changes.

Pick an agent in the model menu. **Profile** appears there when that agent has more than one eligible profile, or when its only one is not selected yet. Confirm a switch before connecting. Review the draft before sending again. The switch clears a prepared handoff and keeps drafts, files and queued entries. Finish or stop an active turn first. A scheduled run targeting an existing chat skips a different bound profile.

Renaming keeps the profile identity. Disabling, revoking project access or changing the executable pauses affected automation and blocks new work. An accepted turn can finish. Re-enabling alone does not resume paused work. Review schedules and enable them explicitly. Queued entries require their original profile and launch revision. If a profile was removed or reconfigured, review and copy any needed text manually. Default profiles can be disabled. Removing a custom preset keeps history and external logins intact. Reusing a name creates a new identity.

## Choose an agent and model

The button beside **Send** shows the current agent, model and reasoning effort. Open it to switch between agents, search models or star favorites. The plus button opens **Settings → Accounts and models**. Claude’s own default entry is left out of the list when named models are available. Without a choice, the CLI default applies. Antigravity reports Gemini models without a version, so BrainCode adds the one in the model ID when there is one. In the desktop app, Ctrl+1 to Ctrl+9 pick a listed model while the menu is open. The first time you use an agent in a folder, a dialog in the middle of the window asks whether you trust that folder. After that, sending a message connects the agent when needed. Model lists come from each CLI after its first connection. A new session does not know earlier messages. The host records the connected profile. Device preferences include model choices, favorites and folder trust scoped to the profile configuration and project.

Each new top-level conversation starts with **Ask first**. Model preferences carry over, but permission changes only apply to the current conversation. The permission selector has three levels:

- **Read-only**: the agent gets no editing or command tools where the CLI supports that, and BrainCode declines every request.
- **Ask first** (default): review supported requests the agent submits. ACP agents may perform actions without sending a request. The request shows the full command or change. Requests too large to show in full are declined. Commands that only read may run without asking.
- **Allow edits**: Claude and ACP can receive automatic approval for eligible file edits inside the folder. Other supported requests still ask. Codex can run commands and edits within its workspace sandbox without asking.

**Stop** interrupts the agent. If it is still stopping, choose **Force stop** to skip the rest of the interrupt wait. Both paths close the provider session, keep saved partial output and leave the draft and remaining queue available for manual continuation. Linux stops the session process group and every process that inherited the session's environment marker, including commands started in a separate session. A tool that also clears its environment can escape it. Windows uses a separate job for each provider process tree. Stopping does not undo file changes.

Entering or leaving **Read-only** starts a new session, except with Codex when no BrainCode MCP server is active. Each reply lists the commands, edits and searches the agent reported. Select one to see its output or change. BrainCode does not undo edits, so keep important work in Git.

## Conversation objective

Choose **+ → Objective** to set up to 2,000 characters. Use the same menu to edit it. The × on an active objective or Plan chip removes it. While active, the host appends a separate block headed **Objective** to each request you send, including Plan requests. History shows the saved block alongside that message. **Pause** suspends inclusion, **Resume** restores it and **Clear** removes the current objective. Earlier messages and queued entries keep their original copies. Check the objective on a queued entry before resuming it.

An objective never starts a turn or marks work complete. It does not accompany local notes, scheduled runs or subagent messages. A connected agent may remember previous requests even after Clear.

## Attach images and files

Choose **+ → Attach images or text files**, paste, or drop files on the message box. A message can carry up to 8 images or UTF-8 text files. Text files can be up to 256 KiB and are sent as part of the message. Images larger than 2000 pixels or 3.5 MiB are scaled down in the app first. Agents that do not report image support accept text files only. Attachments are stored with the message in the local database and removed with the conversation.

## Connect the local `codex` CLI

Use a trusted CLI installation with an existing browser sign-in. If needed, run `codex login` separately. BrainCode looks for `codex` (Windows: `codex.exe`) on the host's absolute PATH entries. To override discovery, set `BRAINCODE_CODEX` to a JSON array containing the absolute executable and optional launcher arguments, then restart BrainCode. Windows requires an executable ending in `.exe`. BrainCode appends `app-server`. Keep credentials out of the command.

1. Open a conversation, open the model button and select **Codex**. Check the project folder, then choose **Trust and connect**. The CLI can contact the provider to check the session and list models. This step sends no prompt.
2. Choose a model and, when available, a reasoning effort. **More actions → Save as a local note** keeps text local. **Send** uses the connected account and can consume its allowance. Check your plan and balance before sending. This adapter rejects API key sessions.
3. Choose **Stop** to interrupt a response and end the session. To end an idle session, choose **Disconnect** in the model menu. A new connection starts a fresh thread without replaying local history.

BrainCode uses the [app-server protocol](https://developers.openai.com/codex/app-server/) over standard I/O. **Read-only** and **Ask first** use its read-only sandbox, **Allow edits** its workspace sandbox. Command network access is off in all of them until you approve a request. Read-only commands can still run. The CLI can read files and send context to the provider. Review configured tools and only use trusted projects. Local messages stay in BrainCode after disconnection.

## Connect the local `claude` CLI

Use an unmodified local installation. Sign in through the CLI and check `claude auth status` before starting. The model menu shows the sign-in method reported by Claude Code. For API keys and cloud providers, confirm billing before sending on each connection. Cancelling keeps your draft. Unattended connections cannot confirm. Restricted mode skips ordinary user and project settings, including helpers configured only there. Check your plan and extra usage settings before sending messages. Authentication stays in the CLI. The host looks for `claude` on PATH or uses `BRAINCODE_CLAUDE` in the same launcher format as above.

Open the model button, select **Claude** and choose **Trust and connect**. Select a model and optional effort, then choose **Send**. The connection uses streaming JSON with restricted mode, safe mode by default (see MCP above), no session persistence and only built-in read and search tools. **Ask first** and **Allow edits** add the edit, write and Bash tools. Restricted mode ignores allow rules saved in your own CLI settings. Managed policies still apply. **Stop** interrupts the turn and disconnects. Reconnect for a fresh session. BrainCode does not install or redistribute the CLI.

## Connect the local `agy` or `copilot` CLI

Both use the ACP adapter described below with a launcher BrainCode already knows. Sign in through the CLI first. The host looks for `agy` or `copilot` on PATH. Override them with `BRAINCODE_ANTIGRAVITY` or `BRAINCODE_COPILOT` in the same launcher format as above. Sending a message uses your account allowance.

- **antigravity** starts `agy acp --sandbox` and requires the default mode, which asks before edits and commands. Rules you already allowed in the CLI still apply, so **Read-only** is not guaranteed here. Models and thinking levels come from the CLI. Levels appear for the current model and refresh after the first message to another model.
- **copilot** starts `copilot --acp` and requires manual permissions. **Read-only** limits it to the `view`, `grep` and `glob` tools, denies write and shell operations and disables built-in MCP servers. Its ACP support is in public preview and version 1.0.129 lists no models, so BrainCode shows no selector and the CLI's configured model is used.

BrainCode closes the session if the CLI does not confirm the expected permission setting.

## Connect a local ACP agent

Set `BRAINCODE_ACP` before launching the host or desktop app. Use a JSON array containing an absolute executable path followed by individual arguments. Windows requires an executable ending in `.exe`. Do not put credentials in the array. Configure authentication using the agent’s own tools.

The following example runs the included test peer offline from the repository root. Use a test project. The peer returns numbered responses, supports two model choices and waits for cancellation when sent `wait`.

```sh
export BRAINCODE_ACP="$(node -p 'JSON.stringify([process.execPath, require("node:path").resolve("scripts/fixture-agent.mjs")])')"
npm start
```

Open a conversation, open the model button, select **ACP**, review the project folder and choose **Trust and connect**. **Send** passes the new prompt to the agent. **More actions → Save as a local note** keeps it local. Choose a model when the agent advertises a model selector. Select **Stop** to interrupt a turn. Use **Disconnect** in the model menu to end the session. A fresh session starts without replaying saved messages. Each host keeps its own live sessions and closes idle sessions after about 15 minutes. A stopped or failed turn retains its status and any saved partial text. When the host restarts and no other worker holds the workspace lock, abandoned replies are marked interrupted. The last saved text, attachments, drafts and pending follow-ups remain available. If another worker is still active, stale turns appear interrupted after 30 seconds.

BrainCode can reconnect to a read-only generic ACP session that advertised session loading, using the same command and active project folder. It tries up to three times, never resends the prompt and never creates a replacement session automatically. A second crash during recovery ends that attempt sequence. Scheduled runs, queued turns, stopped turns, approval waits, agents with asynchronous questions and other providers require manual continuation. Review the partial reply and choose a connection to write your next message.

The optional BrainCode extension uses `agentCapabilities._meta.braincode.asyncQuestions: true` at initialization. During `session/prompt`, send a JSON-RPC request named `_braincode/askAsync` with a unique request ID, the current `sessionId`, the numeric `promptId` of that prompt and a `questions` array. Each question has a unique string `id`, a `question` string and optional `options` with labels. Continue sending updates and keep the prompt open until the response. The response maps each question ID to an array of strings under `result.answers[id].answers`. It grants no tool permissions.

Only connect trusted executables to trusted projects. The agent starts in the selected folder with your operating system permissions and may use credentials, network access or tools independently. BrainCode provides no file or terminal tools through ACP. It can only answer the permission requests the agent chooses to send. Use an externally sandboxed agent if you require read-only access. The current adapter supports [ACP v1 over stdio](https://agentclientprotocol.com/protocol/transports), [model selection through configuration options](https://agentclientprotocol.com/protocol/session-config-options) and [text responses and cancellation](https://agentclientprotocol.com/protocol/prompt-turn). Replies are limited to 1 MiB. Automatic sign-in and restoring a provider session after a restart are not supported yet.

## Project files

Open the side panel from the header and choose **Files** to browse the active folder. Search matches file names and the first matching line of eligible text files beneath the displayed folder. Hidden entries and common build folders are optional. The viewer skips symbolic links and version control metadata. It previews UTF-8 text up to 256 KiB per file. Searches scan up to 10,000 entries and 16 MiB of eligible contents, with up to 2,000 results.

Choose a line number, then Shift-click another to select a range. In a conversation, **Add to draft** inserts a relative file reference and line numbers. File contents are not automatically attached.

Markdown files open formatted, with a button for the source. Choose the pencil to edit a text file and Ctrl+S to save. If the file changed on disk after you opened it, BrainCode keeps your text and does not overwrite the file. Unsaved text survives a reload of the window. Files that mix Windows and Unix line endings open read-only.

Choose **More actions → Project color** to mark a project folder in the sidebar. Choose **Use default** to clear the color. Projects sharing a folder keep independent colors on this device.

## Inspect Git changes

Open a trusted repository root and choose **Changes** in the side panel. The optional Git executable must be on the host's PATH. BrainCode uses local Git configuration, which can include custom filters. Only inspect repositories you trust.

Choose a staged or working-tree entry for a unified diff. Untracked text files use the file preview. Select **History** to inspect up to 100 local commits against their first parent. Filter by file, subject or commit ID, search lines in a patch, or ignore whitespace changes. The split button shows removed and added lines side by side. **Refresh** reads the selected view again. The upstream counts reflect local tracking information.

The change list omits submodules and displays renames as separate deletions and additions. Each Git command has a four-second timeout and a 1 MiB output limit.

### GitHub pull requests and issues

Open **Pull requests** or **Issues** from the information card or the command palette to browse active projects together. Projects sharing a GitHub origin share one list. Search the loaded pages by title, number, @author or `label:"good first issue"`. Use Source to narrow the loaded results to one repository. Save named views, including their source, on this device. Back closes the review first, then the page. Refresh checks all repositories again. **Show more** loads up to 50 more items per repository.

Under **Actions**, preview the repository, item and message before posting a comment, submitting a review, closing or reopening. Merge requires a second confirmation. The host rechecks the head and allowed method. If the outcome is uncertain, refresh and verify it on GitHub before taking any new action. Draft comments stay on this device.

**Discuss with an agent** opens a conversation with an unsent draft. For a pull request, the default checkout creates a new local branch in a separate worktree. To switch the project folder instead, stop agents there and save local changes first. Fetching uses the project's Git credentials. A branch created for review does not track the contributor's branch.

With GitHub CLI (`gh`) installed and signed in on the host, open **Git → GitHub**. The host reads up to 30 open pull requests from the project's GitHub.com `origin` over the GitHub API. Use a standard HTTPS or SSH remote without embedded credentials. Git push credentials alone may not grant API access.

Select a row for details. Drag the panel edge, maximize, or press Escape to go back. **Timeline** includes the latest 100 events and up to 100 commits. **Code** compares all files or one commit. Open individual patches, switch layouts and mark files viewed. A changed file revision clears its mark. Large patches and binary previews load on request. Binary previews show the first 256 bytes in hexadecimal.

Select a pull request to see its description, branches, head revision and reported CI checks. **Refresh** reloads the current list or detail. Return to the list to pick another request. Only the owner interface has GitHub access. Each CLI request has a 15-second timeout and a 1 MiB output limit.

Choose **New PR** to propose changes from the current branch. The branch must already exist under the same name on GitHub’s `origin` with the same latest commit. Push separately if needed. Uncommitted changes are excluded. The target starts at the repository’s default branch. Enter a different existing target if needed, supply a title and optionally add a description. **Create as draft** starts checked.

Choose **Review** to check the repository, branches, source commit, draft setting and text. **Edit** returns to the form. Only **Confirm and create PR** requests publication, which requires GitHub write access. BrainCode rechecks the source and never pushes or retries automatically. Open the resulting link to view the PR. If the result is uncertain, check open PRs before trying again.

### Commit and push

Open **Changes** in the side panel. Use **+** and **−** to choose what goes into the next commit, or review the full file list and explicitly confirm **Commit everything** when nothing is staged. A changed path list requires a new review. **Push** sends commits to the branch's upstream; **Publish branch** creates one. Git runs with your own identity, hooks and credentials, and its message is shown when it refuses. BrainCode never commits or pushes on its own.

### Branches and pull

The information card shows the current branch. Choose it to search local and remote branches, switch, or type a new name to create a branch from the current commit. The menu includes Pull and Push with their counts. BrainCode only fast-forwards: when both sides have new commits, Git's message appears and nothing changes. Changes shows the net line totals for tracked files against HEAD, or staged lines before the first commit. The same totals appear above the file list. Choose Commit and push to review the message and include a push after a successful commit. Switching and pulling wait until no agent works in the folder. Git refuses a switch that would overwrite your changes.

### Open in an editor

The information card and Files open the project in VS Code, Cursor, Windsurf, Zed, VSCodium, Sublime Text, IntelliJ IDEA, CLion, WebStorm, PyCharm, RustRover, GoLand, Rider, PhpStorm or the file manager. Ctrl+O (Command+O on macOS) opens the selected editor outside text fields. The folder button opens the file manager and the computer menu lets you copy the path. Only programs found on `PATH` are offered. Set `BRAINCODE_EDITOR` to a JSON array with an absolute executable path to use another location for VS Code. Choose another one with the arrow beside the button or in **Settings → General**. The choice stays on this device.

## Usage

The meter button at the bottom of the sidebar shows the subscription limits reported by Codex and Claude, and the tokens used by replies in BrainCode. Codex reports its limits when it connects. Claude reports them while it answers and may leave out the percentage. ACP agents do not report token use. Records stay in the local database, including after a conversation is deleted.

The bar shows what is left and the marker shows how much of the period is left. A bar that ends before the marker means you are ahead of pace. A projection uses the average through the last report, only within 15 minutes of that report and when both the window duration and reset time are known. After a reset, wait for a new agent report. Refresh in Limits checks the default Codex launcher using the app server without opening a thread. It also requests the default Antigravity account’s group limits with `agy usage --json` when available. Other providers retain their last report.

Open **Limits** and hover over a window or focus it with Tab for the last report, reset time and any projection. In **Cost** or **Tokens**, filter by provider and choose 24 hours, 7, 30 or 90 days. Hover over the chart or focus it and use the arrow keys to read each day. Days use the host’s local calendar within the rolling period. Switch the breakdown between model and day. Reported USD amounts take priority. The remaining estimates and the type breakdown use standard short-context rates from the dated table in web/prices.ts. Unknown prices are excluded and counted. The computer menu opens Model prices. Save or reset a local override to recalculate historical estimates. Earlier Claude records may lack a separate cache write count. **This conversation** on the Tokens tab covers the entire conversation across providers and periods.

### Optional CLI history

The owner can include Claude and Codex history on this computer. Choose providers on first opening Usage or under **Settings > General**. Nothing is scanned until allowed. Opening Usage or refreshing it reads new local JSONL records from Claude projects and Codex sessions and archives, respecting CLAUDE_CONFIG_DIR and CODEX_HOME. Stop pauses the scan. **BrainCode only** hides imported counts. Phones cannot manage or read them.

BrainCode stores counters, model, date, one-way identifiers and scan positions locally. It skips malformed lines and lines over 4 MiB. Disabling a provider stops future reads. **Delete imported history** removes imported counters and scan positions and turns counting off, without changing CLI files or BrainCode replies. Antigravity history has no verified format and is excluded.

The composer warns when the selected agent reports a warning or uses at least 80% of an applicable window. At the limit, automatic queue advancement pauses. If the limit is discovered while connecting, the draft stays unsent. Check reset times before manually sending again or resuming. Reset times do not trigger a retry.

Choose **Switch agent** to compare eligible profiles. Profiles sharing the current quota source are excluded. For each other source, BrainCode compares the smallest remaining percentage across applicable windows. Known values come before unknown values. The first section suggests profiles of the same provider. Select another provider manually in the second section. No profile is switched automatically.

Under **Settings → Accounts and models**, choose one preferred fallback for a project and source profile or select **None** to clear it. The preference puts an eligible same-provider alternative first among profiles with the same reporting certainty. It grants no permission to send. Changing either launch configuration or revoking project access clears the affected preference.

Confirming **Switch agent** leaves the new profile disconnected. Read-only stays read-only and edit access returns to **Ask first**. The draft and its files stay in place. Review any handoff again. The host uses the last catalog reported for this project and profile configuration. If the current model is absent, review the declared default or choose a model. Connect to check an unknown catalog. Check billing before you send.

A quota rejection after submission leaves the request in the paused queue on its original profile. If the agent reported a reset within a day, choose **Continue then** next to the request, or turn on **Settings > General > Continue when the limit resets** for every conversation. BrainCode then continues in the same agent session after the reset, which uses your new allowance. It must stay open and the computer awake. Otherwise review the saved response and any partial work before resuming manually. On the computer, **Continue with …** explicitly sends a redacted handoff and the interrupted request, followed by waiting messages in order. If only a draft was blocked, it sends that draft once. Known allowances come first, then preferred profiles, provider matches and remaining capacity. Review flagged text before sending. The new agent uses its own allowance or billing. Read-only stays read-only and edits require approval. **Switch agent** alone never sends or moves messages. Scheduled occurrences blocked by quota are skipped, including after reset.

Allowance reports are grouped by provider and launcher (the host default or a custom executable path). Presets using the same launcher share these reports. Different launcher reports may refer to the same account. Do not add them together. **Refresh records** rereads local data. A launcher may still require sign-in. Expired windows are ignored. Reports without a reset time remain until updated. Conversation totals cover all time. Cached input and reasoning output are subsets of the totals. Missing token reports are marked incomplete. Reported USD costs cover only the indicated replies and may differ from subscription charges.

## Project terminals

Open a project and open the **Terminal panel** from the header. Select a shell and choose **Open terminal** or **+** to start it. The host offers installed system shells from a fixed list. Shells run with the host user's permissions and can access files outside the project. Use BrainCode on a trusted single-user computer. Other local processes can reach the loopback host. Do not forward its port or expose it to other users.

Switch tabs or hide the panel to keep a session running. Reopen the panel on the same running host to reconnect. The host retains up to 5,000 lines or 8 MiB of output per terminal in memory. Select output in a conversation to add it to the draft. Clearing history discards the retained output. Closing a terminal stops its shell. Close project terminals before editing, archiving or removing the project. The desktop and standalone hosts have separate live terminal sessions.

## Run the desktop app

Install the [desktop build prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. On Ubuntu, the build needs `libwebkit2gtk-4.1-dev` and `libayatana-appindicator3-dev`. After installing the npm dependencies, run `npm run desktop` to build the interface and open the native window.

The desktop app starts its own host on 127.0.0.1:4318. If that port is busy, the app uses a free port instead of connecting to the existing service. Browser storage is specific to each port. Closing the desktop app stops its embedded host. A standalone host started with `npm start` continues to run independently.

Run `npm run build:desktop` to produce the optimized executable in `target/release`. Run `npm run test:desktop` to test desktop navigation rules.

## Check for updates

Choose **Settings → Updates → Check for updates** to compare the host version with the latest stable BrainCode release on GitHub. By default BrainCode asks GitHub at startup and every six hours while open. Turn off **Settings → Updates → Check GitHub when BrainCode starts** to stop automatic checks on this device. The arrow at the bottom of the sidebar opens the update details. Installation requires a separate confirmation. The request goes directly to GitHub without credentials or workspace data.

Choose **View downloads** to open the official release page. Nothing downloads or installs automatically. Dismissing the banner hides that version on this device. You can still find it in Settings. If a check fails, check your connection and retry later.

On installed x64 Linux and Windows builds, choose **Install update**, finish active tasks, save your work and confirm **Download and install**. The desktop app checks the release manifest and verifies the signed installer and its version before starting installation. On Linux, approve the system prompt and reopen BrainCode when installation finishes. This requires `pkexec` and `dpkg`. On Windows the app closes for setup. If the package is missing or installation fails, retry or use **View downloads**. The browser and development builds only offer the downloads page.

Installation checks for active connections in progress, running turns, waiting decisions, queue transitions and due or starting scheduled jobs across hosts sharing the data directory. Wait for draft saves and resolve conflicts first. New starts are blocked during installation. Pending follow-ups stay paused. Scheduled occurrences due during installation are marked missed.

Before replacing the package, BrainCode saves a verified database snapshot and the previous desktop executable under `backups` in the private data folder. On the next launch it checks the desktop window and database and waits up to ten seconds for both local servers to return their start pages. If either server fails to respond, BrainCode attempts to launch the previous version. A failed database trial rolls back its transaction, preserving later edits. If the trial crashes, reopen the application to start recovery. BrainCode checks the previous runtime fingerprint and database version before launching the saved copy. Reinstall the previous package to repair the system installation. Check host information for the active version and snapshot name. If recovery cannot verify the files, preserve the entire data folder. Never overwrite a newer workspace with an old snapshot.

## Build an installer

BrainCode has no published release yet. To build a package from source, run `npm run package` on the target platform.

- **Linux** creates `target/release/bundle/deb/BrainCode_<version>_amd64.deb`. Install it with `sudo apt install ./<file>` and remove it with `sudo apt remove brain-code`. Build on the oldest distribution you plan to use, because the program needs the same or a newer C library.
- **Windows** creates `target/release/bundle/nsis/BrainCode_<version>_x64-setup.exe`. It installs for the current user without administrator rights. The installer is unsigned, so Windows can show an unknown publisher warning. It downloads the Microsoft WebView2 runtime if it is missing.

Removing the application keeps your projects and conversations. The Windows uninstaller offers a separate option to delete application data. Selecting it removes the default data directory, including your conversations.

`npm run test:package` checks the package contents. The `--install` option also installs, starts and removes the application. CI uses it on disposable machines. Do not use it on your own computer.

### Prepare signed updates locally

Keep the encrypted Tauri signing key outside the checkout. Back up the key and its password separately. The public key in the desktop config verifies updates. This signature is separate from Windows publisher signing.

1. Build and test both installers from the same version. Keep the original names and gather them under `target/release/bundle/deb` and `target/release/bundle/nsis` on the signing machine.
2. Run `npx tauri signer sign --app-version X.Y.Z -f <private-key-path> <installer-path>` for each file. Use the exact version without the v prefix. Enter the password when prompted. Keep each resulting .sig next to its installer.
3. Run `node scripts/update-manifest.mjs <deb-path> <exe-path>` to prepare `target/latest.json`. Passing one package is useful for local testing.
4. Run `cargo test --locked -p braincode-desktop verify_release_packages -- --ignored` to verify the local files and manifest. A release tagged `vX.Y.Z` needs both installers and the matching `latest.json` as assets. These steps do not publish anything.

## Product decisions

These decisions describe the intended product. They do not imply that a feature has shipped.

- Use the owner-provided BrainCode logo for the desktop and web clients.
- Build the first usable release in small steps. Keep experimental capabilities optional until their acceptance checks pass.
- Prioritize Windows and Linux, plus responsive web access. macOS is experimental. Reports and pull requests from macOS testers are welcome. Native phone apps are deferred.
- Run the workspace on the user's computer. Plan private network access with explicit pairing and revocation before adding hosted discovery, guest access or push notifications. Direct access requires a reachable, awake computer.
- Start with a fresh data store. Importing older histories or settings is outside the initial release.
- Ask before agent actions by default. Broader access needs an explicit choice and remains subject to host restrictions.
- Keep software projects outside protected note collections. Block recognized unsafe writes where supported, preserve conflicts and require confirmation for recovery.
- Allow automatic quota fallback only among preapproved accounts. Respect explicit account choices. Require confirmation for model or billing changes. Switching accounts alone must not replay a request.
- Keep projects, conversations and task state on the host. Keep appearance and other device preferences local.
- Keep usage analytics off. Plan local diagnostics and a separate technical error reporter with first-run disclosure, an off switch and a payload preview. Exclude user text, code, paths, credentials, raw logs and identifiers. Review privacy requirements before enabling automatic error transmission in a public release.

The architecture pairs a Rust host with a shared TypeScript and React interface. Both clients use the same host implementation.

## License

MIT © 2026 Berat Eren Nay
