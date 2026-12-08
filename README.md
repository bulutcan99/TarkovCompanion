# Tarkov Companion

[![CI](https://github.com/bulutcan99/TarkovCompanion/actions/workflows/ci.yml/badge.svg)](https://github.com/bulutcan99/TarkovCompanion/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/bulutcan99/TarkovCompanion?include_prereleases)](https://github.com/bulutcan99/TarkovCompanion/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform: Windows](https://img.shields.io/badge/platform-Windows%2010%2F11-lightgrey)

A free, open-source (MIT) desktop companion for **Escape from Tarkov** on Windows. It shows where you stand on the map, tracks your quests from the game's logs, recognizes items under your cursor, and checks your kit before a raid. It never touches the game.

![Main window: map with your position, quest panel and layers](docs/images/map.png)

**English by default.** Turkish is built in: **Settings → General → Language**. [Türkçe kılavuz](README.tr.md)

## Safe by design
- It **never touches** the game process, its memory, its network traffic or BattlEye. There is no injection and no simulated key or mouse input.
- It only **reads** files the game writes to disk: the `Logs` folder and your screenshots. Raid screenshots are used by **file name** only, which holds your position.
- Item recognition looks at a small part of the screen around your cursor, only when you press the key. It is processed in memory and never saved or sent.
- It goes online only for: game data from the free [tarkov.dev](https://tarkov.dev) services (and tarkov.dev's map settings on GitHub), update checks against GitHub Releases, quest photos from the [Escape from Tarkov wiki](https://escapefromtarkov.fandom.com), and, only if you allow it, wipe stats from players.tarkov.dev. Your progress stays on your PC.
- The one opt-in exception to read-only: if you turn it on, a raid's position screenshots are moved to the Recycle Bin when the raid ends (off by default).

**A fair warning:** Battlestate Games doesn't certify third-party tools, so nobody can promise that using one carries no risk. This app is built to stay well away from what anti-cheat looks at (no game memory, no injection, no input), and you can read every line of its code here. You use it at your own risk.

More: [Privacy and safety](docs/privacy-and-safety.md).

## Features
| | |
|---|---|
| **Position from screenshots** | Press your screenshot key in game and see where you are, which way you face, the floor, and the nearest extracts. |
| **Overview** | Which map to play next for your active quests, the next quest to take, progress toward Kappa and Lightkeeper with every quest and item still left, trader loyalty and your weekly pace. |
| **Quest tracking from logs** | PvP, PvE and PvP Season tracked apart. Objective counters, quest tree, suggested quests, favorites, grouping by map, "new quest unlocked" notices, and import of active quests from a screenshot. |
| **Map layers** | Extracts, transits, spawns, locked doors and keys, containers, loose loot, hazards, your own markers and notes per map. |
| **Overlays** | Minimap, GPS (heading-up, line to your next objective) and an item finder, on top of the game in Borderless mode. |
| **Item recognition** | F3 on an item shows price, quest and hideout needs next to your cursor. |
| **Kits** | List the gear you take into every raid. Screenshot your inventory and the app tells you what's missing. An Equipment tab adds up a raid loadout: weight, movement and ergonomics penalties, armor classes and price, with a gear table per slot. |
| **Guns** | Every weapon by caliber or class, with fire-mode and class filters and the price at your trader levels. A builder with stat bars (ergonomics, recoil, accuracy, velocity, weight), a part table per slot, undo, ready-made and saved builds, compare and share codes, and a build generator that charts the best ergonomics × recoil × price builds under your conditions (suppressor, scope, barrel, magazine, forced or blocked parts). |
| **Items, hideout, traders** | What you still need, a watch list with targets, keys by map, which quest unlocks an item, hideout upgrades that take items off your counts, craft profit per hour, Bitcoin farm, restock timers, trader inventories, trader offers cheaper than the flea market, flea price alerts. |
| **Raid history and Raid Intel** | Raids and time spent from the logs, queue times, server region and ping, boss spawn chances, ammo chart. |
| **Season planner** | The current PvP season's rules and every personal modifier with its points; plan a build within the point budget, save it and share it as a code. |
| **Squad and phone** | Share positions and needs with friends over your own network (no server), or view the map on your phone. |

<p>
  <img src="docs/images/gps.png" alt="GPS overlay" height="260">
  <img src="docs/images/minimap.png" alt="Minimap overlay" height="260">
  <img src="docs/images/finder.png" alt="Item finder overlay" height="260">
</p>

## Get it
1. Download `TarkovCompanion-Setup-<version>.exe` from [Releases](https://github.com/bulutcan99/TarkovCompanion/releases).
2. Run it. The installer isn't code-signed yet, so Windows SmartScreen may warn you: **More info → Run anyway**. Each release lists the installer's SHA-256 if you want to check the download.
3. The setup wizard asks for your level, reads your quests from the logs and, when the logs don't go back far enough, from screenshots of the Tasks screen; after that the logs keep things up to date.

Updates are one click: the app checks GitHub Releases, tells you when a new version is out, and when you click Update it downloads it, verifies its signature, installs it and reopens.

## Documentation
- [Getting started](docs/getting-started.md): install, setup wizard, first raid, progress and backups
- [Map, overlays and position](docs/map-and-overlays.md)
- [Quests](docs/quests.md)
- [Items, item recognition and kits](docs/items-and-kits.md)
- [Hideout, traders, raids and Raid Intel](docs/hideout-traders-intel.md)
- [Squad and phone map](docs/squad-and-phone.md)
- [Privacy and safety](docs/privacy-and-safety.md)
- [FAQ and troubleshooting](docs/faq.md)
- [Development](docs/development.md): building, testing, releasing

## Contributing
Bug reports, ideas and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). In the app, **Settings → About → Report a bug** opens an issue. Security issues: [SECURITY.md](SECURITY.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## Limits
The game doesn't log raid results (survived or killed), kills or the extract name, so those aren't shown. Position updates only when you take a screenshot; it isn't live.

## License and credits
MIT. Map art, projections and game data come from [tarkov.dev](https://tarkov.dev) (open source). Quest photos and their captions come from the [Escape from Tarkov wiki](https://escapefromtarkov.fandom.com) under [CC BY-NC-SA](https://www.fandom.com/licensing); the app credits the wiki beside them. Built with [Tauri](https://tauri.app) and [Leaflet](https://leafletjs.com). Details: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
The item-scan idea comes from [RatScanner](https://github.com/RatScanner/RatScanner); no code was copied.
This project is not affiliated with Battlestate Games.
