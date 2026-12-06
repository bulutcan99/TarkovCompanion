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
The **Flea market** page (Ctrl+6) lists your price alerts with the current flea price, your limit and whether the price is at or below it. Search an item to add an alert, or change and remove one. Prices are tarkov.dev's 24-hour flea average for the selected mode, checked when the app starts, every 30 minutes and when you set an alert; the app must be running (the tray is enough). It doesn't watch live listings.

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

The **Guns** page lists every weapon. **Caliber** groups them by caliber, **Class** by weapon class, **Table** shows a sortable table. Filter by primary weapon or handgun, by fire mode (auto, single, burst; pick several) and by class, or search by name or caliber. Each tile shows the gun as it's sold (its default build): fire rate, ergonomics, weight and the cheapest price. The number in the corner is how many ready-made builds the gun has; ★ means you saved builds for it.

Prices: **Only offers at my trader levels** uses the loyalty levels you set on the Traders page (and quest-locked offers only once the quest is done); untick **Flea market prices** to buy from traders only.

Click a gun to open the builder. It starts from the gun's default build. It has two tabs: **Build**, where you put the build together by hand (and load a ready-made build), and **Build generator**, which searches for builds (below).

- **Layout**: the build drawn around the gun's picture, each part in a box where it goes on the gun: sights, mounts, tactical devices and the charging handle above; barrel, muzzle, gas block, handguard and foregrip on the left; pistol grip, receiver and stock on the right; magazine and ammo below. Each box has the part's icon, short name and badges for its ergonomics (green when it adds, red when it takes away) and recoil (blue when it lowers recoil). Empty boxes show where a scope, muzzle device, stock, foregrip or tactical device could still go; a required slot left empty has a red border. Click a box to open that slot's part table in the slot list below.
- **Stats**: bars for ergonomics, vertical and horizontal recoil, accuracy, muzzle velocity and weight, with the change from the build you compare with (the line on each bar). Ergonomics is the gun's plus every part's (0 to 100); recoil is the gun's times one plus the sum of the parts' recoil percentages, the same as tarkov.dev; the recoil with the chosen ammo is shown next to it. Accuracy is the sum of the parts' accuracy modifiers (the game's MOA formula isn't public, so the app doesn't guess it). Velocity is the ammo's speed changed by the gun's and the parts' velocity percentages. Pick the ammo under the bars.
- **Slots**: the parts tree. Parts that come with the gun say so. Click a slot for a table of the parts that fit, with tabs for the game's part categories (reflex sight, compact reflex sight, assault scope…) and sortable columns: ergonomics, recoil, accuracy, velocity, weight, zoom, magazine capacity and price. Parts that conflict with something already on the gun are greyed out, with the part they conflict with. Swapping a part keeps whatever was mounted on the old one if it also fits the new one. A warning says when a required slot is empty: the gun won't fire like that.
- **Undo / redo** step through your changes; the small graph next to the stats draws ergonomics (green) and recoil (blue) over them.
- **Ready-made build** loads one of the gun's presets from the game. **Save…** names and saves the current build; **Saved** loads one back. **Compare with** sets the build the bars compare against (the default build unless you pick a saved one).
- **Share / import** gives a code for the build (`TCG1.` followed by text). Send it to a friend; they paste it into the same box and click **Load from code**. Parts that no longer fit are dropped.
- **Parts and price** lists the gun and its parts with where each is cheapest (trader and loyalty level, or the flea market), the purchase total and what the parts sell for to traders. **Buy the gun with its default parts** counts the gun's price once and its own parts as free. Click a name to copy it for the flea market search. You buy in the game yourself.

### Build generator

The **Build generator** tab of the builder finds the best trade-offs between ergonomics, recoil and price.

