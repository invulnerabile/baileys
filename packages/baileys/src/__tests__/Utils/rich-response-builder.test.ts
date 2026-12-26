import { proto } from 'protococktail'
import { generateWAMessageContent } from '../../Utils/messages'
import { extractIE } from '../../Utils/rich-response'
import { RichResponseBuilder } from '../../Utils/rich-response-builder'
import {
	dividerSection,
	footerActionSection,
	htmlSection,
	latexSection,
	richSingleLayout,
	taskSection
} from '../../Utils/rich-response-layouts'

const upload = async () => {
	throw new Error('nothing to upload')
}

type TextPart = { text: string }
type CodePart = { code: string; language?: string }

const asText = (part: unknown): TextPart => part as TextPart
const asCode = (part: unknown): CodePart => part as CodePart

const roundTrip = async (
	parts: { text?: string; code?: string; table?: string[][]; imageUrl?: string },
	options: { edit?: proto.IMessageKey; responseId?: string } = {}
) => {
	const builder = new RichResponseBuilder(options)
	if (parts.text !== undefined) {
		builder.addText(parts.text)
	}

	if (parts.code !== undefined) {
		builder.addCode(parts.code, 'js')
	}

	if (parts.table !== undefined) {
		builder.addTable(parts.table, { title: 'Tabella' })
	}

	if (parts.imageUrl !== undefined) {
		builder.addImage(parts.imageUrl, { caption: 'foto', link: 'https://example.com' })
	}

	const message = await generateWAMessageContent(builder.toContent(), { upload })
	const decoded = proto.Message.decode(proto.Message.encode(message).finish())
	const rich =
		decoded.botForwardedMessage?.message?.richResponseMessage ??
		decoded.protocolMessage?.editedMessage?.botForwardedMessage?.message?.richResponseMessage
	if (!rich) {
		throw new Error('no richResponseMessage found in decoded message')
	}

	return { decoded, rich, builder }
}

