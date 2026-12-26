import { Boom } from '@hapi/boom'
import { gunzipSync } from 'node:zlib'
import { proto } from 'protococktail'
import type {
	A2uiCard,
	RichExtractOptions,
	RichImageAlignment,
	RichImageUrl,
	RichInlineEntity,
	RichResponseOptions,
	RichResponsePart
} from '../Types/RichResponse'
import { buildRichResponseMessage } from './rich-response'

const SubType = proto.AIRichResponseSubMessageType

/** Target di un nodo: indice numerico, id stringa o [id, offset] per inserire rispetto a un id esistente */
export type RichNodeTarget = number | string | [id: string, offset: number]

/** Opzioni comuni a ogni add* */
export type RichNodeOptions = {
	/** id univoco del nodo, per edit/delete successivi */
	id?: string
	/** sostituisce il nodo con questo id (esclusivo con insertAt) */
	replace?: string
	/** inserisce rispetto a un nodo esistente: [id, offset], offset<0 inserisce prima */
	insertAt?: [id: string, offset: number]
	/** opzioni di estrazione inline entities per text/table */
	extract?: boolean | RichExtractOptions
}

/** Contenuto pronto per generateWAMessageContent (comprende edit se impostato) */
export type RichResponseContent = {
	richResponse: RichResponseOptions
} & ({ edit?: proto.IMessageKey } & Partial<{ contextInfo: proto.IContextInfo; mentions: string[] }>)

type UnifiedSection = { view_model?: { primitive?: { __typename?: string } } }

/** Le sezioni unified che hanno anche un submessage, col tipo di quel submessage */
const SECTION_TYPES: Record<string, proto.AIRichResponseSubMessageType> = {
	GenAIMarkdownTextUXPrimitive: SubType.AI_RICH_RESPONSE_TEXT,
	GenAICodeUXPrimitive: SubType.AI_RICH_RESPONSE_CODE,
	GenATableUXPrimitive: SubType.AI_RICH_RESPONSE_TABLE,
	GenAIInlineImageUXPrimitive: SubType.AI_RICH_RESPONSE_INLINE_IMAGE,
	GenAIGridImageUXPrimitive: SubType.AI_RICH_RESPONSE_GRID_IMAGE,
	GenAIDynamicUXPrimitive: SubType.AI_RICH_RESPONSE_DYNAMIC,
	GenAIMapUXPrimitive: SubType.AI_RICH_RESPONSE_MAP,
	GenAILatexUXPrimitive: SubType.AI_RICH_RESPONSE_LATEX,
	GenAIContentItemsUXPrimitive: SubType.AI_RICH_RESPONSE_CONTENT_ITEMS
}

const MAX_UNIFIED_BYTES = 4 * 1024 * 1024

/** Le sezioni della risposta unified; nessuna se manca o non si legge, e restano i submessage */
const readSections = (unified: proto.IAIRichResponseUnifiedResponse | null | undefined): UnifiedSection[] => {
	try {
		const data = unified?.gzipData?.length
			? gunzipSync(unified.gzipData, { maxOutputLength: MAX_UNIFIED_BYTES })
			: unified?.data
		const sections: unknown = data?.length ? JSON.parse(Buffer.from(data).toString('utf8')).sections : undefined
		return Array.isArray(sections) ? sections.filter(item => typeof item === 'object' && item !== null) : []
	} catch {
		return []
	}
}

/** Errore di validazione del builder */
export class RichResponseBuilderError extends Boom {
	constructor(message: string) {
		super(message, { statusCode: 400 })
		this.name = 'RichResponseBuilderError'
	}
}

/** Builder stateful per le risposte rich (AIRich). Riutilizza buildRichResponseMessage della Fase 1. */
export class RichResponseBuilder {
	private parts: RichResponsePart[] = []
	private nodeIds: Map<string, number> = new Map()
	private responseId: string
	private botResponseId: string
	private editKey: proto.IMessageKey | undefined

	constructor(opts: { responseId?: string; botResponseId?: string; edit?: proto.IMessageKey } = {}) {
		this.responseId = opts.responseId ?? crypto.randomUUID()
		this.botResponseId = opts.botResponseId ?? this.responseId
		this.editKey = opts.edit
	}