- Conditions: **Suppressor** (any, yes, no), **Scope** (any, none, close/reflex, mid up to 4×, long), **Tactical device** (any, at least one), **Barrel** (any, or one you pick), **Magazine** (keep the current one, or only magazines of a capacity you pick, 10 to 100 rounds), **Only parts you can buy**, **Count weight too**.
- **Blocked / forced**: search any part that fits the gun, then **Block** it (never used) or **Force** it (every build has it). The same ⛔ button is in each slot's part table. 🔒 on a slot keeps its part, and the parts it's mounted on.
- **Generate builds** draws every best build on a chart: ergonomics across, vertical recoil up, colour for the price. A build is shown only if no other, no dearer build beats it on both. The **budget** slider hides builds above it. Click a dot, a recommended build's name or **Show** in **All builds** to see that build below the chart: its stats against the build on the gun now, and its parts laid out around the gun the same way as on the other tab. **Put on the gun** (or **Apply**) puts it on the gun and goes to the Ready-made builds tab (you can undo it). Both axes are numbered and fit the builds shown, so the dots spread over the whole chart. The line joins the best recoil there is for each ergonomics within the budget. Point at a dot to see its ergonomics, recoil, price and part count under the chart. The recommended builds are numbered on the chart and listed as cards beside it with their ergonomics, recoil and price; **All builds** lists every dot with its numbers and price, cheapest first.
- Next to the chart: **Balanced** (one ergonomics point counts the same as 1 % less recoil; ergonomics above 100 counts for nothing), **Least recoil**, **Most ergonomics** and **Cheapest upgrade on the default** (the cheapest build at least as good as the default on both). **Apply** puts one on the gun.
- Prices follow the page's price settings. With **Buy the gun with its default parts** the gun's own parts count as free. Parts that can't be bought are used only when **Only parts you can buy** is off; they count at their handbook price (the game's base price), and the build says how many. The builder's parts list counts them the same way, marked ≈. Prices are those of the game mode chosen at the top (PvP, PvE or the PvP season have their own flea market), and switching the mode clears the generator's results, which were priced in the old one. If no magazine of the chosen size can be bought with your levels, the generator says so.
- Why the dearest build can cost less than on other sites: the dearest dot is simply the cheapest way to the least recoil, and its price depends on where the prices come from. The app takes the lower of the flea market's 24-hour average and the lowest offer now (a single odd sale can push a "last price" far up), counts a flea price only once your level allows that item on the flea market, and counts parts nobody sells (the M203 launcher, for one) at their handbook price, and only when **Only parts you can buy** is off; other sites may put a made-up price on them.
- How it works: going up from the smallest parts, each slot keeps a list of the best ways to fill it, dropping a way that another, no dearer one beats on both ergonomics and recoil, kept apart by which conditions it meets. Parts that conflict are never put together, and the magazine slot is never left empty (a gun without one doesn't fire). A list longer than the search width keeps the best few on each measure and a spread of the rest, so the search runs several passes in the background, wider each time, and every pass adds what it found. Strict passes drop a way only for one that conflicts with nothing more than it does, so builds of picky parts aren't lost; loose passes ignore that when comparing and get wide much faster. A loading panel shows the passes done, the part combinations tried and the builds found so far; the chart appears when the search ends. **Stop and show the results** ends it early with what it found. The panel shows which pass is running and a clock. It stops after the last pass or at two minutes, whichever comes first (a pass still running then is cut off, and what the passes before it found is shown), and starts no wider pass of a kind after one that took over 8 seconds. On an M4A1 with a long scope, a tactical device and a 30-round magazine it finds about 340 builds in some 45 seconds, down to 67 % less recoil; a single quick pass finds about 50.

## Equipment (loadout)

The **Equipment** tab on the Kits page (next to **Kits**) puts a raid loadout together: headwear, face cover, eyewear, headset, body armor, chest rig, backpack and a gun.

- The totals on top: weight, movement speed, turn speed and ergonomics penalties (the sum of the worn items'), the gun's ergonomics after the gear's ergonomics penalty (a percentage of the gun's), the best armor class on the head and on the body, the purchase price and what everything sells for to traders. Items that can't be bought with the page's price settings are counted and left out of the price.
- Click a slot for a table of what fits it, grouped by armor class when sorted by class. Columns depend on the slot: class, durability, protected zones, ricochet chance, deafening, cells (rigs and backpacks), speed / turn / ergonomics penalties, weight and the cheapest price with where to buy it. Filter by the minimum class, the maximum weight and the maximum penalty, show only what you can buy, or search.
- Items that can't be worn together are handled as in the game: a helmet or face cover that blocks the headset or eyewear takes it off (and the table says so before you pick), a face cover that blocks headwear takes the helmet off, an armored rig takes the place of body armor, and items the game lists as conflicting (an Altyn and most masks and headsets, for one) can't be worn together. What you put on first stays: in the other slots' tables, items that don't go with it are hidden (**Show what can't be worn too** lists them, greyed out, with what they clash with) and can't be picked; take the first item off to choose them.
- Armor is counted as sold, with its default plates; the table shows how many plate slots it has.
- The gun counts with the build you made for it on the Guns page; **Edit the build** opens it there, and **← Equipment** comes back here.
- **Save…** keeps the loadout under a name; **Saved loadout** loads one back.

Data comes from tarkov.dev's item list, which the app already keeps for prices; nothing else is fetched.

