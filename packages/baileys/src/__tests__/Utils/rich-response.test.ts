import { gunzipSync } from 'node:zlib'
import { proto } from 'protococktail'
import type { RichResponseOptions, RichResponsePart } from '../../Types'
import { generateWAMessageContent } from '../../Utils/messages'
import { extractIE, highlightCode } from '../../Utils/rich-response'
import { suggestSection } from '../../Utils/rich-response-layouts'

const upload = async () => {
	throw new Error('nothing to upload')
}

/** builds the message and reads it back from the wire */
const roundTrip = async (
	parts: RichResponsePart[],
	options: Omit<RichResponseOptions, 'parts'> = {},
	extra: object = {}
) => {
	const message = await generateWAMessageContent({ richResponse: { parts, ...options }, ...extra }, { upload })
	const decoded = proto.Message.decode(proto.Message.encode(message).finish())
	const rich = decoded.botForwardedMessage!.message!.richResponseMessage!
	const unified = rich.unifiedResponse?.data ? JSON.parse(Buffer.from(rich.unifiedResponse.data).toString()) : undefined
	return { decoded, rich, unified }
}

const colours = (code: string, language: string) =>
	highlightCode(code, language).map(block => [
		proto.AIRichResponseCodeMetadata.AIRichResponseCodeHighlightType[block.highlightType!].split('_').pop(),
		block.codeContent
	])

