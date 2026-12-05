# Items, item recognition and kits

## Items page
![Items I need](images/items.png)

Three tabs:
- **Items I need:** every item your unfinished quests and hideout levels require (filter: **All**, **Kappa quests**, **Other quests**, **Hideout**, **FiR only**), with found-in-raid (FiR) counts and prices. Mark how many you've collected with **−/+** (Shift adds 10). The total cost of what's missing is at the top.
- **Keys:** keys your unfinished quests need and their maps, active quests first. Totals at the top: needed, owned, missing, what the missing ones cost and keys you own but no longer need. Keys are grouped by map. Mark the ones you have with **Owned** and filter by needed, missing, owned, in active quests or no longer needed.
- **Watch:** items you starred (☆ in the item panel), each with a target count of your own and an optional **price alert**: you get one notification when the flea price drops to your limit. The F3 tooltip says when a scanned item is on this list, and when a scanned key is needed for a quest and whether you have it.
- **All items:** search everything.

Every row has a ☆ to add it to Watch. Right-click an item to watch it or set a price alert.

## Flea page
The **Flea** page (Ctrl+9) lists your price alerts with the current flea price, your limit and whether the price is at or below it. Search an item to add an alert, or change and remove one. Prices are tarkov.dev's 24-hour flea average for the selected mode, checked when the app starts, every 30 minutes and when you set an alert; the app must be running (the tray is enough). It doesn't watch live listings.

The detail panel on the right shows flea and trader prices, the flea fee, the best place to sell, value per slot, which quests and hideout levels want it, how to get it by barter, which quest unlocks buying it from a trader, and where it's used in barters and crafts.

## Item finder (Ctrl+Shift+F)
In game, **Ctrl+Shift+F** opens a small window on top: type an item name (for example "gpu") to see quest and hideout needs and the price, and mark what you've collected with +/−. **Esc** closes it and returns you to the game. With an empty search box it lists your last 40 scans.

![Item finder](images/finder.png)

## Item recognition (F3 or Alt+Shift+Click)
Hover an item in your inventory, stash or a trader screen and press **F3**, or **Alt + Shift + left click** it (you can switch to Shift + left click in **Settings → Shortcuts → Mouse recognition**). A small tooltip appears next to the cursor with the item name, the best sell price (also per slot), quest and hideout needs, whether it must be found in raid, and your squad's needs. It doesn't take focus or block clicks, and it disappears after 7 seconds.

How it works:
- The app takes a small part of the screen around the cursor, in memory only. It finds the item's frame (1×1, 2×1, rotated…) and compares it with tarkov.dev's item icons. To tell similar items apart (for example M61 / M80 / TCW SP) it also reads the short name in the corner.
- If the icon isn't clear, it reads the text on the cursor's line (for example the title of an item's inspect window) using Windows' built-in OCR, and matches it with item names.
- If it isn't sure, it says so and lists close candidates; pick the right one.
- Item icons are downloaded once on first start ("Scan ready · F3" in the status bar when done).
- You can show the big item finder instead of the tooltip: **Settings → Shortcuts → Show recognized item**. You can also bind a key that opens the last scanned item on the wiki or tarkov.dev.

**Alt+Shift+Click** is noticed by looking at the mouse button and key state (`GetAsyncKeyState`) about 60 times a second. There is no mouse hook: a low-level hook (`WH_MOUSE_LL`, the method [RatScanner](https://github.com/RatScanner/RatScanner) uses) puts the app in the path of every mouse movement and can make the game stutter with high-polling-rate mice. It only **reads** the state: it never blocks or changes a click and never sends input. It reacts only when the foreground window belongs to Escape from Tarkov. Turn it off in **Settings → Shortcuts → Mouse recognition**. If the game runs as administrator, Windows hides its clicks from this app; run the app as administrator too, or use F3.

## Kits (pre-raid check)
![Kits](images/kits.png)

List the gear you take into every raid once (for example "Customs kit": Gamma, 2× 1911 magazines, CMS, Grizzly, Salewa, 2× Morphine). You can keep several kits; ★ marks the active one.

- In game, open **Character → Gear** (or the pre-raid inventory) and take a screenshot. Within a few seconds the app reads it and tells you what's missing, by notification and voice: "Customs kit: 2 missing — Salewa, Morphine 0/2".
- When a match is found or the map is loading, you get a reminder if something was still missing.
- **Shopping list:** under the check result, the missing items are listed by where they're cheapest: the trader (with the loyalty level the offer needs) or the flea market, with the price for the count you need and a total. Click a name to copy it, then paste it into the flea market search with Ctrl+V. Tick ☐ what you've bought; ticked items drop out of the total, and the next check starts a fresh list. You always buy in the game yourself: the app never clicks or buys anything. Prices are tarkov.dev averages, so they can differ a little from the game.
- **Quest items:** when ticked, the check also covers the keys and items to plant for your active quests on the selected map. Keys may sit in a key case, which the screenshot doesn't show.
- **Create a kit from a screenshot** fills a kit from your current gear; remove extras with ✕.
- Items in grids (pockets, rig, backpack, secure container, open cases) are recognized by icon. Items in equipment slots (weapons, armor, helmet, headset, container, knife) and special slots (CMS, compass…) are recognized by their short-name text. The stash on the right and the quick-access bar aren't counted.
- Limits: the inside of a case is only visible while it's open, so open it and take a second screenshot; both are counted together. Ammo counts stacks, not rounds. Weapon parts (scope, magazine on the gun) aren't counted separately.
- Only screenshots taken in menus are used for kits. Raid screenshots go to the map. Images are read on your PC and never sent anywhere.