describe('RichResponseBuilder', () => {
	it('builds text, code, table and image with edit support', async () => {
		const editKey = { remoteJid: '1@s.whatsapp.net', fromMe: true, id: 'msg-1' }
		const { rich, builder } = await roundTrip(
			{
				text: '*ciao*',
				code: 'const a = 1',
				table: [
					['k', 'v'],
					['a', '1']
				],
				imageUrl: 'https://example.com/a.png'
			},
			{ edit: editKey }
		)
		const type = proto.AIRichResponseSubMessageType
		expect(rich.submessages!.map(p => p.messageType)).toEqual([
			type.AI_RICH_RESPONSE_TEXT,
			type.AI_RICH_RESPONSE_CODE,
			type.AI_RICH_RESPONSE_TABLE,
			type.AI_RICH_RESPONSE_INLINE_IMAGE
		])
		expect(builder.getIds()).toEqual([])
		expect(builder.hasId('x')).toBe(false)
	})

	it('registers, peeks and edits nodes by id', async () => {
		const builder = new RichResponseBuilder({ responseId: 'resp-1' })
		builder.addText('prima', { id: 'a' })
		builder.addCode('const x = 1', 'js', { id: 'b' })
		expect(builder.getIds()).toEqual(['a', 'b'])
		expect(builder.hasId('a')).toBe(true)
		expect(asText(builder.peek('a')!.part).text).toBe('prima')

		builder.edit('a', { text: 'modificato' })
		expect(asText(builder.peek('a')!.part).text).toBe('modificato')

		builder.edit(1, { code: 'let y = 2', language: 'ts' })
		expect(asCode(builder.peek('b')!.part).code).toBe('let y = 2')

		const message = await generateWAMessageContent(builder.toContent(), { upload })
		const decoded = proto.Message.decode(proto.Message.encode(message).finish())
		const rich = decoded.botForwardedMessage!.message!.richResponseMessage!
		const type = proto.AIRichResponseSubMessageType
		expect(rich.submessages!.map(p => p.messageType)).toEqual([type.AI_RICH_RESPONSE_TEXT, type.AI_RICH_RESPONSE_CODE])
		expect(rich.submessages![0]!.messageText).toBe('modificato')
	})

	it('deletes a node by id and by index', async () => {
		const builder = new RichResponseBuilder()
		builder.addText('uno', { id: 'a' })
		builder.addText('due', { id: 'b' })
		builder.addText('tre', { id: 'c' })
		builder.delete('b')
		expect(builder.getIds()).toEqual(['a', 'c'])
		expect(asText(builder.peek('c')!.part).text).toBe('tre')
		builder.delete(0)
		expect(builder.getIds()).toEqual(['c'])
		expect(asText(builder.peek('c')!.part).text).toBe('tre')
	})

	it('inserts relative to an id with [id, offset]', async () => {
		const builder = new RichResponseBuilder()
		builder.addText('prima', { id: 'a' })
		builder.addText('dopo', { id: 'b' })
		builder.addText('mezzo', { id: 'mezzo', insertAt: ['a', 1] })
		expect(builder.getIds()).toEqual(['a', 'mezzo', 'b'])
		expect(asText(builder.peek('mezzo')!.part).text).toBe('mezzo')
	})

	it('rejects duplicate ids', () => {
		const builder = new RichResponseBuilder()
		builder.addText('a', { id: 'x' })
		expect(() => builder.addText('b', { id: 'x' })).toThrow('id duplicato')
	})

	it('rejects unknown target on edit/delete', () => {
		const builder = new RichResponseBuilder()
		builder.addText('a', { id: 'a' })
		expect(() => builder.edit('inesistente', { text: 'x' })).toThrow('id nodo non trovato')
		expect(() => builder.delete(999)).toThrow('fuori range')
	})

	it('supports addSection with extra primitive', async () => {
		const builder = new RichResponseBuilder()
		builder.addText('intro')
		builder.addSection(taskSection('job-1', { title: 'Render', status: 'RUNNING' }), { id: 'task' })
		builder.addSection(dividerSection(), { id: 'div' })
		const message = await generateWAMessageContent(builder.toContent(), { upload })
		const decoded = proto.Message.decode(proto.Message.encode(message).finish())
		const rich = decoded.botForwardedMessage!.message!.richResponseMessage!
		expect(rich.submessages!.length).toBeGreaterThanOrEqual(1)
		expect(rich.unifiedResponse).toBeTruthy()
		const unified = JSON.parse(Buffer.from(rich.unifiedResponse!.data!).toString())
		const primitives = unified.sections.map(
			(s: { view_model: { primitive: { __typename: string } } }) => s.view_model.primitive.__typename
		)
		expect(primitives).toContain('GenAITaskPrimitive')
		expect(primitives).toContain('GenAIDividerPrimitive')
	})

	it('toContent includes edit key for generateWAMessageContent', async () => {
		const editKey = { remoteJid: '1@s.whatsapp.net', fromMe: true, id: 'edit-1' }
		const builder = new RichResponseBuilder({ edit: editKey })
		builder.addText('modifica')
		const content = builder.toContent()
		expect(content.edit).toEqual(editKey)
		expect(asText(content.richResponse.parts[0]).text).toBe('modifica')
		const message = await generateWAMessageContent(content, { upload })
		const decoded = proto.Message.decode(proto.Message.encode(message).finish())
		expect(decoded.protocolMessage!.type).toBe(proto.Message.ProtocolMessage.Type.MESSAGE_EDIT)
		expect(decoded.protocolMessage!.key).toEqual(editKey)
	})

	it('fromMessage parses a received rich response', async () => {
		const { rich } = await roundTrip({ text: 'da parsare', table: [['a', '1']] })
		const rebuilt = RichResponseBuilder.fromMessage({ botForwardedMessage: { message: { richResponseMessage: rich } } })
		expect(rebuilt.getIds()).toEqual([])
		// ricostruisce le stesse due parti
		const message2 = await generateWAMessageContent(rebuilt.toContent(), { upload })
		const decoded2 = proto.Message.decode(proto.Message.encode(message2).finish())
		const rich2 = decoded2.botForwardedMessage!.message!.richResponseMessage!
		expect(rich2.submessages!.map(p => p.messageType)).toEqual([
			proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TEXT,
			proto.AIRichResponseSubMessageType.AI_RICH_RESPONSE_TABLE
		])
		expect(rich2.submessages![0]!.messageText).toBe('da parsare')
	})

	it('refuses building without parts', () => {
		const builder = new RichResponseBuilder()
		expect(() => builder.build()).toThrow('at least one part')
	})

	it('supports htmlSection and footerActionSection primitives', () => {
		const html = htmlSection('<b>ciao</b>', { trustedSources: ['example.com'] }) as {
			__typename: string
			view_model: { primitive: { __typename: string; trusted_sources: string[] } }
		}
		expect(html.__typename).toBe('GenAIUnifiedResponseSection')
		expect(html.view_model.primitive.__typename).toBe('FOAHtmlPrimitiveDemoDONOTUSE')
		expect(html.view_model.primitive.trusted_sources).toEqual(['example.com'])

		const action = footerActionSection('OPEN_FULL_VIEW', { buttonText: 'Apri', url: 'https://example.com' }) as {
			view_model: { primitive: { __typename: string; cta_type: string; cta_url?: string } }
		}
		expect(action.view_model.primitive.__typename).toBe('GenAIFooterActionPrimitive')
		expect(action.view_model.primitive.cta_type).toBe('OPEN_FULL_VIEW')
		expect(action.view_model.primitive.cta_url).toBe('https://example.com')

		const single = richSingleLayout({ text: 'singolo', __typename: 'GenAIMetadataTextPrimitive' }) as {
			view_model: { __typename: string }
		}
		expect(single.view_model.__typename).toBe('GenAISingleLayoutViewModel')
	})
})

