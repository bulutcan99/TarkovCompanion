# Map, overlays and position

## Position from screenshots
When you take a screenshot in a raid, the game puts your position and rotation in the **file name**, for example:

```
2026-09-17[23-24]_209.82, 4.66, 309.25_-0.00047, -0.99960, 0.02335, -0.01596_13.81 (0).png
```

The app reads only that name. It places an arrow at your position, facing your direction, and picks the floor on multi-level maps. Position is not live: it updates with each screenshot, and the GPS shows how long ago the last one was taken.

Position screenshots pile up over time. If you turn on **Settings → General → move position screenshots to the Recycle Bin** (off by default), each raid's position screenshots go to the Recycle Bin when the raid ends and you are back in the menu. Only files with a position in their name, taken during that raid or its transits, are moved; menu screenshots and anything else stay. Nothing happens on a transit, a reconnect or when the game closes mid-raid.

![Map with position, layers and raid plan](images/map.png)

## Map layers
Turn layers on and off in the **Layers** panel at the top right (your choice is saved per map):

- **Extracts:** PMC green, Scav blue, both white, co-op purple. Hover one to see its requirements: money (₽ $ €), an item, co-op, or special conditions such as paracord or a cover.
- **Transits** to other maps.
- **Active quest objectives:** ★ exact place, • possible place.
- **My markers:** right-click the map to add one; click it to rename or delete.
- **Hazard zones** (mines, snipers), **locked doors** with key names, **player spawns**.
- **Containers**, which you can filter by type, **stationary weapons** and **switches**.
- **Loose loot** (off by default) with a filter: items I need, keys, valuable (≥50k), or everything.

Markers that aren't on the selected floor are faded. Zoom and position are saved per map. Data comes from json.tarkov.dev, for your game mode, cached for 24 hours.

## Raid plan
At the bottom left of the map: your **active objectives on this map** (click to show them), the **keys** to bring, and **items to place or mark**. The **Notes** box keeps your own notes for this map, or general notes for all maps (saved on this PC). With a squad, your friends' objectives on this map are listed too, in their colours, and quests you share are tagged "shared".

## Overlays: minimap, GPS, item finder
Small windows that stay on top of the game (Borderless mode). They never take focus from the game.

| Minimap | GPS | Item finder |
|---|---|---|
| ![Minimap](images/minimap.png) | ![GPS](images/gps.png) | ![Item finder](images/finder.png) |

- **Minimap** follows you on a small map.
- **GPS** keeps the direction you face at the top, draws a line to the nearest active objective with distance and ▲/▼ floor difference, and a green dashed line to the nearest extract.
- **Item finder** lets you type an item name and see what you need it for, and its price.

### Hotkeys
| Key | Action |
|---|---|
| F10 | Minimap on/off |
| F9 | GPS on/off |
| F3 | Recognize the item under the cursor (or Alt + Shift + left click on it) |
| F6 | Minimap see-through |
| F7 | Zoom to the player (near / medium) |
| F8 | Enlarge the minimap to almost the whole screen and show the whole map (press again to return to its size and the player) |
| Ctrl+Shift+L | Lock / unlock overlays for moving |
| Ctrl+Shift+F | Item finder |

Change keys in **Settings → Shortcuts**: click a box and press the new key (Delete or Backspace turns it off). The key you assign doesn't reach the game, because Windows gives it to this app, so don't pick one you use in game. Letters, digits and arrows need Ctrl, Alt or Shift.

- **Locked** overlays let clicks pass through to the game. Unlock to drag them by the yellow strip and resize from the corner; position and size are saved.
- Hotkeys only listen; they never send keys to the game. If another program already uses a key, the app warns you.
- The map, layer choices and markers are the same as in the main window.