	/** id dei nodi registrati, in ordine di posizione */
	getIds(): string[] {
		return [...this.nodeIds.entries()].sort(([, a], [, b]) => (a ?? 0) - (b ?? 0)).map(([id]) => id)
	}

	hasId(id: string): boolean {
		return this.nodeIds.has(id)
	}

	/** Copia difensiva del nodo per un id: { index, part } */
	peek(id: string): { index: number; part: RichResponsePart } | undefined {
		const index = this.nodeIds.get(id)
		if (index === undefined) {
			return undefined
		}

		return { index, part: { ...this.parts[index]! } }
	}

	private resolveTarget(target: RichNodeTarget): number {
		if (typeof target === 'number') {
			if (target < 0 || target > this.parts.length) {
				throw new RichResponseBuilderError(`richResponseBuilder: indice nodo fuori range ${target}`)
			}

			return target
		}

		if (typeof target === 'string') {
			const index = this.nodeIds.get(target)
			if (index === undefined) {
				throw new RichResponseBuilderError(`richResponseBuilder: id nodo non trovato "${target}"`)
			}

			return index
		}

		const [id, offset] = target
		const base = this.nodeIds.get(id)
		if (base === undefined) {
			throw new RichResponseBuilderError(`richResponseBuilder: id base non trovato "${id}"`)
		}

		const index = base + offset
		if (index < 0 || index > this.parts.length) {
			throw new RichResponseBuilderError(`richResponseBuilder: insertAt fuori range per "${id}" offset ${offset}`)
		}

		return index
	}

	private assertFreeId(id?: string) {
		if (id && this.nodeIds.has(id)) {
			throw new RichResponseBuilderError(`richResponseBuilder: id duplicato "${id}"`)
		}
	}

	private registerId(index: number, id?: string) {
		if (id) {
			this.assertFreeId(id)
			this.nodeIds.set(id, index)
		}
	}

	private insertAt(index: number, part: RichResponsePart, id?: string) {
		this.assertFreeId(id)
		this.parts.splice(index, 0, part)
		for (const [nid, nindex] of this.nodeIds) {
			if (nindex !== undefined && nindex >= index) {
				this.nodeIds.set(nid, nindex + 1)
			}
		}

		this.registerId(index, id)
	}

	/** Mette la parte al posto di `replace`, oppure la inserisce rispetto a `insertAt` o in fondo */
	private place(part: RichResponsePart, { id, replace, insertAt }: RichNodeOptions) {
		if (replace === undefined) {
			this.insertAt(this.resolveTarget(insertAt ?? this.parts.length), part, id)
			return
		}

		if (insertAt) {
			throw new RichResponseBuilderError('richResponseBuilder: replace e insertAt non si usano insieme')
		}

		const index = this.resolveTarget(replace)
		if (id && id !== replace) {
			this.registerId(index, id)
			this.nodeIds.delete(replace)
		}

		this.replaceAt(index, part)
	}

	private replaceAt(index: number, part: RichResponsePart) {
		this.parts[index] = part
	}

	// ------------------------------------------------------------------
	// Metodi add* (costruiscono RichResponsePart)
	// ------------------------------------------------------------------

	addText(text: string, opts: RichNodeOptions & { inlineEntities?: RichInlineEntity[] } = {}): this {
		const part: RichResponsePart = {
			text,
			...(opts.inlineEntities ? { inlineEntities: opts.inlineEntities } : {}),
			...(opts.extract !== undefined ? { extract: opts.extract } : {})
		}
		this.place(part, opts)
		return this
	}

	addCode(code: string, language = '', opts: RichNodeOptions = {}): this {
		const part: RichResponsePart = { code, language }
		this.place(part, opts)
		return this
	}

	addTable(table: string[][], opts: RichNodeOptions & { title?: string; heading?: boolean } = {}): this {
		const part: RichResponsePart = {
			table,
			...(opts.title !== undefined ? { title: opts.title } : {}),
			...(opts.heading !== undefined ? { heading: opts.heading } : {}),
			...(opts.extract !== undefined ? { extract: opts.extract } : {})
		}
		this.place(part, opts)
		return this
	}

	addImage(
		imageUrl: RichImageUrl,
		opts: RichNodeOptions & { caption?: string; link?: string; alignment?: RichImageAlignment } = {}
	): this {
		const part: RichResponsePart = {
			imageUrl,
			...(opts.caption !== undefined ? { caption: opts.caption } : {}),
			...(opts.link !== undefined ? { link: opts.link } : {}),
			...(opts.alignment !== undefined ? { alignment: opts.alignment } : {})
		}
		this.place(part, opts)
		return this
	}

