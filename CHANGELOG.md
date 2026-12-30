# Changelog

## 1.0.4 (2026-12-30)

### Added

- The methods of the socket take `@c.us` JIDs: in the chat, `mentions`, `hidetag`, `ghost`, `perMember`, message keys and lists of members. They are turned into `@s.whatsapp.net` on the way in, the name WhatsApp's servers use; events still give `@s.whatsapp.net` and `@lid`. Nodes for `query()` and `sendNode()` are sent as written.
- `pnToCusJid()`, `cusToPnJid()` and `isCusUser()`.
- Several reactions to one message: `react: { key, text: ['👍', '❤️'] }` sends up to 30 characters of emojis, and `sock.sendReactions()` adds sticker reactions to them. `multiReact: true` marks a message as one that takes several. In tests the phones did not show several emojis of one person on a message; sticker reactions showed on Android, not on iPad.
- `makeMessageStore()` keeps messages in memory, also after they are edited or deleted for everyone, with every version. It gives `getMessage`, and calls `onDeleted` and `onEdited`.
- `useStoreAuthState()` keeps a login in Redis, PostgreSQL, MySQL, MongoDB or a store of your own, without new dependencies: `redisStore()`, `postgresStore()`, `mysqlStore()`, `mongoStore()`.
- `makeSessionManager()` runs several numbers in one process. Each one reconnects by itself.
- `livePhoto: { image, video }`, `instant: true` on a picture or a video, `eventInvite`, and `pollEdit` to rename a poll you sent or leave options out.
- Channels: `newsletterFollowed()`, `newsletterPinMessages()`, `newsletterUnpinMessages()`, `newsletterInviteAdmin()`, `newsletterRevokeAdminInvite()` and `newsletterAcceptAdminInvite()`.
- Finding channels: `newsletterSearch()`, `newsletterDirectory()`, `newsletterDirectoryCategories()`, `newsletterRecommended()` and `newsletterSimilar()`.
- For the channels you manage: `newsletterInsights()`, `newsletterFollowers()`, `newsletterReactionSenders()`, `newsletterPollVoters()` and `newsletterPendingAdminInvites()`.
- `mexQuery()` sends any GraphQL request of WhatsApp Web by its name.
- `defaultReactions` in the metadata and the updates of a group.
- Incoming calls tell `isVoiceChat`, `joinable`, `isEnded` and `silenceReason`.
- From Baileys 7.3.1 and later (MIT): `stickerReaction`, chat themes and `chat-theme.update`, privacy lists with exceptions, `statusAudience`, muted statuses, locked chats and `editCaption`.
- Dividers between the buttons of a sheet: `'---'` in the short form, `{ type: 'divider' }` in `interactive`. They do what the indices of `dividers` do, without counting.
- `rows` on a button of the short form opens a list without `sections`. A row can be a string, used as text and ID.
- `sheet: 'Open'` in the short form, when the button and the title of the sheet are the same.
- `perMember` in the content of `sendMessage()` and in `relayMessage()`. It can be an object from targets to versions, such as `{ admin: 'Hello, boss' }`, and a version can be a text, `false` (the member gets nothing) or `undefined` (the message as sent).
- `ghost` and `hidetag` in the options of `sendMessage()` too. A target can be a phone number or a function.
- `ghost: { to, revealAfterMs }`, instead of `ghostRevealTimeoutMs`.
- The functions of `perMember`, `ghost` and `hidetag` get `jid`, `tag`, `isAdmin` and `isOwner` of the member.
- `revealGhostMessage()` takes the key of the message, and the same targets as `ghost`.
- `audioMode` in the options of `createCallManager()`, and `setAudioMode()`: `opus` sends the audio of calls as Opus at 64 kbps instead of MLow, for music.
- `createVideoResource()` encodes 1080p in real time, at H.264 level 4.0.
- `minBitrate` in `createVideoResource()`: the video of a call starts light, rises to `bitrate`, and drops while phones report lost video.
- `call.stats()` counts the video packets others asked for again (`videoNackRequested`) and those sent again (`videoRetransmitted`).
- From Baileys after 7.3.1, up to 29 December 2026 (MIT): `reuseUploads` uploads the same file once and points to it for up to two days; `qrUrl` and `annotations` on a picture.

