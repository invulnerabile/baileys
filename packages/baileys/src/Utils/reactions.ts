import { Boom } from '@hapi/boom'
import type { MultiReaction, StickerReactionContent } from '../Types'

/** WhatsApp Web drops a reaction with a longer text (WAWebReactionsParsing) */
export const MAX_REACTION_TEXT_LENGTH = 30

/**
 * The text of a reaction with one or more emojis. WhatsApp keeps one reaction per person, so several emojis travel
 * in one text. Repeated ones are sent once.
 *
 * @param text - the emojis
 * @returns the text to send; empty to remove the reaction
 * @throws `Boom` 400 if the text is longer than WhatsApp shows
 */
export const joinReactionText = (text: string | readonly string[] | null | undefined): string => {
	if (!Array.isArray(text)) return (text as string | null | undefined) ?? ''
	if (!text.every(emoji => typeof emoji === 'string')) {
		throw new Boom('A reaction needs its emojis as strings', { statusCode: 400 })
	}

	const joined = [...new Set(text.map(emoji => emoji.trim()).filter(Boolean))].join('')
	if (joined.length > MAX_REACTION_TEXT_LENGTH) {
		throw new Boom(
			`WhatsApp drops a reaction over ${MAX_REACTION_TEXT_LENGTH} characters; this one has ${joined.length}`,
			{
				statusCode: 400
			}
		)
	}

	return joined
}

/** Splits the reactions of `sendReactions()`: the emojis go in one message, and each sticker in its own */
export const splitReactions = (reactions: readonly MultiReaction[]) => {
	if (!Array.isArray(reactions) || !reactions.length) {
		throw new Boom('sendReactions needs at least one emoji or sticker', { statusCode: 400 })
	}

	const emojis: string[] = []
	const stickers: Omit<StickerReactionContent, 'key'>[] = []
	for (const reaction of reactions as readonly MultiReaction[]) {
		if (typeof reaction === 'string') {
			emojis.push(reaction)
		} else if (reaction?.sticker) {
			stickers.push(reaction)
		} else {
			throw new Boom('Each reaction must be an emoji or { sticker }', { statusCode: 400 })
		}
	}

	return { text: joinReactionText(emojis), stickers }
}
