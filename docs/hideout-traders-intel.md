# Hideout, traders, raids and Raid Intel

## Hideout
![Hideout](images/hideout.png)

**Build** tab:
- A **station strip** at the top shows every station with its level: ready to upgrade, missing items, locked or maxed. Click one to jump to it.
- **Upgrade** raises a station by one level. With **deduct items on upgrade** ticked, the items it needs are taken off your collected counts first.
- **Active bonuses** lists what all your built stations give you together.
- Pick each station's current level once (saved per game mode). You see the items the next level needs (FiR = found in raid), station / trader loyalty / skill requirements (✓/✗), build time and approximate cost. Stations you can build now have a green frame.
- **Shopping list** at the top adds up everything every station's next level needs.
- Each station shows its current bonuses ("Now") and what the next level adds ("You gain").
- **Bitcoin farm calculator:** time per BTC, BTC and income per day, and how many days your GPUs take to pay for themselves.

**Crafts** tab: crafts you can run, sorted by profit per hour. Cost is the cheapest way to buy the inputs (flea or trader); value is the best sale (after the flea fee, or to a trader). Tools aren't counted. **Hide busy stations** leaves out crafts on stations that have a timer running. Below the flea market unlock level, only trader prices are used.
When you start a craft in game, press **Started**: a timer begins and you get a Windows notification when it's done (the app must be running). **+ Timer** adds your own timer, for example for the Scav Case or the water collector.

Limits: times are base times (Hideout Management, fuel and GPU count change them); the flea fee is approximate; the game doesn't log craft starts, so timers are started by hand. Prices come from json.tarkov.dev, refreshed every 3 hours.

## Traders
![Traders](images/traders.png)

Restock countdowns (tarkov.dev's estimate; tick "notify" for a Windows notification), your loyalty level and what the next one needs, and how many of the trader's quests you've done.
**Profitable flips** (the second tab) lists only trades you can make. Items bought from traders aren't found in raid (FiR), so they can't be sold on the flea market. Two views:
- **Cheaper than flea:** trader offers at least 500 ₽ below the flea price, items you still need first. Buy these from the trader instead of the flea market.
- **Buy from trader → sell to trader:** offers another trader buys back for more. Traders usually price things so this doesn't happen, so the list is often empty.

The traders' restock countdowns are shown above the list. Offers locked by your loyalty level or a quest are marked; set your loyalty levels so this is right. Flea prices are tarkov.dev's 24-hour average, so check the price in game before buying a lot.

**Inventory** opens everything the trader sells: cash and barter tabs, search, "only unlocked". Each row shows the loyalty level, quest lock and purchase limit. Items cheaper than flea are marked, and so are items you need. Barters show profit or loss.

## Raid history
The **Raids** page lists raids read from the game logs (map, mode, start and end time, length), grouped by day. At the top: raid count, total time in raids, average raid, average queue and loading, most played map; then counts and time per map. While you're in a raid it shows "In raid now: … · 8 min". Filter by this mode or all, and by the last 7 days, 30 days or everything.

- Raid length runs from the moment you spawn (`GameStarted`) to the return to the menu.
- If the game closes during a raid the end is unknown; cancelled matches don't count.
- Raids are kept in `%APPDATA%\tarkov-yardimci\raids.json`, so history survives when the game or "Clear Cache" deletes old logs.
- **Wipe stats (optional):** raid count, survival rate, K/D, kills, longest streak and play time come from your public player profile on tarkov.dev, not from the logs. Your account ID is sent **only if you tick the consent box**. **Find in logs** finds the ID on your PC without sending it; **Revoke** stops it.

## Raid Intel
![Raid Intel: bosses](images/intel.png)

- **Session** (from the logs): last queue time and average per map, your server's region and city, ping and packet loss, flea sales and income in the last 24 hours, insurance returns.
- **Bosses:** spawn chance per map, locations and guards; the map where the Goons were last seen (tarkov.dev player reports).
- **Ammo chart:** pick a caliber and sort by penetration, damage, armor damage, fragmentation or speed; a colour guide for armor classes 1–6, and prices.

## Voice alerts
Windows' built-in speech, no internet needed; switch on or off in **Settings → General** (Raid Intel → Session links there). Alerts: match found, raid started, 10 / 5 / 2 minutes left, flea item sold or expired, insurance returned. The status bar shows a raid countdown.

Limit: the raid result and extract name aren't logged. Flea and insurance message formats were written from documentation and haven't been confirmed against a real log yet.