describe('richResponse', () => {
	it('sends a card with its nested components in a row, and the fallback for other apps', async () => {
		const { rich, unified } = await roundTrip([
			{
				a2ui: {
					palette: 'blue',
					fallbackText: 'Ada 12',
					data: { q: [] },
					components: [
						{ component: 'Header', title: 'Ranking' },
						{ component: 'Row', id: 'row', children: [{ component: 'Text', text: 'Ada' }, 'other'] },
						{ component: 'Tabs', tabs: [{ title: 'One', child: { component: 'Text', id: 'other', text: '12' } }] }
					]
				}
			}
		])
		expect(rich.submessages!.map(sub => sub.messageText)).toEqual(['Ada 12'])
		const card = unified.sections[0].view_model.primitive
		expect(card).toMatchObject({
			__typename: 'GenAIDeclarativeUIPrimitive',
			format: 'a2ui/1.0',
			version: 2,
			fallback_text: 'Ada 12',
			is_streaming: false
		})
		const [create, update, model] = JSON.parse(card.ui_json)
		expect(create.createSurface.metadata).toEqual({ extensions: { palette: 'blue' } })
		expect(update.updateComponents.components).toEqual([
			{ id: 'root', component: 'Column', children: ['c0', 'row', 'c2'] },
			{ id: 'c0', component: 'Header', title: 'Ranking' },
			{ id: 'row', component: 'Row', children: ['c1', 'other'] },
			{ id: 'c1', component: 'Text', text: 'Ada' },
			{ id: 'c2', component: 'Tabs', tabs: [{ title: 'One', child: 'other' }] },
			{ id: 'other', component: 'Text', text: '12' }
		])
		expect(model.updateDataModel).toEqual({ surfaceId: 'card', path: '/', value: { q: [] } })
	})

	it('rejects a card without fallback, components or with the same id twice', async () => {
		const text = { component: 'Text', id: 'a', text: 'x' }
		await expect(roundTrip([{ a2ui: { components: [text], fallbackText: '' } }])).rejects.toThrow('fallbackText')
		await expect(roundTrip([{ a2ui: { components: [], fallbackText: 'x' } }])).rejects.toThrow('at least one')
		await expect(roundTrip([{ a2ui: { components: [text, text], fallbackText: 'x' } }])).rejects.toThrow('duplicate')
	})

	it('takes a section made by a helper', async () => {
		const { rich, unified } = await roundTrip([{ text: 'hi' }, { section: suggestSection('Menu') }])
		expect(rich.submessages).toHaveLength(1)
		expect(unified.sections[1].view_model.primitive.prompt_text).toBe('Menu')
	})

	it('carries text, code and a table through encoding, in both forms', async () => {
		const { rich, unified } = await roundTrip([
			{ text: '*ciao* è' },
			{ code: 'const a = 1', language: 'js' },
			{
				title: 'Voti',
				table: [
					['nome', 'voto'],
					['Horus', '10']
				]
			}
		])
		const type = proto.AIRichResponseSubMessageType
		expect(rich.submessages!.map(part => part.messageType)).toEqual([
			type.AI_RICH_RESPONSE_TEXT,
			type.AI_RICH_RESPONSE_CODE,
			type.AI_RICH_RESPONSE_TABLE
		])
		expect(rich.submessages![2]!.tableMetadata!.rows!.map(row => row.isHeading)).toEqual([true, false])
		expect(unified.sections[0].view_model.primitive.text).toBe('*ciao* è')
		expect(unified.sections[1].view_model.primitive.code_blocks[0]).toEqual({ content: 'const', type: 'KEYWORD' })
	})

	it('carries every submessage kind and builds its unified section', async () => {
		const { rich, unified } = await roundTrip([
			{ text: 'guarda [questo](https://example.com)' },
			{ code: 'let n = 2', language: 'ts' },
			{
				title: 'Tabella',
				table: [
					['k', 'v'],
					['a', '1']
				]
			},
			{ imageUrl: 'https://example.com/a.png', caption: 'foto', link: 'https://example.com', alignment: 'leading' },
			{
				gridImage: {
					gridImageUrl: 'https://example.com/main.png',
					imageUrls: [
						'https://example.com/1.png',
						{ previewUrl: 'https://p.test/p.png', highResUrl: 'https://p.test/h.png' }
					]
				}
			},
			{ dynamic: { url: 'https://example.com/a.gif', type: 'gif', version: 2, loopCount: 3 } },
			{
				map: {
					centerLatitude: 45.4642,
					centerLongitude: 9.19,
					latitudeDelta: 0.1,
					longitudeDelta: 0.2,
					showInfoList: true,
					annotations: [{ annotationNumber: 1, latitude: 45.46, longitude: 9.19, title: 'Duomo', body: 'Milano' }]
				}
			},
			{
				latex: {
					text: 'E = mc^2',
					expressions: [
						{
							latexExpression: 'E = mc^2',
							url: 'https://example.com/e.png',
							width: 120,
							height: 60,
							fontHeight: 80,
							imageTopPadding: 1,
							imageBottomPadding: 2
						}
					]
				}
			},
			{
				contentItems: {
					contentType: 'carousel',
					items: [
						{
							title: 'Reel',
							profileIconUrl: 'https://example.com/p.png',
							thumbnailUrl: 'https://example.com/t.png',
							videoUrl: 'https://example.com/v.mp4'
						}
					]
				}
			}
		])

		const type = proto.AIRichResponseSubMessageType
		expect(rich.submessages!.map(part => part.messageType)).toEqual([
			type.AI_RICH_RESPONSE_TEXT,
			type.AI_RICH_RESPONSE_CODE,
			type.AI_RICH_RESPONSE_TABLE,
			type.AI_RICH_RESPONSE_INLINE_IMAGE,
			type.AI_RICH_RESPONSE_GRID_IMAGE,
			type.AI_RICH_RESPONSE_DYNAMIC,
			type.AI_RICH_RESPONSE_MAP,
			type.AI_RICH_RESPONSE_LATEX,
			type.AI_RICH_RESPONSE_CONTENT_ITEMS
		])

		const [text, code, table, image, grid, dynamic, map, latex, content] = rich.submessages!
		expect(text!.messageText).toBe('guarda [questo](https://example.com)')
		expect(code!.codeMetadata!.codeLanguage).toBe('ts')
		expect(table!.tableMetadata!.rows![0]!.items).toEqual(['k', 'v'])
		expect(image!.imageMetadata).toMatchObject({
			imageText: 'foto',
			alignment:
				proto.AIRichResponseInlineImageMetadata.AIRichResponseImageAlignment
					.AI_RICH_RESPONSE_IMAGE_LAYOUT_LEADING_ALIGNED,
			tapLinkUrl: 'https://example.com'
		})
		expect(image!.imageMetadata!.imageUrl).toMatchObject({
			imagePreviewUrl: 'https://example.com/a.png',
			imageHighResUrl: 'https://example.com/a.png',
			sourceUrl: 'https://example.com'
		})
		expect(grid!.gridImageMetadata!.imageUrls).toHaveLength(2)
		expect(dynamic!.dynamicMetadata).toMatchObject({
			type: proto.AIRichResponseDynamicMetadata.AIRichResponseDynamicMetadataType
				.AI_RICH_RESPONSE_DYNAMIC_METADATA_TYPE_GIF,
			url: 'https://example.com/a.gif',
			loopCount: 3
		})
		expect(Number(dynamic!.dynamicMetadata!.version)).toBe(2)
		expect(map!.mapMetadata!.annotations![0]).toMatchObject({ annotationNumber: 1, title: 'Duomo', body: 'Milano' })
		expect(latex!.latexMetadata!.expressions![0]).toMatchObject({
			latexExpression: 'E = mc^2',
			url: 'https://example.com/e.png',
			width: 120,
			height: 60,
			fontHeight: 80
		})
		expect(content!.contentItemsMetadata!.contentType).toBe(
			proto.AIRichResponseContentItemsMetadata.ContentType.CAROUSEL
		)
		expect(content!.contentItemsMetadata!.itemsMetadata![0]!.reelItem).toMatchObject({
			title: 'Reel',
			profileIconUrl: 'https://example.com/p.png',
			thumbnailUrl: 'https://example.com/t.png',
			videoUrl: 'https://example.com/v.mp4'
		})

		expect(unified.__typename).toBe('GenAIUnifiedResponse')
		expect(unified.sections).toHaveLength(9)
		expect(
			unified.sections.map(
				(entry: { view_model: { primitive: { __typename: string } } }) => entry.view_model.primitive.__typename
			)
		).toEqual([
			'GenAIMarkdownTextUXPrimitive',
			'GenAICodeUXPrimitive',
			'GenATableUXPrimitive',
			'GenAIInlineImageUXPrimitive',
			'GenAIGridImageUXPrimitive',
			'GenAIDynamicUXPrimitive',
			'GenAIMapUXPrimitive',
			'GenAILatexUXPrimitive',
			'GenAIContentItemsUXPrimitive'
		])
		expect(unified.sections[0].view_model.primitive.inline_entities[0]).toMatchObject({
			key: 'NIXEL_HYPERLINK_0',
			metadata: { __typename: 'GenAIInlineLinkItem', display_name: 'questo', url: 'https://example.com' }
		})
		expect(unified.sections[3].view_model.primitive).toMatchObject({
			image_text: 'foto',
			alignment:
				proto.AIRichResponseInlineImageMetadata.AIRichResponseImageAlignment
					.AI_RICH_RESPONSE_IMAGE_LAYOUT_LEADING_ALIGNED,
			tap_link_url: 'https://example.com'
		})
		expect(unified.sections[4].view_model.primitive.grid_image_url.image_preview_url).toBe(
			'https://example.com/main.png'
		)
		expect(unified.sections[5].view_model.primitive.loop_count).toBe(3)
		expect(unified.sections[6].view_model.primitive).toMatchObject({
			center_latitude: 45.4642,
			center_longitude: 9.19,
			show_info_list: true,
			annotations: [{ annotation_number: 1, title: 'Duomo' }]
		})
		expect(unified.sections[7].view_model.primitive.expressions[0]).toMatchObject({
			latex_expression: 'E = mc^2',
			font_height: 80
		})
		expect(unified.sections[8].view_model.primitive.items_metadata[0].reel_item).toMatchObject({
			title: 'Reel',
			video_url: 'https://example.com/v.mp4'
		})
	})

	it('extracts inline entities in table cells without changing the protobuf cells', async () => {
		const { rich, unified } = await roundTrip([
			{
				table: [
					['fonte', 'link'],
					['[](https://example.com/src)', '[x^2]<https://example.com/x.png>']
				]
			}
		])
		expect(rich.submessages![0]!.tableMetadata!.rows![1]!.items).toEqual([
			'[](https://example.com/src)',
			'[x^2]<https://example.com/x.png>'
		])
		const cells = unified.sections[0].view_model.primitive.rows[1].markdown_cells
		expect(cells[0]).toMatchObject({
			text: '{{NIXEL_CITATION_0}}https://example.com/src{{/NIXEL_CITATION_0}}',
			inline_entities: [
				{
					metadata: {
						__typename: 'GenAISearchCitationItem',
						reference_id: 1,
						reference_url: 'https://example.com/src'
					}
				}
			]
		})
		expect(cells[1].inline_entities[0].metadata).toMatchObject({
			__typename: 'GenAILatexItem',
			latex_expression: 'x^2',
			latex_image: { url: 'https://example.com/x.png', width: 100, height: 100 },
			font_height: 83.333333333333,
			padding: 15
		})
	})

	it('keeps the contextInfo and mentions given by the caller', async () => {
		const { rich } = await roundTrip(
			[{ text: 'x' }],
			{},
			{
				mentions: ['200000000002@lid'],
				contextInfo: { forwardedNewsletterMessageInfo: { newsletterJid: '1@newsletter', newsletterName: 'n' } }
			}
		)
		expect(rich.contextInfo).toMatchObject({
			isForwarded: true,
			mentionedJid: ['200000000002@lid'],
			forwardedNewsletterMessageInfo: { newsletterJid: '1@newsletter', newsletterName: 'n' }
		})
	})

	it('leaves the JSON form out only when asked, even for an image', async () => {
		const { rich } = await roundTrip([{ text: 'x' }, { imageUrl: 'https://example.com/a.png' }], {
			unifiedResponse: false
		})
		expect(rich.unifiedResponse).toBeFalsy()
		expect(rich.submessages![1]!.imageMetadata!.imageUrl!.imageHighResUrl).toBe('https://example.com/a.png')
	})

	it('sets the forwarded bot metadata by default and lets it be overridden', async () => {
		const { rich, unified, decoded } = await roundTrip([{ text: 'x' }], {
			botJid: '123@bot',
			forwardingScore: 3,
			responseId: 'resp-1',
			botResponseId: 'bot-1'
		})
		expect(rich.contextInfo).toMatchObject({
			isForwarded: true,
			forwardingScore: 3,
			forwardOrigin: proto.ContextInfo.ForwardOrigin.META_AI,
			forwardedAiBotMessageInfo: { botJid: '123@bot' },
			botMessageSharingInfo: {
				botEntryPointOrigin: proto.BotMetricsEntryPoint.META_AI_FORWARD,
				forwardScore: 3
			}
		})
		expect(unified.response_id).toBe('resp-1')
		expect(decoded.messageContextInfo!.botMetadata!.botResponseId).toBe('bot-1')

		const plain = await roundTrip([{ text: 'x' }])
		expect(plain.rich.contextInfo).toMatchObject({
			forwardedAiBotMessageInfo: { botJid: '867051314767696@bot' }
		})
		expect(plain.unified.response_id).toBe(plain.decoded.messageContextInfo!.botMetadata!.botResponseId)
	})

	it('omits forwarding metadata and message sharing when disabled', async () => {
		const { rich } = await roundTrip([{ text: 'x' }], { forwarded: false })
		expect(rich.contextInfo).toBeFalsy()

		const { rich: shared } = await roundTrip([{ text: 'x' }], { messageSharing: false })
		expect(shared.contextInfo!.isForwarded).toBe(true)
		expect(shared.contextInfo!.botMessageSharingInfo).toBeFalsy()
	})

	it('adds the disclaimer and session transparency metadata', async () => {
		const { decoded } = await roundTrip([{ text: 'x' }], {
			disclaimerText: 'Risposta generata dall’AI',
			notification: { disclaimerText: 'Informativa', hcaId: 'hca_test' }
		})
		const botMetadata = decoded.messageContextInfo!.botMetadata!
		expect(botMetadata.messageDisclaimerText).toBe('Risposta generata dall’AI')
		expect(botMetadata.sessionTransparencyMetadata).toMatchObject({
			disclaimerText: 'Informativa',
			hcaId: 'hca_test',
			sessionTransparencyType: proto.SessionTransparencyType.NY_AI_SAFETY_DISCLAIMER
		})
	})

	it('preserves a real verification proof only when given and never creates one', async () => {
		const plain = await roundTrip([{ text: 'x' }])
		expect(plain.decoded.messageContextInfo!.botMetadata!.verificationMetadata).toBeFalsy()

		const signature = Buffer.from([1, 2, 3, 4])
		const chain = Buffer.from([5, 6, 7])
		const verificationMetadata: proto.IBotSignatureVerificationMetadata = {
			proofs: [
				{
					version: 1,
					useCase: proto.BotSignatureVerificationUseCaseProof.BotSignatureUseCase.WA_BOT_MSG,
					signature,
					certificateChain: [chain]
				}
			]
		}
		const { decoded } = await roundTrip([{ text: 'x' }], { verificationMetadata })
		const proof = decoded.messageContextInfo!.botMetadata!.verificationMetadata!.proofs![0]!
		expect(proof.useCase).toBe(proto.BotSignatureVerificationUseCaseProof.BotSignatureUseCase.WA_BOT_MSG)
		expect(Buffer.from(proof.signature!)).toEqual(signature)
		expect(proof.certificateChain!.map(value => Buffer.from(value))).toEqual([chain])
	})

	it('preserves originalRecipientMetadata and supports gzipped unified JSON', async () => {
		const original = Buffer.from('{"__typename":"GenAIUnifiedResponse"}')
		const { rich, unified } = await roundTrip([{ text: 'x' }], {
			originalRecipientMetadata: { data: original },
			gzip: true
		})
		expect(Buffer.from(rich.originalRecipientMetadata!.data!)).toEqual(original)
		expect(rich.unifiedResponse!.data).toBeFalsy()
		expect(unified).toBeUndefined()
		const parsed = JSON.parse(gunzipSync(Buffer.from(rich.unifiedResponse!.gzipData!)).toString())
		expect(parsed.__typename).toBe('GenAIUnifiedResponse')
		expect(parsed.sections[0].view_model.primitive.text).toBe('x')
	})

	it('refuses an empty response, an unknown part and a part with two kinds', async () => {
		await expect(roundTrip([])).rejects.toThrow('at least one part')
		await expect(roundTrip([{ video: 'x' } as unknown as RichResponsePart])).rejects.toThrow('every part needs')
		await expect(roundTrip([{ text: 'x', code: 'y' }])).rejects.toThrow('exactly one')
	})
})

