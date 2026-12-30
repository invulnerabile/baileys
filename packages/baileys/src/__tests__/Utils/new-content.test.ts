import { jest } from '@jest/globals'
import { proto } from 'protococktail'
import type { AnyMessageContent, MessageContentGenerationOptions } from '../../Types'
import { getInstant, INSTANT_LIFETIME_MS } from '../../Utils/instants'
import { generateWAMessageContent } from '../../Utils/messages'
import { joinReactionText, splitReactions } from '../../Utils/reactions'

const PERSON = '100000000001@s.whatsapp.net'
const GROUP = '120363000000000000@g.us'
const upload = jest.fn(async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/x' }))

const build = async (content: AnyMessageContent, jid = PERSON) => {
	const message = await generateWAMessageContent(content, {
		jid,
		upload
	} as unknown as MessageContentGenerationOptions)
	return proto.Message.decode(proto.Message.encode(message).finish())
}

describe('several reactions to one message', () => {
	const key = { remoteJid: PERSON, id: 'PARENT', fromMe: false }

	it('sends all the emojis in one reaction', async () => {
		const { reactionMessage } = await build({ react: { key, text: ['👍', '❤️', '😂'] } })
		expect(reactionMessage?.text).toBe('👍❤️😂')
		expect(reactionMessage?.key?.id).toBe('PARENT')
	})

	it.each([[[]], [''], [undefined]])('removes the reaction with %j', async text => {
		expect((await build({ react: { key, text } })).reactionMessage?.text).toBe('')
	})

	it('sends an emoji once', () => {
		expect(joinReactionText(['👍', ' 👍 ', '', '🔥'])).toBe('👍🔥')
	})

	it('leaves a single text as it is', () => {
		expect(joinReactionText('👍❤️')).toBe('👍❤️')
	})

	it('refuses more than WhatsApp shows', () => {
		const many = Array.from({ length: 16 }, (_, i) => String.fromCodePoint(0x1f600 + i))
		expect(() => joinReactionText(many)).toThrow('over 30 characters')
	})

	it('keeps the stickers apart from the emojis', () => {
		const sticker = Buffer.from('webp')
		expect(splitReactions(['👍', { sticker }, '🔥', { sticker, isAnimated: true }])).toEqual({
			text: '👍🔥',
			stickers: [{ sticker }, { sticker, isAnimated: true }]
		})
	})

	it.each([[[]], [[{}]], [[null]]])('refuses %j', reactions => {
		expect(() => splitReactions(reactions as never)).toThrow()
	})

	it('marks a message that takes several reactions, and keeps its context', async () => {
		const { extendedTextMessage } = await build({ text: 'hi', multiReact: true, contextInfo: { isForwarded: true } })
		expect(extendedTextMessage?.contextInfo?.featureEligibilities?.canReceiveMultiReact).toBe(true)
		expect(extendedTextMessage?.contextInfo?.isForwarded).toBe(true)
	})
})

describe('instants', () => {
	const image = Buffer.from('jpeg')
	const media = { jpegThumbnail: '', width: 1, height: 1 }

	it('sends an image with its caption', async () => {
		const message = await build({ image, ...media, caption: 'now', instant: true }, GROUP)
		expect(message.imageMessage).toBeFalsy()
		expect(message.instantImageMessage).toMatchObject({ caption: 'now', directPath: '/x' })
	})

	it('sends a video', async () => {
		const message = await build({ video: image, ...media, seconds: 1, instant: true })
		expect(message.videoMessage).toBeFalsy()
		expect(message.instantVideoMessage?.mimetype).toBe('video/mp4')
	})

	it.each<[string, object]>([
		['viewOnce', { viewOnce: true }],
		['an edit', { edit: { id: 'X' } }]
	])('refuses %s', async (_, extra) => {
		await expect(build({ image, ...media, instant: true, ...extra })).rejects.toThrow('instant')
	})

	it('refuses a GIF, another kind of video and a status', async () => {
		const video = { video: image, ...media, seconds: 1, instant: true }
		await expect(build({ ...video, gifPlayback: true })).rejects.toThrow('GIF')
		await expect(build({ ...video, mimetype: 'video/webm' })).rejects.toThrow('MP4')
		await expect(build({ image, ...media, instant: true }, 'status@broadcast')).rejects.toThrow('people and groups')
	})

	it('reads when it expires', () => {
		const instantImageMessage = { directPath: '/x' }
		expect(getInstant({ instantImageMessage }, 100)).toMatchObject({
			type: 'image',
			expiresAt: 100_000 + INSTANT_LIFETIME_MS
		})
		expect(getInstant({ instantVideoMessage: { contextInfo: { expiration: 60 } } }, 100)).toMatchObject({
			type: 'video',
			expiresAt: 160_000
		})
		expect(getInstant({ conversation: 'hi' })).toBeUndefined()
	})
})

describe('an invitation to an event', () => {
	const startDate = new Date(1_800_000_000_000)

	it('has what WhatsApp needs to show it', async () => {
		const { eventInviteMessage } = await build({
			eventInvite: { id: '123', title: ' Party ', startDate, locationName: 'Park', jpegThumbnail: 'AAAA' }
		})
		expect(eventInviteMessage).toMatchObject({
			eventId: '123',
			eventTitle: 'Party',
			locationName: 'Park',
			isCanceled: false,
			status: proto.Message.EventInviteMessage.EventStatus.ACTIVE
		})
		expect(Number(eventInviteMessage?.startTime)).toBe(1_800_000_000)
		expect(eventInviteMessage?.jpegThumbnail).toHaveLength(3)
	})

	it.each<[string, object]>([
		['no title', { title: ' ' }],
		['no id', { id: '' }],
		['an end before the start', { endDate: new Date(1) }],
		['a bad date', { startDate: new Date('x') }]
	])('refuses %s', async (_, extra) => {
		await expect(build({ eventInvite: { id: '1', title: 'A', startDate, ...extra } })).rejects.toThrow('eventInvite')
	})
})

it.each<[string, AnyMessageContent]>([
	['pollEdit', { pollEdit: { key: { id: 'P' } } }],
	['livePhoto', { livePhoto: { image: Buffer.from('a'), video: Buffer.from('b') } }]
])('%s needs the socket', async (_, content) => {
	await expect(build(content)).rejects.toThrow('sendMessage')
})
