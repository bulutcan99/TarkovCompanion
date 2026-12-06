# Quests

## Overview
The **Overview** page is where the app opens the first time (after that it opens on the page you used last; a new raid brings the map forward).

![Overview](images/overview.png)

- **Next raid:** the map where your active quests have the most unfinished objectives, with the quests listed and an **Open map** button. The next best maps are below.
- **Next quest:** the best available quest to take, why (how many quests it unlocks, Kappa, same map as your active ones) and **Make active**, plus a few other good options.
- **Progress:** quests, Kappa and Lightkeeper quests, Kappa items, items collected for quests and hideout, hideout levels.
- **Goals:** click the Kappa or Lightkeeper card to see every quest on the way to Collector (Kappa) or Keeper's Word (Lightkeeper), grouped by trader, and the items Collector wants with how many you have.
- **Prestige:** pick your current prestige level; the next level's conditions (level, quests, hideout) are checked off. Conditions the app can't know (roubles, skills) show "?".
- **Season:** in PvP season mode, how long until the season ends.
- **Trader loyalty:** your level and quest progress for each trader.
- **Weekly pace:** quests you finished each week for the last 8 weeks, how many weeks Kappa takes at your recent pace, the XP and roubles your finished quests gave and your latest completions.

## Quest panel
The left panel lists quests in four tabs: **Active**, **Available**, **Completed** and **All**, grouped by trader or by map (the **By trader / By map** menu; by map uses each quest's unfinished objectives). Click a header to fold it. Search by quest or trader name, or tick **this map** to see only quests on the current map. The map tag turns green when the quest is on the map you're on, and **opens N** tells how many quests depend on it.

Click ☆ to make a quest a **favorite**: favorites stay at the top of every tab. **Hide** (inside a quest) takes it out of the list; the link at the end of the list shows hidden quests again.

![Available quests with suggestions](images/available.png)

Click a quest to open it. It also shows the quest on the map (see [A quest on the map](map-and-overlays.md#a-quest-on-the-map)):
- an objective progress bar, and **−/+ counters** for multi-step objectives (for example 2/5 kills);
- rewards (XP, reputation, items) and the trader offers and barters the quest **unlocks**;
- **Required items and keys** for its objectives, with how many you have (click one to open it in Items);
- click an objective (or ◎) to show that objective on the map, switching to its map if needed;
- buttons to set the quest active, completed or failed by hand, open its wiki page or hide it;
- **Helps unlock:** the quests that need this one, marked **ready** when nothing else blocks them or **waiting** with what's still missing.

Quest started, completed and failed events are read from the game's logs automatically and get a "log" badge.

## Suggested quests
At the top of the **Available** tab: quests that unlock the most others, quests needed for Kappa, and quests on the same maps as your active ones.

## New quests unlocked
When a quest completes (from the logs or by hand), the app finds quests that depend on it and have their other requirements met. You get a "New quest unlocked" notice with a **Show** button, and the quest keeps a **new** badge in Available for 24 hours. If your level is too low it says "(at level 25)"; for quests a trader releases after a delay it says "in ~10 h".

## Quest tree
The **Quest tree** page lays out one trader's quests from left to right along their prerequisite chains. Green is done, yellow active, blue available, grey locked. A dashed line means the earlier quest only has to be *started*. "+1 other trader" means a quest from another trader is also required (hover for its name). Click a quest to open it in the panel.

![Quest tree](images/tree.png)

## Game modes
PvP, PvP Season and PvE progress are kept apart. The mode is detected from the server in the backend log (`gw-pvp-season` → Season, `gw-pve` → PvE). If the mode changes during a session, each quest event goes to the mode active at that moment. You can fix the mode in Settings.

## Limits
- Many quests in current game versions unlock through a server-side flag or a dialogue rather than another quest. tarkov.dev has no prerequisite for these (about 300 quests), so the **Available** list can be wider than what's really open; setting your level narrows it, and their unlock time can't be predicted.
- Lightkeeper and BTR Driver quests aren't always written to the logs during a raid; mark them by hand.
