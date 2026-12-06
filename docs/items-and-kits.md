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

## Item recognition (F3)
Hover an item in your inventory, stash or a trader screen and press **F3** (change the key in **Settings → Shortcuts**). A small tooltip appears next to the cursor with the item name, the best sell price (also per slot), quest and hideout needs, whether it must be found in raid, and your squad's needs. It doesn't take focus or block clicks, and it disappears after 7 seconds.

How it works:
- The app takes a small part of the screen around the cursor, in memory only. It finds the item's frame (1×1, 2×1, rotated…) and compares it with tarkov.dev's item icons. To tell similar items apart (for example M61 / M80 / TCW SP) it also reads the short name in the corner.
- If the icon isn't clear, it reads the text on the cursor's line (for example the title of an item's inspect window) using Windows' built-in OCR, and matches it with item names.
- If it isn't sure, it says so and lists close candidates; pick the right one.
- Item icons are downloaded once on first start ("Scan ready · F3" in the status bar when done).
- You can show the big item finder instead of the tooltip: **Settings → Shortcuts → Show recognized item**. You can also bind a key that opens the last scanned item on the wiki or tarkov.dev.

F3 also works while the game is in front: the app looks at the key state (`GetAsyncKeyState`) about 60 times a second and reacts only when the foreground window belongs to Escape from Tarkov. There is no keyboard or mouse hook, and no input is ever sent to the game.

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

## Guns page

The **Guns** page lists every weapon with its class, caliber, ergonomics, vertical / horizontal recoil, fire rate and the cheapest place to buy it. Search by name or caliber, filter by class and sort by name, ergonomics, recoil or price. The numbers are for the bare gun.

Click a gun to open the builder. It starts from the gun's default build (the parts it's sold with).

- Each slot shows the part in it, with what it does (for example `+5 ergo -1.5% recoil`). Click a slot to list the parts that fit it; sort them by ergonomics, recoil or price, or search. Parts that conflict with something already on the gun are greyed out, with the part they clash with. ✕ takes a part off, with everything mounted on it.
- Swapping a part keeps whatever was mounted on the old one if it also fits the new one.
- The cards on top show ergonomics, vertical and horizontal recoil, weight and total price, with the change from the default build. Ergonomics is the gun's plus every part's; recoil is the gun's times one plus the sum of the parts' recoil percentages, the same as tarkov.dev's preset numbers.
- A warning says when a required slot (for example the pistol grip or the magazine on some guns) is empty: the gun won't fire like that.
- The shopping list groups the gun and its parts by where each is cheapest: a trader (with the loyalty level the offer needs) or the flea market. Click a name to copy it for the flea market search. You buy in the game yourself.
- Builds are saved per gun on this computer. **Default build** puts the gun back the way it's sold; **Remove all** strips it.

### Meta build

**Meta build** in the builder looks for the best builds for the gun. Set a budget for the parts (empty means no limit) and whether flea market prices count, then **Generate builds**. You get up to four builds, each with its ergonomics, vertical / horizontal recoil, number of parts and price; **Apply** puts one on the gun (your old build is replaced).

- **Balanced**: the most ergonomics plus recoil reduction (one ergonomics point counts the same as 1 % less recoil). **Least recoil** and **Most ergonomics** push one side. **Cheapest upgrade on the default**: the cheapest build that is at least as good as the gun's default build on both.
- Ergonomics above 100 counts for nothing, as in the game.
- 🔒 on a slot keeps its part (and the parts it's mounted on); ⛔ next to a part in a slot's list blocks it, and blocked parts show above the results, where a click unblocks them. The magazine stays as it is, so a build doesn't win ergonomics with a 10-round magazine.
- Only parts you can buy are used (from a trader at any loyalty level, or the flea market if it's ticked and open at your level). The budget covers the parts, not the gun.
- How it works: going up from the smallest parts, each slot keeps a short list of the best ways to fill it, dropping any way that another, no dearer one beats on both ergonomics and recoil. Parts that conflict are never put together. A few ways are kept per step, so it's very close to the best but not guaranteed to be.

Data comes from tarkov.dev's item list, which the app already keeps for prices; nothing else is fetched.

