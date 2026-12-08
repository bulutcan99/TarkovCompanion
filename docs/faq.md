# FAQ and troubleshooting

## Can I get banned for using it?
Battlestate Games doesn't certify third-party tools, so nobody can promise zero risk. Tarkov Companion is built to stay away from everything anti-cheat looks at: it never reads or writes the game's memory, never injects anything, never sends keys or mouse input to the game and never touches its network traffic or BattlEye. It only reads files the game writes to disk (logs and screenshots). Its full source is in this repository. See [Privacy and safety](privacy-and-safety.md).

## Windows says "Windows protected your PC"
The installer isn't code-signed with a certificate yet, so SmartScreen doesn't know it. Click **More info → Run anyway**. Every update package is still signed with the project's own update key, and the app checks that signature before installing an update. Each release's notes list the installer's SHA-256, so you can check the download (`Get-FileHash TarkovCompanion-Setup-*.exe` in PowerShell). Free code signing through SignPath Foundation is planned ([policy](../CODE_SIGNING_POLICY.md)).

## The status bar says "No logs folder"
The app looks for the game where the BSG launcher installed it, then in the usual places on every drive. If your game is somewhere else, open **Settings → General → Logs folder** and pick the `Logs` folder inside the game folder (Steam: `…\steamapps\common\Escape from Tarkov\build\logs`). **Settings → About → Setup status** shows what was found.

## My position doesn't update
Position comes from the file names of the screenshots you take in a raid (your screenshot key, `PrtScn` by default). Check that:
- **Settings → General → Screenshots folder** points at `Documents\Escape from Tarkov\Screenshots`.
- OneDrive isn't moving the Documents folder's screenshots to the cloud (OneDrive → Settings → Backup → Documents).
- You take the screenshot in a raid, not in the menu.

## Item recognition (F3) reads names badly
It uses Windows' own text recognition. If the English recognizer isn't installed, the status bar says **Scan: no English OCR**. Add it in **Windows Settings → Time & language → Language & region → Add a language → English (United States)**, then restart the app. Also check that the game runs at a normal UI scale.

## A hotkey doesn't work in game
The app registers its keys with Windows; the game never receives them. If another program already uses a key, pick a different one in **Settings → Shortcuts**. Don't pick a key you use in the game.

## Data doesn't load / "Couldn't load the item data"
Game data comes from tarkov.dev. If tarkov.dev is down or you're offline, the app uses what it cached last (for hours to days). Check that [tarkov.dev](https://tarkov.dev) opens in your browser and try again later.

## How do I report a bug?
**Settings → About → Report a bug** opens a GitHub issue. **Copy diagnostics** puts the version, Windows version, the folders it found and the last log lines on your clipboard (your user folder is hidden) for you to paste in. Nothing is sent by itself. The log file is in `%APPDATA%\tarkov-yardimci\logs`.

## How do I move to a new PC or start a new wipe?
**Settings → General → Export profile** saves your progress, kits and page settings (saved builds, favourites, price alerts) to one file; **Import profile** on the new PC restores them. For a new wipe or prestige, **Reset progress** clears only the current game mode, after a backup.

## How do I uninstall it and remove my data?
Uninstall from Windows Settings → Apps. Tick **Delete the application data** in the uninstaller to remove your progress and settings too (`%APPDATA%\tarkov-yardimci`); leave it unticked to keep them for a reinstall.

## Do I get beta versions?
Not unless you want them: **Settings → About → Get beta versions**. Without it you only get stable releases.
