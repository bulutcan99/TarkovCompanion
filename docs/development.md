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
| `crates/tc-net` | Squad (LAN), phone server, QR codes, the Shift+Click mouse hook |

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
1. Bump the version in `src-tauri/tauri.conf.json` and `Cargo.toml` (`workspace.package.version`).
2. Run `powershell -ExecutionPolicy Bypass -File build-installer.ps1`. It writes to `dist\`: `TarkovCompanion-Setup-<version>.exe`, its `.sig` file, and `latest.json`.
3. Create a GitHub Release tagged `v<version>` and upload those three files. Without `latest.json`, installed apps won't see the new version.

Updates are signed with `%USERPROFILE%\.tauri\tarkov-companion.key`; the public key is in `tauri.conf.json`. **Never commit the private key, and back it up**: without it, installed apps won't accept new versions. Installer artwork is made by `build/make-installer-art.ps1`.

## Ground rules for contributions
- Never touch the game process, memory, network traffic or BattlEye; no input automation.
- Read only files the game writes to disk; keep screen captures in memory.
- No paid services or APIs.
- RatScanner is Elastic-licensed: ideas only, no code. Don't copy GPL code either.
