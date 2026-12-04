# Changelog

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
