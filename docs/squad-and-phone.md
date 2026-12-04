# Squad and phone map

## Squad
Click **Squad** in the top bar. Your friends appear on the map as coloured arrows with their names. Item details show "Squad needs: Alex 2 · Sam 1", and you can see the whole squad's shopping list.

- **No external server.** One person clicks **Host**: their PC opens a small server (port 8766) and shows a code (`TYS1-…`). The others **Join** with that code. Up to 10 people.
- On the same home network it just works. In different homes, use a free VPN (Radmin VPN, ZeroTier, Tailscale), or the host forwards port 8766 on their router.
- Shared: your nickname, map, last position and direction, and (if you choose) your needed items and active quests. Position updates with each screenshot.
- **Squad raid plan:** the map's raid plan lists your friends' objectives on that map in their colours. Quests you share are tagged "shared" and listed first.
- The code contains a secret key; nobody can join without it. Closing the squad makes the code invalid.

## Phone map
Click **Phone → Start** and scan the QR code with your phone's camera. The phone must be on the same network (same router or Wi-Fi).

- **Off by default.** When on, a small page is served on your home network only, on port 8765.
- The address contains a secret key; without it the page won't open. **New key** makes old QR codes stop working.
- The phone is **view only**: map, position and direction, extracts, transits, active objectives with distance, and your markers. It can't change anything.
- It updates with every new screenshot and quest change. ◎ follows you, ▢ shows the whole map.
- If Windows Firewall asks on first start, allow **Private networks**.
