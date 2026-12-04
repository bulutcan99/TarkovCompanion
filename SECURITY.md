# Security policy

## Supported versions
Only the latest release gets fixes. The app updates itself, so most users are on it.

## Reporting a vulnerability
Please don't open a public issue. Use GitHub's **private vulnerability reporting** (Security tab → "Report a vulnerability") with steps to reproduce. You'll get an answer as soon as possible.

Things we especially care about:
- the squad server (port 8766) and phone map server (port 8765), which listen on your local network;
- the update channel (updates are signed; the public key is in `src-tauri/tauri.conf.json`);
- anything that could make the app touch the game process, memory or network, or send personal data.
