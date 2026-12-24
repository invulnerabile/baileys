import type { AnyMessageContent } from '../Types'
import type {
	InteractiveCarouselCard,
	InteractiveHeader,
	InteractiveMessageOptions,
	NativeFlowButton,
	NativeFlowListSection
} from '../Types/Interactive'

/**
 * A button in the short form used by bots written for other forks
 * (`{ text, id }`, `{ text, copy }`, `{ text, url }`, `{ text, call }`, `{ text, sections }`).
 */
export type ShorthandButton = {
	text?: string
	title?: string
	id?: string
	copy?: string
	url?: string
	call?: string
	sections?: Array<{
		title?: string
		highlight_label?: string
		highlightLabel?: string
		rows: Array<{ id: string; title: string; description?: string; header?: string }>
	}>
	name?: string
	buttonParamsJson?: string
	params?: Record<string, unknown>
	[key: string]: unknown
}

type ShorthandCard = {
	image?: InteractiveHeader['image']
	video?: InteractiveHeader['video']
	title?: string
	caption?: string
	text?: string
	body?: string
	footer?: string
	nativeFlow?: ShorthandButton[]
	buttons?: ShorthandButton[]
}

/** Keys read by the conversion; everything else (mentions, contextInfo, viewOnce…) is kept */
const SHORTHAND_KEYS = [
	'text',
	'caption',
	'footer',
	'title',
	'subtitle',
	'image',
	'video',
	'document',
	'mimetype',
	'fileName',
	'jpegThumbnail',
	'nativeFlow',
	'buttons',
	'cards',
	'optionText',
	'optionTitle',
	'interactiveAsTemplate'
]

const isProtoButton = (button: unknown) =>
	!!button && typeof button === 'object' && ('buttonId' in button || 'buttonText' in button)

export const toNativeFlowButton = (button: ShorthandButton): NativeFlowButton => {
	const text = String(button.text ?? button.title ?? '')
	if (button.name) {
		return { name: button.name, buttonParamsJson: button.buttonParamsJson, params: button.params }
	}

	if (Array.isArray(button.sections)) {
		const sections: NativeFlowListSection[] = button.sections.map(section => ({
			title: section.title,
			highlightLabel: section.highlightLabel ?? section.highlight_label,
			rows: section.rows.map(row => ({
				id: row.id,
				title: row.title,
				description: row.description,
				header: row.header
			}))
		}))
		return { type: 'single_select', title: text, sections }
	}

	if (button.copy !== undefined) return { type: 'cta_copy', text, code: String(button.copy) }
	if (button.url !== undefined) return { type: 'cta_url', text, url: String(button.url) }
	if (button.call !== undefined) return { type: 'cta_call', text, phoneNumber: String(button.call) }
	return { type: 'quick_reply', text, id: String(button.id ?? text) }
}

const headerOf = (source: Record<string, any>): InteractiveHeader | undefined => {
	const header: InteractiveHeader = {}
	if (source.image) header.image = source.image
	else if (source.video) header.video = source.video
	else if (source.document) {
		header.document = source.document
		if (source.mimetype) header.mimetype = source.mimetype
		if (source.fileName) header.fileName = source.fileName
	}

	if (typeof source.title === 'string') header.title = source.title
	if (typeof source.subtitle === 'string') header.subtitle = source.subtitle
	if (source.jpegThumbnail) header.jpegThumbnail = source.jpegThumbnail
	return Object.keys(header).length ? header : undefined
}

/**
 * Turns the short interactive form used by other forks into `interactive`:
 * `{ text | caption, footer, image?, nativeFlow: [...] }`, `{ ..., buttons: [{ text, id }] }`
 * and `{ text, cards: [...] }`. Content in any other form is returned as it is.
 */
export const expandShorthandContent = (content: AnyMessageContent): AnyMessageContent => {
	if (!content || typeof content !== 'object' || 'interactive' in content) return content
	const source = content as Record<string, any>
	const flow: ShorthandButton[] | undefined = Array.isArray(source.nativeFlow)
		? source.nativeFlow
		: Array.isArray(source.buttons) && source.buttons.length && !source.buttons.some(isProtoButton)
			? source.buttons
			: undefined
	const cards: ShorthandCard[] | undefined =
		Array.isArray(source.cards) && source.cards.length ? source.cards : undefined
	if (!flow?.length && !cards) return content

	const rest: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(source)) {
		if (!SHORTHAND_KEYS.includes(key)) rest[key] = value
	}

	const interactive: InteractiveMessageOptions = {}
	const body = source.text ?? source.caption
	if (typeof body === 'string') interactive.body = body
	if (typeof source.footer === 'string') interactive.footer = source.footer

	if (cards) {
		interactive.carousel = {
			cards: cards.map(
				(card): InteractiveCarouselCard => ({
					header: headerOf(card) ?? {},
					body: card.caption ?? card.text ?? card.body,
					footer: card.footer,
					buttons: (card.nativeFlow ?? card.buttons ?? []).map(toNativeFlowButton)
				})
			)
		}
	} else {
		const header = headerOf(source)
		if (header) interactive.header = header
		interactive.nativeFlow = { buttons: flow!.map(toNativeFlowButton) }
		if (typeof source.optionText === 'string') {
			interactive.nativeFlow.bottomSheet = {
				buttonText: source.optionText,
				title: typeof source.optionTitle === 'string' ? source.optionTitle : source.optionText,
				inlineButtons: 0
			}
		}
	}

	return { ...rest, interactive } as AnyMessageContent
}
