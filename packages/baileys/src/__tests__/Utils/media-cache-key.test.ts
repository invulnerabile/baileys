import { jest } from '@jest/globals'
import { promises as fs } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { generateWAMessageContent, prepareWAMessageMedia } from '../../Utils/messages'

const makeCache = () => {
	const map = new Map<string, unknown>()
	return {
		get: (k: string) => map.get(k) as any,
		set: (k: string, v: unknown) => {
			map.set(k, v)
		},
		del: (k: string) => map.delete(k),
		flushAll: () => map.clear()
	}
}

const upload = jest.fn(async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/v/t62.7118-24/x' }))
// a tiny valid PNG
const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
	'base64'
)

describe('media upload cache', () => {
	beforeEach(() => upload.mockClear())

	it('uploads the same buffer once', async () => {
		const mediaCache = makeCache()
		const opts = { upload, mediaCache } as any
		await prepareWAMessageMedia({ document: PNG, mimetype: 'image/png' }, opts)
		await prepareWAMessageMedia({ document: Buffer.from(PNG), mimetype: 'image/png' }, opts)
		expect(upload).toHaveBeenCalledTimes(1)
		await prepareWAMessageMedia({ document: Buffer.concat([PNG, Buffer.from([0])]), mimetype: 'image/png' }, opts)
		expect(upload).toHaveBeenCalledTimes(2)
	})

	it('uploads a local file again after it changes', async () => {
		const mediaCache = makeCache()
		const opts = { upload, mediaCache } as any
		const path = join(tmpdir(), `media-cache-${process.pid}.bin`)
		await fs.writeFile(path, PNG)
		await prepareWAMessageMedia({ document: { url: path }, mimetype: 'image/png' }, opts)
		await prepareWAMessageMedia({ document: { url: path }, mimetype: 'image/png' }, opts)
		expect(upload).toHaveBeenCalledTimes(1)
		await new Promise(r => setTimeout(r, 20))
		await fs.writeFile(path, Buffer.concat([PNG, PNG]))
		await prepareWAMessageMedia({ document: { url: path }, mimetype: 'image/png' }, opts)
		expect(upload).toHaveBeenCalledTimes(2)
		await fs.unlink(path)
	})

	it('keeps nothing of the message that uploaded the file', async () => {
		const opts = { upload, mediaCache: makeCache() } as any
		await generateWAMessageContent(
			{ image: PNG, caption: 'first', viewOnce: true, contextInfo: { isForwarded: true, forwardingScore: 7 } },
			opts
		)
		const { imageMessage } = await generateWAMessageContent({ image: PNG }, opts)
		expect(upload).toHaveBeenCalledTimes(1)
		expect(imageMessage!.url).toBeTruthy()
		expect(imageMessage!.caption || undefined).toBeUndefined()
		expect(imageMessage!.viewOnce || undefined).toBeUndefined()
		expect(imageMessage!.contextInfo ?? undefined).toBeUndefined()

		const video = { video: PNG, seconds: 1, width: 2, height: 2, jpegThumbnail: '' }
		await generateWAMessageContent({ ...video, gifPlayback: true }, opts)
		expect((await generateWAMessageContent(video, opts)).videoMessage!.gifPlayback || undefined).toBeUndefined()
	})

	it('does not send audio as the voice note it was sent as before', async () => {
		const opts = { upload, mediaCache: makeCache() } as any
		const audio = { audio: PNG, mimetype: 'audio/ogg; codecs=opus', seconds: 1 }
		await generateWAMessageContent({ ...audio, ptt: true, waveform: new Uint8Array([1]) } as any, opts)
		const plain = (await generateWAMessageContent(audio, opts)).audioMessage!
		expect(plain.ptt || undefined).toBeUndefined()
		expect(plain.waveform?.length ?? 0).toBe(0)
	})

	it('keeps the thumbnail of a caller to its own sends', async () => {
		const opts = { upload, mediaCache: makeCache() } as any
		const thumbnail = Buffer.from('mine').toString('base64')
		await generateWAMessageContent({ image: PNG, jpegThumbnail: thumbnail }, opts)
		const own = (await generateWAMessageContent({ image: PNG, jpegThumbnail: thumbnail }, opts)).imageMessage!
		expect(Buffer.from(own.jpegThumbnail!).toString()).toBe('mine')
		const other = (await generateWAMessageContent({ image: PNG }, opts)).imageMessage!
		expect(Buffer.from(other.jpegThumbnail ?? []).toString()).not.toBe('mine')
	})

	it('sends a round video from the cache', async () => {
		const opts = { upload, mediaCache: makeCache() } as any
		const video = { video: PNG, ptv: true, seconds: 1, width: 2, height: 2, jpegThumbnail: '' } as const
		for (let i = 0; i < 2; i++) {
			const direct = await prepareWAMessageMedia(video, opts)
			expect(direct.ptvMessage?.url).toBeTruthy()
			expect(direct.videoMessage ?? undefined).toBeUndefined()
		}

		expect(upload).toHaveBeenCalledTimes(1)
	})
})

describe('mentions and context of a message', () => {
	const jid = '200000000002@s.whatsapp.net'

	it('puts the mentions of a poll on the poll', async () => {
		const m = await generateWAMessageContent(
			{
				poll: { name: 'q', values: ['a', 'b'], selectableCount: 1 },
				mentions: [jid],
				contextInfo: { forwardingScore: 2 }
			} as any,
			{ upload } as any
		)
		expect(m.pollCreationMessageV3!.contextInfo).toMatchObject({ mentionedJid: [jid], forwardingScore: 2 })
		expect(m.messageContextInfo!.messageSecret).toHaveLength(32)
	})

	it('keeps the context inside an edit and a view once message, without forwarding the edit', async () => {
		const edited = await generateWAMessageContent(
			{
				text: 'x',
				edit: { id: '1', remoteJid: jid },
				contextInfo: { isForwarded: true, externalAdReply: { title: 't' } }
			} as any,
			{ upload } as any
		)
		const { contextInfo } = edited.protocolMessage!.editedMessage!.extendedTextMessage!
		expect(contextInfo!.externalAdReply!.title).toBe('t')
		expect(contextInfo!.isForwarded ?? undefined).toBeUndefined()
		const once = await generateWAMessageContent(
			{ text: 'x', buttons: [{ text: 'a', id: '1' }], viewOnce: true, contextInfo: { forwardingScore: 3 } } as any,
			{ upload } as any
		)
		expect(once.viewOnceMessage!.message!.interactiveMessage!.contextInfo!.forwardingScore).toBe(3)
	})
})
