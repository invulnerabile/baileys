"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.groupDecrypt = exports.groupEncrypt = exports.processSenderKeyDistribution = exports.createSenderKeyDistribution = exports.senderKeyId = void 0;
const baileys_core_1 = require("baileys-core");
const bytes_js_1 = require("./bytes.js");
const errors_js_1 = require("./errors.js");
const lock_js_1 = require("./lock.js");
const using = async (handle, work) => {
    try {
        return await work(handle);
    }
    finally {
        handle.free();
    }
};
const nameOf = (groupId, handle) => {
    const name = new baileys_core_1.SenderKeyName(groupId, handle);
    try {
        return name.toString();
    }
    finally {
        name.free();
    }
};
/** The id a sender's record for `groupId` is stored under. */
const senderKeyId = (groupId, sender) => {
    const handle = new baileys_core_1.ProtocolAddress(sender.name, sender.deviceId);
    try {
        return nameOf(groupId, handle);
    }
    finally {
        handle.free();
    }
};
exports.senderKeyId = senderKeyId;
// Only these failures identify the stored record. A failure to encrypt or to process a message
// says nothing about whether the key can still open other messages.
const unreadable = (error, row) => {
    const message = error instanceof Error ? error.message : String(error);
    if (message === 'invalid state in load_sender_key' || message === 'invalid state in migrate_sender_key')
        return true;
    // Core 0.6.1 forwards the JSON parser's error for a truncated legacy array.
    if (message.startsWith('JsValue(SyntaxError:') && row instanceof Uint8Array) {
        const json = Buffer.from(row).toString().trimStart();
        if (json.startsWith('[')) {
            try {
                JSON.parse(json);
            }
            catch {
                return true;
            }
        }
    }
    return false;
};
/**
 * Locks the sender's record, lets the core read it through an in-memory
 * overlay, and commits what the core wrote once the operation succeeds.
 */
const runGroup = (store, groupId, sender, options, work) => (0, lock_js_1.withCoreAddress)(sender, async (handle) => {
    const id = nameOf(groupId, handle);
    // `withLock` uses the store's transaction if it has one right now
    const locked = Boolean(store.transaction);
    return (0, lock_js_1.withLock)(store, [{ type: 'sender-key', id }], async () => {
        // Distribution and encryption use the same row while the store holds its lock.
        // Without a transaction another process can update it between those calls.
        let loaded = false;
        let stored;
        let pending;
        let ignoreStored = false;
        let replaced = false;
        const storage = {
            legacySenderKeyWrites: (options.senderKeyFormat ?? 'legacy') === 'legacy',
            loadSenderKey: async (key) => {
                if (key !== id)
                    return store.loadSenderKey(key);
                if (pending)
                    return pending;
                if (ignoreStored)
                    return undefined;
                if (!locked || !loaded) {
                    stored = await store.loadSenderKey(id);
                    loaded = true;
                }
                return stored;
            },
            storeSenderKey: (_, record) => {
                pending = new Uint8Array(record);
            }
        };
        const build = async (own, work) => {
            let result;
            try {
                result = await work();
            }
            catch (error) {
                if (!stored || pending || !unreadable(error, stored))
                    throw error;
                ignoreStored = true;
                result = await work();
            }
            // create() only writes when it made a key. This also covers rows the core treats as missing.
            if (own && stored !== undefined && stored !== null && pending)
                replaced = true;
            return result;
        };
        let result;
        try {
            result = await work({
                storage,
                handle,
                build,
                name: () => new baileys_core_1.SenderKeyName(groupId, handle)
            });
        }
        catch (error) {
            throw (0, errors_js_1.fromCoreError)(error, 'SENDER_KEY_ERROR');
        }
        if (replaced)
            await options.onSenderKeyReplaced?.();
        if (pending)
            await store.commit({ senderKeys: { [id]: pending } });
        return result;
    });
});
const distribute = ({ storage, name, build }) => using(new baileys_core_1.GroupSessionBuilder(storage), builder => using(name(), async (senderKeyName) => using(await build(true, () => builder.create(senderKeyName)), message => (0, bytes_js_1.view)(message.serialize()))));
/**
 * Our distribution message for `groupId`, creating our sender key on first
 * use. Send it to every member over their 1:1 sessions.
 */
const createSenderKeyDistribution = (store, groupId, sender, options = {}) => runGroup(store, groupId, sender, options, distribute);
exports.createSenderKeyDistribution = createSenderKeyDistribution;
/** Stores a member's sender key from the distribution message they sent us. */
const processSenderKeyDistribution = (store, groupId, sender, distribution, options = {}) => runGroup(store, groupId, sender, options, ({ storage, name, build }) => using(baileys_core_1.SenderKeyDistributionMessage.deserialize(distribution), message => using(new baileys_core_1.GroupSessionBuilder(storage), builder => using(name(), senderKeyName => build(false, () => builder.process(senderKeyName, message))))));
exports.processSenderKeyDistribution = processSenderKeyDistribution;
/**
 * Encrypts with our sender key for `groupId`, creating it on first use. The
 * distribution message is returned too, for members that do not have it yet.
 */
const groupEncrypt = (store, groupId, sender, plaintext, options = {}) => runGroup(store, groupId, sender, options, async (context) => {
    const senderKeyDistributionMessage = await distribute(context);
    const ciphertext = await using(new baileys_core_1.GroupCipher(context.storage, groupId, context.handle), cipher => cipher.encrypt(plaintext));
    return { ciphertext: (0, bytes_js_1.view)(ciphertext), senderKeyDistributionMessage };
});
exports.groupEncrypt = groupEncrypt;
/** Decrypts a member's group message. Throws `NO_SESSION` without their sender key. */
const groupDecrypt = (store, groupId, sender, ciphertext, options = {}) => runGroup(store, groupId, sender, options, async ({ storage, handle }) => (0, bytes_js_1.view)(await using(new baileys_core_1.GroupCipher(storage, groupId, handle), cipher => cipher.decrypt(ciphertext))));
exports.groupDecrypt = groupDecrypt;
