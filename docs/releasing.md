# Releasing BrainCode

Run **Prepare unsigned release** manually on main with the stable version (for example `0.1.0`). Check both Cargo manifests, Tauri, package.json and the npm lockfile first. Review the two build logs and confirm the draft targets the tested commit. The workflow has no signing credentials. Only its final job can create a draft.

On the signing machine, check out that commit. Download the three assets into an empty directory from the draft in GitHub or with `gh release download vX.Y.Z`. Check the two expected filenames and run `sha256sum -c SHA256SUMS` there. Stop on any mismatch. Compare against the original build artifacts when investigating a discrepancy.

## Prepare signed updates locally

Keep the encrypted Tauri signing key outside the checkout. Back up the key and its password separately. The public key in the desktop config verifies updates. This signature is separate from Windows publisher signing.

1. Use the two verified installers. Keep the original names and gather them under `target/release/bundle/deb` and `target/release/bundle/nsis` on the signing machine.
2. Run `npx tauri signer sign --app-version X.Y.Z -f <private-key-path> <installer-path>` for each file. Use the exact version without the v prefix. Enter the password when prompted. Keep each resulting .sig next to its installer.
3. Run `node scripts/update-manifest.mjs <deb-path> <exe-path>` to prepare `target/latest.json`. Passing one package is useful for local testing.
4. Run `cargo test --locked -p braincode-desktop verify_release_packages -- --ignored` to verify the local files and manifest. A release tagged `vX.Y.Z` needs both installers and the matching `latest.json` as assets. These steps do not publish anything.

## Review and publish

Upload both adjacent `.sig` files and `target/latest.json` to the same draft. Replace the placeholder text with the reviewed notes from `docs/release-notes/X.Y.Z.md`. Confirm all six files, both platform URLs, version, signatures and target commit. The updater reads `releases/latest/download/latest.json`. **Never publish before attaching and checking latest.json.** After owner approval, publish as a stable release and select it as latest. Check that the public latest URL returns that manifest.

## Withdraw a bad release

Stop distribution, point latest to the last known good stable release and return the bad release to draft or remove it if GitHub permits. If there is no good release, withdraw the bad one and expect update checks to be unavailable. For immutable releases, follow GitHub’s deletion rules. Verify the latest URL again, warn affected users and ship a higher patch version. Never reuse the tag. Installed copies do not downgrade automatically. Preserve the data directory and backups before recovery.