	addGridImage(gridImageUrl: RichImageUrl, imageUrls: RichImageUrl[] = [], opts: RichNodeOptions = {}): this {
		const part: RichResponsePart = { gridImage: { gridImageUrl, imageUrls } }
		this.place(part, opts)
		return this
	}

	addDynamic(
		url: string,
		opts: RichNodeOptions & { type?: 'image' | 'gif'; version?: number; loopCount?: number } = {}
	): this {
		const part: RichResponsePart = {
			dynamic: {
				url,
				...(opts.type !== undefined ? { type: opts.type } : {}),
				...(opts.version !== undefined ? { version: opts.version } : {}),
				...(opts.loopCount !== undefined ? { loopCount: opts.loopCount } : {})
			}
		}
		this.place(part, opts)
		return this
	}

	addMap(
		centerLatitude: number,
		centerLongitude: number,
		latitudeDelta: number,
		longitudeDelta: number,
		opts: RichNodeOptions & {
			annotations?: {
				annotationNumber?: number
				latitude?: number
				longitude?: number
				title?: string
				body?: string
			}[]
			showInfoList?: boolean
		} = {}
	): this {
		const part: RichResponsePart = {
			map: {
				centerLatitude,
				centerLongitude,
				latitudeDelta,
				longitudeDelta,
				...(opts.annotations !== undefined ? { annotations: opts.annotations } : {}),
				...(opts.showInfoList !== undefined ? { showInfoList: opts.showInfoList } : {})
			}
		}
		this.place(part, opts)
		return this
	}

	addLatex(
		text: string | undefined,
		expressions: {
			latexExpression?: string
			url?: string
			width?: number
			height?: number
			fontHeight?: number
			imageTopPadding?: number
			imageLeadingPadding?: number
			imageBottomPadding?: number
			imageTrailingPadding?: number
		}[] = [],
		opts: RichNodeOptions = {}
	): this {
		const part: RichResponsePart = { latex: { text, expressions } }
		this.place(part, opts)
		return this
	}

	addContentItems(
		items: { title?: string; profileIconUrl?: string; thumbnailUrl?: string; videoUrl?: string }[],
		opts: RichNodeOptions & { contentType?: 'default' | 'carousel' } = {}
	): this {
		const part: RichResponsePart = {
			contentItems: {
				...(opts.contentType !== undefined ? { contentType: opts.contentType } : {}),
				items
			}
		}
		this.place(part, opts)
		return this
	}

	/** Aggiunge una scheda nativa `a2ui/1.0` */
	addCard(card: A2uiCard, opts: RichNodeOptions = {}): this {
		this.place({ a2ui: card }, opts)
		return this
	}

	/** Aggiunge una sezione unified già pronta (output dei helper di rich-response-layouts) senza submessage proto */
	addSection(section: object, opts: RichNodeOptions = {}): this {
		const part: RichResponsePart = { text: '' }
		;(part as { section?: object }).section = section
		this.place(part, opts)
		return this
	}

	/** Aggiunge un submessage proto generico senza sezione unified */
	addSubmessage(submessage: proto.IAIRichResponseSubMessage, opts: RichNodeOptions = {}): this {
		const part: RichResponsePart = { text: '' }
		;(part as { submessage?: proto.IAIRichResponseSubMessage }).submessage = submessage
		this.place(part, opts)
		return this
	}

	/** Sostituisce il nodo risolto da target con una nuova parte */
	edit(target: RichNodeTarget, part: RichResponsePart): this {
		const index = this.resolveTarget(target)
		if (index >= this.parts.length) {
			throw new RichResponseBuilderError(`richResponseBuilder: indice nodo fuori range ${index}`)
		}

		this.replaceAt(index, part)
		return this
	}

	/** Rimuove il nodo risolto da target */
	delete(target: RichNodeTarget): this {
		const index = this.resolveTarget(target)
		if (index >= this.parts.length) {
			throw new RichResponseBuilderError(`richResponseBuilder: indice nodo fuori range ${index}`)
		}

		const removed = this.parts.splice(index, 1)[0]
		const id = removed ? this.nodeIdOf(index) : undefined
		if (id) {
			this.nodeIds.delete(id)
		}

		for (const [nid, nindex] of this.nodeIds) {
			if (nindex !== undefined && nindex > index) {
				this.nodeIds.set(nid, nindex - 1)
			}
		}

		return this
	}

