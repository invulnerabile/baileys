import type { proto } from 'protococktail'
import type { StickerReactionContent, WAMessageKey } from './Message'

/** A reaction to a message. */
export type ReactionContent = Omit<proto.Message.IReactionMessage, 'text'> & {
	/**
	 * The emoji. Several, as `['👍', '❤️']` or in one string, are sent as one reaction. WhatsApp keeps one reaction per
	 * person, so a new one replaces them all. An empty text or list removes yours.
	 */
	text?: string | string[] | null
}

/** One of the reactions of `sendReactions()`: an emoji, or a sticker. */
export type MultiReaction = string | Omit<StickerReactionContent, 'key'>

/** What `sendReactions()` sent. */
export type SentReactions = {
	/** The key of the message with the emojis. `undefined` when there were none. */
	emoji?: WAMessageKey
	/** The key of each sticker, in order. Delete one to remove it. */
	stickers: WAMessageKey[]
}
