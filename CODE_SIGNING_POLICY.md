# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

*(Signing through SignPath Foundation is planned and not active yet. Until it is, the installer is unsigned and Windows SmartScreen may warn about it; the update packages are always signed with the project's own Tauri update key.)*

## What is signed

Only the Windows installer `TarkovCompanion-Setup-<version>.exe` and the program inside it, built from this repository's source by the [release workflow](.github/workflows/release.yml) on GitHub Actions, from a version tag (`v*`). Nothing built on a personal computer is signed with this certificate.

## Team and roles

| Role | Who |
|---|---|
| Committers and reviewers | [bulutcan99](https://github.com/bulutcan99) |
| Approvers (each signing request) | [bulutcan99](https://github.com/bulutcan99) |

Every change to `main` goes through the project's CI (format, lint, tests). Pull requests from others are reviewed by a committer before they are merged. Each release is approved by hand before it is signed and published.

## Privacy

This program does not send any information to other networked systems unless the user asks for it or turns it on. What it does connect to (public game data from tarkov.dev, update checks on GitHub, quest photos from the Escape from Tarkov wiki, and optional wipe stats from players.tarkov.dev only with the user's consent) is listed in [docs/privacy-and-safety.md](docs/privacy-and-safety.md).

## Reporting

Suspected misuse of the signing certificate or a signed binary that doesn't match this repository: see [SECURITY.md](SECURITY.md).
