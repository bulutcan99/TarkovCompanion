# Tarkov Companion

A free, open-source (MIT) desktop companion for Escape from Tarkov. The UI is English by default; Turkish can be picked in **Settings → General → Language**. The detailed manual is in Turkish ([README.md](README.md)).

## Safety rules
- It **never touches** the game process, its memory, its network traffic or BattlEye. No injection, no simulated keys or mouse input.
- It only **reads** files the game writes to disk: the `Logs` folder and screenshots. Raid screenshots are used by **file name** only (position). Menu screenshots are read as images only for the kit check and the quest import, on this PC, and are never changed or uploaded.
- Item recognition (F3 / Shift+Click) grabs a small screen region around the cursor when you press the key. It is processed in memory, never saved or sent anywhere.
- Online data comes only from the free tarkov.dev services, plus a version check against GitHub Releases for updates. The optional wipe stats send your account id to players.tarkov.dev only if you tick the consent box.
- Your progress stays on this PC (`%APPDATA%\tarkov-yardimci`).

## Features
- **Position from screenshots:** take a screenshot in game and see where you stand and which way you face, with the floor picked automatically and the nearest extracts.
- **Quest tracking from logs** (PvP, PvE and PvP Season are kept apart).
  - Objective counters, a quest tree and suggested quests.
  - "New quest unlocked" notices.
  - Import of your active quests from a screenshot of the in-game Quests screen (local OCR).
- **Map layers:** extracts, transits, spawns, locked doors, containers, loose loot and your own markers.
- **Overlays:** minimap, GPS and item finder (Borderless mode).
- **Item recognition:** F3 or Shift+Click shows a cursor tooltip with price, quest and hideout needs, plus a scan history and quick links.
- **Items, hideout and traders:**
  - an items page;
  - hideout builds and craft profit, the Bitcoin farm and craft timers;
  - trader restock countdowns and trader inventories.
- **Raid history:** raids read from the logs, with time spent in raids, queue and load times.
- **Raid Intel:**
  - session info: queue time per map, server region, ping and packet loss, flea sales and insurance returns;
  - boss spawn chances and the latest Goons sighting;
  - an ammo chart showing penetration against armor classes.
- **Kits (pre-raid check):** list the gear you take into every raid. When you screenshot your inventory (Character → Gear), the app tells you what's missing, by toast and voice, and reminds you again when a match is found. You can also create a kit straight from a screenshot. Open cases (injector, documents) need their own screenshot; ammo counts stacks, not rounds.
- **Voice alerts:** match found, raid started, 10/5/2 minutes left, flea item sold. They use Windows' built-in speech, with no internet needed.
- **Squad sharing over LAN** with no external server, and a **phone map** (QR code, view only).

## Install and run
- Run `TarkovCompanion-Setup-<version>.exe`. It is unsigned, so SmartScreen may warn you: **More info → Run anyway**.
- **Automatic updates:**
  - The installed app checks GitHub Releases 15 s after launch and every 6 hours after that.
  - A new version downloads in the background; you can restart to install it, or it installs when you quit. Progress is kept.
  - You can turn this off in Settings → Privacy & about.
- **Releasing:**
  1. Bump the version in `src-tauri\tauri.conf.json` and `Cargo.toml`.
  2. Run `build-installer.ps1`.
  3. Create a GitHub Release tagged `v<version>`.
  4. Upload the Setup exe, its `.sig` file and `latest.json` from `dist\`.

  Updates are signed with `%USERPROFILE%\.tauri\tarkov-companion.key`. Never commit that file, and back it up: without it, installed apps will not accept new versions.
- For development: run `npx tauri dev` in this folder (needs the Rust toolchain). The UI is in `src/renderer`, the app in `src-tauri`, and the logic in the Rust crates under `crates/`.

## Limits
The game does not log raid results (survived or killed) or the extract name, so these are not shown. The flea-market and insurance message formats were written from documentation and have not yet been confirmed against a real log.

## Developers
- `cargo test --workspace --exclude tarkov-companion` runs the Rust tests: parsers, squad, phone, data, OCR and kits. See `docs/rust-port.md`.
- Translations: Turkish source strings are the keys, and English lives in `src/locales/en/*.json`. See `docs/i18n.md`.
- Self-test mode: see the "Geliştirici" section in README.md (`TQ_SELFTEST`, `TQ_LANG=en|tr`, …).

Map art and projection come from [tarkov.dev](https://tarkov.dev). This project is not affiliated with Battlestate Games.
