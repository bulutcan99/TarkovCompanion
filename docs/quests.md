# Quests

## Quest panel
The left panel lists quests in four tabs: **Active**, **Available**, **Completed** and **All**, grouped by trader (click a header to fold it). Search by quest or trader name, or tick **this map** to see only quests on the current map. The map tag turns green when the quest is on the map you're on.

![Available quests with suggestions](images/available.png)

Click a quest to open it:
- an objective progress bar, and **−/+ counters** for multi-step objectives (for example 2/5 kills);
- rewards (XP, reputation, items);
- ◎ shows the objective on the map;
- buttons to set the quest active, completed or failed by hand.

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
