# Contributing

Thanks for helping. Bug reports, ideas, translations and code are all welcome.

## Ground rules
These keep players safe from bans and aren't negotiable:
- Never touch the game process, its memory, its network traffic or BattlEye. No injection, no packet capture, no input automation.
- Read only files the game writes to disk (logs, screenshots), read-only.
- Screen captures stay in memory: never written to disk or sent anywhere.
- No paid services or APIs. Game data comes from free [tarkov.dev](https://tarkov.dev) services.
- Don't copy code from RatScanner (Elastic License) or GPL projects. Ideas are fine.

## Getting set up
1. Install the Rust toolchain (`winget install Rustlang.Rustup`) and Node.js.
2. `npm install`, then `npx tauri dev`.
3. Run the tests with `cargo test --workspace --exclude tarkov-companion`.

See [docs/development.md](docs/development.md) for the project layout and test mode, and [docs/architecture.md](docs/architecture.md) for how the pieces fit.

## Pull requests
- Keep each PR to one change, with a short description of what and why.
- Add or update tests for parsers and data code.
- User-facing text goes through `T()` (UI) or `T!` (Rust), with an English entry in `src/locales/en` ([docs/i18n.md](docs/i18n.md)).
- When testing the app, point it at test folders (`TQ_USERDATA`, `TQ_SHOTS_DIR`), never your real Tarkov folders.

## Reporting bugs
Open an issue with the app version (Settings → Privacy & about), your game mode, what you expected and what happened. Remove your account ID and anything personal from screenshots and log lines.
