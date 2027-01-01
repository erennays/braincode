# BrainCode working agreement

## Start each conversation

1. Read this file and [PROJECT_STATUS.md](PROJECT_STATUS.md). Check the current user request for changes to scope and permissions.
2. Verify the working directory, branch, remote and local changes with the commands below. The owner's development checkout is named `braincode-new`. Its public upstream is `https://github.com/erennays/braincode.git`. If the session starts in a different project, switch directly to the authorized checkout before inspecting files. Preserve unrelated work.
3. Read the relevant section of [the guide](docs/guide.md) and the corresponding scenarios in the owner's read-only specification folder, `../braincode-spec`. Ask for its location if unavailable. Clarify ambiguous requirements before implementing them.

```sh
git rev-parse --show-toplevel
git status -sb
git remote get-url origin
git log -3 --oneline
```

## Scope and permissions

- Build BrainCode independently from its specification. Work only in this checkout and read the supplied specifications. Never search for or inspect an earlier implementation, other repositories, private notes or personal provider profiles.
- Keep each major feature in a fresh conversation. Implement the agreed milestone in small steps. The roadmap sets priorities. Start the next feature when requested.
- Reply to the owner in concise Turkish. Write code, comments, documentation and commits in English. Maintain both English and Turkish interface text. Use BrainCode branding and the owner's supplied logo.
- In Turkish text keep established terms in English, never translated word by word: Pull requests, Issues, Merge, Draft, Review, Approve, Request changes, Checks, Label (GitHub), Branch, Base branch, Repo, Pull, Push, Stage, Conflict, Diff, Patch, Fork, Worktree, Skill, MCP, Subagent, Context, Cache, Input, Output, Reasoning, Handoff, Effort, Second Brain. Attach suffixes with an apostrophe (branch’i). Everyday words and the rest of the sentence stay Turkish, also Ajan, Oturum, Kota, Otomasyon, message drafts (taslak) and conversation labels (etiket). Ask the owner about new terms.
- Ask before adding any dependency, including a new external tool, promoting a transitive package, deleting files, publishing or pushing. The owner approved English commits and pushes of completed, tested milestones to this project's existing upstream. Confirm that authorization applies to the current task. It does not cover releases, force pushes or unrelated changes.
- Check licenses before adding approved open-source dependencies. Keep [THIRD_PARTY.md](THIRD_PARTY.md) and [NOTICES.txt](NOTICES.txt) current. Preserve the [MIT license](LICENSE) and copyright holder Berat Eren Nay.
- Keep tests isolated in this checkout. Use fixture agents, disposable project folders under `target/` and a separate `BRAINCODE_DATA_DIR`. Obtain explicit permission for live prompts, paid services, network exposure or changes to external accounts. Keep credentials, local data, private notes and machine-specific paths out of commits.

## Verify and hand off

With dependencies installed, run the following checks from the repository root. Build first because the Rust host embeds the web bundle. See the guide for prerequisites and the CI workflow for platform setup.

```sh
cargo fmt --all --check
npm run build
npm test
npm run package
npm run test:package
npm run test:desktop
cargo clippy --workspace --locked --all-targets -- -D warnings
node scripts/notices.mjs
git diff --exit-code -- THIRD_PARTY.md NOTICES.txt
git diff --check
```

For approved dependency changes, review and stage the regenerated notices before checking for further drift. Exercise changed user flows in a running client. Check both supported platforms through CI after pushing.

Update [PROJECT_STATUS.md](PROJECT_STATUS.md) with the verified outcome, decisions, remaining limitations and next step. Review the staged diff and commit only the intended changes. Report actual command results, the commit and CI state, known limitations and Turkish steps to try the feature. Mark unverified claims with `[uncertain]`. Keep the handoff short enough for a fresh session to use.
