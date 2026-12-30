import { Boom } from '@hapi/boom'
import type { proto } from 'protococktail'
import { isJidGroup, isLidUser, isPnUser } from '../WABinary'
import { normalizeMessageContent } from './messages'

/** How long an instant can be opened, in milliseconds (WAWebInstantsExpiry) */
export const INSTANT_LIFETIME_MS = 24 * 60 * 60 * 1000

const invalid = (message: string) => new Boom(message, { statusCode: 400 })

/**
 * Turns an uploaded image or video into an instant. The rules are the ones WhatsApp Web checks on arrival
 * (WAWebGenerateImageMessageProto, WAWebHandleMsgValidate): it drops an instant that breaks one.
 *
 * @param message - the content with the uploaded media
 * @param jid - where it goes
 * @returns the content of the instant
 * @throws `Boom` 400 if WhatsApp would drop it
 */
export const toInstantMessage = (message: proto.IMessage, jid?: string): proto.IMessage => {
	if (jid && !(isJidGroup(jid) || isPnUser(jid) || isLidUser(jid))) {
		throw invalid('Instants can only be sent to people and groups')
	}

	const { imageMessage, videoMessage, ...rest } = message
	if (imageMessage) {
		return { ...rest, instantImageMessage: imageMessage }
	}

	if (videoMessage) {
		if (videoMessage.gifPlayback) throw invalid('An instant cannot play as a GIF')
		if (videoMessage.mimetype && !videoMessage.mimetype.startsWith('video/mp4')) {
			throw invalid('The video of an instant must be MP4')
		}

		return { ...rest, instantVideoMessage: videoMessage }
	}

	throw invalid('Only an image or a video can be an instant')
}

/** An instant someone sent, from `getInstant()`. */
export type Instant = {
	/** Whether it is an image or a video. */
	type: 'image' | 'video'
	/** The image or video. Download it with `downloadMediaMessage`. */
	media: proto.Message.IImageMessage | proto.Message.IVideoMessage
	/** When it stops being visible, in Unix milliseconds. `undefined` without the time of the message. */
	expiresAt?: number
}

/**
 * Reads an instant.
 *
 * @param message - the message content
 * @param sentAt - when it was sent, in Unix seconds
 * @returns the instant, or `undefined` if the message is not one
 */
export const getInstant = (message: proto.IMessage | null | undefined, sentAt?: number): Instant | undefined => {
	const content = normalizeMessageContent(message)
	const media = content?.instantImageMessage ?? content?.instantVideoMessage
	if (!media) return undefined
	const expiration = media.contextInfo?.expiration
	const lifetime = expiration ? Math.min(expiration * 1000, INSTANT_LIFETIME_MS) : INSTANT_LIFETIME_MS
	return {
		type: content?.instantImageMessage ? 'image' : 'video',
		media,
		...(sentAt ? { expiresAt: sentAt * 1000 + lifetime } : {})
	}
}