	private nodeIdOf(index: number): string | undefined {
		for (const [nid, nindex] of this.nodeIds) {
			if (nindex !== undefined && nindex === index) {
				return nid
			}
		}

		return undefined
	}

	setEdit(key: proto.IMessageKey): this {
		this.editKey = key
		return this
	}

	setResponseId(id: string): this {
		this.responseId = id
		return this
	}

	setBotResponseId(id: string): this {
		this.botResponseId = id
		return this
	}

	/** Opzioni RichResponseOptions pronte per generateWAMessageContent / buildRichResponseMessage */
	toOptions(opts: Partial<RichResponseOptions> = {}): RichResponseOptions {
		return {
			parts: this.parts,
			responseId: this.responseId,
			botResponseId: this.botResponseId,
			...opts
		}
	}

	/** Costruisce il proto.IMessage della rich response (senza wrapping edit) */
	build(opts: Partial<RichResponseOptions> = {}): proto.IMessage {
		if (!this.parts.length) {
			throw new RichResponseBuilderError('richResponseBuilder needs at least one part')
		}

		return buildRichResponseMessage(this.toOptions(opts))
	}

	/** Contenuto pronto per generateWAMessageContent, include edit se impostato */
	toContent(opts: Partial<RichResponseOptions> = {}): RichResponseContent {
		const content: RichResponseContent = { richResponse: this.toOptions(opts) }
		if (this.editKey) {
			content.edit = this.editKey
		}

		return content
	}

	/** Ricostruisce un builder da un messaggio ricevuto (richResponseMessage) */
	static fromMessage(message: proto.IMessage): RichResponseBuilder {
		const rich = message.botForwardedMessage?.message?.richResponseMessage
		if (!rich) {
			throw new RichResponseBuilderError('message does not carry a richResponseMessage')
		}

		const builder = new RichResponseBuilder({})

		const pending = [...(rich.submessages ?? [])]
		const takeSubmessage = () => builder.parts.push(RichResponseBuilder.submessageToPart(pending.shift()!))
		for (const section of readSections(rich.unifiedResponse)) {
			const type = SECTION_TYPES[section.view_model?.primitive?.__typename ?? '']
			if (type === undefined) {
				builder.addSection(section)
				continue
			}

			// i submessage senza sezione stanno prima di quello che corrisponde a questa
			if (pending.some(sub => sub.messageType === type)) {
				while (pending[0]!.messageType !== type) {
					takeSubmessage()
				}

				takeSubmessage()
			} else {
				builder.addSection(section)
			}
		}

		while (pending.length) {
			takeSubmessage()
		}

		return builder
	}

