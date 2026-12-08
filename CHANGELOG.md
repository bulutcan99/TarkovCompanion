# Changelog

## 1.1.0 (2026-12-08)
The first stable version. Everyone on a beta moves to it by itself; from now on betas come only with Settings → About → Get beta versions turned on.

- **Season page** (new tab): the current PvP season from tarkov.dev, with its rules for everyone and every personal modifier (icon, effect, points, and which ones can't be picked together). Pick modifiers to plan a build: points start at zero, negative modifiers give points, positive ones cost them, and the page says when a build is short. Builds are kept per season, can be saved by name and shared as a short code. In Season mode, Overview shows your build. When Season 2 reaches tarkov.dev, the page shows it by itself.
- The What's new card shows code and file names properly.
- **Update channels:** you get stable versions only, unless you turn on **Settings → About → Get beta versions** (betas then arrive too). Release notes list the installer's SHA-256.
- **Setup status** in Settings → About: whether the logs and screenshots folders, the quest and item data and the English OCR were found, each with what to do.
- **Export / import profile** (was progress only): also your kits and the page settings kept in the window (saved builds and season builds, favourites, price alerts, filters). Folder paths stay out.
- **Uninstall:** ticking *Delete the application data* now also removes `%APPDATA%\tarkov-yardimci` (progress, settings, backups, cache, logs). Unticked, it stays for a reinstall.
- **Security:** a stricter content security policy for the windows; anything blocked is written to the app log.
- **Docs:** an FAQ and troubleshooting page, a code of conduct and the code signing policy (for signing through SignPath Foundation, not applied for yet).
- **CI:** every push now starts the app and opens every page; UI errors fail the build.

Also in 1.1.0 (first shipped as 1.1.0-beta.18, which was never published):
- **Logs folder:** the game's Logs folder is found where the BSG launcher installed the game (read from its uninstall entry in the registry), not only on drive roots. If it isn't found, the setting stays empty and the app asks for it instead of pointing at a made-up path; a saved folder that no longer exists is replaced by the detected one.
- **Bug reports:** Settings → About has **Report a bug** (opens a GitHub issue with the version and game mode filled in), **Copy diagnostics** (versions, Windows, whether the folders were found, the OCR language and the last log lines, with your profile folder hidden) and **Open log folder**. The app now keeps its own log (`%APPDATA%\tarkov-yardimci\logs\app.log`, about 1 MB) with its errors and crashes; nothing is sent by itself.
- **What's new:** after an update, the app shows what changed in the new version once (also under Settings → About), and the update notes carry the changelog.
- **OCR language:** if Windows has no English text recognizer, the status bar says so and how to add it (item, quest and kit reading is weaker without it).
- **About and privacy:** the About screen lists every place the app goes online (tarkov.dev, GitHub, the wiki, and players.tarkov.dev only with your consent), and says the Recycle Bin option is the one exception to read-only. The README has an honest note on ban risk. Quest photos are credited with the wiki's real license (CC BY-NC-SA); see THIRD_PARTY_NOTICES.md.

## 1.1.0-beta.17 (2026-12-06)
- Overview: the progress cards (Kappa items, quest and hideout items) and Items to collect no longer stay on "Loading…" when the item data was already being loaded by another part of the app. If the data can't be loaded, the cards say so.

## 1.1.0-beta.16 (2026-12-06)
- Quests on the map: clicking a quest takes the map to its first unfinished objective (switching map and floor if needed); clicking an objective, or its ◎, shows that one. The quest's objectives get numbered pins, the chosen one pulses with its zone outlined and its text beside it, and doors the quest needs a key for are marked with the key's name. A bar at the bottom of the map names the quest; ✕ ends it. During a raid a quest from another map doesn't pull the map away.
- Quest card with wiki photos: the quest in focus gets a card at the bottom right of the map with its objectives as steps and the photos from its guide on the Escape from Tarkov wiki (place on the map, building, room, item), captions included and the current map's first. Click one for a large view with the wiki's directions. Fetched in the background for your active quests (so they show at once) and when you open a quest, cached on disk; the large photo starts from the small one and the next ones load ahead; credited to the wiki (CC BY-SA) with a link.
- Map layers: **Extracts** have PMC / Scav / Shared (co-op) chips and **Player spawns** have PMC / Scav chips, so you can show one side only. Exits and spawns for both sides stay while either side is on. Spawn points of the same side that sit together (about 20 m, same floor) are drawn as one icon, so the map stays readable. Exits used by both sides are matched by place, so an exit whose PMC and Scav names differ (often in Turkish) is one marker showing both names; a requirement for one side says which.

## 1.1.0-beta.15 (2026-12-06)
- Easier to use, after a UI review:
  - When the window is too narrow for every page tab, the rest go under **More ▾** instead of disappearing. **Ctrl+0…9** now open the pages in the top bar's order (each tab's tooltip shows its key), and **Ctrl+G** opens Guns.
  - The overlays menu is called **Overlays** (it was "Windows"), the gun builder's hand-build tab is **Build** (it was "Ready-made builds"), and Settings says **Shortcuts** like the rest of the app. The flea page is **Flea market**.
  - Numbers say what they count. Overview: quests and levels say "done" or "built", quest and hideout items count item types complete with the pieces collected below, and Quests shows how many are left. The Items header says item types and missing pieces. English says "1 quest", not "1 quests".
  - The Items detail follows the list: switching tab or filter shows the first item of the new list, not one left from before. Each item's two counters are labelled **Have** and **FiR**.
  - The build generator says when its conditions are left from your last search, with **Reset**, and a gun opened from the list starts on the Build tab.
  - Raids and Raid Intel say when the game's logs folder wasn't found, with **Open settings**, instead of "play a raid". The map's position box says when the screenshots folder wasn't found.
  - **Settings → General → Interface size** (90–130 %) makes the main window bigger or smaller, and the smallest text is a little larger. Voice alerts are in Settings → General now.
  - Dialogs have a ✕, start with the first field focused, keep Tab inside, and keep their buttons visible while the content scrolls (Settings' Save is no longer below the fold). Buttons and fields show a clear focus ring with the keyboard.
  - The map's top-left panel can shrink to the map selector (▴). Starter quests say "any level" instead of "Lv 0", hideout stations at level 1 say "Lv 2 locked", unbuilt stations say "Not built", quests say "unlocks 23 quests", and kit checks say "16h ago" instead of "947 min ago".
- The status bar says **Data: 506 quests · 4998 items** instead of just the numbers, and its tooltip explains that these are all the quests and items loaded from tarkov.dev, not how many you have left.

## 1.1.0-beta.14 (2026-12-06)
- New **Guns** page. The list groups every weapon by caliber or class (or shows a sortable table), with filters for primary/handgun, fire mode (auto, single, burst) and class, and search. Each tile shows the gun as it's sold: fire rate, ergonomics, weight and cheapest price, how many ready-made builds it has and ★ for builds you saved. Prices can count only offers at your trader levels, and the flea market can be left out.
- The **gun builder** has two tabs, **Ready-made builds** (build by hand) and **Build generator**. The build is drawn around the gun's picture, each part in a box where it goes (sights above, barrel side left, grip and stock right, magazine and ammo below) with its icon, short name and ergonomics/recoil badges; click a box to change that part. Also the parts tree with every slot (a part that comes with the gun says so), and bars for ergonomics, vertical and horizontal recoil, accuracy, muzzle velocity (for the ammo you pick) and weight, each with the change from the build you compare with. Click a slot for a table of the parts that fit, with category tabs and columns for ergonomics, recoil, accuracy, velocity, weight, zoom, capacity and price; conflicting parts are greyed out with the reason. Undo and redo, a small history graph of ergonomics and recoil, the gun's **ready-made builds**, **saved builds** with names, **compare** against any saved build, and a **share code** a friend can paste to load the same build. The parts list shows where each part is cheapest, the purchase total (optionally buying the gun with its default parts) and what it sells for to traders.
- The **build generator** finds the best trade-offs between ergonomics, recoil and price for the gun. Set conditions first: suppressor yes/no, scope (none, reflex, up to 4×, long), at least one tactical device, a barrel, a magazine size, only parts you can buy, weight; force or block any part that fits the gun; 🔒 keeps a slot as it is. It draws every best build on an ergonomics × recoil chart coloured by price, with numbered axes, the recommended builds labelled with their ergonomics and recoil, an **All builds** table with every dot's numbers, and a budget slider; click a dot to see that build laid out on the gun under the chart (stats against the build on the gun now, **Put on the gun** to apply it), or pick Balanced, Least recoil, Most ergonomics or the cheapest upgrade on the default. The chart is wide, with axes that fit the builds shown, a line along the best recoil for each ergonomics within the budget, the values of the dot under the mouse below it, and the recommended builds as cards beside it. It runs on this computer in the background, in passes that get wider, for up to two minutes, with a loading panel until it ends (Stop shows what it found so far). Every build has a magazine. Parts nobody sells count at their handbook price (in the builder's parts list too, marked ≈), and switching the game mode clears the results, which were priced in the old mode. Builds of parts that conflict with others aren't lost: on an M4A1 it finds about 340 builds in some 45 seconds, down to 67 % less recoil.
- The Kits page's **Equipment** tab puts a raid loadout together: headwear, face cover, eyewear, headset, body armor, chest rig, backpack and a gun (with the build you made for it). It adds up the weight, the movement, turning and ergonomics penalties, the gun's ergonomics after the gear's penalty, the best head and body armor class, the purchase price and what it all sells for. Click a slot for a table of what fits, grouped by armor class, with durability, protected zones, ricochet, deafening, capacity, penalties, weight and price, filters for the minimum class, weight and penalty, and search. Gear that can't be worn together is handled as in the game: a helmet that blocks the headset or eyewear takes them off, and an armored rig takes off the body armor, and items the game lists as conflicting (an Altyn and most masks and headsets) can't be worn together: once one is on, the others are hidden from the tables (a checkbox shows them, greyed out) and can't be picked. Loadouts can be saved by name.

