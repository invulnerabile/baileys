import { proto } from 'protococktail'
import type { BaileysEventEmitter, BaileysEventMap, WAMessage, WAMessageContent, WAMessageKey } from '../Types'
import { WAMessageStubType } from '../Types'
import { BufferJSON, toNumber } from '../Utils/generics'
import { isByAnotherAuthor } from '../Utils/message-author'
import { normalizeMessageContent, updateMessageWithReaction } from '../Utils/messages'
import { jidNormalizedUser } from '../WABinary'

/** An earlier version of a message. */
export type MessageRevision = {
	/** What the message said before. */
	message: WAMessageContent
	/** When it was replaced, in Unix milliseconds. */
	replacedAt: number
}

/** A message in a message store. */
export type StoredMessage = {
	/** The message, with its latest content. It stays here after it is deleted for everyone. */
	message: WAMessage
	/** The versions before each edit, oldest first. */
	revisions: MessageRevision[]
	/** Set when it was deleted for everyone. */
	deleted?: {
		/** Who deleted it, if WhatsApp said it. */
		by?: string
		/** Whether you did. */
		byMe: boolean
		/** When, in Unix milliseconds. */
		at: number
	}
}

/** Options of `makeMessageStore`. */
export type MessageStoreOptions = {
	/** How many messages to keep in all. The oldest are dropped first. Defaults to 10,000. */
	maxMessages?: number
	/** How long to keep a message, in milliseconds. Defaults to no limit. */
	maxAgeMs?: number
	/** Whether to keep statuses too. Defaults to `false`. */
	statuses?: boolean
	/** Leave out the chats you don't need. */
	filter?: (message: WAMessage) => boolean
	/** Called with a message that was deleted for everyone. Its content is still there. */
	onDeleted?: (stored: StoredMessage) => void
	/** Called with a message that was edited. The version before is the last of `revisions`. */
	onEdited?: (stored: StoredMessage) => void
}

/** What `makeMessageStore` returns. */
export type MessageStore = {
	/**
	 * Follows the events of a socket.
	 *
	 * @returns a function that stops following them
	 */
	bind: (ev: BaileysEventEmitter) => () => void
	/** Pass it to `makeWASocket` as `getMessage`: retries, poll votes and edits then find their message. */
	getMessage: (key: WAMessageKey) => Promise<WAMessageContent | undefined>
	/** Finds a message by its key. */
	get: (key: WAMessageKey) => StoredMessage | undefined
	/** The last messages of a chat, oldest first. Defaults to the last 50. */
	list: (jid: string, options?: { limit?: number; before?: WAMessageKey }) => StoredMessage[]
	/** The messages of a chat that were deleted for everyone, oldest first. */
	deleted: (jid: string) => StoredMessage[]
	/** Adds a message, or replaces the one with the same key. */
	add: (message: WAMessage) => void
	/** Forgets a message, or all the messages of a chat. */
	forget: (target: WAMessageKey | string) => void
	/** How many messages it has. */
	readonly size: number
	/** Everything in it as text, to save in a file. */
	export: () => string
	/** Adds what `export()` gave. */
	import: (text: string) => void
}

const STATUS_JID = 'status@broadcast'

/**
 * Remembers messages, also after they are edited or deleted for everyone. Lives in memory, with a limit.
 *
 * Tell people when your app keeps what they delete, where the law asks for it.
 *
 * @param options - how much to keep, and what to call on a change
 * @returns the store
 *
 * @example
 * ```ts
 * const store = makeMessageStore({ onDeleted: ({ message }) => console.log('deleted:', message.message) })
 * const sock = makeWASocket({ auth: state, getMessage: store.getMessage })
 * store.bind(sock.ev)
 * ```
 */
