# Development

## Layout
| Path | What |
|---|---|
| `src/renderer/` | The UI (HTML, CSS, JS, Leaflet). `bridge.js` connects it to Rust through one `ipc` command. |
| `src/locales/en/` | English strings. Turkish source strings are the keys ([i18n.md](i18n.md)). |
| `src-tauri/` | The Tauri 2 app: windows, overlays, hotkeys, file watchers, updater, test mode. |
| `crates/tc-core` | Shared helpers, settings paths, HTTP cache, i18n |
| `crates/tc-logs` | Log and screenshot-name parsers, raid tracker, session stats |
| `crates/tc-data` | tarkov.dev data: quests, maps and layers, items, hideout, traders, intel |
| `crates/tc-vision` | Windows OCR, kit layout, item and quest scanning, screen capture (memory only) |
| `crates/tc-net` | Squad (LAN), phone server, QR codes and in-game hotkeys (key-state polling) |

More in [architecture.md](architecture.md).

## Build and run
Needs the Rust toolchain (`winget install Rustlang.Rustup`) and Node.js (for the Tauri CLI).

```powershell
npm install
npx tauri dev
```

## Tests
```powershell
cargo test --workspace --exclude tarkov-companion
```
Parsers, squad, phone, data, OCR and kits. Tests that need real screenshots run only when `TC_VISION_STASH` points to a stash PNG.

## Test mode
The app can open, record its state and close by itself. Always point it at test folders, never your real Tarkov folders.

| Variable | Effect |
|---|---|
| `TQ_SELFTEST=<folder>` | Run, write `summary.json`, `progress.json` and `screen.png`, then exit |
| `TQ_USERDATA=<folder>` | Use this data folder instead of `%APPDATA%\tarkov-yardimci` |
| `TQ_SHOTS_DIR=<folder>` | Use this screenshot folder |
| `TQ_LANG=en\|tr` | Force the UI language; `summary.json` lists missing translations in `i18nMissing` |
| `TQ_SELFTEST_OVERLAYS=minimap,gps,finder` | Also open overlays and save `<name>.png` / `<name>.json` |
| `TQ_SELFTEST_FINDER_Q=<text>` | Search in the item finder overlay |
| `TQ_SELFTEST_DROP=<file name>` | Create an empty screenshot with this name in `TQ_SHOTS_DIR` (tests the position flow) |
| `TQ_SELFTEST_EVAL=<js file>` | Run a script in the UI; its result goes to `eval.json` |
| `TQ_SELFTEST_WIZARD=1` | Show the setup wizard in test mode |
| `TQ_UPDATE_FORCE=1`, `TQ_UPDATE_LOG=<file>` | Enable the updater in a debug build / log its states |

The screenshots in these docs were made this way, on a demo profile.

## Releasing
Releases are built by GitHub Actions ([release.yml](../.github/workflows/release.yml)):
1. Bump the version in `src-tauri/tauri.conf.json`, `Cargo.toml` (`workspace.package.version`) and `package.json`, and add a section to `CHANGELOG.md`.
2. Commit, then tag and push: `git tag v1.1.0` and `git push origin v1.1.0`. A stable version has no suffix (`v1.1.0`); a beta has one (`v1.2.0-beta.1`).
3. The workflow checks that the tag matches the version, runs the tests, builds the signed installer and opens a **draft** release with `TarkovCompanion-Setup-<version>.exe`, its `.sig` file and `latest.json`, with notes taken from the changelog.
4. Check the draft, then publish it with `powershell -ExecutionPolicy Bypass -File publish-release.ps1 v1.1.0`. A stable version becomes GitHub's "latest" release; a beta becomes a pre-release. Either way its `latest.json` is copied to the `beta-channel` release.

Update channels: installed apps read `releases/latest/download/latest.json` (stable; GitHub's "latest" skips pre-releases). With **Settings → About → Get beta versions** on, they read `releases/download/beta-channel/latest.json` first, which always holds the newest published version, beta or stable.

The workflow needs the repository secret `TAURI_SIGNING_PRIVATE_KEY` (the content of the key file) and, if the key has a password, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. The key file lives outside the repository (`%USERPROFILE%\.tauri\tarkov-companion.key`): never commit it, and keep a backup. If it's lost, installed apps can't accept new versions.

To build locally instead, run `powershell -ExecutionPolicy Bypass -File build-installer.ps1`; it writes the same three files to `dist\` and you upload them by hand.

## Continuous integration
[ci.yml](../.github/workflows/ci.yml) runs on every push to `main` and on pull requests, on Windows:
- `cargo fmt --check` and `cargo clippy -D warnings` (no warnings allowed)
- a syntax check of the UI's JavaScript
- the tests and a build of the app

The Rust version is pinned in `rust-toolchain.toml`. The repository uses SHA-256 object IDs, which `actions/checkout` doesn't support, so the workflows check out with plain `git`.

Updates are signed with `%USERPROFILE%\.tauri\tarkov-companion.key`; the public key is in `tauri.conf.json`. **Never commit the private key, and back it up**: without it, installed apps won't accept new versions. Installer artwork is made by `build/make-installer-art.ps1`.

## Ground rules for contributions
- Never touch the game process, memory, network traffic or BattlEye; no input automation.
- Read only files the game writes to disk (the one opt-in exception: position screenshots to the Recycle Bin after a raid); keep screen captures in memory.
- No paid services or APIs.
- RatScanner is Elastic-licensed: ideas only, no code. Don't copy GPL code either.
