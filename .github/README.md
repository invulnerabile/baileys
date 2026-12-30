<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:c4aee8,100:a98fd6&height=170&section=header&text=%40solaceproject%2Fbaileys&fontColor=ffffff&fontSize=38&desc=by%20Horus&descSize=20&descAlignY=72" width="100%" alt="@solaceproject/baileys by Horus"/>

**A TypeScript library for WhatsApp Web — Horus's fork of Baileys, with ghost messages, hidden tags, per-member messages, native menus and calls.**

[![version](https://img.shields.io/github/package-json/v/invulnerabile/baileys?filename=packages%2Fbaileys%2Fpackage.json&label=version&style=for-the-badge&color=a98fd6&labelColor=6a559c)](https://github.com/invulnerabile/baileys/releases)
[![node](https://img.shields.io/badge/node-%E2%89%A5%2020-a98fd6?style=for-the-badge&labelColor=6a559c)](https://nodejs.org)
[![license](https://img.shields.io/badge/license-Apache%202.0-a98fd6?style=for-the-badge&labelColor=6a559c)](#license)
[![stars](https://img.shields.io/github/stars/invulnerabile/baileys?style=for-the-badge&color=a98fd6&labelColor=6a559c)](https://github.com/invulnerabile/baileys/stargazers)

[npm](https://www.npmjs.com/~solaceproject) · [GitHub](https://github.com/invulnerabile) · [Source](https://github.com/invulnerabile/baileys) · [Issues](https://github.com/invulnerabile/baileys/issues) · [Docs](https://baileys.wiki)

</div>

---

A TypeScript library for WhatsApp Web: it links to an account as a device, like WhatsApp Web does, and talks to WhatsApp over a WebSocket. There is no browser involved.

It is a fork of Baileys, based on version 7.2.2.

## What this fork adds

```ts
// a group message that only the admins receive
await sock.sendMessage(group, { text: "Admins only", ghost: "admin" });

// everyone is notified, and no @ is shown
await sock.sendMessage(group, { text: "Meeting in 5 minutes", hidetag: true });

// one message, with different words for each member
await sock.sendMessage(group, {
  text: "Hello",
  perMember: { admin: "Hello, boss" },
});

// phone number and LID of a person, from either one
const { pn, lid } = await sock.resolveJid("123456789012345@lid");
```

- **Groups:** [ghost messages](#ghost-messages), [hidetag](#hidetag) and [a different text for each member](#permember)
- **Menus:** [bottom sheets](#bottom-sheet) and the [short button form](#short-button-form) other forks use
- **Rich answers:** [tables, code, images and maps](#rich-responses), in the format of AI answers
- **Calls:** [voice and video](#calls), already included under `@solaceproject/baileys/voip`
- **Small things:** [`resolveJid()`](#phone-numbers-and-lids), and [`typingMs`](#send-options) to show "typing…" before a message

> [!WARNING]
> This is an unofficial library. Using it can break WhatsApp's Terms of Service and get a number banned. Use a secondary number, and never send spam or bulk messages.

## Contents

**Start:** [Install](#install) · [Dependencies](#dependencies) · [Quick start](#quick-start) · [How Baileys works](#how-baileys-works)

**Basics:** [Connecting](#connecting) · [Sessions](#sessions) · [JIDs](#jids) · [Phone numbers and LIDs](#phone-numbers-and-lids) · [Reading messages](#reading-messages)

**Messages:** [Sending](#sending-messages) · [Media](#media) · [Polls and events](#polls-and-events) · [Edit, delete, pin](#edit-delete-pin-and-more) · [Send options](#send-options) · [Mentions](#mentions)

**Groups:** [hidetag](#hidetag) · [ghost](#ghost-messages) · [perMember](#permember) · [Managing groups](#managing-groups)

**Interactive:** [Buttons](#buttons) · [Bottom sheet](#bottom-sheet) · [Lists](#lists) · [Carousels](#carousels) · [Reading answers](#reading-the-answers) · [Rich responses](#rich-responses) · [Payments and other raw types](#payments-and-other-raw-types)

**More:** [Calls](#calls) · [Status](#status) · [Channels](#channels) · [Communities](#communities) · [Chats, profile, privacy](#chats-profile-and-privacy) · [Business](#business)

**Reference:** [Events](#events) · [Configuration](#configuration) · [Performance](#performance) · [Raw protocol](#raw-protocol) · [Troubleshooting](#troubleshooting) · [Moving from another Baileys](#moving-from-another-baileys)

## Install

```bash
npm install @solaceproject/baileys
```

The package is on npm as [`@solaceproject/baileys`](https://www.npmjs.com/package/@solaceproject/baileys), the source is on GitHub in [`invulnerabile/baileys`](https://github.com/invulnerabile/baileys).

You need:

- **Node.js 20 or later.** Installing on an older version stops with an error.
- **ES modules.** Put `"type": "module"` in your `package.json`, or name your file `.mjs`. From CommonJS, use `await import('@solaceproject/baileys')`.

If your code imports `baileys` and you don't want to change it, install this package under that name:

```bash
npm install baileys@npm:@solaceproject/baileys
```

## Dependencies

These are installed for you:

| Package                              | What it does                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `baileys-core`                       | The Rust core, compiled to WebAssembly                                                           |
| `libsignal`                          | The Signal protocol, which encrypts the messages                                                 |
| `protococktail`                      | WhatsApp's message definitions (protobuf). Exported as `proto`                                   |
| `ws`                                 | The WebSocket connection                                                                         |
| `pino`                               | Logging                                                                                          |
| `@hapi/boom`                         | Errors with a status code                                                                        |
| `@cacheable/node-cache`, `lru-cache` | In-memory caches                                                                                 |
| `async-mutex`, `long`, `chalk`       | Locks, 64-bit numbers, the colour of the startup line                                            |
| `node-datachannel`                   | The link to WhatsApp's call servers. Optional: if it can't be installed, only calls are affected |

These are up to you. Without them messages still go out, unless the table says otherwise:

| Install                                                      | For                                                  | Without it                                               |
| ------------------------------------------------------------ | ---------------------------------------------------- | -------------------------------------------------------- |
| `sharp` or `jimp`                                            | Image previews, profile pictures                     | Images have no preview. Changing a profile picture fails |
| `sharp`                                                      | Sticker packs made from PNG or JPEG files            | Only WebP stickers work                                  |
| `link-preview-js`                                            | Link previews                                        | Links have no preview                                    |
| `audio-decode`                                               | The waveform of voice notes                          | Voice notes have no waveform                             |
| `better-sqlite3`                                             | Sessions in SQLite on Node versions older than 22.13 | Newer versions use the SQLite built into Node            |
| [FFmpeg](https://ffmpeg.org) (a program, not an npm package) | Video previews, sound and video in calls             | Videos have no preview. Calls only play raw audio        |

```bash
npm install sharp link-preview-js audio-decode
```

## Quick start

After [installing the library](#install), add the package that draws the QR code:

```bash
npm install qrcode-terminal
```

Save this as `bot.mjs`:

```js
import makeWASocket, { useMultiFileAuthState } from "@solaceproject/baileys";
import qrcode from "qrcode-terminal";

const { state, saveCreds } = await useMultiFileAuthState("session");
const sock = makeWASocket({ auth: state, autoConnect: false });

sock.ev.on("creds.update", saveCreds);

sock.ev.on("connection.update", ({ connection, qr }) => {
  if (qr) qrcode.generate(qr, { small: true });
  if (connection === "open") console.log("Connected");
});

sock.ev.on("messages.upsert", async ({ messages, type }) => {
  if (type !== "notify") return;
  for (const msg of messages) {
    const text =
      msg.message?.conversation ?? msg.message?.extendedTextMessage?.text;
    if (msg.key.fromMe || text !== ".ping") continue;
    await sock.sendMessage(
      msg.key.remoteJid,
      { text: "pong" },
      { quoted: msg },
    );
  }
});

await sock.connect();
```

Run `node bot.mjs`, then on your phone open **Settings › Linked devices › Link a device** and scan the code. Write `.ping` to the bot from another number.

The `session` folder is the login: whoever has it can use the account, so never publish it.

What this fork adds, in one line each:

```ts
// notify everyone, without any visible @
await sock.sendMessage(group, { text: "Meeting at 6", hidetag: true });

// only the admins receive it
await sock.sendMessage(group, { text: "Admins only", ghost: "admin" });

// everyone reads their own version
await sock.sendMessage(group, {
  text: "Hello everyone", // what you see
  perMember: ({ tag }) => `Hello ${tag}`,
});

// phone number and LID of the same person
const { pn, lid } = await sock.resolveJid("123456789012345@lid");
```

Read more: [hidetag](#hidetag), [ghost](#ghost-messages), [perMember](#permember), [phone numbers and LIDs](#phone-numbers-and-lids).

## How Baileys works

Three things explain most of the library:

1. **The socket.** `makeWASocket()` gives you `sock`. You call methods on it to do things (`sock.sendMessage()`, `sock.groupMetadata()`), and you listen to `sock.ev` to know what happens.
2. **You are a linked device.** The account stays on the phone, and your program is one of its linked devices. The phone can be off, but WhatsApp unlinks devices when the phone isn't used for a long time.
3. **Nothing is stored for you.** WhatsApp encrypts messages end to end and doesn't keep them for you. Baileys saves the login and the encryption keys. Chats and messages reach you as events, and keeping them is up to you.

Messages are encrypted for each device of each person. In a group, a shared key (the _sender key_) avoids doing that every time: it is given to each member once, and each message is then encrypted once for all. [Ghost](#ghost-messages) and [perMember](#permember) don't use the shared key, which is why they can reach only some people, or say different things to each.

In the examples below, `sock` is your socket, `jid` a chat, `group` a group, and `msg` a message you received.

## Connecting

### With a pairing code

Instead of a QR code, WhatsApp can link with a code you type on the phone. Ask for it once, when the first `qr` arrives:

```ts
let asked = false;

sock.ev.on("connection.update", async ({ qr }) => {
  if (!qr || asked || sock.authState.creds.registered) return;
  asked = true;
  const code = await sock.requestPairingCode("390000000000");
  console.log("pairing code:", code);
});
```

The number has the country code and only digits. A second argument sets your own code, of exactly 8 characters: `requestPairingCode(number, 'MYBOT123')`.

### Reconnecting

With `autoConnect: false`, the socket comes back by itself after a lost connection, waiting 1 second, then 2, 4 and so on up to 30. It stops when trying again can't help: you were logged out, the account was refused, another program opened the same session, or the QR codes ran out.

You can decide the waits yourself:

```ts
const custom = makeWASocket({
  auth: state,
  autoConnect: false,
  reconnect: ({ statusCode, attempt }) => {
    if (statusCode === DisconnectReason.loggedOut) return false;
    return Math.min(attempt * 2000, 60_000);
  },
});
```

Without `autoConnect: false`, the socket connects as soon as you create it, and once closed it can't be used again: you have to create a new one yourself. Older code works this way.

| Code | `DisconnectReason`           | What to do                                                    |
| ---- | ---------------------------- | ------------------------------------------------------------- |
| 401  | `loggedOut`                  | Delete the session and link again                             |
| 403  | `forbidden`                  | The account was refused, often a ban. Don't retry             |
| 408  | `connectionLost`, `timedOut` | Reconnect                                                     |
| 411  | `multideviceMismatch`        | Link again                                                    |
| 428  | `connectionClosed`           | Reconnect                                                     |
| 440  | `connectionReplaced`         | The same session is open somewhere else. Close one of the two |
| 500  | `badSession`                 | Reconnect. The session is usually still good                  |
| 503  | `unavailableService`         | Reconnect later                                               |
| 515  | `restartRequired`            | Reconnect at once. It is normal right after linking           |

### Closing

| Method              | Effect                                                           |
| ------------------- | ---------------------------------------------------------------- |
| `sock.disconnect()` | Closes the connection. `sock.connect()` opens it again           |
| `sock.destroy()`    | Closes it for good and frees the memory. The device stays linked |
| `sock.logout()`     | Unlinks the device from the account                              |

## Sessions

| Function                         | Where it saves   | When to use it                                                         |
| -------------------------------- | ---------------- | ---------------------------------------------------------------------- |
| `useMultiFileAuthState(folder)`  | Many small files | To get started                                                         |
| `useSqliteAuthState({ dbPath })` | One SQLite file  | For a bot that stays on: each change is saved completely or not at all |

```ts
import { mkdirSync } from "node:fs";
import {
  makeCacheableSignalKeyStore,
  useSqliteAuthState,
} from "@solaceproject/baileys";
import pino from "pino";

mkdirSync("./session", { recursive: true });
const logger = pino({ level: "silent" });
const auth = await useSqliteAuthState({ dbPath: "./session/auth.db" });

const sqliteSock = makeWASocket({
  logger,
  autoConnect: false,
  auth: {
    creds: auth.state.creds,
    keys: makeCacheableSignalKeyStore(auth.state.keys, logger),
  },
});
sqliteSock.ev.on("creds.update", auth.saveCreds);
```

`makeCacheableSignalKeyStore()` keeps the keys in memory too, so sending doesn't wait for the disk. Call `auth.close()` when the program ends. If you import `pino` yourself, add it to your own dependencies. The same goes for `@cacheable/node-cache`, used further down.

To move from a folder to SQLite without linking again, stop the bot and run:

```ts
import {
  migrateAuthState,
  useMultiFileAuthState,
  useSqliteAuthState,
} from "@solaceproject/baileys";

const from = await useMultiFileAuthState("session");
const to = await useSqliteAuthState({ dbPath: "./auth.db" });
const result = await migrateAuthState({ from: from.state, to: to.state });
if (!result.verified) throw new Error(result.warnings.join("; "));
await to.saveCreds();
to.close();
```

Keep the old folder until the new session has connected. Never run two programs on the same session: they throw each other out (code 440) and can break the encryption keys.

## JIDs

A JID is the address of a chat or a person:

| Ends with          | What it is                | Example                         |
| ------------------ | ------------------------- | ------------------------------- |
| `@s.whatsapp.net`  | A person, by phone number | `390000000000@s.whatsapp.net`   |
| `@lid`             | The same person, by LID   | `123456789012345@lid`           |
| `@g.us`            | A group or a community    | `120363000000000000@g.us`       |
| `@newsletter`      | A channel                 | `120363000000000000@newsletter` |
| `status@broadcast` | Status updates            |                                 |
| `@broadcast`       | A broadcast list          | `1234567890@broadcast`          |

A person's JID may carry the device, after a colon: `390000000000:12@s.whatsapp.net` is their twelfth device. So never compare JIDs with `===`:

```ts
import {
  areJidsSameUser,
  isJidGroup,
  isLidUser,
  isPnUser,
  jidDecode,
  jidNormalizedUser,
} from "@solaceproject/baileys";

jidNormalizedUser("390000000000:12@s.whatsapp.net"); // '390000000000@s.whatsapp.net'
areJidsSameUser(
  "390000000000:12@s.whatsapp.net",
  "390000000000@s.whatsapp.net",
); // true
jidDecode("123456789012345:3@lid"); // { user: '123456789012345', server: 'lid', device: 3, … }
isJidGroup(jid);
isPnUser(jid); // is it a phone number?
isLidUser(jid);
```

`areJidsSameUser()` compares the part before the `@`. It can't know that a phone number and a LID are the same person: resolve one of them first, as below.

## Phone numbers and LIDs

A person has two addresses: the phone number (_PN_) and the **LID**, a number WhatsApp gives to each account so that people in groups don't see each other's phone number. Most groups use LIDs now, so the sender of a group message often looks like `123456789012345@lid`. That is not a phone number, and there is no formula to turn it into one.

WhatsApp often sends both. Look here first, since it costs nothing:

| Where             | Field                 | The other form                       |
| ----------------- | --------------------- | ------------------------------------ |
| Private chat      | `msg.key.remoteJid`   | `msg.key.remoteJidAlt`               |
| Group message     | `msg.key.participant` | `msg.key.participantAlt`             |
| Member of a group | `member.id`           | `member.phoneNumber` or `member.lid` |
| You               | `sock.user.id`        | `sock.user.lid`                      |

For anything else, ask the socket:

```ts
const { pn, lid } = await sock.resolveJid("123456789012345@lid");
```

`resolveJid()` accepts either form. It looks in the saved pairs, then among the members of the groups it has in memory. For a phone number, it finally asks WhatsApp.

- **From number to LID** it works for nearly every account.
- **From LID to number** it works only if WhatsApp has already shown you the pair: in a message, in a group that shows its numbers, or in your contacts. Otherwise `pn` is `undefined`. No library can do better, so handle that case instead of guessing.

The saved pairs can be used directly too:

```ts
const { lidMapping } = sock.signalRepository;

await lidMapping.getLIDForPN("390000000000@s.whatsapp.net");
await lidMapping.getPNForLID("123456789012345@lid"); // null if unknown
await lidMapping.getLIDsForPNs([
  "390000000000@s.whatsapp.net",
  "390000000001@s.whatsapp.net",
]);

sock.ev.on("lid-mapping.update", ({ lid, pn }) => console.log(lid, "is", pn));
```

Three rules save a lot of bugs:

1. **Save people by LID** when you have it. The LID stays the same when someone changes number.
2. **Check permissions on both forms.** If your owner list has phone numbers and the message comes from a LID, compare `participantAlt` or resolve the LID first.
3. **Trust only `msg.key`** to know who wrote. A quoted message, a mention and a display name are written by the sender, and can say anything.

To check that a number is on WhatsApp:

```ts
const [found] = (await sock.onWhatsApp("390000000000")) ?? [];
if (found?.exists) await sock.sendMessage(found.jid, { text: "Hello" });
```

## Reading messages

New messages arrive in `messages.upsert`. `msg.key` says which message it is, and `msg.message` has the content, under a different field for each kind:

```ts
import {
  getContentType,
  normalizeMessageContent,
} from "@solaceproject/baileys";

sock.ev.on("messages.upsert", ({ messages, type }) => {
  if (type !== "notify") return;
  for (const msg of messages) {
    const content = normalizeMessageContent(msg.message);
    const kind = getContentType(content); // 'conversation', 'imageMessage', 'pollCreationMessageV3', …
    const text =
      content?.conversation ??
      content?.extendedTextMessage?.text ??
      content?.imageMessage?.caption ??
      content?.videoMessage?.caption;

    console.log(msg.pushName, kind, text);
  }
});
```

Plain text can be in `conversation` or in `extendedTextMessage.text`: always check both. `msg.pushName` is the name the person chose.

The message someone replied to is in the context of the reply:

```ts
import { normalizeMessageContent } from "@solaceproject/baileys";

const context = normalizeMessageContent(msg.message)?.extendedTextMessage
  ?.contextInfo;
const quoted = context?.quotedMessage;
const quotedAuthor = context?.participant;
const mentioned = context?.mentionedJid ?? [];
```

Mark messages as read, or show that you are typing:

```ts
await sock.readMessages([msg.key]);
await sock.sendPresenceUpdate("composing", jid); // or 'recording', 'paused', 'available', 'unavailable'
```

### Downloading media

```ts
import { writeFile } from "node:fs/promises";
import { downloadMediaMessage } from "@solaceproject/baileys";

const buffer = await downloadMediaMessage(msg, "buffer", {});
await writeFile("./photo.jpg", buffer);
```

Use `'stream'` instead of `'buffer'` for large files. WhatsApp deletes old files from its servers: `await sock.updateMediaMessage(msg)` asks the phone to upload one again. For the media of a quoted message, use `sock.downloadContentFromMessage(content.imageMessage, 'image')`.

### Edits, votes and reactions

These refer to an earlier message, and most of them are encrypted a second time. Baileys decrypts them and tells you in other events:

| What                   | Event                                                    | Where                                  |
| ---------------------- | -------------------------------------------------------- | -------------------------------------- |
| Edit                   | `messages.update`                                        | `update.message.editedMessage.message` |
| Deleted for everyone   | `messages.update`                                        | `update.message` is `null`             |
| Poll vote              | `messages.update`                                        | `update.pollUpdates`                   |
| Option added to a poll | `messages.update`                                        | `update.pollAddOption`                 |
| Answer to an event     | `messages.update`                                        | `update.eventResponses`                |
| Sent, delivered, read  | `messages.update`, or `message-receipt.update` in groups | `update.status`, `receipt`             |
| Reaction               | `messages.reaction`                                      | `reaction.text`, empty when removed    |

```ts
sock.ev.on("messages.update", (updates) => {
  for (const { key, update } of updates) {
    const edited = update.message?.editedMessage?.message;
    if (edited)
      console.log(
        key.id,
        "now says",
        edited.conversation ?? edited.extendedTextMessage?.text,
      );
  }
});
```

## Sending messages

Everything goes through one method:

```ts
const sent = await sock.sendMessage(jid, { text: "Hello" }, { quoted: msg });
```

The first argument is the chat, the second what to send, the third [how to send it](#send-options). It returns the message: keep `sent.key` if you want to edit, delete or react to it later.

```ts
// text: *bold*, _italic_, ~strikethrough~ and `code` work as in the app
await sock.sendMessage(jid, { text: "*Hello*" });

// text without a link preview
await sock.sendMessage(jid, { text: "https://example.com", linkPreview: null });

// location
await sock.sendMessage(jid, {
  location: {
    degreesLatitude: 41.8902,
    degreesLongitude: 12.4922,
    name: "Colosseum",
  },
});

// contact
const vcard =
  "BEGIN:VCARD\nVERSION:3.0\nFN:Ada\nTEL;type=CELL;waid=390000000000:+39 000 000 0000\nEND:VCARD";
await sock.sendMessage(jid, {
  contacts: { displayName: "Ada", contacts: [{ displayName: "Ada", vcard }] },
});

// reaction: an empty text removes it
await sock.sendMessage(jid, { react: { text: "🔥", key: msg.key } });

// forward
await sock.sendMessage(jid, { forward: msg });

// ask for the location, ask for the number, share yours
await sock.sendMessage(jid, { requestLocation: true });
await sock.sendMessage(jid, { requestPhoneNumber: true });
await sock.sendMessage(jid, { sharePhoneNumber: true });
```

Invite someone to a group with a card instead of a link:

```ts
const inviteCode = await sock.groupInviteCode(group);
await sock.sendMessage(jid, {
  groupInvite: {
    jid: group,
    subject: "My group",
    text: "Join us",
    inviteCode: inviteCode!,
    inviteExpiration: Math.floor(Date.now() / 1000) + 3 * 24 * 60 * 60,
  },
});
```

Send a product. `priceAmount1000` is the price times 1000:

```ts
await sock.sendMessage(jid, {
  product: {
    productImage: { url: "./mug.jpg" },
    productId: "1234567890",
    title: "Blue mug",
    description: "Ceramic, 300 ml",
    currencyCode: "EUR",
    priceAmount1000: 12500,
  },
  businessOwnerJid: "390000000000@s.whatsapp.net",
  body: "Back in stock",
  footer: "Shop",
});
```

### Link card

A card with a title, a text and an image under the message goes in `contextInfo`, which most kinds of content accept:

```ts
await sock.sendMessage(jid, {
  text: "Have a look",
  contextInfo: {
    externalAdReply: {
      title: "My bot",
      body: "Written with Baileys",
      thumbnailUrl: "https://example.com/cover.jpg",
      sourceUrl: "https://example.com",
      mediaType: 1,
      renderLargerThumbnail: true,
    },
  },
});
```

Some versions of WhatsApp don't draw it.

## Media

A file can be a `Buffer`, a path or link (`{ url }`), or a stream (`{ stream }`). Links and paths are read as a stream, so large files don't fill the memory.

```ts
await sock.sendMessage(jid, {
  image: { url: "./photo.jpg" },
  caption: "A photo",
});
await sock.sendMessage(jid, {
  video: { url: "./clip.mp4" },
  caption: "A video",
});
await sock.sendMessage(jid, {
  video: { url: "./clip.mp4" },
  gifPlayback: true,
});
await sock.sendMessage(jid, { video: { url: "./clip.mp4" }, ptv: true }); // round video note
await sock.sendMessage(jid, {
  audio: { url: "./song.mp3" },
  mimetype: "audio/mpeg",
});
await sock.sendMessage(jid, { audio: { url: "./voice.ogg" }, ptt: true }); // voice note
await sock.sendMessage(jid, { sticker: { url: "./sticker.webp" } });
await sock.sendMessage(jid, {
  document: { url: "./file.pdf" },
  mimetype: "application/pdf",
  fileName: "file.pdf",
});
await sock.sendMessage(jid, { image: { url: "./photo.jpg" }, viewOnce: true });
```

Baileys doesn't convert files. WhatsApp wants H.264 MP4 for videos, WebP for stickers, and Ogg Opus with one channel for voice notes:

```bash
ffmpeg -i input.mp3 -c:a libopus -ac 1 -avoid_negative_ts make_zero voice.ogg
```

A sticker can play a sound (Ogg Opus or MP4/M4A, up to 1 MB and 30 seconds):

```ts
await sock.sendMessage(jid, {
  sticker: { url: "./sticker.webp" },
  sound: { url: "./sound.ogg" },
});
```

Send several photos as an album. The album goes first, then each file points to it:

```ts
const album = await sock.sendMessage(jid, { album: { expectedImageCount: 2 } });
if (album) {
  const association = { type: "MEDIA_ALBUM" as const, parent: album };
  await sock.sendMessage(jid, { image: { url: "./1.jpg" }, association });
  await sock.sendMessage(jid, { image: { url: "./2.jpg" }, association });
}
```

Send a sticker pack that people can save, with 1 to 60 stickers:

```ts
await sock.sendMessage(jid, {
  stickerPack: {
    name: "Cats",
    publisher: "Me",
    cover: { url: "./cover.png" },
    stickers: [{ data: { url: "./cat.webp" }, emojis: ["😺"] }],
  },
});
```

## Polls and events

```ts
const poll = await sock.sendMessage(jid, {
  poll: {
    name: "Pizza or sushi?",
    values: ["Pizza", "Sushi"],
    selectableCount: 1,
  },
});
```

`allowAddOption: true` lets people add options and `hideParticipantName: true` hides who voted. In channels, `correctAnswer` makes it a quiz.

To count the votes, keep the poll and apply each update to it:

```ts
import {
  getAggregateVotesInPollMessage,
  updateMessageWithPollUpdate,
  type WAMessage,
} from "@solaceproject/baileys";

const polls = new Map<string, WAMessage>(); // fill it with the polls you send

sock.ev.on("messages.update", (updates) => {
  for (const { key, update } of updates) {
    const stored = polls.get(key.id!);
    if (!stored || !update.pollUpdates) continue;
    for (const vote of update.pollUpdates)
      updateMessageWithPollUpdate(stored, vote);
    console.log(getAggregateVotesInPollMessage(stored, sock.user?.id));
    // [{ name: 'Pizza', voters: ['…@lid'] }, { name: 'Sushi', voters: [] }]
  }
});
```

The account can vote too, and create and answer events:

```ts
await sock.sendMessage(jid, {
  pollVote: { key: msg.key, selectedOptions: ["Pizza"] },
});
await sock.sendMessage(jid, {
  addPollOption: { key: msg.key, optionName: "Kebab" },
});

await sock.sendMessage(jid, {
  event: {
    name: "Dinner",
    description: "Bring something to drink",
    startDate: new Date("2027-01-10T19:30:00Z"),
    location: {
      degreesLatitude: 41.8902,
      degreesLongitude: 12.4922,
      name: "Rome",
    },
  },
});
await sock.sendMessage(jid, {
  eventResponse: { key: msg.key, response: "going" },
});
```

To change or cancel your own event, send `eventEdit` with the full details again:

```ts
const details = {
  name: "Dinner",
  startDate: new Date("2027-01-10T20:00:00Z"),
};
const event = await sock.sendMessage(jid, { event: details });
if (event) {
  await sock.sendMessage(jid, {
    eventEdit: { key: event.key, ...details, isCancelled: true },
  });
}
```

## Edit, delete, pin and more

```ts
import { proto } from "@solaceproject/baileys";

const message = await sock.sendMessage(jid, { text: "Helo" });
if (message) {
  await sock.sendMessage(jid, { text: "Hello", edit: message.key }); // within about 15 minutes
  await sock.sendMessage(jid, {
    pin: message.key,
    type: proto.PinInChat.Type.PIN_FOR_ALL,
    time: 86400,
  }); // 1, 7 or 30 days
  await sock.sendMessage(jid, { delete: message.key }); // for everyone
}

// in a group, an admin can delete other people's messages
await sock.sendMessage(group, { delete: msg.key });

// disappearing messages: seconds, true for 7 days, false to turn them off
await sock.sendMessage(jid, { disappearingMessagesInChat: 604800 });

// in a chat with disappearing messages, keep one
await sock.sendMessage(jid, { keep: msg.key });

// stop people from exporting the chat
await sock.sendMessage(jid, { limitSharing: true });
```

## Send options

The third argument of `sendMessage()`:

| Option                                                                 | What it does                                                   |
| ---------------------------------------------------------------------- | -------------------------------------------------------------- |
| `quoted`                                                               | Replies to a message. Pass the whole message, not only its key |
| `typingMs`                                                             | Shows "typing…" for this long before sending, up to 10 seconds |
| `ephemeralExpiration`                                                  | Makes the message disappear after this many seconds            |
| `scheduledTimestamp`                                                   | WhatsApp posts the message at that time                        |
| `perMember`                                                            | [A version for each member](#permember)                        |
| `ghostJids`, `ghostAdmins`, `ghostExcludeJids`, `ghostRevealTimeoutMs` | [Ghost messages](#ghost-messages)                              |
| `statusJidList`, `backgroundColor`, `font`, `statusMentions`           | [Status](#status)                                              |
| `groupStatus`                                                          | Posts to the status of a group                                 |
| `messageId`                                                            | Uses your own message ID                                       |
| `mediaUploadTimeoutMs`                                                 | How long an upload may take                                    |

```ts
await sock.sendMessage(jid, { text: "Let me think" }, { typingMs: 1500 });

const later = await sock.sendMessage(
  jid,
  { text: "Happy new year" },
  { scheduledTimestamp: new Date("2027-01-01T00:00:00Z") },
);
if (later) await sock.unscheduleMessage(jid, later.key);
```

Only text, or one image or video that isn't view once, can be scheduled. `unscheduleMessage()` works for messages scheduled by the same socket.

## Mentions

Write `@` and the number (or the LID, without `@lid`) in the text, and put the JID in `mentions`:

```ts
await sock.sendMessage(group, {
  text: "Welcome @390000000000",
  mentions: ["390000000000@s.whatsapp.net"],
});

// @all, as the app sends it
await sock.sendMessage(group, { text: "@all meeting at 6", mentionAll: true });

// a group, by name
await sock.sendMessage(group, {
  text: "Join @120363000000000000",
  groupMentions: [
    { groupJid: "120363000000000000@g.us", groupSubject: "Other group" },
  ],
});
```

The digits in the text and the JID must be the same form: LID with LID, number with number. If they don't match, people see plain digits.

## hidetag

`hidetag` notifies people without writing any `@`. The message looks normal, and those people are notified as if you had mentioned them:

```ts
await sock.sendMessage(group, { text: "Meeting in 5 minutes", hidetag: true });
await sock.sendMessage(group, {
  text: "Admins, please check",
  hidetag: "admin",
});
await sock.sendMessage(group, {
  image: { url: "./photo.jpg" },
  caption: "New rules",
  hidetag: ["admin", "owner"],
});
```

`hidetag` and `ghost` share the same targets:

| Target                             | Who                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------ |
| `true` (only `hidetag`) or `'all'` | Every member                                                             |
| `'admin'`                          | The admins, creator included                                             |
| `'owner'`                          | The people in the [`owners`](#configuration) option who are in the group |
| A JID or a phone number            | That member. The JID can be a phone number or a LID                      |
| `'!'` before a target              | Everyone chosen, except them                                             |
| A function                         | Whoever it returns `true` for. It gets [the member](#the-member)         |

Use one, or put several in an array: `['admin', '!390000000000']` is the admins but one. If every target starts with `!`, the rest of the group is chosen: `'!admin'` is everyone who isn't an admin. A word that isn't a target, such as `'admins'`, is an error.

`hidetag`, `ghost` and `perMember` go in the content, or in the options of `sendMessage()` and `relayMessage()`. They work together.

The members are still in the message, in `contextInfo.mentionedJid`, so a modified app can list them. Outside groups `hidetag` is ignored.

## Ghost messages

A ghost is a group message that only some members receive. The others get nothing: no message, no notification, no "waiting for this message".

```ts
// only the admins
await sock.sendMessage(group, { text: "Admins only", ghost: "admin" });

// only one person, inside the group chat
await sock.sendMessage(group, {
  text: "Just for you",
  ghost: "390000000000@s.whatsapp.net",
});

// everyone but one person
await sock.sendMessage(group, {
  text: "Surprise party on Friday",
  ghost: "!390000000000@s.whatsapp.net",
});
```

`ghost` works with every kind of message, media and buttons included. The targets are [the same as `hidetag`](#hidetag), and the two can go together.

The older options still work: `ghostJids` (only these), `ghostAdmins` (the admins too), `ghostExcludeJids` (everyone but these) and `ghostRevealTimeoutMs`.

### Revealing it

```ts
const ghost = await sock.sendMessage(group, {
  text: "Guess who won",
  ghost: "admin",
});
if (ghost) {
  const { delivered, failed } = await sock.revealGhostMessage(group, ghost.key);

  // or only to some people: the targets are the same
  await sock.revealGhostMessage(group, ghost.key, "owner");
}

// or by itself, after a minute
await sock.sendMessage(group, {
  text: "In a minute",
  ghost: { to: "admin", revealAfterMs: 60_000 },
});
```

`delivered` and `failed` count people. Whoever could not be reached can be tried again with another `revealGhostMessage()`.

### How it works, and its limits

- **It is sent to each reader separately**, and not with the key of the group. WhatsApp's server never delivers it to the others.
- **It never becomes a normal message by mistake.** If nobody valid is chosen, if a member to leave out isn't found, or if the chat isn't a group, sending fails with an error.
- **Edits, deletes and your reactions stay hidden too:** they go only to the people who got the message.
- **If a reader's phone asks for the message again**, Baileys checks that they may read it. That list is saved with the session and lasts 30 days.
- **The text is kept in memory** for the last 500 ghosts. To reveal one after a restart, return it from [`getMessage`](#configuration). A timed reveal doesn't survive a restart.
- **You see it too**, on all your devices.
- **It is not a secret once read.** A reader can quote it, forward it or take a screenshot.
- **Large groups cost more:** each device gets its own encrypted copy.

## perMember

With `perMember`, each member reads their own version of one message:

```ts
await sock.sendMessage(group, {
  text: "The menu is ready", // what you see, and whoever isn't listed
  perMember: {
    owner: "The menu is ready, and so are your commands",
    admin: "The menu is ready, admin commands included",
  },
});
```

The keys are [the same targets as `hidetag`](#hidetag), and the first that matches is used. For more freedom, pass a function. It is called once per member and can be `async`:

```ts
const roles = new Map([["123456789012345@lid", "You are the impostor"]]);

await sock.sendMessage(group, {
  text: "The game has started",
  perMember: ({ id, tag }) => roles.get(id) ?? `${tag}, the word is: beach`,
});
```

| Version               | What the member gets                                                               |
| --------------------- | ---------------------------------------------------------------------------------- |
| A string              | The same message with this text or caption. If it has their `tag`, they are tagged |
| A content             | That message, for example `{ image, caption }`                                     |
| `undefined` or `null` | The message as you sent it                                                         |
| `false`               | Nothing at all, like someone left out by `ghost`                                   |

### The member

Functions in `perMember`, `ghost` and `hidetag` get the member of the group, with these fields added:

| Field                | What it is                                                            |
| -------------------- | --------------------------------------------------------------------- |
| `id`                 | Their ID in the group, usually a LID                                  |
| `jid`                | The JID to mention them with: the phone number when known, or the LID |
| `tag`                | `@` and the digits of `jid`, for the text                             |
| `isAdmin`, `isOwner` | Whether they are an admin, or one of your [`owners`](#configuration)  |

### With relayMessage

The versions are protobuf messages, like the one you send:

```ts
await sock.relayMessage(group, message, {
  hidetag: true,
  ghost: "!390000000000",
  perMember: { owner: ownerMessage, admin: false },
});
```

### Good to know

- **All versions have the same message ID.** Reactions, replies and deletes work on one message. When someone replies, their quote contains the version _they_ read.
- **They must be the same kind of message:** all text, or all images, and so on. Otherwise sending fails.
- **Groups only,** and not for a group status or a scheduled message.
- **It costs more than a normal message,** because it is encrypted for every device separately.
- **The versions stay in memory** for 24 hours, for the last 100 messages. After a restart, a member whose phone asks for the message again gets the general text. Don't put in the general text anything that would spoil the rest.

`ghost` hides a message from some people. `perMember` gives a message to everyone, with different words.

## Managing groups

```ts
const meta = await sock.groupMetadata(group);
meta.subject; // the name
meta.participants; // [{ id, lid, phoneNumber, admin: 'admin' | 'superadmin' | null }]

// 'add', 'remove', 'promote', 'demote'. Each result has its own status: '200' is success
const results = await sock.groupParticipantsUpdate(
  group,
  ["390000000000@s.whatsapp.net"],
  "promote",
);

const created = await sock.groupCreate("My group", [
  "390000000000@s.whatsapp.net",
]);
await sock.groupUpdateSubject(group, "New name");
await sock.groupUpdateDescription(group, "New description");
await sock.groupLeave(group);
```

| Method                                                   | What it does                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------- |
| `groupSettingUpdate(group, 'announcement')`              | Only admins write. `'not_announcement'` opens the group again |
| `groupSettingUpdate(group, 'locked')`                    | Only admins edit the group info. `'unlocked'` lets everyone   |
| `groupMemberAddMode(group, 'admin_add')`                 | Who can add members. Or `'all_member_add'`                    |
| `groupJoinApprovalMode(group, 'on')`                     | New members need an admin's approval                          |
| `groupRequestParticipantsList(group)`                    | Who is waiting to join                                        |
| `groupRequestParticipantsUpdate(group, jids, 'approve')` | Lets them in, or `'reject'`                                   |
| `groupInviteCode(group)`                                 | The code of the link: `https://chat.whatsapp.com/` + code     |
| `groupRevokeInvite(group)`                               | Makes a new link                                              |
| `groupGetInviteInfo(code)`                               | Reads a group from its link, without joining                  |
| `groupAcceptInvite(code)`                                | Joins with a link                                             |
| `groupToggleEphemeral(group, 86400)`                     | Disappearing messages, in seconds. `0` turns them off         |
| `groupFetchAllParticipating()`                           | Every group you are in                                        |
| `updateMemberLabel(group, text)`                         | Your own label in the group                                   |
| `groupFetchAdminReports(group)`                          | Messages the members reported                                 |
| `sendGroupHistory(group, jids, messages)`                | Gives recent messages to new members                          |

Members who join or leave arrive in `group-participants.update`:

```ts
sock.ev.on(
  "group-participants.update",
  async ({ id, participants, action }) => {
    if (action !== "add") return;
    for (const member of participants) {
      await sock.sendMessage(id, {
        text: `Welcome @${member.id.split("@")[0]}`,
        mentions: [member.id],
      });
    }
  },
);
```

## Buttons

```ts
await sock.sendMessage(jid, {
  interactive: {
    header: { title: "Sizes" },
    body: "Pick a size",
    footer: "Shop",
    nativeFlow: {
      buttons: [
        { type: "quick_reply", id: "size_s", text: "Small" },
        { type: "quick_reply", id: "size_l", text: "Large" },
      ],
    },
  },
});
```

| Type            | Fields                | What it does                                                     |
| --------------- | --------------------- | ---------------------------------------------------------------- |
| `quick_reply`   | `id`, `text`          | Sends you the `id`                                               |
| `cta_url`       | `text`, `url`         | Opens a link                                                     |
| `cta_call`      | `text`, `phoneNumber` | Calls a number                                                   |
| `cta_copy`      | `text`, `code`        | Copies a text                                                    |
| `single_select` | `title`, `sections`   | Opens a list ([what can be next to it](#a-list-in-a-button))     |
| `send_location` | `text`                | Asks for a location. [Send it alone](#buttons-that-travel-alone) |
| `flow`          | `text`, `flowId`      | Opens [a form](#a-form-whatsapp-flow)                            |
| any other       | `name`, `params`      | A WhatsApp flow you know the name of                             |

The header can have a `title`, or an `image`, `video` or `document`. WhatsApp doesn't document these messages, and each app has its own rules:

- **iPhone shows at most 20 buttons.** With 21 the whole message disappears, so the library refuses it.
- **Mistakes are errors.** An unknown key, or a button or a row without its text or ID, is refused before anything is sent.
- **iPhone shows a `single_select` only next to [other lists](#a-list-in-a-button).**
- **WhatsApp Web wants one kind of button:** up to 10 quick replies, or up to 3 of the others. Phones accept a mix.
- **Always try on a real iPhone and a real Android phone.** A message can be sent without errors and still not be drawn.

### Short button form

The form other forks use works too, and becomes the same message:

```js
await sock.sendMessage(jid, {
  text: "Pick one",
  footer: "Shop",
  buttons: [
    { text: "Yes", id: "yes" },
    { text: "Copy the code", copy: "SAVE10" },
    { text: "Open the site", url: "https://example.com" },
  ],
});
```

It also accepts `nativeFlow: [...]` in place of `buttons`, `cards: [...]` for a carousel, and an `image` or `video` with a `caption`.

A whole menu takes three more things: `sheet` puts the buttons in a [bottom sheet](#bottom-sheet), `rows` makes a button open [a list](#a-list-in-a-button), and `"---"` sets the buttons after it apart:

```js
await sock.sendMessage(jid, {
  image: { url: "./menu.jpg" },
  caption: "What do you need?",
  footer: "Pick a category",
  sheet: "Open the menu",
  buttons: [
    { text: "Info", rows: [".ping", ".menu"] },
    { text: "Admin", rows: [".kick", ".tag"] },
    "---",
    {
      text: "Owner",
      rows: [{ id: ".join", title: "Join", description: "Enter a group" }],
    },
  ],
});
```

- **`rows`:** a string is both the text of the row and the ID you get back. Use `{ id, title, description }` when they differ, and `sections: [{ title, rows }]` to group them.
- **`sheet`:** a string is the button that opens the sheet and its title. Use `{ text, title, outside }` for more.
- **`"---"`:** works only in a sheet. One at the start or at the end is ignored, so you can build the buttons with conditions.

In TypeScript, use `interactive`: the short form isn't in the types.

### Bottom sheet

With `bottomSheet` the buttons open from the bottom of the screen, behind one button. It suits a menu with many commands:

```ts
await sock.sendMessage(jid, {
  interactive: {
    body: "What do you need?",
    nativeFlow: {
      bottomSheet: {
        buttonText: "Open the menu",
        title: "Commands",
      },
      buttons: [
        { type: "quick_reply", id: ".ping", text: "Ping" },
        { type: "quick_reply", id: ".info", text: "Info" },
        { type: "divider" },
        {
          type: "cta_url",
          text: "Source code",
          url: "https://github.com/invulnerabile/baileys",
        },
      ],
    },
  },
});
```

| Option       | What it does                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------------- |
| `buttonText` | The button that opens the sheet                                                                    |
| `title`      | The title at the top of the sheet                                                                  |
| `outside`    | How many buttons, from the first, also stay in the message. The sheet needs 2 more. 0 when missing |
| `dividers`   | The indices, from 0, of the buttons that start a new group, if you don't use `{ type: "divider" }` |

`{ type: "divider" }` between two buttons sets the ones after it apart. It isn't counted as a button.

`outside` was read in the code of WhatsApp for Android. iPhone reads the same limit, but how it draws it isn't verified.

### A list in a button

A `single_select` button opens a list. A message with only lists shows on iPhone and Android, in a bottom sheet too:

```ts
await sock.sendMessage(jid, {
  interactive: {
    body: "What do you need?",
    nativeFlow: {
      bottomSheet: { buttonText: "Open the menu", title: "Lists" },
      buttons: [
        {
          type: "single_select",
          title: "Colors",
          sections: [{ title: "Warm", rows: [{ id: "red", title: "Red" }] }],
        },
        {
          type: "single_select",
          title: "Sizes",
          sections: [{ title: "Small", rows: [{ id: "s", title: "S" }] }],
        },
      ],
    },
  },
});
```

iPhone shows a list only next to other lists, so the library always sends it that way:

- **Quick replies** next to a list become the rows of one more list. The answer carries the same ID. That list takes the text of the reply, or `Menu` when there are more; `repliesTitle` in `nativeFlow` names it.
- **`viewOnce`** is left out, because phones hide a list sent with it.
- **A link, copy or call button** next to a list is refused with an error, because iPhone hides the message. Send two messages.

WhatsApp Web doesn't show these lists; [`list`](#lists) shows everywhere.

### A form (WhatsApp Flow)

A `flow` button opens a WhatsApp Flow. It goes out as `galaxy_message`, with the parameters both phones read:

```ts
const button = {
  type: "flow",
  text: "Book a table",
  flowId: "1234567890",
  screen: "START",
  data: { name: "Ada" },
  icon: "document",
};
```

The Flow must exist in Meta's WhatsApp Manager and belong to the business that sends the message. From a normal account the button shows, but WhatsApp doesn't open the form.

### Buttons that travel alone

Phones refuse some buttons next to others: `send_location`, `address_message`, `call_permission_request`, `request_contact_info`, `catalog_message`, `cta_catalog` and `mpm`. With one of them in a mix, iPhone hides the whole message. Send it as the only button; the library gives the message the name WhatsApp wants, and logs a warning for a mix. `send_location` was tried on a phone, the others come from reading the apps.

`cta_reminder` doesn't work: iPhone never shows it, and Android takes its text from payment reminders only. For a reminder send an [event](#polls-and-events) with `reminderOffsetSec`.

### Icons

`quick_reply`, `cta_url`, `cta_call`, `cta_copy`, `single_select` and `flow` take an `icon`: `default`, `document`, `promotion` or `review`. There are no others. Android reads it on all of them; iPhone only on `flow`, and gives the rest the icon of their type. Add an emoji to the text if you want something every phone shows.

### Offer card

```ts
await sock.sendMessage(jid, {
  interactive: {
    body: "Your code is SAVE20",
    nativeFlow: {
      buttons: [{ type: "cta_url", text: "Shop", url: "https://example.com" }],
      limitedTimeOffer: {
        text: "20% off",
        copyCode: "SAVE20",
        expirationTime: new Date("2027-01-15T23:59:59Z"),
      },
    },
  },
});
```

## Lists

`list` is one menu with sections. It shows on phones and on WhatsApp Web:

```ts
await sock.sendMessage(jid, {
  list: {
    title: "Menu",
    body: "Choose a drink",
    buttonText: "Open",
    sections: [
      {
        title: "Hot",
        rows: [
          { id: "tea", title: "Tea", description: "Black tea" },
          { id: "coffee", title: "Coffee" },
        ],
      },
    ],
  },
});
```

## Carousels

Every card needs an image or a video:

```ts
await sock.sendMessage(jid, {
  interactive: {
    body: "This week",
    carousel: {
      cards: [
        {
          header: { image: { url: "./blue.jpg" } },
          body: "Blue mug",
          buttons: [{ type: "quick_reply", id: "blue", text: "I want it" }],
        },
        {
          header: { image: { url: "./red.jpg" } },
          body: "Red mug",
          buttons: [
            {
              type: "cta_url",
              text: "Details",
              url: "https://example.com/red",
            },
          ],
        },
      ],
    },
  },
});
```

## Reading the answers

Buttons, lists and carousels answer in different ways. One function reads them all:

```ts
import { getInteractiveResponse } from "@solaceproject/baileys";

sock.ev.on("messages.upsert", ({ messages }) => {
  for (const msg of messages) {
    const answer = getInteractiveResponse(msg);
    if (answer) console.log("chosen:", answer.id);
  }
});
```

If you use your commands as IDs (`.ping`, `.info`), a tap can run the same code as a typed command.

### Answering a message with buttons

The account can also answer buttons and lists that others send:

```ts
await sock.sendMessage(
  jid,
  {
    buttonReply: { displayText: "Yes", id: "yes", index: 0 },
    type: "template",
  },
  { quoted: msg },
);
await sock.sendMessage(
  jid,
  { listReply: { title: "Tea", singleSelectReply: { selectedRowId: "tea" } } },
  { quoted: msg },
);
await sock.sendMessage(
  jid,
  {
    nativeFlowResponse: {
      name: "galaxy_message",
      params: { answer: "yes" },
      body: "Sent",
    },
  },
  { quoted: msg },
);
```

## Rich responses

The format WhatsApp uses for AI answers, with parts shown one after the other:

```ts
await sock.sendMessage(jid, {
  richResponse: {
    parts: [
      { text: "*Results of the week*" },
      {
        table: [
          ["Name", "Points"],
          ["Ada", "12"],
          ["Bob", "9"],
        ],
        title: "Ranking",
      },
      { code: 'console.log("hello")', language: "js" },
      { imageUrl: "https://example.com/chart.png", caption: "Chart" },
    ],
  },
});
```

These are the messages other forks call _AI rich_ or _AIRich_. Other parts: `gridImage`, `dynamic` (GIF), `map`, `latex`, `contentItems`, `a2ui`, and `section` for the output of the helpers (`suggestSection`, `fileSection`, `taskSection`...). To build the message in steps, or change a part later, use the builder:

```ts
import { RichResponseBuilder } from "@solaceproject/baileys";

const card = new RichResponseBuilder()
  .addText("Working on it", { id: "status" })
  .addTable([
    ["Task", "State"],
    ["Download", "done"],
  ]);
const first = await sock.sendMessage(jid, card.toContent());

if (first) {
  card.edit("status", { text: "Finished" }).setEdit(first.key);
  await sock.sendMessage(jid, card.toContent());
}
```

It goes out as a forwarded AI message, the only form normal accounts can send. Which apps draw it, and which parts, is up to WhatsApp: test it on the phones you care about. Don't use it to make people believe that Meta AI wrote something.

### Cards

`a2ui` adds a native card: charts, tables, quizzes, timelines, checklists. Components can be written one inside the other:

```ts
await sock.sendMessage(jid, {
  richResponse: {
    parts: [
      {
        a2ui: {
          fallbackText: "Ada 12, Bob 9",
          palette: "blue",
          components: [
            { component: "Header", title: "Ranking", subtitle: "This week" },
            {
              component: "Section",
              title: "Details",
              children: [{ component: "Text", text: "Updated today" }],
            },
          ],
        },
      },
    ],
  },
});
```

A card with `Header`, `Section` and `Text` was seen on an iPhone. The other components come from reading the apps, so try them first. Meta can turn cards off for an account; `fallbackText` is for those. One wrong field makes the app drop the whole card.

### HTML

`{ section: htmlSection("<b>Hi</b>") }` puts a page in the message, but WhatsApp draws it only for accounts Meta enabled: on a normal iPhone it doesn't show. To show a page to everyone, send it as a file: it opens inside WhatsApp with a tap.

```ts
await sock.sendMessage(jid, {
  document: Buffer.from("<h1>Hi</h1>"),
  mimetype: "text/html",
  fileName: "page.html",
});
```

## Payments and other raw types

WhatsApp has more kinds of message than `sendMessage()` has options. You can send any of them by building the message yourself. This small function is enough:

```ts
import { generateWAMessageFromContent, proto } from "@solaceproject/baileys";

const sendRaw = async (to: string, message: proto.IMessage) => {
  const built = generateWAMessageFromContent(
    to,
    proto.Message.fromObject(message),
    { userJid: sock.user!.id },
  );
  await sock.relayMessage(to, built.message!, { messageId: built.key.id! });
  return built;
};

// ask for money. amount1000 is the amount times 1000
await sendRaw(jid, {
  requestPaymentMessage: {
    currencyCodeIso4217: "EUR",
    amount1000: 5000,
    requestFrom: "390000000000@s.whatsapp.net",
    expiryTimestamp: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
    noteMessage: { extendedTextMessage: { text: "Pizza" } },
  },
});

// decline or cancel a request
await sendRaw(jid, { declinePaymentRequestMessage: { key: msg.key } });
await sendRaw(jid, { cancelPaymentRequestMessage: { key: msg.key } });

// invite to WhatsApp payments: 1, 2 or 3 is the service
await sendRaw(jid, {
  paymentInviteMessage: { serviceType: 3, expiryTimestamp: 0 },
});

// an order
await sendRaw(jid, {
  orderMessage: {
    orderId: "1234567890",
    itemCount: 2,
    status: proto.Message.OrderMessage.OrderStatus.INQUIRY,
    surface: proto.Message.OrderMessage.OrderSurface.CATALOG,
    message: "Two mugs",
    orderTitle: "Shop",
    sellerJid: "390000000000@s.whatsapp.net",
    totalAmount1000: 25000,
    totalCurrencyCode: "EUR",
  },
});

// a scheduled call
await sendRaw(jid, {
  scheduledCallCreationMessage: {
    title: "Weekly call",
    callType: proto.Message.ScheduledCallCreationMessage.CallType.VOICE,
    scheduledTimestampMs: Date.now() + 60 * 60 * 1000,
  },
});

// an invitation to become admin of your channel
await sendRaw(jid, {
  newsletterAdminInviteMessage: {
    newsletterJid: "120363000000000000@newsletter",
    newsletterName: "My channel",
    caption: "Help me run it",
    inviteExpiration: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
  },
});
```

These messages **don't move money**, and WhatsApp decides who sees them: payments exist only in some countries. They haven't been tried on every phone, so test them before you rely on them.

For media, let Baileys upload the file, then wrap the result. This is an image covered by a spoiler:

```ts
import {
  generateWAMessageContent,
  generateWAMessageFromContent,
} from "@solaceproject/baileys";

const image = await generateWAMessageContent(
  { image: { url: "./photo.jpg" }, caption: "The ending" },
  { upload: sock.waUploadToServer },
);
const spoiler = generateWAMessageFromContent(
  jid,
  { spoilerMessage: { message: image } },
  { userJid: sock.user!.id },
);
await sock.relayMessage(jid, spoiler.message!, { messageId: spoiler.key.id! });
```

`lottieStickerMessage` and `viewOnceMessageV2` wrap a message in the same way. Every type and its fields are in `proto.IMessage`.

Some forks have an `ai: true` option that puts the AI icon on a message in a private chat. It is one extra node:

```ts
await sock.relayMessage(
  jid,
  { conversation: "Hello" },
  { additionalNodes: [{ tag: "bot", attrs: { biz_bot: "1" } }] },
);
```

## Calls

Calls are included, under `/voip`. The module is [baileys-voip](https://github.com/invulnerabile/baileys/tree/main/packages/voip) 0.1.3 with some fixes to group calls and two more helpers: `callsOf()` and `createPhotoResource()`. You need FFmpeg installed, with libx264 for video.

Call someone and play a file:

```ts
import {
  CallStatus,
  callsOf,
  createAudioPlayer,
  createAudioResource,
  entersState,
} from "@solaceproject/baileys/voip";

const calls = callsOf(sock); // one call manager per socket
calls.on("error", console.error);

const call = await calls.place("390000000000@s.whatsapp.net");
try {
  await entersState(call, CallStatus.Active, 45_000);
  const player = createAudioPlayer();
  call.subscribe(player);
  player.play(createAudioResource("./song.mp3"));
  player.once("idle", () => call.hangup());
} catch {
  await call.hangup(); // nobody answered
}
```

Answer, and record what the other person says:

```ts
import { createWriteStream } from "node:fs";
import { callsOf } from "@solaceproject/baileys/voip";

callsOf(sock).on("incoming", async (offer) => {
  try {
    const call = await offer.accept();
    call.receiver.subscribe(call.peer).pipe(createWriteStream("./call.pcm")); // 16-bit, mono, 16 kHz
  } catch (error) {
    console.error(error);
  }
});
```

Tell people when you record them: in many countries the law requires it.

Video, groups and links:

```ts
import {
  callsOf,
  createPhotoResource,
  createVideoPlayer,
  createVideoResource,
} from "@solaceproject/baileys/voip";

const manager = callsOf(sock);

// video from a file, or a still photo
const videoCall = await manager.place("390000000000@s.whatsapp.net", {
  video: true,
});
const screen = createVideoPlayer();
videoCall.subscribe(screen);
screen.play(
  createVideoResource("./clip.mp4", { width: 640, height: 360, fps: 15 }),
);
// or: screen.play(createPhotoResource('./photo.jpg'))

// ring a whole group, or some people
const groupCall = await manager.placeGroupCall("120363000000000000@g.us");
groupCall.on("participantJoin", (member) => console.log(member.jid, "joined"));

// links
const link = await manager.createCallLink("video");
await manager.joinCallLink(link.url, { video: true });
```

In a call you can also use `setMuted()`, `startVideo()`, `invite(jid)`, `raiseHand()` and `react('👍')`. The [baileys-voip guide](https://github.com/invulnerabile/baileys/tree/main/packages/voip) lists everything. There, replace the imports with `@solaceproject/baileys/voip`.

If you only need to refuse calls, you don't need the module:

```ts
sock.ev.on("call", async (events) => {
  for (const { id, from, status } of events) {
    if (status === "offer") await sock.rejectCall(id, from);
  }
});
```

## Status

A status reaches only the people in `statusJidList`, so you need the list of who may see it:

```ts
const viewers = ["390000000000@s.whatsapp.net"];

await sock.sendMessage(
  "status@broadcast",
  { text: "Hello" },
  { statusJidList: viewers, backgroundColor: "#b81414", font: 1 },
);
await sock.sendMessage(
  "status@broadcast",
  { image: { url: "./photo.jpg" }, caption: "Today" },
  { statusJidList: viewers, statusMentions: ["120363000000000000@g.us"] }, // up to 5 people or groups
);

// the status of a group
await sock.sendMessage(group, { text: "Hello group" }, { groupStatus: true });
```

## Channels

```ts
const channel = await sock.newsletterMetadata(
  "invite",
  "https://whatsapp.com/channel/CODE",
);
if (channel) {
  await sock.newsletterFollow(channel.id);
  await sock.newsletterUnfollow(channel.id);
}

const mine = await sock.newsletterCreate("My channel", "What it is about");
await sock.sendMessage(mine.id, { text: "First post" });
await sock.newsletterUpdateName(mine.id, "New name");
```

There are also `newsletterMute`, `newsletterUpdateDescription`, `newsletterUpdatePicture`, `newsletterReactMessage`, `newsletterFetchMessages`, `newsletterSubscribers`, `newsletterAdminCount`, `newsletterChangeOwner`, `newsletterDemote` and `newsletterDelete`.

## Communities

The methods are those of groups, starting with `community`: `communityMetadata`, `communityCreate`, `communityParticipantsUpdate` and so on. On top of those:

```ts
const community = await sock.communityCreate(
  "My community",
  "What it is about",
);
if (community) {
  await sock.communityCreateGroup("First group", [], community.id);
  await sock.communityLinkGroup(group, community.id);
  const { linkedGroups } = await sock.communityFetchLinkedGroups(community.id);
}
```

## Chats, profile and privacy

```ts
// people
const picture = await sock.profilePictureUrl(jid, "image"); // throws when it is hidden or missing
const about = await sock.fetchStatus(jid);
await sock.updateBlockStatus(jid, "block");
await sock.presenceSubscribe(jid); // then listen to presence.update

// chats
await sock.chatModify({ pin: true }, jid);
await sock.chatModify({ mute: Date.now() + 8 * 60 * 60 * 1000 }, jid);
await sock.chatModify({ archive: true, lastMessages: [msg] }, jid);
await sock.star(jid, [{ id: msg.key.id!, fromMe: false }], true);

// your profile
await sock.updateProfileName("My bot");
await sock.updateProfileStatus("Write .menu");
await sock.updateProfilePicture(sock.user!.id, { url: "./me.jpg" });

// your privacy
await sock.updateLastSeenPrivacy("contacts");
await sock.updateReadReceiptsPrivacy("none");
await sock.updateGroupsAddPrivacy("contacts");
```

Usernames have `getUsername()`, `setUsername()`, `checkUsernameAvailability()` and `resolveUsername()`. Contacts have `addOrEditContact()` and `removeContact()`.

To know whether WhatsApp is limiting the account, use `sock.fetchAccountReachoutTimelock()` (you can't start new chats) and `sock.fetchNewChatMessageCap()` (how many you may still start).

## Business

These need a WhatsApp Business account, except reading someone else's profile and catalog:

| For           | Methods                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| Profile       | `getBusinessProfile`, `updateBussinesProfile`, `updateCoverPhoto`, `removeCoverPhoto`                |
| Catalog       | `getCatalog`, `getCollections`, `productCreate`, `productUpdate`, `productDelete`, `getOrderDetails` |
| Labels        | `addLabel`, `addChatLabel`, `removeChatLabel`, `addMessageLabel`, `removeMessageLabel`               |
| Quick replies | `addOrEditQuickReply`, `removeQuickReply`                                                            |
| Agents        | `getAgents`, `assignChat`, `unassignChat`, `getAssignedChats`                                        |

`updateBussinesProfile` is spelled that way in the library.

## Events

Listen with `sock.ev.on(name, listener)`. The ones a bot usually needs:

| Event                                          | When                                                                               |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| `connection.update`                            | The connection changed, or there is a new `qr`                                     |
| `creds.update`                                 | The login changed: save it                                                         |
| `messages.upsert`                              | New messages. `type` is `notify` for live ones, `append` for your own and old ones |
| `messages.update`                              | A message changed: edit, vote, status, deletion                                    |
| `messages.reaction`                            | A reaction was added or removed                                                    |
| `messages.delete`                              | Messages were deleted on your devices                                              |
| `message-receipt.update`                       | Someone in a group received or read a message                                      |
| `groups.upsert`, `groups.update`               | A new group, or a group that changed                                               |
| `group-participants.update`                    | Someone joined, left, or became or stopped being an admin                          |
| `group.join-request`                           | Someone asked to join                                                              |
| `group.member-tag.update`                      | A member changed their label                                                       |
| `call`                                         | A call rings, is answered or ends                                                  |
| `presence.update`                              | Someone is online or typing                                                        |
| `contacts.upsert`, `contacts.update`           | People                                                                             |
| `chats.upsert`, `chats.update`, `chats.delete` | Chats                                                                              |
| `lid-mapping.update`                           | A phone number and a LID are the same person                                       |
| `messaging-history.set`                        | Old chats and messages from the phone                                              |

There are also events for labels, channels, the block list, locked chats, account settings and business agents. The types list them all: `BaileysEventMap`.

To handle several events that arrive together, `sock.ev.process()` gives them to you in one object:

```ts
sock.ev.process(async (events) => {
  if (events["creds.update"]) await saveCreds();
  if (events["messages.upsert"])
    console.log(events["messages.upsert"].messages.length, "messages");
});
```

## Configuration

The options of `makeWASocket()` you are most likely to touch. Only `auth` is required:

| Option                                     | Default                    | What it does                                                                                |
| ------------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------- |
| `auth`                                     |                            | The session                                                                                 |
| `autoConnect`                              | `true`                     | `false`: you call `connect()`, and the socket reconnects by itself                          |
| `reconnect`                                | `true`                     | With `autoConnect: false`, when and whether to reconnect                                    |
| `owners`                                   | `() => []`                 | Phone numbers or JIDs of the bot's owners, for the `'owner'` target                         |
| `getMessage`                               | returns nothing            | Gives back a message you stored. Needed to send again a message that is no longer in memory |
| `cachedGroupMetadata`                      | returns nothing            | Your own cache of groups                                                                    |
| `logger`                                   | pino                       | `pino({ level: 'silent' })` for no output. `trace` writes private data                      |
| `browser`                                  | `Browsers.macOS('Chrome')` | The name in the list of linked devices                                                      |
| `markOnlineOnConnect`                      | `true`                     | `false` keeps the notifications on your phone                                               |
| `syncFullHistory`                          | `true`                     | `false` for a bot that doesn't need old chats                                               |
| `shouldIgnoreJid`                          | ignores nobody             | Chats to skip, without even decrypting them                                                 |
| `dropNonAdminMessages`                     | `false`                    | In groups where only admins write, ignore the others                                        |
| `generateHighQualityLinkPreview`           | `false`                    | Large link previews                                                                         |
| `mediaCache`                               | none                       | Remembers uploaded files, so they aren't uploaded twice                                     |
| `userDevicesCache`, `msgRetryCounterCache` | in memory                  | Your own caches, for example on Redis                                                       |
| `recentMessageCache`                       | 256 messages               | How many sent messages to keep, to send again on request                                    |
| `enableAutoPlaceholderResend`              | `true`                     | Asks the phone for messages that can't be decrypted                                         |
| `patchMessageBeforeSending`                | no change                  | Changes each message before it is encrypted                                                 |
| `agent`, `fetchAgent`                      | none                       | Proxies, for the connection and for files                                                   |
| `version`                                  | tested version             | The version of WhatsApp Web to declare. Leave it alone unless WhatsApp refuses it           |

A configuration for a group bot:

```ts
import { Browsers, type WAMessageContent } from "@solaceproject/baileys";

const store = new Map<string, WAMessageContent>();

const bot = makeWASocket({
  auth: state,
  autoConnect: false,
  browser: Browsers.ubuntu("Chrome"),
  markOnlineOnConnect: false,
  syncFullHistory: false,
  owners: () => ["390000000000"],
  getMessage: async (key) => store.get(key.id!),
});

bot.ev.on("messages.upsert", ({ messages }) => {
  for (const { key, message } of messages)
    if (message) store.set(key.id!, message);
});
```

This store grows forever and is lost on restart: in a real bot, use a database and delete old rows. Save the message as it came, with its `messageContextInfo`.

`SUPPRESS_BANNER=true` in the environment hides the line printed at startup.

## Performance

The library already keeps group members (5 minutes), device lists (30 minutes) and link previews (30 minutes) in memory. Groups are forgotten as soon as they change. When a bot is slow, the reason is usually in the bot:

- **Don't make commands wait for each other.** If you handle a chat's messages one at a time, a command that downloads a video blocks all the next ones. Start commands without waiting, and keep a queue only for features that need order, such as games.
- **Don't wait for secondary things.** Send the menu now, and leave out the profile picture if it doesn't arrive in time.
- **Send files by path** (`{ url: './video.mp4' }`) rather than reading them into memory, and set a `mediaCache` for files you send often.
- **Keep the keys in memory** with `makeCacheableSignalKeyStore()`.
- **Set `syncFullHistory: false`** if you don't use old chats: the first start is much lighter.
- **Go easy with `ghost` and `perMember` in groups with hundreds of members:** each device needs its own copy.

```ts
import NodeCache from "@cacheable/node-cache";

const fast = makeWASocket({
  auth: state,
  autoConnect: false,
  mediaCache: new NodeCache<any>({ stdTTL: 3600, useClones: false }),
});
```

To measure the time to WhatsApp and back, send it a ping:

```ts
const start = performance.now();
await sock.query({
  tag: "iq",
  attrs: { to: "s.whatsapp.net", type: "get", xmlns: "w:p" },
  content: [{ tag: "ping", attrs: {} }],
});
console.log(Math.round(performance.now() - start), "ms");
```

## Raw protocol

When there is no method for something, you can work one level lower.

`relayMessage()` sends a message you built as protobuf. It accepts [`hidetag`, `ghost` and `perMember`](#with-relaymessage) too:

```ts
import { generateWAMessageFromContent, proto } from "@solaceproject/baileys";

const built = generateWAMessageFromContent(
  jid,
  proto.Message.fromObject({ extendedTextMessage: { text: "Built by hand" } }),
  { userJid: sock.user!.id },
);

await sock.relayMessage(jid, built.message!, { messageId: built.key.id! });
```

Buttons and lists need a `biz` node next to them: `relayMessage()` adds it when `additionalNodes` has none.

`sock.query()` sends a stanza and waits for the answer, `sock.sendNode()` doesn't wait, and `sock.ws` emits what arrives:

```ts
sock.ws.on("CB:notification", (node) => console.log(node.attrs.type));
```

`proto` has all of WhatsApp's message types. `sock.signalRepository` holds the encryption, and `sock.resetGroupSenderKeys(group)` gives your group key to the members again, which helps when a whole group reads "waiting for this message".

## Troubleshooting

| Problem                                                      | Likely reason                                                                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| It asks for a QR code at every start                         | `creds.update` isn't saved, or the session folder is deleted                                                       |
| Code 440 again and again                                     | Two programs use the same session. Stop one                                                                        |
| Code 401                                                     | The device was unlinked. Delete the session and link again                                                         |
| "Waiting for this message"                                   | The other phone couldn't decrypt. It asks again by itself: set `getMessage` so that old messages can be sent again |
| The bot answers itself                                       | Check `msg.key.fromMe`                                                                                             |
| The sender is a strange long number                          | It is a [LID](#phone-numbers-and-lids), not a phone number                                                         |
| An owner or admin isn't recognised                           | You are comparing a phone number with a LID                                                                        |
| Buttons don't show                                           | See the [rules of each app](#buttons), and try on a real phone                                                     |
| A mention shows only digits                                  | The text and `mentions` use different forms, LID and number                                                        |
| `ghost: no member of the group can read the message`         | Nobody chosen is in the group                                                                                      |
| `perMember: every version must be the same kind of message…` | One version is text and another is an image, or similar                                                            |
| A voice note doesn't play on iPhone                          | It must be Ogg Opus with one channel                                                                               |
| `require() of ES Module`                                     | Use `import`, with `"type": "module"`                                                                              |
| The phone gets no more notifications                         | Set `markOnlineOnConnect: false`                                                                                   |

Methods throw `Boom` errors: the code is in `error.output.statusCode`, the details in `error.data`. For more information, set `logger: pino({ level: 'debug' })`, and remove private data before you share the output.

## Moving from another Baileys

**From `baileys` 7.x:** change the name in the imports. Sessions stay valid.

**From 6.x:** also read the [official migration guide](https://baileys.wiki/migration/v7). The big changes are ES modules and LIDs.

**From other forks:** the core is the same, but the extras differ. Options such as `ai`, `spoiler` or `requestPaymentFrom` become [raw messages](#payments-and-other-raw-types) here. The [short button form](#short-button-form) works here. Methods another fork added, such as its own `sendAlbumMessage()`, aren't here: use the content types above. If this library can't read your old session, link again.

The [Baileys documentation](https://baileys.wiki) applies to everything that isn't marked as added in this fork.

## Building from source

The source is on the [`main` branch](https://github.com/invulnerabile/baileys). To build it:

```bash
git clone https://github.com/invulnerabile/baileys.git
cd baileys
corepack enable
pnpm install
pnpm build
pnpm test
```

Report problems in the [issues](https://github.com/invulnerabile/baileys/issues), with the version, a short example and the error. Remove phone numbers and session data first.

## Credits

Made by [Horus](https://github.com/invulnerabile).

## Disclaimer

This project is not affiliated with, authorized or endorsed by WhatsApp or Meta. "WhatsApp" and related names are trademarks of their owners. Do not use it for spam, stalkerware or bulk messages. You are responsible for how you use it.

## License

[Apache-2.0](https://github.com/invulnerabile/baileys/blob/main/packages/baileys/LICENSE). The parts from Baileys and baileys-voip keep their MIT license, in [`NOTICE`](https://github.com/invulnerabile/baileys/blob/main/packages/baileys/NOTICE).

---

<div align="center">

Made by **[Horus](https://github.com/invulnerabile)**

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:c4aee8,100:a98fd6&height=80&section=footer" width="100%" alt=""/>

</div>