export const makeMessageStore = (options: MessageStoreOptions = {}): MessageStore => {
	const { maxMessages = 10_000, maxAgeMs, statuses = false, filter, onDeleted, onEdited } = options
	// in the order they were added, which a Map keeps
	const chats = new Map<string, Map<string, StoredMessage>>()
	const order = new Map<string, { chat: string; id: string }>()
	/** a chat has a phone number and a LID; both lead to the one seen first */
	const aliases = new Map<string, string>()

	const refOf = (chat: string, id: string) => `${chat}|${id}`
	const chatOf = (key: Pick<WAMessageKey, 'remoteJid' | 'remoteJidAlt'>) => {
		const forms = [key.remoteJid, key.remoteJidAlt].filter(Boolean).map(jid => jidNormalizedUser(jid!))
		const known = forms.find(jid => aliases.has(jid) || chats.has(jid))
		const chat = known ? (aliases.get(known) ?? known) : (forms[0] ?? '')
		for (const jid of forms) if (jid !== chat) aliases.set(jid, chat)
		return chat
	}

	const drop = (chat: string, id: string) => {
		order.delete(refOf(chat, id))
		const messages = chats.get(chat)
		if (messages?.delete(id) && !messages.size) {
			chats.delete(chat)
			for (const [jid, target] of aliases) if (target === chat) aliases.delete(jid)
		}
	}

	const sentAt = ({ messageTimestamp }: WAMessage) => (messageTimestamp ? toNumber(messageTimestamp) * 1000 : undefined)

	const trim = () => {
		const oldest = maxAgeMs === undefined ? undefined : Date.now() - maxAgeMs
		for (const { chat, id } of order.values()) {
			const stored = chats.get(chat)?.get(id)
			const at = stored && sentAt(stored.message)
			if (order.size <= maxMessages && (oldest === undefined || at === undefined || at >= oldest)) break
			drop(chat, id)
		}
	}

	const isWanted = (message: WAMessage) => {
		if (!message.key.id || !message.key.remoteJid || !message.message) return false
		if (!statuses && message.key.remoteJid === STATUS_JID) return false
		const content = normalizeMessageContent(message.message)
		// changes of other messages, which arrive as events of their own
		if (!content || content.protocolMessage || content.reactionMessage || content.pollUpdateMessage) return false
		return filter?.(message) ?? true
	}

	const put = (stored: StoredMessage) => {
		const chat = chatOf(stored.message.key)
		const id = stored.message.key.id!
		let messages = chats.get(chat)
		if (!messages) chats.set(chat, (messages = new Map()))
		messages.set(id, stored)
		order.set(refOf(chat, id), { chat, id })
	}

	const find = (key: WAMessageKey) => (key.id ? chats.get(chatOf(key))?.get(key.id) : undefined)

	const add = (message: WAMessage) => {
		if (!isWanted(message)) return
		const existing = find(message.key)
		if (existing) {
			// the same message again, for example after a retry: what is known about it stays
			if (!existing.deleted && !existing.revisions.length) Object.assign(existing.message, message)
			return
		}

		// copied, as the app may change the object it got from the event
		put({ message: { ...message }, revisions: [] })
		trim()
	}

	const editedContent = (content: WAMessageContent | null | undefined) =>
		content?.editedMessage?.message ?? content?.protocolMessage?.editedMessage

	const update = ({ key, update: change }: BaileysEventMap['messages.update'][number]) => {
		const stored = find(key)
		if (!stored) return
		// what the server can't check: it only sees that someone in the chat changes a message
		const isForged = isByAnotherAuthor(stored.message.key, key)
		if (change.message === null && change.messageStubType === WAMessageStubType.REVOKE) {
			if (stored.deleted || (isForged && !change.isAdminRevoke)) return
			const by = change.key?.participant ?? change.key?.remoteJid ?? undefined
			stored.deleted = { ...(by ? { by } : {}), byMe: !!change.key?.fromMe, at: Date.now() }
			onDeleted?.(stored)
			return
		}

		const edited = editedContent(change.message)
		if (edited) {
			if (isForged) return
			if (stored.message.message) {
				stored.revisions.push({ message: stored.message.message, replacedAt: Date.now() })
			}

			// the secret of the message stays valid for votes and reactions after an edit
			const { messageContextInfo } = stored.message.message ?? {}
			stored.message.message = { ...(messageContextInfo ? { messageContextInfo } : {}), ...edited }
			onEdited?.(stored)
			return
		}

		const { message, ...rest } = change
		// the key it was stored with stays: the one of the change can name another form of the chat
		Object.assign(stored.message, rest, { key: stored.message.key }, message ? { message } : {})
	}

	const handlers: { [E in keyof BaileysEventMap]?: (data: BaileysEventMap[E]) => void } = {
		'messages.upsert': ({ messages }) => messages.forEach(add),
		'messaging-history.set': ({ messages }) => {
			for (const message of messages) if (!find(message.key)) add(message)
		},
		'messages.update': updates => updates.forEach(update),
		'messages.reaction': reactions => {
			for (const { key, reaction } of reactions) {
				const stored = find(key)
				if (!stored) continue
				updateMessageWithReaction(stored.message, reaction)
				stored.message.reactions = stored.message.reactions?.filter(({ text }) => !!text)
			}
		},
		'messages.delete': target => {
			// deleted on your own devices: nothing to keep
			if ('all' in target) forget(target.jid)
			else target.keys.forEach(forget)
		}
	}

	const forget = (target: WAMessageKey | string) => {
		if (typeof target !== 'string') {
			if (target.id) drop(chatOf(target), target.id)
			return
		}

		const chat = chatOf({ remoteJid: target })
		for (const id of [...(chats.get(chat)?.keys() ?? [])]) drop(chat, id)
	}

	const messagesOf = (jid: string) => [...(chats.get(chatOf({ remoteJid: jid }))?.values() ?? [])]

	return {
		bind: ev => {
			const entries = Object.entries(handlers) as [keyof BaileysEventMap, (data: unknown) => void][]
			for (const [event, handler] of entries) ev.on(event, handler)
			return () => {
				for (const [event, handler] of entries) ev.off(event, handler)
			}
		},
		getMessage: async key => find(key)?.message.message ?? undefined,
		get: find,
		list: (jid, { limit = 50, before } = {}) => {
			const all = messagesOf(jid)
			const end = before ? all.findIndex(({ message }) => message.key.id === before.id) : all.length
			return end < 0 ? [] : all.slice(Math.max(0, end - limit), end)
		},
		deleted: jid => messagesOf(jid).filter(stored => !!stored.deleted),
		add,
		forget,
		get size() {
			return order.size
		},
		export: () =>
			JSON.stringify(
				[...order.values()].map(({ chat, id }) => {
					const { message, revisions, deleted } = chats.get(chat)!.get(id)!
					// the protobuf codec keeps bytes and 64 bit numbers as they are
					return {
						message: Buffer.from(proto.WebMessageInfo.encode(message).finish()),
						key: message.key,
						revisions: revisions.map(revision => ({
							message: Buffer.from(proto.Message.encode(revision.message).finish()),
							replacedAt: revision.replacedAt
						})),
						deleted
					}
				}),
				BufferJSON.replacer
			),
		import: text => {
			type Saved = Pick<StoredMessage, 'deleted'> & {
				message: Buffer
				key: WAMessageKey
				revisions: { message: Buffer; replacedAt: number }[]
			}
			for (const saved of JSON.parse(text, BufferJSON.reviver) as Saved[]) {
				if (find(saved.key)) continue
				put({
					// the wire format has no place for the other address of the chat
					message: { ...proto.WebMessageInfo.decode(saved.message), key: saved.key } as WAMessage,
					revisions: saved.revisions.map(({ message, replacedAt }) => ({
						message: proto.Message.decode(message),
						replacedAt
					})),
					...(saved.deleted ? { deleted: saved.deleted } : {})
				})
			}

			trim()
		}
	}
}