### Changed

- The protocol is the one of WhatsApp Web 2.3000.1061012941.
- The npm package includes `protococktail` and `libsignal`, with the changes made here, instead of downloading them.
- A `single_select` is always sent as a native flow made only of lists. One `quick_reply` next to one list becomes a list too: it was sent as a `buttonsMessage`.
- `viewOnce` is left out of a message with a list, because phones hide it.
- `hidetag` with `perMember` mentions the members in every version, not only in yours.
- A target that is not a role, a phone number or a JID, such as `'admins'`, is an error. It was skipped.
- After a reconnect, the messages that waited come in parts, and a connection that was open for 10 seconds reconnects at once.

### Fixed

- A group member could delete someone else's message for your app: `messages.update` reported it, a message still waiting arrived empty, and its secret was lost. Now only the author, or an admin according to WhatsApp's server, can. `isAdminRevoke` tells which one it was.
- `makeMessageStore()` took an edit or a deletion from anyone in the chat, so `getMessage` could give, and send again, a text you never wrote. `isByAnotherAuthor()` is the check it uses now.
- Calls froze and dropped with `relayAllocateTimedOut` on a poor connection, because packets waited for seconds in a hidden queue.
- The second person to join a group call heard and saw nothing from you, even after the first one left. Now the call moves to a new relay channel when someone joins, and emits `relayRenewed`.
- In group calls the video froze at every lost packet until the next full picture, because requests to send it again were ignored. Now it is sent again, as in calls between two people, also when the relay itself asks for it.
- Making a full picture no longer stops the video for a moment: its encoder is already running.
- A phone that could not decrypt the key of a group call, and asked for it again, got no answer. Now the key is sent again.
- `revealGhostMessage()` with an empty list revealed the message to everyone. Now it reveals it to nobody.
- A revealed member reads their `perMember` version, not the general text.
- Your reaction to a ghost message went to the whole group. Now it goes to its readers only.
- `useCachedGroupMetadata: false` is respected when choosing the members of `ghost` and `hidetag`.

The fixes of Baileys after 7.3.1, up to 29 December 2026:

- A direct message also goes to the devices that were missing from our lists.
- A phone number and a LID with the same digits no longer make a message look like yours.
- A listener that throws no longer costs the others their events, and a stalled receipt no longer costs the app its message.
- Pre-key uploads that break off are repeated, and a login no longer waits for them without a limit.
- The new socket stays registered when the old one closes late.
- Keys and pairs of phone numbers and LIDs are kept right when saves overlap, in the bundled stores too.
- A media upload tries the next host when an answer is broken, and refuses to go from https to http.

## 1.0.3 (2026-12-27)

### Added

- `generateMessageIDV2()` takes the `browser` option: a device linked as Android gets IDs made like the ones of WhatsApp for Android.

### Changed

- The package is `@solaceproject/baileys`, on npm.
- A connection no longer follows a channel by itself.
- The app gets a message without waiting for its receipt to be written.
- A custom pairing code must have 8 letters or digits, and is turned into uppercase. The phone number can have spaces and symbols.

### Fixed

- A pairing code that nobody entered in time no longer leaves the credentials as if they were linked.

## 1.0.2 (2026-12-26)

### Security

The fixes of Baileys 7.3.1:

- A message is sent again only to who was meant to get it, for groups, statuses and reactions to statuses. Ghost messages keep their own check. (GHSA-x2pr-g2wh-m7pq)
- The log no longer has the media key of history sync or the secrets of the account settings. (GHSA-pp2h-42hr-fw78)
- `ffmpeg` reads only video formats when it makes a thumbnail, and stops after 60 seconds. (GHSA-7jgx-6q7c-cxq7)
- A part of the history is unpacked up to 256 MB. (GHSA-9xf3-r85r-v86j, GHSA-mxpf-29q3-gxf6)
- A phone number and a LID with the same digits are no longer the same person in shared group history. (GHSA-jh5r-fcvq-7393)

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

First release, based on Baileys 7.2.2. Adds `ghost`, `hidetag`, `perMember`, `resolveJid()`, `bottomSheet`, short buttons, `richResponse`, `typingMs`, and calls under `@solaceproject/baileys/voip`.
