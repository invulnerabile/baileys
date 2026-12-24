import { jest } from '@jest/globals'
import { generateWAMessageContent } from '../../Utils/messages'
import { expandShorthandContent } from '../../Utils/shorthand'

const upload = jest.fn(async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/v/t62/x' }))

describe('shorthand interactive content', () => {
	it('gives a card without title or media an empty header', () => {
		const { interactive } = expandShorthandContent({ text: 'x', cards: [{ text: 'solo testo' }] } as any) as any
		expect(interactive.carousel.cards[0]).toMatchObject({ header: {}, body: 'solo testo' })
	})

	it('turns nativeFlow quick replies into an interactive message', async () => {
		const content = await generateWAMessageContent(
			{
				text: 'ciao',
				footer: 'f',
				nativeFlow: [{ text: 'Pulisci', id: '.ds' }],
				mentions: ['1@s.whatsapp.net']
			} as any,
			{ upload } as any
		)
		const interactive = content.interactiveMessage!
		expect(interactive.body?.text).toBe('ciao')
		expect(interactive.footer?.text).toBe('f')
		expect(interactive.nativeFlowMessage?.buttons?.[0]).toEqual({
			name: 'quick_reply',
			buttonParamsJson: JSON.stringify({ display_text: 'Pulisci', id: '.ds' })
		})
		expect(interactive.contextInfo?.mentionedJid).toEqual(['1@s.whatsapp.net'])
		expect(content.extendedTextMessage ?? undefined).toBeUndefined()
	})

	it('maps copy, url, call and sections', () => {
		const out = expandShorthandContent({
			text: 't',
			nativeFlow: [
				{ text: 'c', copy: 'X' },
				{ text: 'u', url: 'https://a.b' },
				{ text: 'p', call: '39000' },
				{ text: 's', sections: [{ title: 'S', highlight_label: 'H', rows: [{ id: 'r', title: 'R' }] }] }
			]
		} as any) as any
		expect(out.interactive.nativeFlow.buttons).toEqual([
			{ type: 'cta_copy', text: 'c', code: 'X' },
			{ type: 'cta_url', text: 'u', url: 'https://a.b' },
			{ type: 'cta_call', text: 'p', phoneNumber: '39000' },
			{
				type: 'single_select',
				title: 's',
				sections: [
					{
						title: 'S',
						highlightLabel: 'H',
						rows: [{ id: 'r', title: 'R', description: undefined, header: undefined }]
					}
				]
			}
		])
	})

	it('keeps an image as the header and option text as a sheet', () => {
		const out = expandShorthandContent({
			image: { url: './a.jpg' },
			caption: 'cap',
			optionText: 'Apri',
			nativeFlow: [{ text: 'a', id: 'a' }]
		} as any) as any
		expect(out.interactive.header).toEqual({ image: { url: './a.jpg' } })
		expect(out.interactive.body).toBe('cap')
		expect(out.interactive.nativeFlow.bottomSheet).toEqual({ buttonText: 'Apri', title: 'Apri', inlineButtons: 0 })
	})

	it('leaves proto-shaped buttons and plain content alone', () => {
		const proto = { text: 'x', buttons: [{ buttonId: 'a', buttonText: { displayText: 'A' } }] } as any
		expect(expandShorthandContent(proto)).toBe(proto)
		const plain = { text: 'x' }
		expect(expandShorthandContent(plain)).toBe(plain)
	})
})