## 1.1.0-beta.13 (2026-12-06)
- Running the setup wizard again starts over: on Finish, the earlier setup and quests marked by hand are replaced by what this run reads, after a backup. What the logs say stays. **Choose files…** now takes up to 80 screenshots.
- Setup reads your quests from the logs first and tells you how far back they go. When they don't reach the start of your profile, it asks for screenshots of **Traders → Tasks** (with Show completed and Show locked) and reads each new screenshot by itself while the step is open, so you don't have to switch back to the app. Only screenshots taken while the step is open are read, and ones taken in another game mode are skipped (the version label in the corner says the mode). Each row's colour gives the quest's state, so completed quests are filled in too, and quests you can take but haven't taken are no longer counted as active. Quests it isn't sure about wait under **Check these** until you confirm them. Quests before the ones the logs say you finished are now marked completed too.
- Item recognition is F3 only: Alt+Shift+Click and its setting are gone, so nothing watches the mouse any more. F3 (or the key you set in Settings → Shortcuts) works the same, in and out of the game.

## 1.1.0-beta.12 (2026-12-06)
- Kits: a **shopping list** for what the check found missing. Each item shows where it's cheapest (the trader and the loyalty level the offer needs, or the flea market), the price for the count you need, and a total; items are grouped by trader so you visit each once. Click a name to copy it for the flea market search (Ctrl+V); tick what you've bought. You still buy in the game yourself: the app never clicks or buys anything.

