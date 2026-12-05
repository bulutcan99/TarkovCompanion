# Architecture

Tarkov Companion is a [Tauri 2](https://tauri.app) app. The UI is plain HTML, CSS and JavaScript (with [Leaflet](https://leafletjs.com) for maps) in `src/renderer`. Everything else is Rust, in a Cargo workspace.

## Ground rules (never change)
- Never touch the game process, its memory, its network traffic or BattlEye. No injection; no input is sent to the game or automated.
- Files the game writes to disk (logs, screenshots) are opened **read-only**. The one exception is opt-in and off by default: after a raid ends, that raid's position screenshots can be moved to the Recycle Bin (`watch.rs` `position_cleanup`).
- Screen captures (F3 / Shift+Click recognition) are processed in memory only: never written to disk, never sent anywhere.
- No paid services or APIs. Online data comes only from free tarkov.dev services, plus the version check on GitHub Releases.
- Tests never write to real Tarkov folders: use `TQ_USERDATA` and `TQ_SHOTS_DIR` for separate folders.
- RatScanner is under the Elastic License: ideas only, no code. Don't copy code from GPL projects.

## Workspace
| Crate | Contents |
|---|---|
| `crates/tc-core` | JSON files, time, HTTP client and cache (`cached_fetch`, `cached_json`), i18n (`T!` macro), the `Emit` callback type |
| `crates/tc-logs` | Log and screenshot-name parsers, game session stats, raid tracker |
| `crates/tc-data` | tarkov.dev data: quests, item database, hideout, map layers, intel, interactive map settings |
| `crates/tc-vision` | Windows OCR, kit layout reading, short-name matching, name scan, screen capture (memory only) |
| `crates/tc-net` | LAN squad, phone map server, QR codes, Alt+Shift+Click and in-game hotkeys (key-state polling, no hooks) |
| `src-tauri` | The app: IPC dispatch, settings and progress, file watchers, overlay windows, hotkeys, updater, test mode |

- The domain crates (`tc-logs`, `tc-data`, `tc-vision`, `tc-net`) **don't depend on Tauri**. When they need to notify the UI they take a `tc_core::Emit` (`Arc<dyn Fn(&str, Value)>`).
- Blocking work (OCR, layout, scans) runs in `spawn_blocking`.

## UI ↔ Rust
- The UI calls a single Tauri command, `ipc(channel, arg)`. `src/renderer/bridge.js` builds the `window.tq` API on top of it; channel names look like `progress:setQuests` or `data:mapLayers`.
- Events go the other way with `emit` (for example `progress`, `scan-result`, `update-status`). An event can skip the window that caused it.
- Binary data (images, icons) travels as base64 and is turned back into bytes in `bridge.js`.
- Before a page loads, an init script sets `window.__TQ_I18N__` (English dictionary and language) and `window.__TQ_VIEW__` (`main`, `minimap`, `gps`, `finder` or `tip`). All windows load the same `index.html`.
- `src/phone` is the page served to phones by `tc-net`.

## Conventions
- JSON that goes straight to the UI can be `serde_json::Value`. For fixed shapes prefer structs with `#[serde(rename_all = "camelCase")]`.
- User-facing text: `tc_core::T!("Turkish source", n = 3)` in Rust, `T('…')` in the UI. See [i18n.md](i18n.md).
- Tests live next to the code as `#[cfg(test)]` modules; run them with `cargo test --workspace --exclude tarkov-companion`.

## Data on disk
User data lives in `%APPDATA%\tarkov-yardimci` (the folder name comes from the project's first version and is kept so existing progress carries over): `settings.json`, `progress.json`, `raids.json`, backups and the `cache` folder.
