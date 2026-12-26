# Changelog

## 1.0.2 (2026-12-26)

### Security

The fixes of `@whiskeysockets/baileys` 7.3.1:

- A message is sent again only to who was meant to get it, for groups, statuses and reactions to statuses. Ghost messages keep their own check. ([GHSA-x2pr-g2wh-m7pq](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-x2pr-g2wh-m7pq))
- The log no longer has the media key of history sync or the secrets of the account settings. ([GHSA-pp2h-42hr-fw78](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-pp2h-42hr-fw78))
- `ffmpeg` reads only video formats when it makes a thumbnail, and stops after 60 seconds. ([GHSA-7jgx-6q7c-cxq7](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-7jgx-6q7c-cxq7))
- A part of the history is unpacked up to 256 MB. ([GHSA-9xf3-r85r-v86j](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-9xf3-r85r-v86j), [GHSA-mxpf-29q3-gxf6](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-mxpf-29q3-gxf6))
- A phone number and a LID with the same digits are no longer the same person in shared group history. ([GHSA-jh5r-fcvq-7393](https://github.com/WhiskeySockets/Baileys/security/advisories/GHSA-jh5r-fcvq-7393))

### Added

- `outside` in `bottomSheet`: how many buttons also stay in the message. It replaces `inlineButtons`, which counts the button of the sheet too.
- `sheet: { text, title, outside, dividers }` in the short form, and a `location` header.
- Quick replies next to lists become the rows of one more list, so iPhone shows the message. `repliesTitle` names it.
- `relayMessage()` adds the `biz` node of buttons and lists when it is missing.
- iPhone shows `single_select` lists: any number of them, in the message or in a `bottomSheet`, or one list next to one `quick_reply`.
- `flow` button, which builds a `galaxy_message` with the parameters phones need.
- `icon` on buttons: `default`, `document`, `promotion` or `review`.
- `a2ui` part and `a2uiSection()` for native cards in rich responses, and `addCard()` in the builder.
- `section` part, to send the output of the rich response helpers without the builder.
- Warnings for `cta_reminder` and for buttons that must be the only one of their message.

### Changed

- Messages iPhone hides are refused with an error: more than 20 buttons, or a list next to a link, copy or call button.
- An unknown key in `interactive` is an error, and so is a button or a row without its text or ID. They were ignored.
- A message with only `single_select` buttons is sent with `<native_flow name="menu_options">` instead of `mixed`.
- One `quick_reply` and one `single_select`, without a sheet or media, are sent as a `buttonsMessage`.

### Fixed

- `send_location` shows on iPhone: it goes out with `<native_flow name="location_request_message">`. `address_message`, `call_permission_request`, `request_contact_info`, `catalog_message`, `cta_catalog` and `mpm` get the name of their flow too.
- `htmlSection()` uses the name WhatsApp knows, `FOAHtmlPrimitiveDemoDONOTUSE`. Whether it is drawn is still up to Meta.
- A group call no longer ends for everyone when the session of who joins is stale: it is rebuilt and the call key is sent again.
- Group calls start in groups with more than 32 members (the first 31 with a device ring) and with members who have no device.
- Call rosters with more than 32 people, or relays without `auth_token_id`, are no longer dropped.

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

First release, based on `@whiskeysockets/baileys` 7.2.2. Adds `ghost`, `hidetag`, `perMember`, `resolveJid()`, `bottomSheet`, short buttons, `richResponse`, `typingMs`, and calls under `@invulnerabile/baileys/voip`.
