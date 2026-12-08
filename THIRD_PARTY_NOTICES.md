# Third-party notices

Tarkov Companion is MIT-licensed (see [LICENSE](LICENSE)). It uses data, images and software from these projects:

## Data and images

| Source | Used for | Terms |
|---|---|---|
| [tarkov.dev](https://tarkov.dev) (the-hideout) | Quests, items, prices, hideout, traders, maps, map art, item icons, seasons, server status | Free community API; the API's source is [GPL-3.0](https://github.com/the-hideout/tarkov-api), the site's source is [MIT](https://github.com/the-hideout/tarkov-dev). The app fetches the data at run time and caches it on your PC; it doesn't ship it. |
| [Escape from Tarkov wiki](https://escapefromtarkov.fandom.com) | Quest guide photos and their captions on the map's quest card | [CC BY-NC-SA](https://www.fandom.com/licensing): credited beside the photos with a link to the page; non-commercial use only. Fetched at run time, cached on your PC. |
| Community map drawings (via tarkov.dev) | Map backgrounds | Each map's author is named in the map's bottom-right corner. |

Game names, item names, icons and map art belong to Battlestate Games. This project is not affiliated with or endorsed by Battlestate Games.

## Software

- [Tauri](https://tauri.app): MIT / Apache-2.0
- [Leaflet](https://leafletjs.com): BSD-2-Clause
- The Rust crates listed in `Cargo.lock` (mostly MIT / Apache-2.0). To list each crate's license: `cargo install cargo-license`, then `cargo license`.

## Ideas

The item-scan approach is inspired by [RatScanner](https://github.com/RatScanner/RatScanner). No code was copied.
