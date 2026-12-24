import { generateWAMessageContent } from '../../Utils/messages'

const build = (content: Parameters<typeof generateWAMessageContent>[0]) =>
	generateWAMessageContent(content, { upload: async () => ({}) as never })

describe('group mentions', () => {
	it('completes @<group id> in the text and puts the groups in contextInfo', async () => {
		const msg = await build({
			text: 'entra in @120363000000000001',
			groupMentions: [{ groupJid: '120363000000000001@g.us', groupSubject: 'Gruppo' }]
		})
		const ext = msg.extendedTextMessage!
		expect(ext.text).toBe('entra in @120363000000000001@g.us')
		expect(ext.contextInfo?.groupMentions).toEqual([{ groupJid: '120363000000000001@g.us', groupSubject: 'Gruppo' }])
		expect(ext.contextInfo?.mentionedJid ?? []).toEqual([])
	})

	it('keeps user mentions apart', async () => {
		const msg = await build({
			text: '@39333 @120363000000000001',
			mentions: ['39333@s.whatsapp.net'],
			groupMentions: [{ groupJid: '120363000000000001@g.us' }]
		})
		const ctx = msg.extendedTextMessage!.contextInfo!
		expect(ctx.mentionedJid).toEqual(['39333@s.whatsapp.net'])
		expect(ctx.groupMentions).toEqual([{ groupJid: '120363000000000001@g.us', groupSubject: '' }])
	})

	it.each(['@120363000000000001@g.us', '120363000000000001', '@g.us'])('refuses groupJid %s', async groupJid => {
		await expect(build({ text: 'x', groupMentions: [{ groupJid }] })).rejects.toMatchObject({
			output: { statusCode: 400 }
		})
	})

	it('leaves alone ids that are not mentioned groups and tokens already complete', async () => {
		const msg = await build({
			text: '@120363000000000001@g.us @1203630000000000012 @120363000000000002 @120363000000000001',
			groupMentions: [{ groupJid: '120363000000000001@g.us' }]
		})
		expect(msg.extendedTextMessage!.text).toBe(
			'@120363000000000001@g.us @1203630000000000012 @120363000000000002 @120363000000000001@g.us'
		)
	})
})
