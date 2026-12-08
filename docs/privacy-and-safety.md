# Privacy and safety

## What the app never does
- It never touches the game process, its memory, its network traffic or BattlEye.
- No injection, no reading game memory, no packet capture.
- It never sends keys or mouse input to the game and never automates anything in it.

## What it reads (read-only)
| Source | What is used |
|---|---|
| `Documents\Escape from Tarkov\Screenshots` | Raid screenshots: the **file name** only (position and rotation). Menu screenshots: read as images on your PC for the kit check and quest import; never changed or uploaded. |
| The game's `Logs` folder | Map loading, quest events, game mode, queue times, server region and ping, flea and insurance messages, raid start and end. |
| | **One opt-in exception:** with **Settings → General → move position screenshots to the Recycle Bin** turned on (off by default), when a raid ends and you are back in the menu, that raid's position screenshots are moved to the Recycle Bin. Only files with a position in their name, taken during that raid (or its transits), are moved; never deleted for good, other screenshots never touched. |
| The screen around your cursor | Only when you press the recognition key (F3). Processed in memory, never saved or sent. |

## What goes online
- Game data from free [tarkov.dev](https://tarkov.dev) services: api.tarkov.dev, json.tarkov.dev, assets.tarkov.dev, and tarkov.dev's map settings on GitHub. The season dates and EFT server status also come from json.tarkov.dev. Nothing about you is sent.
- A version check against GitHub Releases for updates (can be turned off).
- **Quest photos:** for your active quests (in the background, so they show at once) and when you open a quest on the map, its guide page is read from the Escape from Tarkov wiki (escapefromtarkov.fandom.com) and its photos from the wiki's image host (static.wikia.nocookie.net). Only the quest's page name and the photo addresses are sent; the page is kept for 7 days and the photos for 30 days in `cache`.
- **Optional wipe stats:** your account ID goes to players.tarkov.dev only if you tick the consent box.
- Squad and phone traffic stay between your own devices; there's no server in the middle.

## Where your data lives
Everything is on your PC in `%APPDATA%\tarkov-yardimci`:
- `progress.json`: quests, objectives, hideout, items (per game mode)
- `raids.json`: raid history
- `settings.json`, `markers`, `kits`, `backups\`, `cache\` (tarkov.dev data and item icons)
- `logs\app.log`: the app's own errors (about 1 MB; two older files are kept), for bug reports. Nothing in it is sent anywhere. **Settings → About → Copy diagnostics** puts a summary on your clipboard for you to paste into a report: versions, whether the folders were found, the OCR language and the last log lines, with your profile folder written as `%USERPROFILE%`.

## Verified file formats (Tarkov 1.3.5.1)
- Screenshot: `2026-09-17[23-24]_209.82, 4.66, 309.25_-0.00047, -0.99960, 0.02335, -0.01596_13.81 (0).png` → date[HH-MM]_x, y, z_rotation (quaternion)_…
- Map: `application_000.log` → `scene preset path:maps/customs_preset.bundle rcid:bigmap…`
- Quests: `push-notifications_000.log` → `ChatMessageReceived` JSON; `message.type` 10 = started (11 = failed, 12 = completed), `templateId` = quest ID.

## Data source note
Quest, item and price data come from the json.tarkov.dev files the tarkov.dev site uses itself; tarkov.dev's GraphQL API is used only if those can't be reached (both free). Data is cached for 6 hours.
