# Contributing

Thanks for wanting to help with BrainCode. Bug reports, fixes, translations, and ideas are all welcome.

Everyone taking part is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Report a bug

Open an [issue](https://github.com/erennays/braincode/issues/new/choose) with:

- what you did, what you expected, and what happened instead,
- your BrainCode version, operating system, and the agent you used (for example Claude Code or Codex).

Leave out secrets, tokens, and pairing links.

## Suggest an idea

Open an issue and describe the problem you want solved. A short example of how you would use it helps more than a finished design.

## Send a pull request

1. Fork the repository and create a branch from `main`.
2. Set up the toolchain with the [development runbook](docs/operations/00_development.md#first-checkout).
3. Keep each pull request to one problem, and say how you checked that it works. Add before and after screenshots for UI changes.
4. Run `vp run check:changed` before you push.

Large changes are easier to land if you open an issue first, so we can agree on the approach before you spend time on it.

User-facing text is translated. If you add or change it, follow [Translations](docs/internals/14_i18n.md).

## Security

Report vulnerabilities privately, not in a public issue. See [the security policy](.github/SECURITY.md).

## Credits and license

BrainCode is built on the [T3 Code](https://github.com/pingdotgg/t3code) source code and is not affiliated with T3 Tools, Inc. Contributions are licensed under the [MIT License](LICENSE). The license covers the source code only; T3 Code's name and logos belong to T3 Tools, Inc. (see [TRADEMARK.md](TRADEMARK.md)).