describe('RichResponseBuilder: correzioni 1.2.1', () => {
	const texts = (message: proto.IMessage) =>
		message.botForwardedMessage!.message!.richResponseMessage!.submessages!.map(sub => sub.messageText)

	it('replace sostituisce il nodo e tiene il suo id', () => {
		const builder = new RichResponseBuilder().addText('uno', { id: 'a' }).addText('due', { id: 'b' })
		expect(texts(builder.addText('nuovo', { replace: 'a' }).build())).toEqual(['nuovo', 'due'])
		expect(builder.getIds()).toEqual(['a', 'b'])
		expect(texts(builder.addText('ancora', { replace: 'a', id: 'a' }).build())).toEqual(['ancora', 'due'])
		builder.addText('c', { replace: 'a', id: 'c' })
		expect(builder.getIds()).toEqual(['c', 'b'])
		expect(() => builder.addText('x', { replace: 'c', id: 'b' })).toThrow('id duplicato')
		expect(() => builder.addText('x', { replace: 'c', insertAt: ['b', 0] })).toThrow('insieme')
	})

	it('addSubmessage manda il submessage dato', () => {
		const message = new RichResponseBuilder().addSubmessage({ messageType: 2, messageText: 'ciao' }).build()
		expect(texts(message)).toEqual(['ciao'])
	})

	it('una tabella senza intestazione resta senza dopo fromMessage', () => {
		const message = new RichResponseBuilder().addTable([['a'], ['b']], { heading: false }).build()
		const rows =
			RichResponseBuilder.fromMessage(message).build().botForwardedMessage!.message!.richResponseMessage!
				.submessages![0]!.tableMetadata!.rows!
		expect(rows.map(row => row.isHeading)).toEqual([false, false])
	})

	it.each([false, true])('fromMessage tiene le sezioni senza submessage, nello stesso ordine (gzip: %s)', gzip => {
		const builder = new RichResponseBuilder()
			.addText('uno')
			.addSection(dividerSection())
			.addSubmessage({ messageType: 2, messageText: 'solo submessage' })
			.addCode('let a', 'js')
		const copy = RichResponseBuilder.fromMessage(builder.build({ gzip })).toOptions().parts
		expect(copy.map(part => ('section' in part ? 'sezione' : 'code' in part ? 'codice' : asText(part).text))).toEqual([
			'uno',
			'sezione',
			'solo submessage',
			'codice'
		])
	})

	it('un id duplicato non lascia un blocco in più', () => {
		const builder = new RichResponseBuilder().addText('uno', { id: 'a' })
		expect(() => builder.addText('due', { id: 'a' })).toThrow('id duplicato')
		expect(builder.toOptions().parts).toEqual([{ text: 'uno' }])
	})

	it('fromMessage tiene una sezione LaTeX senza submessage', () => {
		const message = new RichResponseBuilder().addText('uno').addSection(latexSection('x^2')).build()
		const { parts } = RichResponseBuilder.fromMessage(message).toOptions()
		expect(parts).toHaveLength(2)
		expect(parts![1]).toHaveProperty('section')
	})

	it('fromMessage legge i submessage anche se la risposta unified è rovinata', () => {
		const message = new RichResponseBuilder().addText('uno').build()
		message.botForwardedMessage!.message!.richResponseMessage!.unifiedResponse = { data: Buffer.from('{') }
		expect(RichResponseBuilder.fromMessage(message).toOptions().parts).toEqual([{ text: 'uno' }])
	})

	it('le parentesi quadre dentro un link restano nella sua etichetta', () => {
		const { text, inlineEntities } = extractIE('[vedi [1] qui](https://a.it)')
		expect(text).toBe('{{NIXEL_HYPERLINK_0}}https://a.it{{/NIXEL_HYPERLINK_0}}')
		expect(inlineEntities[0]!.metadata).toMatchObject({ display_name: 'vedi [1] qui' })
		expect(extractIE('[x [a](https://a.it) y](https://b.it)').inlineEntities).toHaveLength(1)
	})
})
