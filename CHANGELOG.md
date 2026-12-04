# Changelog

## Unreleased
- New look: a calmer near-black theme with thin borders, quiet tabs, pill chips and small uppercase section labels across every page, dialog and overlay.
- New **Overview** home page: the map with the most work for your active quests, the next quest to take and why, progress toward Kappa and Lightkeeper, items and hideout progress, trader loyalty and your weekly pace. The app opens on the page you used last; a new raid brings the map forward. **Ctrl+0** opens it.
- Quests: favorites on top, hide quests, group the list by map, "opens N" on each card and a **Helps unlock** list in each quest.
- Items → Keys: totals (needed, owned, missing and what they cost, no longer needed), filters and an **Owned** toggle.
- Traders → **Profitable flips**: trader offers that sell for more on the flea market after the fee, per item and per restock.

## 1.1.0-beta.1 (2026-12-05)
First public beta of the Rust version. Please report problems in [Issues](https://github.com/bulutcan99/TarkovCompanion/issues).
- Rewritten in Rust with Tauri 2. The installer is about 5 MB instead of 80 MB.
- Item and quest text recognition now uses Windows' built-in OCR, about 10× faster.
- Shift+Click recognition runs inside the app; no separate helper program.
- Signed automatic updates through GitHub Releases.
- English documentation with screenshots in `docs/`.
- Fixed: an empty update button in the status bar, and the item finder's empty-state hint layout.

## 1.0.0
- First version (Electron): position from screenshots, quest tracking from logs, map layers, overlays, item recognition, kits, hideout, traders, raid history, Raid Intel, squad and phone map.
