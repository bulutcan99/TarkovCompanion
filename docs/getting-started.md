# Getting started

## Install
1. Download `TarkovCompanion-Setup-<version>.exe` from [Releases](https://github.com/bulutcan99/TarkovCompanion/releases).
2. Run it and pick a language and install folder. It installs for your Windows user only, with Start menu and desktop shortcuts.
3. The installer isn't code-signed yet, so SmartScreen may say "Windows protected your PC": **More info → Run anyway**.

Uninstall from **Settings → Apps**. Your progress in `%APPDATA%\tarkov-yardimci` is kept, so a reinstall picks up where you left off.

**In game:** set **Display mode: Borderless** if you want the overlays. In "Fullscreen" mode Windows can't draw any window on top of the game.

## The setup wizard
The game doesn't write your full quest list to its logs. It only logs quests as they start, complete or fail, and it deletes old logs (the launcher's "Clear Cache" does too). So the first time you open the app, a short wizard asks for:

1. **Folders:** the game's `Logs` folder and your `Screenshots` folder. Both are usually found automatically.
2. **Your level:** the *Available* quest list is filtered by it.
3. **Your quests.** The wizard first shows what the logs already hold (sessions, active, completed and failed quests). If they reach back to the start of your profile (a first quest such as Debut is in them), just check the list and press **Finish**.
   If they don't, it says from which date they start and asks for one screenshot pass: open **Traders → Tasks** in game, tick **Show completed** and **Show locked**, open the sub-quests with the arrows on the left, then pick each trader and press your screenshot key (scroll and press it again if the list is long). You don't need to come back to the app: while this step is open it reads every new screenshot by itself, on your PC (older screenshots are left alone, and screenshots taken in another game mode are skipped). Each row's colour tells the quest's state: blue-grey is completed, brown is active, a green tick means you can take it, red with a lock is locked. Active quests go to your active list, completed ones to **To be marked completed**; quests it isn't sure about wait under **Check these** until you press **Active**, **Completed** or **Neither**. Position screenshots taken in raid are skipped. **Choose files…** reads older screenshots, and you can also search by name; remove a wrong one with ✕.
   Every quest before an active or completed one is counted as completed, and a quest the screen shows as not taken is no longer active.

After that, the app follows the logs. You can reopen the wizard from the **Setup wizard** button in the left panel. Running it again starts over: on **Finish** the quests from the earlier setup and the ones you marked by hand are replaced by what this run reads (a backup is made first, in Settings → Progress); what the logs say stays.

## Your first raid
1. Start a raid. The map is picked from the logs (or choose it at the top of the map).
2. Press your screenshot key (PrtScn by default). An arrow shows your position and the way you face; on maps with floors, the floor is picked for you.
3. The position card shows the **3 nearest extracts** (straight-line distance and a direction arrow; switch between PMC and Scav). Screenshots from the same raid are drawn as a dashed trail.

![Main window](images/map.png)

## Around the main window
- **Overview:** the home page: next map, next quest, progress and weekly pace ([Quests](quests.md#overview)).
- **Top bar:** pages, search, overlay buttons, phone, squad, and the game mode badge.
- **Search (Ctrl+K or /):** pages, commands (open minimap or GPS), maps, quests, traders, hideout stations and about 5,000 items.
- **Shortcuts:** ☰ or **Ctrl+B** hides the quest panel, **Ctrl+0…9** open the pages in the order of the top bar (Overview is Ctrl+0), **Ctrl+G** opens Guns, **?** lists all shortcuts. Hover a page tab to see its key. When the window is too narrow for every tab, the rest are under **More ▾**. **Settings → General → Interface size** makes everything bigger or smaller.
- **Game mode:** click the mode badge at the top right to switch between PvP, PvP Season, PvE or automatic (from the logs). Quests and progress are kept separately for each mode.
- **Status bar:** whether the game is running and you're in a raid (and for how long), whether the logs and screenshot folders are working, when the last screenshot came in, and whether data has loaded. Click a red item to open Settings. **Scav** starts a Scav cooldown timer (you start it yourself, since the logs don't say whether a raid was PMC or Scav) and notifies you when it's over. **Servers** shows the EFT server status from tarkov.dev and warns you when a service has problems.
- **Notifications** stack at the bottom right. Quest notices have a **Show** button. Hovering keeps them open.

## Settings (⚙)
- **General:** language, game mode (auto or fixed), folders, the setup wizard, progress and backups.
- **Shortcuts:** overlay keys and the item recognition key (F3).
- **Privacy & about:** update check, optional wipe stats.

## Progress, backups and a new wipe
In **Settings → General → Progress and backups**:
- Your progress is backed up the first time you open the app each day (last 10 days, in `%APPDATA%\tarkov-yardimci\backups`).
- **Export / Import** saves your progress to one JSON file or restores it on another PC. The current state is backed up before an import.
- **New wipe / prestige** resets quests, objectives, hideout and item progress for the active mode only, and can keep your level. A backup is taken first. Other modes, raid history, markers and settings don't change.

## Updates
The installed app checks GitHub Releases a few seconds after launch and every 30 minutes. When there's a new version you get a Windows notification (held back until you're out of a raid), a message with an **Update now** button, and a green **Update** button in the status bar. Nothing is downloaded until you click one: then the update downloads, its signature is checked, it installs and the app reopens. Progress is kept. **Settings → Privacy & about** has a **Check now** button.
