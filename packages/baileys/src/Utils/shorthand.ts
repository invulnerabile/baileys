import { Boom } from '@hapi/boom'
import type { AnyMessageContent } from '../Types'
import type {
	InteractiveCarouselCard,
	InteractiveHeader,
	InteractiveMessageOptions,
	NativeFlowBottomSheet,
	NativeFlowButton,
	NativeFlowButtonIcon,
	NativeFlowDivider,
	NativeFlowListRow,
	NativeFlowListSection
} from '../Types/Interactive'

/** A row of a list in the short form. A string is both the text of the row and the ID you get back. */
export type ShorthandRow = string | NativeFlowListRow

/**
 * A button in the short form used by bots written for other forks
 * (`{ text, id }`, `{ text, copy }`, `{ text, url }`, `{ text, call }`, `{ text, rows }`, `{ text, sections }`).
 */
export type ShorthandButton = {
	text?: string
	title?: string
	id?: string
	copy?: string
	url?: string
	call?: string
	/** The rows of a list, when it needs no groups. */
	rows?: ShorthandRow[]
	/** The rows of a list, in groups. */
	sections?: Array<{
		title?: string
		highlight_label?: string
		highlightLabel?: string
		rows: ShorthandRow[]
	}>
	icon?: NativeFlowButtonIcon
	name?: string
	buttonParamsJson?: string
	params?: Record<string, unknown>
	[key: string]: unknown
}

/** Between two buttons, starts a new group in the sheet */
const DIVIDER = '---'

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

type ShorthandEntry = ShorthandButton | typeof DIVIDER

/** The bottom sheet in the short form, see {@link NativeFlowBottomSheet} */
export type ShorthandSheet = {
	/** The text on the button that opens the sheet. */
	text: string
	/** The title at the top of the sheet. The same as `text` when missing. */
	title?: string
	/** How many buttons, from the first, also stay in the message. */
	outside?: number
	/** The indices, from 0, of the buttons that start a new group. `'---'` between two buttons does the same. */
	dividers?: number[]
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
	'sheet',
	'repliesTitle',
	'location',
	'interactiveAsTemplate'
]

const isProtoButton = (button: unknown) =>
	!!button && typeof button === 'object' && ('buttonId' in button || 'buttonText' in button)

const toListRow = (row: ShorthandRow): NativeFlowListRow =>
	typeof row === 'string'
		? { id: row, title: row }
		: { id: row.id, title: row.title, description: row.description, header: row.header }

export const toNativeFlowButton = (button: ShorthandButton): NativeFlowButton => {
	if (!button || typeof button !== 'object') {
		throw new Boom(`"${button}" is not a button; use { text, id }, or '${DIVIDER}' between the buttons of a sheet`, {
			statusCode: 400
		})
	}

	const text = String(button.text ?? button.title ?? '')
	const icon = button.icon ? { icon: String(button.icon).toLowerCase() as NativeFlowButtonIcon } : {}
	if (button.name) {
		return { name: button.name, buttonParamsJson: button.buttonParamsJson, params: button.params }
	}

	if (button.rows && button.sections) {
		throw new Boom('Set rows or sections in a button, not both', { statusCode: 400 })
	}

	const groups = button.rows ? [{ rows: button.rows }] : button.sections
	if (Array.isArray(groups)) {
		const sections = groups.map(
			(section: NonNullable<ShorthandButton['sections']>[number]): NativeFlowListSection => ({
				title: section.title,
				highlightLabel: section.highlightLabel ?? section.highlight_label,
				rows: section.rows.map(toListRow)
			})
		)
		return { type: 'single_select', title: text, sections, ...icon }
	}

	if (button.copy !== undefined) return { type: 'cta_copy', text, code: String(button.copy), ...icon }
	if (button.url !== undefined) return { type: 'cta_url', text, url: String(button.url), ...icon }
	if (button.call !== undefined) return { type: 'cta_call', text, phoneNumber: String(button.call), ...icon }
	return { type: 'quick_reply', text, id: String(button.id ?? text), ...icon }
}

const toFlowEntry = (entry: ShorthandEntry): NativeFlowButton | NativeFlowDivider =>
	entry === DIVIDER ? { type: 'divider' } : toNativeFlowButton(entry)

const toBottomSheet = (sheet: ShorthandSheet | string): NativeFlowBottomSheet => {
	const { text, title, ...rest }: ShorthandSheet = typeof sheet === 'string' ? { text: sheet } : sheet
	const wrong = Object.keys(rest).find(key => key !== 'outside' && key !== 'dividers')
	if (wrong) {
		throw new Boom(`Unknown key "${wrong}" in sheet; use text, title, outside, dividers`, { statusCode: 400 })
	}

	if (!text) {
		throw new Boom('sheet needs text, the label of the button that opens it', { statusCode: 400 })
	}

	return { buttonText: text, title: title || text, ...rest }
}

const headerOf = (source: Record<string, any>): InteractiveHeader | undefined => {
	const header: InteractiveHeader = {}
	if (source.image) header.image = source.image
	else if (source.video) header.video = source.video
	else if (source.document) {
		header.document = source.document
		if (source.mimetype) header.mimetype = source.mimetype
		if (source.fileName) header.fileName = source.fileName
	} else if (source.location) header.location = source.location

	if (typeof source.title === 'string') header.title = source.title
	if (typeof source.subtitle === 'string') header.subtitle = source.subtitle
	if (source.jpegThumbnail) header.jpegThumbnail = source.jpegThumbnail
	return Object.keys(header).length ? header : undefined
}

/**
 * Turns the short interactive form used by other forks into `interactive`:
 * `{ text | caption, footer, image?, nativeFlow: [...] }`, `{ ..., buttons: [{ text, id }] }`
 * and `{ text, cards: [...] }`. `sheet: 'Open'` or `{ text, title, outside, dividers }` puts the buttons in a
 * bottom sheet, where `'---'` between two buttons starts a new group. Content in any other form is returned as it is.
 */
export const expandShorthandContent = (content: AnyMessageContent): AnyMessageContent => {
	if (!content || typeof content !== 'object' || 'interactive' in content) return content
	const source = content as Record<string, any>
	const flow: ShorthandEntry[] | undefined = Array.isArray(source.nativeFlow)
		? source.nativeFlow
		: Array.isArray(source.buttons) && source.buttons.length && !source.buttons.some(isProtoButton)
			? source.buttons
			: undefined
	const cards: ShorthandCard[] | undefined =
		Array.isArray(source.cards) && source.cards.length ? source.cards : undefined
	if (source.sheet && (cards || !flow?.length)) {
		throw new Boom('sheet needs buttons, in nativeFlow or buttons', { statusCode: 400 })
	}

	if (source.sheet && source.optionText) {
		throw new Boom('Set sheet or optionText, not both', { statusCode: 400 })
	}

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
		interactive.nativeFlow = { buttons: flow!.map(toFlowEntry) }
		if (source.repliesTitle !== undefined) interactive.nativeFlow.repliesTitle = source.repliesTitle
		if (source.sheet) {
			interactive.nativeFlow.bottomSheet = toBottomSheet(source.sheet)
		} else if (typeof source.optionText === 'string') {
			interactive.nativeFlow.bottomSheet = {
				buttonText: source.optionText,
				title: typeof source.optionTitle === 'string' ? source.optionTitle : source.optionText,
				inlineButtons: 0
			}
		}
	}

	return { ...rest, interactive } as AnyMessageContent
}