describe('extractIE', () => {
	it('extracts links, deeplinks, citations and LaTeX', () => {
		const extracted = extractIE(
			'b[a](https://a.test)u[non sicuro](!https://b.test)o[app](>whatsapp://settings) [](https://c.test) [x^2|120|60|80|10]<https://x.test/x.png>'
		)
		expect(extracted.text).toBe(
			'b{{NIXEL_HYPERLINK_0}}https://a.test{{/NIXEL_HYPERLINK_0}}u{{NIXEL_HYPERLINK_1}}https://b.test{{/NIXEL_HYPERLINK_1}}o{{NIXEL_DEEPLINK_0}}whatsapp://settings{{/NIXEL_DEEPLINK_0}} {{NIXEL_CITATION_0}}https://c.test{{/NIXEL_CITATION_0}} {{NIXEL_LATEX_0}}x^2{{/NIXEL_LATEX_0}}'
		)
		expect(extracted.inlineEntities.map(entity => entity.metadata)).toEqual([
			{ __typename: 'GenAIInlineLinkItem', display_name: 'a', is_trusted: true, url: 'https://a.test' },
			{ __typename: 'GenAIInlineLinkItem', display_name: 'non sicuro', is_trusted: false, url: 'https://b.test' },
			{ __typename: 'GenAIDeeplinkItem', deeplink_url: 'whatsapp://settings', text: 'app' },
			{
				__typename: 'GenAISearchCitationItem',
				reference_id: 1,
				reference_url: 'https://c.test',
				reference_title: 'https://c.test',
				reference_display_name: 'https://c.test',
				sources: []
			},
			{
				__typename: 'GenAILatexItem',
				latex_expression: 'x^2',
				latex_image: { url: 'https://x.test/x.png', width: 120, height: 60 },
				font_height: 80,
				padding: 10
			}
		])
	})

	it('honours the flags, escapes and extract false', () => {
		const text = '[a](https://a.test) [b](>whatsapp://x) [](https://c.test) [x]<https://x.test/x.png>'
		expect(extractIE(text, { hyperlink: false })).toMatchObject({
			text: expect.stringContaining('[a](https://a.test)')
		})
		const deeplinkOff = extractIE(text, { deeplink: false })
		expect(deeplinkOff.text).toContain('[b](>whatsapp://x)')
		expect(deeplinkOff.inlineEntities).toHaveLength(3)
		const citationOff = extractIE(text, { citation: false })
		expect(citationOff.text).toContain('[](https://c.test)')
		expect(citationOff.inlineEntities).toHaveLength(3)
		const latexOff = extractIE(text, { latex: false })
		expect(latexOff.text).toContain('[x]<https://x.test/x.png>')
		expect(latexOff.inlineEntities).toHaveLength(3)
		expect(extractIE(text, false)).toEqual({ text, inlineEntities: [] })
		const escaped = extractIE('\\[a](https://a.test)')
		expect(escaped).toEqual({ text: '\\[a](https://a.test)', inlineEntities: [] })
	})
})

describe('highlightCode', () => {
	it('colours keywords, calls, strings, numbers and comments', () => {
		expect(colours('return f("a", 2) // fine', 'js')).toEqual([
			['KEYWORD', 'return'],
			['DEFAULT', ' '],
			['METHOD', 'f'],
			['DEFAULT', '('],
			['STRING', '"a"'],
			['DEFAULT', ', '],
			['NUMBER', '2'],
			['DEFAULT', ') '],
			['COMMENT', '// fine']
		])
	})

	it('uses the comments of each language', () => {
		expect(colours('a // 2 # b', 'python').pop()).toEqual(['COMMENT', '# b'])
		expect(colours('this.#x', 'js').some(([colour]) => colour === 'COMMENT')).toBe(false)
	})

	it.each(['js', 'python', 'sql', 'constructor', ''])('never changes the code (%s)', language => {
		const code = 'def è(x):\n\t"a\\"b" \'open\n/* z */ `${1}` 0x1F -- # // end\r\n'
		expect(
			highlightCode(code, language)
				.map(block => block.codeContent)
				.join('')
		).toBe(code)
	})
})