## 1.1.0-beta.11 (2026-12-06)
- Updates are your call: a few seconds after the app opens (and every 30 minutes) it checks for a new version and tells you right away, with a Windows notification (held back until you're out of a raid), a message with an **Update now** button, and the **Update** button in the status bar. Nothing is downloaded in the background any more; one click downloads the update, checks its signature, installs it and reopens the app. The "download automatically" setting is gone.

## 1.1.0-beta.10 (2026-12-06)
- Updates reach an app that stays open: it checks for a new version every 30 minutes (was every 6 hours; after a failed check it tries again in 5 minutes), and when the update is downloaded a Windows notification says so, not only a message inside the window, which may be behind the game. The notification waits until you're out of a raid.

## 1.1.0-beta.9 (2026-12-06)
- The app stays out of the game's way: it runs at below-normal priority, together with the WebView processes that draw its pages, and in Windows' efficiency mode (EcoQoS; on hybrid CPUs it prefers the efficiency cores). For a few seconds after F3 or Alt+Shift+Click it runs at full speed so recognition stays quick. Only the app's own processes are changed.
- Much lighter during a raid: the pulsing "In raid" dot in the status bar was an endless animation that made the app redraw every frame, even behind the game (about a quarter of a CPU core plus GPU work in a test). It now pulses three times and stays still; the app uses about 1 % of a core.
- Fixed: the game could stutter when turning with the mouse. Alt+Shift+Click used a low-level mouse hook, which makes Windows pass every mouse movement through the app before the game gets it (worse with high-polling-rate mice). There are no hooks any more: the click and the in-game hotkeys are noticed by reading the key state about 60 times a second, which is never in the way of the game's input.
- Fixed: F10/F9 could not close the minimap or GPS, and the recognition box and the Item finder didn't always hide themselves.
- The minimap and GPS open at once: they are made, hidden, when the app starts and are only hidden when closed, so F10, F9 and F8 no longer wait for the window to load the first time.
- F8 now enlarges the minimap to almost the whole screen and shows the whole map, opening it first if it was closed; press it again to go back to the minimap's own size and your position (or to close it, if F8 opened it). It used to zoom out inside the small minimap.
- Fixed: the minimap and GPS windows could open hidden and never appear (the hotkey then seemed to do nothing), and the GPS showed an empty box around its circle. They also grew a little each time the app started.
- Hotkeys (F10 minimap, F9 GPS, F8 whole map, F3 recognition and the rest) now work while the game is in front. Windows hotkeys don't reach the app there, so the app also looks at the key state about 60 times a second; it counts only while the game's window is in front.
- The position updates within about 0.2 s of a screenshot (the folder was checked once a second).
- Recognition from the item picture works again on highlighted items: the item under the cursor and items the game marks have a cyan glow inside their border and a lighter background, which hid the border and spoiled the comparison. In a test on a 1440p stash screenshot, 13 of 15 items were recognized from the picture alone in under 50 ms each, so the name box is rarely needed.
- Recognition shows an item only when it is sure. An unsure guess (it could be an item you don't have) now shows as Not recognized with the guesses listed, and isn't added to the scan history.
- Recognition reads the picture and the name at the same time, and when the game hasn't drawn its name box yet it looks again every 0.06 s (name only, up to about a second) instead of waiting half a second and starting over.
- Fixed: recognition could name a neighbouring item, because it matched the short names printed on nearby grid tiles (for example Krasavch. next to Aramid fiber fabric); the line around the cursor now only counts full names.
- Faster item recognition: the screen piece around the cursor now goes to the recognizer as compact data instead of ~15 MB of numbers per scan. The time each step took is written to scan-timing.log in the data folder (times only, no images).
- Item lookups are instant: the item data and prices loaded when the app starts stay in memory and are refreshed in the background when you are back in the menu after a raid (and every 30 minutes while you are not in a raid), instead of being downloaded again in the middle of a lookup.
- The recognition box no longer covers the middle of the game: it shows at the top right of the game's screen, next to the minimap when that is open (where the minimap would be otherwise), for 3.5 seconds instead of 7, and always goes away.
- Flea prices use the lower of the 24-hour average and the lowest offer now, so a few odd trades (common in PvP season) don't inflate them; the box says which game mode the price is for.
- Item recognition reads the item's full name from the game's own black hover box when the picture alone isn't enough (for example when that box covers the short name in the item's corner).
- Item recognition by mouse is now **Alt + Shift + left click** by default, because Shift + left click also does something in the game. You can switch back to Shift + left click in Settings → Shortcuts → Mouse recognition.

## 1.1.0-beta.8 (2026-12-05)
- Items: a **price alert** takes one click: a 🔔 shows next to an item's name in the list when you point at it (lit once an alert is set), and the item details have a **Set a price alert** button. Items the flea market doesn't sell have neither. **All items** is now the first tab.
- Right-click an item → **Item info**: the in-game description, a large picture, weight and size, and its stats: damage, penetration and armor damage for ammo, class and durability for armor, what meds heal and cure, fire rate and recoil for weapons, and more. The item details have the same button.
- Overview → Prestige: type your roubles and skill levels next to the conditions the game files don't tell; they turn into ✓ or ✗ and count toward the total. Item conditions use your counts from the app. Values are kept per game mode on this PC.

## 1.1.0-beta.7 (2026-12-05)
- Hotkeys another program holds (often a second copy of the app) no longer bring up a long list: one short line names the keys, and the app quietly tries again every 15 seconds for 10 minutes and says when they work.
- The Kappa items are counted in one place: Overview → Items to collect with the Kappa quests filter (it already held Collector's items). Goals now shows just how many Collector items you have, with a button that opens that list.
- Overview → Items to collect is grouped by item type, the same types as the in-game handbook (Electronics, Valuables, Household materials, Tools…), with the types that have the most items first. Pick one type from the menu above the tiles, or click a type heading to show only that type; the choice is remembered.
- Overview: Ground Zero and Ground Zero 21+ now really show as one map under Next raid; the next quest card no longer repeats how many quests it unlocks under Why.
- The BEAR + USEC picker next to your level is wide enough to show its whole label.

## 1.1.0-beta.6 (2026-12-05)
- Overview → **Items to collect**: every item your unfinished quests and hideout levels still need, as icon tiles with −/+ to update your count right there (Shift-click: 10). Filter by Kappa quests, other quests, hideout, next hideout levels or FiR, search, and hide finished items. The Kappa items under Goals have −/+ too.
- Quest objectives that hand over, plant, mark or find items show those items as small pictures under the objective, with ✓ once your count covers them; click one to open the item.
- **Found in raid (FiR) counts**: items that must be found in raid get a second FiR −/+ counter on Items, in the item details and on Overview. Only FiR items count toward a FiR need (quest hand-ins, Collector); other needs use your non-FiR items first.
- Item details: every quest that needs the item has a **Complete quest** button (the quests before it are offered too), shows the other items that quest asks for, and each hideout level that needs it has **Mark as built**.
- Hideout: marking a level as built (here, in the item details or with the station level picker) also marks the levels it requires, of that station and of other stations.
- Quests: filter the list to quests needed for Kappa or Lightkeeper, or quests that need items, FiR items or keys, and sort by level, XP, progress, quests unlocked or name.
- Items → **Collected**: every item you counted, how much of it still goes toward a need, and the spares beyond your remaining quests and hideout levels with what they sell for.
- **Faction**: pick BEAR or USEC next to your level (per game mode). The other side's faction-only quests, and the items they need, are then left out of every list and count.
- Calmer layout:
  - The top bar's overlay buttons (Minimap, GPS, Item finder, see-through, lock, phone map, squad) moved into one **Windows** menu, with a badge for how many are open. The page tabs are grouped: plan, collect, raid.
  - The quest panel is remembered per page: open on the Map and the Quest tree, closed on the other pages until you open it there (☰ or Ctrl+B). Opening a quest from anywhere still shows it.
  - The quest source line only shows when the data is old; quest cards say "1/3 objectives" instead of a bare percentage.
  - Overview: maps with the same name (Ground Zero and its 21+ version) count as one; the items grid is shorter. Items that must all be found in raid show only the FiR counter.
  - Hideout: the shopping list is folded and remembers it; Kits has one main button; the map's raid plan remembers when you fold it; Raids has a clearer empty state. Traders' Inventory buttons are quieter, and the long Recycle Bin option in Settings wraps instead of scrolling sideways.
- New **Flea** page (Ctrl+9): all your price alerts in one place with the current flea price, your limit and whether it's below; add alerts by searching an item, change or remove them, refresh prices, and a short explanation of how alerts work.
- Fixed: the mode menu and the right-click item menu opened behind the page, so only an empty strip showed.
- Fixed: price alert and trader restock Windows notifications never appeared (the page wasn't allowed to send them); they now go through the app like the other notifications.
- Fixed: pressing Enter in a search or text box no longer closes dialogs or picks the wrong button (in the squad code box Enter now joins instead of hosting); Enter still confirms where a single value is asked, like the price limit or the Scav timer.
- Fixed: switching PvP/PvE while items or the hideout were still loading could show the other mode's data; the mode switch now also reloads your stats.
- Fixed: Raids and Kits stayed stuck on loading when their files couldn't be read; they now show the error with a Retry button. Saving a kit, saving a map marker, copying the squad code and opening the phone map or squad window now tell you when they fail.
- Fixed: a hideout or custom timer that couldn't be set (over 30 timers, or longer than 30 days) failed silently; it now says why.
- Fixed: a new screenshot that arrived while a kit was being read was skipped.
- Layout pass from a Better Design review:
  - Small controls are easier to hit: checkboxes, the ☆ buttons on quests and items, the mode badge, the item +/− buttons and the small links now have a click area of at least 24 px.
  - Spacing in the quest sidebar, trader cards, Raids, Kits and the Flea page is more even.
  - The price alert dialog has one main button: Save. Remove is a quieter button on the left.
  - The Flea page's "how price alerts work" box is now folded and opens on click, and it remembers whether you left it open.
- Fixed: the command palette lost focus when clicking inside it; the Session page showed map ids instead of map names; the Item Finder kept showing the old scan result after you typed a new search; the trader inventory showed the mode id instead of its name; the boss table on Raid Intel was misaligned.

## 1.1.0-beta.5 (2026-12-05)
- Pages use the full window width: Overview's progress cards and the Goals trader groups sit in one row.
- Click the **mode badge** (top right) to switch between PvP, PvP Season, PvE or automatic.
- Items → Items I need: filter by **Kappa quests**, **Other quests**, **Hideout** or FiR only, with the number still missing on each.
- Every item row has a ☆ to watch it. Right-click an item to watch it or set a **price alert**.
- Traders: Inventory and Quest tree are real buttons, with a quest progress bar on each card.
- Quests can be listed with **No grouping**. A quest opened from Overview, the tree or a notification opens the quest panel and is highlighted.
- Scav timer: a toast, a chime and (with voice alerts on) a spoken alert when it's over; the Windows notification now says "Scav ready".
- Fixed: number and text boxes in dialogs ignored the keyboard (only the arrows worked); filters showed on tabs where they don't belong.

## 1.1.0-beta.4 (2026-12-05)
- Traders → **Profitable flips** now lists only trades you can actually make. Items bought from traders aren't found in raid, so they can't go on the flea market; the old "buy from trader, sell on flea" list is gone. Two views instead: **Cheaper than flea** (trader offers at least 500 ₽ below the flea price, items you need first) and **Buy from trader → sell to trader**.
- Status bar: a **Scav** cooldown timer you start yourself (the game doesn't log whether a raid was PMC or Scav), with a Windows notification when it's over, and the **EFT server status** from tarkov.dev, with a notice when a service has problems.
- Overview: a **Prestige** card that checks the next prestige level's conditions (level, quests, hideout) and a **Season** countdown in PvP season mode.
- Items → Watch: a **price alert** per item. You get a notification once when its flea price drops to your limit.
- Kits: the check can also cover the keys and items to plant for your active quests on the selected map.
- The F3 tooltip now says when a scanned key is needed for a quest and whether you have it.
- Fixed: the quest list stopped after 400 quests; currency showed in Items I need; switching PvP ↔ PvE kept the other mode's prices, hideout, traders and Raid Intel; marking earlier quests in the setup wizard or a quest chain counted them as finished today in your weekly pace; quick −/+ clicks could lose a count; a trader loyalty level you never set locked hideout stations.
- Items, hideout, traders and Raid Intel show a **Retry** button when loading fails, and prices refresh every 30 minutes.
- Quest data now loads from json.tarkov.dev first (tarkov.dev's GraphQL API was retired).

## 1.1.0-beta.3 (2026-12-05)
- Optional, off by default: **Settings → General** can move a raid's position screenshots to the Recycle Bin when the raid ends and you are back in the menu. Only screenshots with a position in their name, taken during that raid or its transits, are moved; other screenshots are never touched.

## 1.1.0-beta.2 (2026-12-05)
- New look: a calmer near-black theme with thin borders, quiet tabs, pill chips and small uppercase section labels across every page, dialog and overlay.
- New **Overview** home page: the map with the most work for your active quests, the next quest to take and why, progress toward Kappa and Lightkeeper, items and hideout progress, trader loyalty and your weekly pace. The app opens on the page you used last; a new raid brings the map forward. **Ctrl+0** opens it.
- Quests: favorites on top, hide quests, group the list by map, "opens N" on each card and a **Helps unlock** list in each quest.
- Items → Keys: totals (needed, owned, missing and what they cost, no longer needed), filters and an **Owned** toggle.
- Traders → **Profitable flips**: trader offers that sell for more on the flea market after the fee, per item and per restock, with restock countdowns.
- Overview → **Goals**: every quest on the way to Kappa or Lightkeeper by trader, and the items Collector wants. The pace card adds XP and roubles earned from quests and your latest completions.
- Quest detail: the items and keys its objectives need, and the trader offers and barters it unlocks. Item detail says which quest unlocks buying it.
- Hideout: a station strip with upgrade status, an **Upgrade** button that can take the items off your counts, an active bonuses summary and a filter that hides crafts on busy stations.
- Items → **Watch**: star any item and set a target count; the F3 tooltip tells you when a scanned item is on the list. Keys are grouped by map.
- Map notes: your own notes per map, or for all maps.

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
