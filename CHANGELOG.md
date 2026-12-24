# Changelog

## 1.0.1 (2026-12-24)

### Added

- `cstoken` on private messages to people who haven't sent you a `tctoken` yet.
- `getBanInfo(error)` tells whether a ban is permanent, and the reason and length of a temporary one.
- `DisconnectReason.tempBanned` (402) and `DisconnectReason.banned` (406).
- `sendPacing` socket option, which limits how fast messages go out. Off by default.

### Changed

- The default reconnect policy stops on 402 and 406.
- `get` queries refused with 429 are sent again after a pause, at most twice. `set` queries are never repeated.
- The library is downloaded from GitHub Releases. It is no longer on npm.

## 1.0.0 (2026-12-24)

First release, based on Baileys 7.3.0. Adds `ghost`, `hidetag`, `perMember`, `resolveJid()`, `bottomSheet`, short buttons, `richResponse`, `typingMs`, and calls under `@invulnerabile/baileys/voip`.
