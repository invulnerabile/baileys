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

	it('turns sheet into the whole bottom sheet', () => {
		const expand = (sheet: unknown) =>
			(
				expandShorthandContent({
					text: 't',
					nativeFlow: [{ text: 'a' }, { text: 'b' }, { text: 'c' }],
					sheet
				} as any) as any
			).interactive.nativeFlow.bottomSheet
		expect(expand({ text: 'Open', title: 'Commands', outside: 1, dividers: [2] })).toEqual({
			buttonText: 'Open',
			title: 'Commands',
			outside: 1,
			dividers: [2]
		})
		expect(expand({ text: 'Open' })).toEqual({ buttonText: 'Open', title: 'Open' })
	})

	it('builds a menu of lists from rows, a sheet name and a divider', async () => {
		const content = await generateWAMessageContent(
			{
				text: 'Hi',
				sheet: 'Open menu',
				buttons: [
					{ text: 'Info', rows: ['.ping', { id: '.owner', title: 'Owner', description: 'Who made it' }] },
					'---',
					{ text: 'Admin', sections: [{ title: 'Members', rows: ['.kick'] }] }
				],
				viewOnce: true
			} as any,
			{ upload } as any
		)
		const flow = content.interactiveMessage!.nativeFlowMessage!
		expect(flow.buttons!.map(({ name, buttonParamsJson }) => [name, JSON.parse(buttonParamsJson!)])).toEqual([
			[
				'single_select',
				{
					title: 'Info',
					sections: [
						{
							rows: [
								{ header: '', title: '.ping', description: '', id: '.ping' },
								{ header: '', title: 'Owner', description: 'Who made it', id: '.owner' }
							]
						}
					]
				}
			],
			[
				'single_select',
				{
					title: 'Admin',
					sections: [{ title: 'Members', rows: [{ header: '', title: '.kick', description: '', id: '.kick' }] }]
				}
			]
		])
		expect(JSON.parse(flow.messageParamsJson!).bottom_sheet).toEqual({
			in_thread_buttons_limit: 1,
			divider_indices: [1],
			list_title: 'Open menu',
			button_title: 'Open menu'
		})
	})

	it.each([
		['a wrong key in sheet', { nativeFlow: [{ text: 'a' }], sheet: { text: 'x', divider: [1] } }, /"divider"/],
		['a sheet without text', { nativeFlow: [{ text: 'a' }], sheet: { title: 'x' } }, /sheet.*text/],
		['sheet next to optionText', { nativeFlow: [{ text: 'a' }], sheet: { text: 'x' }, optionText: 'y' }, /not both/],
		['a sheet without buttons', { sheet: { text: 'x' } }, /buttons/],
		['a row without id', { nativeFlow: [{ text: 'a', sections: [{ rows: [{ title: 'R' }] }] }] }, /row .*id/],
		['a button without text', { nativeFlow: [{ id: 'a' }] }, /quick_reply .*text/],
		['rows next to sections', { nativeFlow: [{ text: 'a', rows: ['x'], sections: [] }] }, /not both/],
		['a list without rows', { nativeFlow: [{ text: 'a', rows: [] }] }, /at least one row/],
		['a string that is not a divider', { nativeFlow: [{ text: 'a' }, 'b'] }, /"b" is not a button/],
		['a divider without a sheet', { nativeFlow: [{ text: 'a' }, '---', { text: 'b' }] }, /needs a sheet/],
		['a divider in a card', { cards: [{ text: 'c', buttons: ['---'] }] }, /is not a button/]
	])('refuses %s', async (_, content, message) => {
		await expect(generateWAMessageContent({ text: 't', ...content } as any, { upload } as any)).rejects.toThrow(message)
	})

	it('keeps a location as the header', async () => {
		const content = await generateWAMessageContent(
			{
				location: { degreesLatitude: 41.9, degreesLongitude: 12.5 },
				text: 'Here',
				nativeFlow: [{ text: 'Ok', id: 'ok' }]
			} as any,
			{ upload } as any
		)
		expect(content.interactiveMessage?.header).toMatchObject({
			hasMediaAttachment: true,
			locationMessage: { degreesLatitude: 41.9, degreesLongitude: 12.5 }
		})
	})

	it('passes the title of the replies that become a list', () => {
		const out = expandShorthandContent({ text: 't', nativeFlow: [{ text: 'a' }], repliesTitle: 'More' } as any) as any
		expect(out.interactive.nativeFlow.repliesTitle).toBe('More')
		expect(out.repliesTitle).toBeUndefined()
	})

	it('leaves proto-shaped buttons and plain content alone', () => {
		const proto = { text: 'x', buttons: [{ buttonId: 'a', buttonText: { displayText: 'A' } }] } as any
		expect(expandShorthandContent(proto)).toBe(proto)
		const plain = { text: 'x' }
		expect(expandShorthandContent(plain)).toBe(plain)
	})
})
