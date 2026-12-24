import { randomUUID } from 'crypto'
import type { proto } from 'protococktail'
import type { RichImageUrl } from '../Types/RichResponse'

/** Layout supportati per il wrapper unified view_model */
export const RichLayout = {
	Single: 'Single',
	HScroll: 'HScroll',
	ActionRow: 'ActionRow',
	VStack: 'VStack',
	Grid: 'Grid',
	FlexibleCountGrid: 'FlexibleCountGrid',
	RichListItem: 'RichListItem',
	AddonAction: 'AddonAction',
	MultipleResponse: 'MultipleResponse',
	IGSuggestedBloomCard: 'IGSuggestedBloomCard'
} as const

export type RichLayoutName = (typeof RichLayout)[keyof typeof RichLayout]

type RichPrimitive = { __typename: string; [key: string]: unknown }

/** Sezione unified completa: wrapper GenAIUnifiedResponseSection con view_model single/multi layout */
export type RichSection = {
	__typename: 'GenAIUnifiedResponseSection'
	view_model: { __typename: string; primitive?: RichPrimitive; primitives?: RichPrimitive[] }
}

/** Sezione con un singolo primitive (layout Single) */
export const richSingleLayout = (primitive: RichPrimitive): RichSection => ({
	__typename: 'GenAIUnifiedResponseSection',
	view_model: { __typename: 'GenAISingleLayoutViewModel', primitive }
})

/** Sezione con più primitive (layout multi-item) */
export const richMultiLayout = (name: string, primitives: RichPrimitive[]): RichSection => ({
	__typename: 'GenAIUnifiedResponseSection',
	view_model: { __typename: `GenAI${name}LayoutViewModel` as const, primitives }
})

/** Converte un RichImageUrl in IAIRichResponseImageURL (proto) */
export const toImageUrl = (value: RichImageUrl): proto.IAIRichResponseImageURL =>
	typeof value === 'string'
		? { imagePreviewUrl: value, imageHighResUrl: value }
		: {
				imagePreviewUrl: value.previewUrl,
				imageHighResUrl: value.highResUrl,
				sourceUrl: value.sourceUrl
			}

/** Converte un IAIRichResponseImageURL in oggetto JSON snake_case per le sezioni unified */
export const imageUrlJson = (value: proto.IAIRichResponseImageURL) => ({
	image_preview_url: value.imagePreviewUrl ?? null,
	image_high_res_url: value.imageHighResUrl ?? null,
	source_url: value.sourceUrl ?? null
})

// ------------------------------------------------------------------
// Primitive extra (GenAIUXPrimitive) — sezione unified senza submessage proto
// ------------------------------------------------------------------

/** Linea divisoria */
export const dividerSection = (dividerType: 'DOT' | 'HORIZONTAL_LINE' = 'HORIZONTAL_LINE'): object =>
	richSingleLayout({ divider_type: dividerType, __typename: 'GenAIDividerPrimitive' })

/** Spazio vuoto */
export const spacerSection = (spacing = 1): object => richSingleLayout({ spacing, __typename: 'GenAISpacerPrimitive' })

/** Immagine standalone (non submessage grid) */
export const imageSection = (
	url: string,
	opts: { fallbackUrl?: string; previewUrl?: string; previewFallbackUrl?: string } = {}
): object =>
	richSingleLayout({
		full_image: { url, url_fallback: opts.fallbackUrl ?? '' },
		preview_image: { url: opts.previewUrl ?? url, url_fallback: opts.previewFallbackUrl ?? opts.fallbackUrl ?? '' },
		__typename: 'GenAIImagePrimitive'
	})

/** Task / stato (es. generazione in corso) */
export const taskSection = (
	taskId: string,
	opts: { title?: string; subtitle?: string; status?: 'PENDING' | 'RUNNING' | 'DONE' } = {}
): object => {
	if (!taskId) {
		throw new Error('richLayouts: taskSection requires a non-empty taskId')
	}

	return richSingleLayout({
		task_id: String(taskId),
		title: opts.title ?? '',
		subtitle: opts.subtitle ?? '',
		status: opts.status ?? 'PENDING',
		__typename: 'GenAITaskPrimitive'
	})
}

/** Blocco LaTeX (sezione, affiancabile al submessage LATEX) */
export const latexSection = (
	expression: string,
	opts: {
		image?: string
		width?: number
		height?: number
		fontHeight?: number
		padding?: number
	} = {}
): object => {
	const fields: RichPrimitive = { latex_expression: expression, __typename: 'GenAILatexUXPrimitive' }
	if (opts.image) {
		fields.latex_image = { url: opts.image, width: opts.width ?? 100, height: opts.height ?? 100 }
		fields.font_height = opts.fontHeight ?? 83.333333333333
		fields.padding = opts.padding ?? 15
	}

	return richSingleLayout(fields)
}

/** Stato "sto pensando" / ricerca */
export const thinkingSection = (
	title: string,
	opts: { icon?: 'THINKING' | 'WEB_SEARCH' | 'META_SEARCH'; inProgress?: boolean; thoughtDurationSec?: number } = {}
): object =>
	richSingleLayout({
		title,
		icon: opts.icon ?? 'THINKING',
		is_in_progress: opts.inProgress ?? true,
		...(opts.thoughtDurationSec !== undefined ? { thought_duration_sec: Number(opts.thoughtDurationSec) } : {}),
		__typename: 'GenAIBotThinkingStatusPrimitive'
	})