	private static submessageToPart(sub: proto.IAIRichResponseSubMessage): RichResponsePart {
		const type = sub.messageType
		switch (type) {
			case SubType.AI_RICH_RESPONSE_TEXT:
				return { text: sub.messageText ?? '' }
			case SubType.AI_RICH_RESPONSE_CODE: {
				const blocks = (sub.codeMetadata?.codeBlocks ?? []) as { codeContent?: string | null }[]
				return {
					code: blocks.map(b => b.codeContent ?? '').join(''),
					language: sub.codeMetadata?.codeLanguage ?? ''
				}
			}

			case SubType.AI_RICH_RESPONSE_TABLE: {
				const rows = (sub.tableMetadata?.rows ?? []) as { items?: string[] | null; isHeading?: boolean | null }[]
				return {
					table: rows.map(r => r.items ?? []),
					heading: !!rows[0]?.isHeading,
					title: sub.tableMetadata?.title ?? undefined
				}
			}

			case SubType.AI_RICH_RESPONSE_INLINE_IMAGE: {
				const imageUrl = sub.imageMetadata?.imageUrl as
					| { imagePreviewUrl?: string | null; imageHighResUrl?: string | null; sourceUrl?: string | null }
					| undefined
				const alignment = sub.imageMetadata?.alignment
				return {
					imageUrl: {
						previewUrl: imageUrl?.imagePreviewUrl ?? undefined,
						highResUrl: imageUrl?.imageHighResUrl ?? undefined,
						sourceUrl: imageUrl?.sourceUrl ?? undefined
					},
					caption: sub.imageMetadata?.imageText ?? undefined,
					link: sub.imageMetadata?.tapLinkUrl ?? undefined,
					alignment: alignment === 0 ? 'leading' : alignment === 1 ? 'trailing' : 'center'
				}
			}

			case SubType.AI_RICH_RESPONSE_GRID_IMAGE: {
				const gridImageUrl = sub.gridImageMetadata?.gridImageUrl as
					| { imagePreviewUrl?: string | null; imageHighResUrl?: string | null; sourceUrl?: string | null }
					| undefined
				const imageUrls = (sub.gridImageMetadata?.imageUrls ?? []) as {
					imagePreviewUrl?: string | null
					imageHighResUrl?: string | null
					sourceUrl?: string | null
				}[]
				return {
					gridImage: {
						gridImageUrl: gridImageUrl
							? {
									previewUrl: gridImageUrl.imagePreviewUrl ?? undefined,
									highResUrl: gridImageUrl.imageHighResUrl ?? undefined,
									sourceUrl: gridImageUrl.sourceUrl ?? undefined
								}
							: { previewUrl: '', highResUrl: '' },
						imageUrls: imageUrls.map(u => ({
							previewUrl: u.imagePreviewUrl ?? undefined,
							highResUrl: u.imageHighResUrl ?? undefined,
							sourceUrl: u.sourceUrl ?? undefined
						}))
					}
				}
			}

			case SubType.AI_RICH_RESPONSE_DYNAMIC: {
				const dyn = sub.dynamicMetadata
				return {
					dynamic: {
						url: dyn?.url ?? '',
						type: dyn?.type === 2 ? 'gif' : 'image',
						version: dyn?.version ? Number(dyn.version) : undefined,
						loopCount: dyn?.loopCount ?? undefined
					}
				}
			}

			case SubType.AI_RICH_RESPONSE_MAP: {
				const map = sub.mapMetadata
				return {
					map: {
						centerLatitude: map?.centerLatitude ?? 0,
						centerLongitude: map?.centerLongitude ?? 0,
						latitudeDelta: map?.latitudeDelta ?? 0,
						longitudeDelta: map?.longitudeDelta ?? 0,
						annotations: map?.annotations?.map(a => ({
							annotationNumber: a.annotationNumber ?? undefined,
							latitude: a.latitude ?? undefined,
							longitude: a.longitude ?? undefined,
							title: a.title ?? undefined,
							body: a.body ?? undefined
						})),
						showInfoList: map?.showInfoList ?? undefined
					}
				}
			}

			case SubType.AI_RICH_RESPONSE_LATEX: {
				const latex = sub.latexMetadata
				return {
					latex: {
						text: latex?.text ?? undefined,
						expressions: (latex?.expressions ?? []).map(e => ({
							latexExpression: e.latexExpression ?? undefined,
							url: e.url ?? undefined,
							width: e.width ?? undefined,
							height: e.height ?? undefined,
							fontHeight: e.fontHeight ?? undefined,
							imageTopPadding: e.imageTopPadding ?? undefined,
							imageLeadingPadding: e.imageLeadingPadding ?? undefined,
							imageBottomPadding: e.imageBottomPadding ?? undefined,
							imageTrailingPadding: e.imageTrailingPadding ?? undefined
						}))
					}
				}
			}

			case SubType.AI_RICH_RESPONSE_CONTENT_ITEMS: {
				const items = (sub.contentItemsMetadata?.itemsMetadata ?? []) as {
					reelItem?: {
						title?: string | null
						profileIconUrl?: string | null
						thumbnailUrl?: string | null
						videoUrl?: string | null
					} | null
				}[]
				return {
					contentItems: {
						contentType: sub.contentItemsMetadata?.contentType === 1 ? 'carousel' : 'default',
						items: items.map(it => ({
							title: it.reelItem?.title ?? undefined,
							profileIconUrl: it.reelItem?.profileIconUrl ?? undefined,
							thumbnailUrl: it.reelItem?.thumbnailUrl ?? undefined,
							videoUrl: it.reelItem?.videoUrl ?? undefined
						}))
					}
				}
			}

			default:
				throw new RichResponseBuilderError(`richResponseBuilder: submessage type ${type} not supported for parsing`)
		}
	}
}