/** Stato di avanzamento */
export const progressSection = (
	title: string,
	opts: { icon?: 'THINKING' | 'WEB_SEARCH' | 'META_SEARCH'; inProgress?: boolean; thoughtDurationSec?: number } = {}
): object =>
	richSingleLayout({
		title,
		icon: opts.icon ?? 'THINKING',
		is_in_progress: opts.inProgress ?? true,
		...(opts.thoughtDurationSec !== undefined ? { thought_duration_sec: Number(opts.thoughtDurationSec) } : {}),
		__typename: 'GenAIBotProgressStatusPrimitive'
	})

/** Footer con pulsante azione */
export const footerActionSection = (
	actionType:
		| 'OPEN_FULL_VIEW'
		| 'DOWNLOAD_MEDIA'
		| 'GENERATE_IMAGE'
		| 'CANCEL_REASONING'
		| 'UPGRADE_TO_SUBS'
		| 'COPY_LINK'
		| 'REMIX_MEDIA'
		| 'USE_TEMPLATE',
	opts: { buttonText?: string; url?: string } = {}
): object =>
	richSingleLayout({
		cta_text: String(opts.buttonText ?? ''),
		cta_type: actionType,
		...(opts.url ? { cta_url: String(opts.url) } : {}),
		__typename: 'GenAIFooterActionPrimitive'
	})

/** File allegato */
export const fileSection = (
	url: string,
	opts: {
		title?: string
		fileExtension?: string
		fileLength?: number
		pageCount?: number
		previewImage?: { url: string; mime_type: string }
	} = {}
): object => {
	if (!url) {
		throw new Error('richLayouts: fileSection requires a non-empty url')
	}

	return richSingleLayout({
		title: opts.title ?? '',
		url,
		file_extension: String(opts.fileExtension ?? '').replace(/^\./, ''),
		file_length: Number(opts.fileLength) || 0,
		...(opts.pageCount !== undefined ? { page_count: Number(opts.pageCount) || 0 } : {}),
		...(opts.previewImage ? { preview_image: opts.previewImage } : {}),
		__typename: 'GenAIFilePrimitive'
	})
}

/** Link a file */
export const fileLinkSection = (
	url: string,
	opts: {
		title?: string
		fileExtension?: string
		fileLength?: number
		pageCount?: number
		previewImage?: { url: string; mime_type: string }
	} = {}
): object => {
	if (!url) {
		throw new Error('richLayouts: fileLinkSection requires a non-empty url')
	}

	return richSingleLayout({
		title: opts.title ?? '',
		url,
		file_extension: String(opts.fileExtension ?? '').replace(/^\./, ''),
		file_length: Number(opts.fileLength) || 0,
		...(opts.pageCount !== undefined ? { page_count: Number(opts.pageCount) || 0 } : {}),
		...(opts.previewImage ? { preview_image: opts.previewImage } : {}),
		__typename: 'GenAIFileLinkPrimitive'
	})
}

/** HTML / mini-app (rendering client-dipendente) */
export const htmlSection = (
	html: string,
	opts: { trustedSources?: string[]; height?: number; typename?: string } = {}
): object => {
	if (typeof html !== 'string' || html.trim() === '') {
		throw new Error('richLayouts: htmlSection requires a non-empty HTML string')
	}

	const payload =
		opts.height === undefined
			? html
			: `<style>html,body{margin:0;padding:0;height:${opts.height}px;max-height:${opts.height}px;overflow:hidden}</style>${html}`
	return richSingleLayout({
		payload,
		trusted_sources: (opts.trustedSources ?? []).map(String),
		__typename: opts.typename ?? 'GenAIaeacdsnwHtmlPrimitive'
	})
}

/** Widget Bloks / A2UI */
export const bloksSection = (
	type: string,
	data: string | object,
	opts: { uuid?: string; initialResponse?: string; versioningId?: string } = {}
): object => {
	if (!type || typeof type !== 'string') {
		throw new Error('richLayouts: bloksSection requires a non-empty bloks type')
	}

	const payload = typeof data === 'string' ? data : JSON.stringify(data)
	return richSingleLayout({
		type,
		data: payload,
		uuid: opts.uuid ?? randomUUID(),
		initial_response: String(opts.initialResponse ?? ''),
		versioning_id: String(opts.versioningId ?? ''),
		__typename: 'FOABloksPrimitive'
	})
}

/** Suggerimento di follow-up (pill) */
export const suggestSection = (promptText: string): object =>
	richSingleLayout({
		prompt_text: String(promptText),
		prompt_type: 'SUGGESTED_PROMPT',
		__typename: 'GenAIFollowUpSuggestionPillPrimitive'
	})

/** Metadata testuale (es. disclaimer / titolo bot) */
export const metadataSection = (text: string): object =>
	richSingleLayout({ text, __typename: 'GenAIMetadataTextPrimitive' })

/** Escape hatch generico per qualsiasi typename di primitive */
export const customSection = (typename: string, fields: RichPrimitive, layout: RichLayoutName = 'Single'): object => {
	if (!typename || typeof typename !== 'string') {
		throw new Error('richLayouts: customSection requires a non-empty typename')
	}

	const base: RichPrimitive = { ...fields, __typename: typename }
	if (layout === 'Single') {
		return richSingleLayout(base)
	}

	return richMultiLayout(layout, [base])
}

/** Tipi inline entity supportati (read-only, per documentazione/typing) */
export const RichInlineEntityType = {
	GenAIInlineLinkItem: 'GenAIInlineLinkItem',
	GenAIDeeplinkItem: 'GenAIDeeplinkItem',
	GenAISearchCitationItem: 'GenAISearchCitationItem',
	GenAILatexItem: 'GenAILatexItem'
} as const

export type RichInlineEntityTypeName = (typeof RichInlineEntityType)[keyof typeof RichInlineEntityType]
