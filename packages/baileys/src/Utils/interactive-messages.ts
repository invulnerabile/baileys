import { Boom } from '@hapi/boom'
import { randomUUID } from 'crypto'
import { proto } from 'protococktail'
import type {
	ButtonsHeader,
	InteractiveHeader,
	InteractiveMessageOptions,
	InteractiveResponse,
	ListOptions,
	ListSection,
	NativeFlowBottomSheet,
	NativeFlowButton,
	NativeFlowButtonIcon,
	NativeFlowDivider,
	NativeFlowListRow,
	NativeFlowListSection,
	NativeFlowOptions,
	NativeFlowResponseOptions,
	PaymentButton,
	ReplyButton,
	ReplyButtonsOptions,
	TemplateButton,
	TemplateOptions,
	WAMediaUpload,
	WAMessage,
	WAMessageContent
} from '../Types'
import { type BinaryNode, jidDecode } from '../WABinary'
import { buildFormNativeFlow, FORM_NATIVE_FLOW, parseFormAnswers } from './form-message'
import { getFutureProofMessage } from './future-proof-message'
import type { ILogger } from './logger'
import { buildPaymentButton } from './payment-buttons'

/**
 * Native flow name for a button name, as WA Web maps it
 * (WAWebBizTemplateAndInteractiveMessagesUtils.getNativeFlowNameByButtonName).
 */
const BUTTON_NAME_TO_NATIVE_FLOW: { readonly [name: string]: string } = {
	offer_payment_account: 'offer_payment_account',
	review_and_pay: 'order_details',
	payment_info: 'payment_info',
	br_payment_state: 'br_payment_state',
	review_order: 'order_status',
	order_status: 'order_status',
	payment_status: 'payment_status',
	payment_method: 'payment_method',
	open_webview: 'message_with_link',
	message_with_link_status: 'message_with_link_status',
	cta_url: 'cta_url',
	cta_call: 'cta_call',
	quick_reply: 'quick_reply',
	catalog_message: 'catalog_message',
	cta_catalog: 'cta_catalog',
	cta_copy: 'cta_copy',
	galaxy_message: 'galaxy_message',
	payment_reminder: 'payment_reminder',
	booking_confirmation: 'booking_confirmation',
	booking_status: 'booking_confirmation',
	call_permission_request: 'call_permission_request',
	payment_request: 'payment_request',
	api_signup: 'api_signup',
	inapp_signup: 'inapp_signup',
	cta_app: 'cta_app',
	form_message: 'form_message'
}

/** The `<biz>` flow name that accepts any button set on the receiving side */
const MIXED_NATIVE_FLOW = 'mixed'

/** The button that opens a list */
const LIST_NATIVE_FLOW = 'single_select'

/** The `<biz>` flow name iPhone wants for a list. It hides a list sent as `mixed`. */
const LIST_BIZ_FLOW = 'menu_options'

/**
 * The buttons that phones refuse inside `mixed`, with the `<biz>` flow name each one wants. iPhone hides
 * the whole message when the name doesn't match, so these buttons can't share a message with others.
 */
const OWN_BIZ_FLOWS: { readonly [name: string]: string } = {
	[LIST_NATIVE_FLOW]: LIST_BIZ_FLOW,
	send_location: 'location_request_message',
	address_message: 'address_message',
	call_permission_request: 'call_permission_request',
	request_contact_info: 'request_contact_info',
	catalog_message: 'catalog_message',
	cta_catalog: 'cta_catalog',
	mpm: 'mpm'
}

/** The buttons iPhone always reports as unsupported. Android gives them a text only in payment reminders. */
const REMINDER_NATIVE_FLOWS: ReadonlySet<string> = new Set(['cta_reminder', 'cta_cancel_reminder'])

/** The current version of the messages that open a Flow. Android ignores the button without one. */
const FLOW_MESSAGE_VERSION = '3'

/** The flow of a copy button */
const COPY_NATIVE_FLOW = 'cta_copy'

const MAX_QUICK_REPLY_BUTTONS = 10
const MAX_CTA_BUTTONS = 3

/** With one more, iPhone hides the whole message */
const MAX_NATIVE_FLOW_BUTTONS = 20

/** The button of the list that holds several quick replies, unless `repliesTitle` is set */
const DEFAULT_REPLIES_TITLE = 'Menu'

/** Uploads one media item and returns the message content holding it. */
export type InteractiveMediaPreparer = (
	media:
		| { image: WAMediaUpload }
		| { video: WAMediaUpload }
		| { document: WAMediaUpload; mimetype: string; fileName?: string }
) => Promise<WAMessageContent>

const badRequest = (message: string) => new Boom(message, { statusCode: 400 })

/** Every key of `T`: a key missing here, or one too many, doesn't compile */
const keysOf = <T>(keys: Record<keyof T, true>) => Object.keys(keys)

type TypedButton<Type extends string> = Extract<NativeFlowButton, { type: Type }>

const INTERACTIVE_KEYS = keysOf<InteractiveMessageOptions>({
	body: true,
	footer: true,
	header: true,
	nativeFlow: true,
	form: true,
	carousel: true
})
const HEADER_KEYS = keysOf<InteractiveHeader>({
	title: true,
	subtitle: true,
	jpegThumbnail: true,
	image: true,
	video: true,
	document: true,
	mimetype: true,
	fileName: true,
	location: true
})
const NATIVE_FLOW_KEYS = keysOf<NativeFlowOptions>({
	buttons: true,
	bottomSheet: true,
	repliesTitle: true,
	hosted: true,
	messageParamsJson: true,
	limitedTimeOffer: true,
	messageVersion: true,
	copyButtonFormat: true,
	bizMode: true
})
const BOTTOM_SHEET_KEYS = keysOf<NativeFlowBottomSheet>({
	buttonText: true,
	title: true,
	outside: true,
	dividers: true,
	inlineButtons: true
})
const SECTION_KEYS = keysOf<NativeFlowListSection>({ title: true, highlightLabel: true, rows: true })
const ROW_KEYS = keysOf<NativeFlowListRow>({ id: true, title: true, description: true, header: true })
const RAW_BUTTON_KEYS = keysOf<Exclude<NativeFlowButton, { type: string }>>({
	name: true,
	buttonParamsJson: true,
	params: true
})
const BUTTON_KEYS: { readonly [type: string]: string[] } = {
	quick_reply: keysOf<TypedButton<'quick_reply'>>({ type: true, id: true, text: true, icon: true }),
	cta_url: keysOf<TypedButton<'cta_url'>>({
		type: true,
		text: true,
		url: true,
		merchantUrl: true,
		icon: true,
		webview: true
	}),
	cta_call: keysOf<TypedButton<'cta_call'>>({ type: true, text: true, phoneNumber: true, icon: true }),
	cta_copy: keysOf<TypedButton<'cta_copy'>>({ type: true, text: true, code: true, icon: true }),
	single_select: keysOf<TypedButton<'single_select'>>({ type: true, title: true, sections: true, icon: true }),
	send_location: keysOf<TypedButton<'send_location'>>({ type: true, text: true }),
	flow: keysOf<TypedButton<'flow'>>({
		type: true,
		text: true,
		flowId: true,
		flowToken: true,
		action: true,
		screen: true,
		data: true,
		mode: true,
		icon: true,
		messageVersion: true
	})
}

/** Refuses a key nothing reads: it is a typo, and the message would go out without what it meant */
const checkKeys = (where: string, value: object, known: readonly string[]) => {
	const wrong = Object.entries(value).find(([key, entry]) => entry !== undefined && !known.includes(key))
	if (wrong) {
		throw badRequest(`Unknown key "${wrong[0]}" in ${where}; use ${known.join(', ')}`)
	}
}

/** Refuses a value without one of the fields phones need */
const checkRequired = <T extends object>(where: string, value: T, required: readonly (keyof T & string)[]) => {
	const missing = required.find(key => value[key] === undefined || value[key] === null || value[key] === '')
	if (missing) {
		throw badRequest(`${where} needs ${missing}`)
	}
}

/** The parameters of an icon. Android shows `default` only next to `has_multiple_buttons`. */
const iconParams = (icon: NativeFlowButtonIcon | undefined) =>
	icon ? { icon, ...(icon === 'default' ? { has_multiple_buttons: true } : {}) } : {}

const buildFlowButtonParams = (button: Extract<NativeFlowButton, { type: 'flow' }>) => {
	const { text, flowId, screen, data, action = 'navigate' } = button
	if (!text || !flowId) {
		throw new Boom('A flow button needs text and flowId', { statusCode: 400 })
	}

	if ((data || screen) && action !== 'navigate') {
		throw new Boom('screen and data of a flow button work only with action navigate', { statusCode: 400 })
	}

	if (data && !screen) {
		throw new Boom('A flow button with data needs the screen it is for', { statusCode: 400 })
	}

	return {
		flow_message_version: button.messageVersion ?? FLOW_MESSAGE_VERSION,
		flow_token: button.flowToken ?? randomUUID(),
		flow_id: flowId,
		flow_cta: text,
		flow_action: action,
		...(screen ? { flow_action_payload: { screen, ...(data ? { data } : {}) } } : {}),
		...(button.mode ? { mode: button.mode } : {}),
		...(button.icon ? { has_cta_icon: true, ...iconParams(button.icon) } : {})
	}
}

/**
 * Builds one button.
 *
 * @param button - the button
 * @returns the button in WhatsApp's format
 * @throws `Boom` 400 if a field is missing or unknown
 */
export const buildNativeFlowButton = (
	button: NativeFlowButton
): proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton => {
	if (!('type' in button)) {
		checkKeys(`the ${button.name} button`, button, RAW_BUTTON_KEYS)
		return {
			name: button.name,
			buttonParamsJson: button.buttonParamsJson ?? JSON.stringify(button.params ?? {})
		}
	}

	if (Object.prototype.hasOwnProperty.call(BUTTON_KEYS, button.type)) {
		checkKeys(`the ${button.type} button`, button, BUTTON_KEYS[button.type]!)
	}

	switch (button.type) {
		case 'quick_reply':
			checkRequired('A quick_reply button', button, ['text', 'id'])
			return {
				name: 'quick_reply',
				buttonParamsJson: JSON.stringify({ display_text: button.text, id: button.id, ...iconParams(button.icon) })
			}
		case 'cta_url':
			checkRequired('A cta_url button', button, ['text', 'url'])
			return {
				name: 'cta_url',
				buttonParamsJson: JSON.stringify({
					display_text: button.text,
					url: button.url,
					...(button.merchantUrl ? { merchant_url: button.merchantUrl } : {}),
					...iconParams(button.icon),
					...(button.webview ? { webview_interaction: true } : {})
				})
			}
		case 'cta_call':
			checkRequired('A cta_call button', button, ['text', 'phoneNumber'])
			return {
				name: 'cta_call',
				buttonParamsJson: JSON.stringify({
					display_text: button.text,
					phone_number: button.phoneNumber,
					...iconParams(button.icon)
				})
			}
		case 'cta_copy':
			checkRequired('A cta_copy button', button, ['text', 'code'])
			return {
				name: 'cta_copy',
				buttonParamsJson: JSON.stringify({
					display_text: button.text,
					copy_code: button.code,
					...iconParams(button.icon)
				})
			}
		case 'single_select':
			checkRequired('A single_select button', button, ['title', 'sections'])
			if (!button.sections.some(section => section.rows.length)) {
				throw new Boom('single_select needs at least one row', { statusCode: 400 })
			}

			for (const section of button.sections) {
				checkKeys('a section of a single_select', section, SECTION_KEYS)
				for (const row of section.rows) {
					checkKeys('a row of a single_select', row, ROW_KEYS)
					checkRequired('A row of a single_select', row, ['id', 'title'])
				}
			}

			return {
				name: 'single_select',
				buttonParamsJson: JSON.stringify({
					title: button.title,
					sections: button.sections.map(section => ({
						title: section.title,
						...(section.highlightLabel ? { highlight_label: section.highlightLabel } : {}),
						rows: section.rows.map(row => ({
							header: row.header ?? '',
							title: row.title,
							description: row.description ?? '',
							id: row.id
						}))
					})),
					...iconParams(button.icon)
				})
			}
		case 'send_location':
			return {
				name: 'send_location',
				buttonParamsJson: JSON.stringify(button.text ? { display_text: button.text } : {})
			}
		case 'flow':
			return { name: 'galaxy_message', buttonParamsJson: JSON.stringify(buildFlowButtonParams(button)) }
		case 'pix_key':
		case 'review_and_pay':
		case 'order_status':
		case 'payment_request':
		case 'payment_reminder': {
			const { name, params } = buildPaymentButton(button)
			return { name, buttonParamsJson: JSON.stringify(params) }
		}

		default:
			throw new Boom(
				`Unknown native flow button type "${(button as { type: string }).type}"; use list for a menu, or pass { name, params } for another flow`,
				{ statusCode: 400 }
			)
	}
}

/**
 * Flows WA Web renders next to other buttons
 * (WAWebBizTemplateAndInteractiveMessagesUtils.supportedNativeFlowButtonNamesForInteractiveMsg)
 */
const GROUPABLE_NATIVE_FLOWS: ReadonlySet<string> = new Set([
	'quick_reply',
	'cta_call',
	'cta_url',
	'cta_catalog',
	'catalog_message',
	'cta_copy',
	'galaxy_message',
	'order_status',
	'payment_reminder',
	'booking_confirmation',
	'payment_request',
	'api_signup',
	'inapp_signup',
	'cta_app',
	'form_message'
])

/**
 * Whether buttons break the grouping WhatsApp requires: quick replies only (up to 10) or
 * call-to-action buttons only (up to 3), and every button after the first a flow WA Web groups.
 * WA Web derives no flow name for such a message and does not render it
 * (WAWebBizTemplateAndInteractiveMessagesUtils.buttonsViolateButtonImprovementsConstraints).
 */
const nativeFlowButtonsBreakGrouping = (
	buttons: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[]
): boolean => {
	const first = buttons[0]
	if (!first) {
		return false
	}

	const firstIsQuickReply = first.name === 'quick_reply'
	if (buttons.length > (firstIsQuickReply ? MAX_QUICK_REPLY_BUTTONS : MAX_CTA_BUTTONS)) {
		return true
	}

	return buttons.slice(1).some(button => {
		const flow = knownNativeFlow(button.name)
		return (
			(flow !== undefined && !GROUPABLE_NATIVE_FLOWS.has(flow)) || (button.name === 'quick_reply') !== firstIsQuickReply
		)
	})
}

/** The shape a caller chose for the name of the flow in the `<biz>` node */
type NamedBizMode = 'merchant' | 'interactive'

/** Kept beside the message, so the choice also applies when a retry sends the same message again */
const bizModes = new WeakMap<proto.Message.IInteractiveMessage, NamedBizMode | 'compat'>()

/**
 * Flows that go out under their own name unless the caller chose a `bizMode`: forms, and the payment flows
 * Android drops without a notice under the name `mixed`. `payment_request` and `order_status` are fine as `mixed`.
 */
const NAMED_FLOWS: ReadonlySet<string> = new Set([
	FORM_NATIVE_FLOW,
	'order_details',
	'payment_info',
	'payment_reminder',
	'payment_status',
	'payment_method'
])

const firstNativeFlow = (message: proto.Message.IInteractiveMessage) =>
	knownNativeFlow(message.nativeFlowMessage?.buttons?.[0]?.name)

/** The caller's choice, or else what the first button needs. It depends on the message only, so retries agree. */
const getBizMode = (message: proto.Message.IInteractiveMessage): NamedBizMode | 'compat' =>
	bizModes.get(message) ?? (NAMED_FLOWS.has(firstNativeFlow(message) ?? '') ? 'interactive' : 'compat')

/** Interactive messages whose caller opted out of automatic per-device `cta_copy` patching */
const noHybridInteractivePatch = new WeakSet<proto.Message.IInteractiveMessage>()

/**
 * An explicitly named flow takes its name from the first button only, as in
 * WAWebE2EProtoUtils.getBizNativeFlowName. A name that can't be derived is an error, never a placeholder.
 */
const assertNamedBizFlow = (
	mode: NamedBizMode,
	buttons: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[]
) => {
	if (!knownNativeFlow(buttons[0]?.name)) {
		throw new Boom(`bizMode "${mode}" needs a first button with a known flow, for example review_and_pay`, {
			statusCode: 400
		})
	}

	if (nativeFlowButtonsBreakGrouping(buttons)) {
		throw new Boom(`bizMode "${mode}" needs buttons that WhatsApp shows together; "${buttons[0]!.name}" comes first`, {
			statusCode: 400
		})
	}
}

const checkNativeFlowButtonGrouping = (
	buttons: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[],
	logger?: ILogger
) => {
	if (nativeFlowButtonsBreakGrouping(buttons)) {
		logger?.warn(
			{ count: buttons.length, names: buttons.map(b => b.name) },
			'native flow buttons break WhatsApp grouping rules; recipients may not see this message'
		)
	}
}

type NativeFlowProtoButton = proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton

const isListButton = (button: NativeFlowProtoButton) => button.name === LIST_NATIVE_FLOW

const isReplyButton = (button: NativeFlowProtoButton) => button.name === 'quick_reply'

/**
 * Tells whether a message has a button that opens a list. Such a message can't be view once: phones hide it.
 *
 * @param content - the message content
 */
export const hasListButton = (content: WAMessageContent) =>
	!!content.interactiveMessage?.nativeFlowMessage?.buttons?.some(isListButton)

/** The `<biz>` flow name phones want for a button */
const bizFlowOf = ({ name }: NativeFlowProtoButton) =>
	name && Object.prototype.hasOwnProperty.call(OWN_BIZ_FLOWS, name) ? OWN_BIZ_FLOWS[name]! : MIXED_NATIVE_FLOW

/** The row that does what a quick reply does: the answer carries the same ID */
const replyToRow = ({ buttonParamsJson }: NativeFlowProtoButton) => {
	let params: { id?: string; display_text?: string }
	try {
		params = JSON.parse(buttonParamsJson || '{}')
	} catch {
		throw badRequest('The buttonParamsJson of a quick_reply is not valid JSON')
	}

	const { id, display_text: title } = params
	checkRequired('A quick_reply next to a single_select', { id, display_text: title }, ['display_text', 'id'])
	return { header: '', title, description: '', id }
}

/**
 * iPhone shows a list only next to other lists, so the quick replies of the message become the rows of one
 * more list, where the first of them was. The sheet follows: its indices count the new buttons.
 */
const gatherReplies = (
	buttons: NativeFlowProtoButton[],
	bottomSheet: NativeFlowBottomSheet | undefined,
	repliesTitle: string | undefined
): { buttons: NativeFlowProtoButton[]; bottomSheet?: NativeFlowBottomSheet } => {
	if (!buttons.some(isListButton) || buttons.every(isListButton)) {
		return { buttons, bottomSheet }
	}

	const other = buttons.find(button => !isListButton(button) && !isReplyButton(button))
	if (other) {
		throw badRequest(
			`iPhone hides a message that has a single_select next to a ${other.name} button; send them in two messages`
		)
	}

	const rows = buttons.filter(isReplyButton).map(replyToRow)
	const title = repliesTitle || (rows.length === 1 ? rows[0]!.title : DEFAULT_REPLIES_TITLE)
	const replies = {
		name: LIST_NATIVE_FLOW,
		buttonParamsJson: JSON.stringify({ title, sections: [{ title: '', rows }] })
	}
	const firstReply = buttons.findIndex(isReplyButton)
	const kept = buttons
		.map((button, index) => ({ button: index === firstReply ? replies : button, index }))
		.filter(({ button }) => isListButton(button))
	const moved = (index: number) => kept.filter(entry => entry.index < index).length
	return {
		buttons: kept.map(({ button }) => button),
		bottomSheet: bottomSheet && {
			buttonText: bottomSheet.buttonText,
			title: bottomSheet.title,
			outside: moved(buttonsOutside(bottomSheet)),
			dividers: [...new Set(bottomSheet.dividers?.map(moved))]
		}
	}
}

const checkNativeFlowButtons = (
	options: InteractiveMessageOptions,
	buttons: NativeFlowProtoButton[],
	logger?: ILogger
) => {
	const names = buttons.map(b => b.name)
	if (names.some(name => name && REMINDER_NATIVE_FLOWS.has(name))) {
		logger?.warn(
			{ names },
			'iPhone never shows cta_reminder and Android shows it without text; send an event with reminderOffsetSec instead'
		)
	}

	const alone = buttons.find(button => !isListButton(button) && bizFlowOf(button) !== MIXED_NATIVE_FLOW)
	if (alone && new Set(buttons.map(bizFlowOf)).size > 1) {
		logger?.warn({ names }, `iPhone hides a message that has ${alone.name} next to other buttons; send it alone`)
	}

	if (!buttons.some(isListButton) && !options.nativeFlow?.bottomSheet) {
		// a sheet takes any mix of buttons, the grouping rules apply to buttons shown in the message
		checkNativeFlowButtonGrouping(buttons, logger)
	}
}

const buildInteractiveHeader = async (
	header: InteractiveHeader,
	prepareMedia: InteractiveMediaPreparer
): Promise<proto.Message.InteractiveMessage.IHeader> => {
	checkKeys('the header', header, HEADER_KEYS)
	const media = [header.image, header.video, header.document, header.location].filter(m => m !== undefined)
	if (media.length > 1) {
		throw new Boom('An interactive header can carry only one of image, video, document or location', {
			statusCode: 400
		})
	}

	const result: proto.Message.InteractiveMessage.IHeader = {
		title: header.title,
		subtitle: header.subtitle,
		hasMediaAttachment: media.length === 1
	}

	if (header.image) {
		result.imageMessage = (await prepareMedia({ image: header.image })).imageMessage
	} else if (header.video) {
		result.videoMessage = (await prepareMedia({ video: header.video })).videoMessage
	} else if (header.document) {
		if (!header.mimetype) {
			throw new Boom('A document header needs a mimetype', { statusCode: 400 })
		}

		result.documentMessage = (
			await prepareMedia({ document: header.document, mimetype: header.mimetype, fileName: header.fileName })
		).documentMessage
	} else if (header.location) {
		result.locationMessage = header.location
	} else if (header.jpegThumbnail) {
		result.jpegThumbnail = header.jpegThumbnail
	}

	return result
}

/**
 * How many buttons stay in the message. Both apps read a limit below 1 as 1, and count in it the button that
 * opens the sheet (Android: InteractiveButtonsRowContentLayout draws `limit - 1` of them).
 */
const buttonsOutside = ({ outside, inlineButtons }: NativeFlowBottomSheet) =>
	outside ?? Math.max(inlineButtons ?? 1, 1) - 1

const checkBottomSheet = (sheet: NativeFlowBottomSheet, count: number) => {
	checkKeys('bottomSheet', sheet, BOTTOM_SHEET_KEYS)
	checkRequired('bottomSheet', sheet, ['buttonText', 'title'])
	const { outside, inlineButtons, dividers = [] } = sheet
	if (outside !== undefined && inlineButtons !== undefined) {
		throw badRequest('Set outside or inlineButtons in bottomSheet, not both')
	}

	if (outside !== undefined && (!Number.isInteger(outside) || outside < 0)) {
		throw badRequest('outside in bottomSheet must be a whole number, 0 or more')
	}

	if (dividers.some(index => !Number.isInteger(index) || index < 0 || index >= count)) {
		throw badRequest(`dividers in bottomSheet must be indices of the ${count} buttons, counted from 0`)
	}
}

const isDivider = (entry: NativeFlowButton | NativeFlowDivider): entry is NativeFlowDivider =>
	'type' in entry && entry.type === 'divider'

/**
 * Takes the dividers out of the buttons and gives the sheet their indices. A divider with no button before or
 * after it is dropped, so a list of buttons built with conditions needs no care.
 */
const takeDividers = ({
	buttons: entries,
	bottomSheet
}: NativeFlowOptions): { buttons: NativeFlowButton[]; bottomSheet?: NativeFlowBottomSheet } => {
	const buttons: NativeFlowButton[] = []
	const dividers = new Set<number>()
	for (const entry of entries) {
		if (!isDivider(entry)) {
			buttons.push(entry)
			continue
		}

		checkKeys('a divider', entry, ['type'])
		if (!bottomSheet) {
			throw badRequest('A divider needs a sheet: phones group only the buttons of a bottomSheet')
		}

		if (bottomSheet.dividers?.length) {
			throw badRequest('Put dividers between the buttons or set their indices in bottomSheet, not both')
		}

		dividers.add(buttons.length)
	}

	dividers.delete(0)
	dividers.delete(buttons.length)
	return {
		buttons,
		bottomSheet: bottomSheet && dividers.size ? { ...bottomSheet, dividers: [...dividers] } : bottomSheet
	}
}

/** Merges the bottom sheet into the message params, keeping any other params given */
const buildMessageParamsJson = (
	messageParamsJson: string | undefined,
	bottomSheet: NativeFlowBottomSheet | undefined
): string | undefined => {
	if (!bottomSheet) {
		return messageParamsJson
	}

	let params: Record<string, unknown> = {}
	if (messageParamsJson) {
		try {
			params = JSON.parse(messageParamsJson)
		} catch {
			throw new Boom('nativeFlow.messageParamsJson is not valid JSON', { statusCode: 400 })
		}
	}

	params.bottom_sheet = {
		in_thread_buttons_limit: buttonsOutside(bottomSheet) + 1,
		divider_indices: bottomSheet.dividers ?? [],
		list_title: bottomSheet.title,
		button_title: bottomSheet.buttonText
	}
	return JSON.stringify(params)
}

const mergeLimitedTimeOfferParams = (
	lto: NonNullable<InteractiveMessageOptions['nativeFlow']>['limitedTimeOffer'],
	existingParamsJson: string | undefined
): string | undefined => {
	if (!lto) {
		return existingParamsJson
	}

	const expirationMs = lto.expirationTime instanceof Date ? lto.expirationTime.getTime() : lto.expirationTime
	const offerPayload = {
		text: lto.text,
		url: lto.url ?? '',
		...(lto.copyCode !== undefined ? { copy_code: lto.copyCode } : {}),
		...(expirationMs !== undefined ? { expiration_time: expirationMs } : {})
	}
	let baseParams: Record<string, unknown> = {}
	if (existingParamsJson) {
		try {
			const parsed = JSON.parse(existingParamsJson) as unknown
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				baseParams = parsed as Record<string, unknown>
			}
		} catch {
			// ignore non-object caller JSON when attaching limited_time_offer
		}
	}

	return JSON.stringify({ ...baseParams, limited_time_offer: offerPayload })
}

/**
 * Builds an interactive message the way WhatsApp Web expects it.
 *
 * @param options - what you would pass as `interactive` to `sendMessage()`
 * @param prepareMedia - uploads a file
 * @param logger - gets warnings
 * @returns the message
 * @throws `Boom` 400 if there isn't exactly one of `nativeFlow`, `form` and `carousel`, if a key is unknown or a
 * button invalid, or if iPhone would hide the message: over 20 buttons, or a list next to a link
 */
export const buildInteractiveMessage = async (
	options: InteractiveMessageOptions,
	prepareMedia: InteractiveMediaPreparer,
	logger?: ILogger
): Promise<proto.Message.IInteractiveMessage> => {
	checkKeys('interactive', options, INTERACTIVE_KEYS)
	if ([options.nativeFlow, options.form, options.carousel].filter(Boolean).length !== 1) {
		throw new Boom('Set exactly one of interactive.nativeFlow, interactive.form or interactive.carousel', {
			statusCode: 400
		})
	}

	const message: proto.Message.IInteractiveMessage = {}
	if (options.body !== undefined) {
		message.body = { text: options.body }
	}

	if (options.footer !== undefined) {
		message.footer = { text: options.footer }
	}

	if (options.nativeFlow) {
		checkKeys('nativeFlow', options.nativeFlow, NATIVE_FLOW_KEYS)
		const divided = takeDividers(options.nativeFlow)
		const given = divided.buttons.map(buildNativeFlowButton)
		if (divided.bottomSheet) {
			checkBottomSheet(divided.bottomSheet, given.length)
		}

		const { buttons, bottomSheet } = gatherReplies(given, divided.bottomSheet, options.nativeFlow.repliesTitle)
		if (buttons.length > MAX_NATIVE_FLOW_BUTTONS) {
			throw badRequest(`iPhone hides a message with ${buttons.length} buttons; send at most ${MAX_NATIVE_FLOW_BUTTONS}`)
		}

		if (bottomSheet?.outside && buttons.length - bottomSheet.outside < 2) {
			throw badRequest(
				`outside: ${bottomSheet.outside} leaves too few of the ${buttons.length} buttons for the sheet; it needs at least 2`
			)
		}

		const { bizMode } = options.nativeFlow
		if (bizMode) {
			bizModes.set(message, bizMode)
		}

		if (bizMode && bizMode !== 'compat') {
			assertNamedBizFlow(bizMode, buttons)
		} else {
			checkNativeFlowButtons(options, buttons, logger)
		}

		message.nativeFlowMessage = {
			buttons,
			messageParamsJson: buildMessageParamsJson(
				mergeLimitedTimeOfferParams(options.nativeFlow.limitedTimeOffer, options.nativeFlow.messageParamsJson),
				bottomSheet
			),
			// WA Web shows a placeholder unless messageVersion is set and <= 1
			messageVersion: options.nativeFlow.messageVersion ?? 1
		}
	} else if (options.form) {
		message.nativeFlowMessage = buildFormNativeFlow(options.form)
	} else if (options.carousel) {
		const { cards } = options.carousel
		if (!cards.length) {
			throw new Boom('A carousel needs at least one card', { statusCode: 400 })
		}

		message.carouselMessage = {
			cards: await Promise.all(
				cards.map(async card => {
					const buttons = card.buttons.map(buildNativeFlowButton)
					const header = await buildInteractiveHeader(card.header, prepareMedia)
					if (!header.imageMessage && !header.videoMessage) {
						throw new Boom('Each carousel card needs an image or video header', { statusCode: 400 })
					}

					checkNativeFlowButtonGrouping(buttons, logger)
					return {
						header,
						body: card.body !== undefined ? { text: card.body } : undefined,
						footer: card.footer !== undefined ? { text: card.footer } : undefined,
						nativeFlowMessage: { buttons, messageVersion: 1 }
					}
				})
			),
			carouselCardType: options.carousel.cardType,
			messageVersion: options.carousel.messageVersion ?? 1
		}
	}

	// last, so a mistake in the buttons is found before the media is uploaded
	if (options.header) {
		message.header = await buildInteractiveHeader(options.header, prepareMedia)
	}

	return message
}

type HeaderMedia = Pick<
	proto.Message.IButtonsMessage,
	'imageMessage' | 'videoMessage' | 'documentMessage' | 'locationMessage'
>

const buildHeaderMedia = async (
	header: ButtonsHeader,
	prepareMedia: InteractiveMediaPreparer
): Promise<{ type: keyof typeof proto.Message.ButtonsMessage.HeaderType; media: HeaderMedia } | undefined> => {
	const count = [header.image, header.video, header.document, header.location].filter(m => m !== undefined).length
	if (count > 1) {
		throw new Boom('A header can carry only one of image, video, document or location', { statusCode: 400 })
	}

	if (header.image) {
		return { type: 'IMAGE', media: { imageMessage: (await prepareMedia({ image: header.image })).imageMessage } }
	}

	if (header.video) {
		return { type: 'VIDEO', media: { videoMessage: (await prepareMedia({ video: header.video })).videoMessage } }
	}

	if (header.document) {
		if (!header.mimetype) {
			throw new Boom('A document header needs a mimetype', { statusCode: 400 })
		}

		const { documentMessage } = await prepareMedia({
			document: header.document,
			mimetype: header.mimetype,
			fileName: header.fileName
		})
		return { type: 'DOCUMENT', media: { documentMessage } }
	}

	if (header.location) {
		return { type: 'LOCATION', media: { locationMessage: header.location } }
	}

	return undefined
}

/** Whether an interactive native flow message carries a `cta_copy` button (carousels are excluded) */
const hasCopyButton = (message: proto.Message.IInteractiveMessage | null | undefined): boolean =>
	!!message?.nativeFlowMessage?.buttons?.some(button => button.name === COPY_NATIVE_FLOW)

const hasHeaderMedia = (header: proto.Message.InteractiveMessage.IHeader | null | undefined): boolean =>
	!!(header?.imageMessage || header?.videoMessage || header?.documentMessage || header?.locationMessage)

const parseCopyButtonParams = (
	paramsJson: string | null | undefined
): { displayText?: string; copyCode: string } | undefined => {
	try {
		const parsed = JSON.parse(paramsJson ?? '') as { display_text?: unknown; copy_code?: unknown } | null
		if (typeof parsed?.copy_code !== 'string' || !parsed.copy_code) {
			return undefined
		}

		return {
			displayText: typeof parsed.display_text === 'string' ? parsed.display_text : undefined,
			copyCode: parsed.copy_code
		}
	} catch {
		return undefined
	}
}

/**
 * Converts a text-only `interactiveMessage` carrying a `cta_copy` button into a `limited_time_offer`
 * copy card on `messageParamsJson` (removing `cta_copy` from `buttons`).
 *
 * On Android (`2.26.48.75`), `LimitedTimeOfferView` renders a native inset copy card on text-only
 * `interactiveMessage` without triggering the `cta_copy` 1:1 non-enterprise drop check, and tapping
 * the card copies `copy_code` directly to the clipboard. Returns `undefined` when header media or
 * custom `messageParamsJson` is already present, or when `copy_code` cannot be read.
 */
const toCopyOfferMessage = (
	message: proto.Message.IInteractiveMessage
): proto.Message.IInteractiveMessage | undefined => {
	const { header, nativeFlowMessage } = message
	const buttons = nativeFlowMessage?.buttons ?? []
	if (hasHeaderMedia(header) || nativeFlowMessage?.messageParamsJson) {
		return undefined
	}

	const copyIndex = buttons.findIndex(b => b.name === COPY_NATIVE_FLOW)
	if (copyIndex === -1) {
		return undefined
	}

	const parsed = parseCopyButtonParams(buttons[copyIndex]?.buttonParamsJson)
	if (!parsed) {
		return undefined
	}

	const title = header?.title || parsed.displayText || 'Copy code'
	const remainingButtons = buttons.filter((_, idx) => idx !== copyIndex)
	return {
		...message,
		...(header ? { header: { ...header, title: undefined } } : {}),
		nativeFlowMessage: {
			...nativeFlowMessage,
			buttons: remainingButtons,
			messageParamsJson: JSON.stringify({
				limited_time_offer: {
					text: title,
					url: '',
					copy_code: parsed.copyCode
				}
			})
		}
	}
}

/**
 * Adapts a `cta_copy` interactive message for one recipient device in a 1:1 send or retry.
 *
 * Consumer Android (`CoreMessageStore/addmsg`, AB prop 38770) drops incoming 1:1 text-only `cta_copy`
 * `interactiveMessage` payloads from non-enterprise senders, and iPhone hides unwrapped `cta_copy`
 * `interactiveMessage` payloads altogether. WhatsApp Web, on the other hand, drops `<biz>` info when
 * unwrapping `documentWithCaptionMessage` and does not render `limited_time_offer` cards in chat bubbles.
 *
 * Sending each device the form it renders resolves both sides under the same `<biz><native_flow v="9" name="mixed"/>`
 * stanza (accepted for both normal and Business accounts):
 * - Primary phones (`device === 0`): text-only `cta_copy` becomes a `limited_time_offer` copy card (zero media,
 *   renders and copies natively on consumer Android, Business Android and iPhone); `cta_copy` with header media
 *   wraps in `documentWithCaptionMessage`.
 * - Linked devices (`device > 0`, e.g. WhatsApp Web): keep the unwrapped `interactiveMessage` with `cta_copy`.
 * - Carousels, non-copy interactive messages, already-wrapped messages, and messages created with
 *   `copyButtonFormat: 'interactive'` or `'offer'` are returned untouched.
 */
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const containsWholeCode = (text: string, code: string) =>
	new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(code)}(?![A-Za-z0-9_-])`).test(text)

const containsWholeUrl = (text: string, url: string) =>
	new RegExp(`(?<![A-Za-z0-9_/:.?#&=%~+-])${escapeRegExp(url)}(?![A-Za-z0-9_/:.?#&=%~+-])`).test(text)

const stripLimitedTimeOfferParams = (paramsJson: string): string | undefined => {
	try {
		const parsed = JSON.parse(paramsJson) as Record<string, unknown> | null
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return undefined
		}

		const rest: Record<string, unknown> = {}
		for (const [key, value] of Object.entries(parsed)) {
			if (key !== 'limited_time_offer') {
				rest[key] = value
			}
		}

		return Object.keys(rest).length > 0 ? JSON.stringify(rest) : undefined
	} catch {
		return undefined
	}
}

const buildWithoutOfferCard = (
	message: proto.Message.IInteractiveMessage,
	buttons: proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton[],
	paramsJson: string,
	bodyText?: string
): proto.Message.IInteractiveMessage => {
	const remainingParams = stripLimitedTimeOfferParams(paramsJson)
	const nativeFlowMessage: proto.Message.InteractiveMessage.INativeFlowMessage = {
		...message.nativeFlowMessage,
		buttons
	}
	if (remainingParams !== undefined) {
		nativeFlowMessage.messageParamsJson = remainingParams
	} else {
		delete nativeFlowMessage.messageParamsJson
	}

	return {
		...message,
		...(bodyText !== undefined ? { body: { ...message.body, text: bodyText } } : {}),
		nativeFlowMessage
	}
}

/**
 * Adapts a `limited_time_offer` interactive message for linked devices (`device > 0`, e.g. WhatsApp Web),
 * which do not render `limited_time_offer` cards in chat bubbles. When the linked-device copy carries a
 * `cta_copy` button (either added here or already present), `limited_time_offer` is removed from
 * `messageParamsJson` (preserving any other keys) so linked devices receive a clean `interactiveMessage`
 * without mixing an offer card and `cta_copy`. Link-only offers and offers paired with `quick_reply`
 * keep the offer card and fall back to `cta_url` or body text so no details are lost.
 */
const toLinkedDeviceOfferMessage = (
	message: proto.Message.IInteractiveMessage
): proto.Message.IInteractiveMessage | undefined => {
	const paramsJson = message.nativeFlowMessage?.messageParamsJson
	if (!paramsJson) {
		return undefined
	}

	let offer: { text?: unknown; url?: unknown; copy_code?: unknown } | undefined
	try {
		const parsed = JSON.parse(paramsJson) as { limited_time_offer?: unknown } | null
		if (parsed?.limited_time_offer && typeof parsed.limited_time_offer === 'object') {
			offer = parsed.limited_time_offer as { text?: unknown; url?: unknown; copy_code?: unknown }
		}
	} catch {
		return undefined
	}

	if (!offer) {
		return undefined
	}

	const buttons = message.nativeFlowMessage?.buttons ?? []
	const hasQuickReply = buttons.some(b => b.name === 'quick_reply')
	const hasAnyCopyButton = buttons.some(b => b.name === COPY_NATIVE_FLOW)
	const canAddCtaButton = buttons.length < MAX_CTA_BUTTONS && !hasQuickReply
	const displayText = typeof offer.text === 'string' && offer.text ? offer.text : 'Copy code'
	const copyCode = typeof offer.copy_code === 'string' && offer.copy_code ? offer.copy_code : undefined
	const offerUrl = typeof offer.url === 'string' && offer.url ? offer.url : undefined

	if (copyCode) {
		const hasSameCopyCode = buttons.some(b => {
			if (b.name !== COPY_NATIVE_FLOW || !b.buttonParamsJson) {
				return false
			}

			try {
				const parsed = JSON.parse(b.buttonParamsJson) as { copy_code?: unknown } | null
				return parsed?.copy_code === copyCode
			} catch {
				return false
			}
		})
		if (hasSameCopyCode) {
			return buildWithoutOfferCard(message, buttons, paramsJson)
		}

		const buttonLabel = displayText.includes(copyCode) ? displayText : `${displayText}: ${copyCode}`
		if (canAddCtaButton) {
			return buildWithoutOfferCard(
				message,
				[
					...buttons,
					{
						name: COPY_NATIVE_FLOW,
						buttonParamsJson: JSON.stringify({ display_text: buttonLabel, copy_code: copyCode })
					}
				],
				paramsJson
			)
		}

		const existingBody = message.body?.text ?? ''
		const nextBody = containsWholeCode(existingBody, copyCode)
			? undefined
			: existingBody
				? `${existingBody}\n\n${buttonLabel}`
				: buttonLabel

		if (hasAnyCopyButton) {
			return buildWithoutOfferCard(message, buttons, paramsJson, nextBody)
		}

		if (nextBody === undefined) {
			return undefined
		}

		return {
			...message,
			body: {
				...message.body,
				text: nextBody
			}
		}
	}

	if (offerUrl) {
		const hasSameUrl = buttons.some(b => {
			if (b.name !== 'cta_url' || !b.buttonParamsJson) {
				return false
			}

			try {
				const parsed = JSON.parse(b.buttonParamsJson) as { url?: unknown } | null
				return parsed?.url === offerUrl
			} catch {
				return false
			}
		})
		if (hasSameUrl) {
			return undefined
		}

		if (canAddCtaButton) {
			return {
				...message,
				nativeFlowMessage: {
					...message.nativeFlowMessage,
					buttons: [
						...buttons,
						{
							name: 'cta_url',
							buttonParamsJson: JSON.stringify({ display_text: displayText, url: offerUrl, merchant_url: offerUrl })
						}
					]
				}
			}
		}

		const existingBody = message.body?.text ?? ''
		if (containsWholeUrl(existingBody, offerUrl)) {
			return undefined
		}

		const line = `${displayText}: ${offerUrl}`
		return {
			...message,
			body: {
				...message.body,
				text: existingBody ? `${existingBody}\n\n${line}` : line
			}
		}
	}

	return undefined
}

/**
 * Changes an interactive message so that the device it goes to can show its buttons. Phones and linked devices
 * need different forms of copy buttons and offers.
 *
 * @param message - the content
 * @param recipientJid - the device
 * @returns the changed content, or the same object if nothing has to change
 */
export const patchInteractiveMessageForDevice = (message: proto.IMessage, recipientJid: string): proto.IMessage => {
	if (message.deviceSentMessage?.message) {
		const patchedInner = patchInteractiveMessageForDevice(message.deviceSentMessage.message, recipientJid)
		if (patchedInner === message.deviceSentMessage.message) {
			return message
		}

		return {
			...message,
			deviceSentMessage: {
				...message.deviceSentMessage,
				message: patchedInner
			}
		}
	}

	const interactive = message.interactiveMessage
	if (!interactive || noHybridInteractivePatch.has(interactive)) {
		return message
	}

	const named = getBizMode(interactive) !== 'compat'
	if (named && bizModes.has(interactive)) {
		return message
	}

	// only adds a button at the end or text, so the first button still names the flow
	if ((jidDecode(recipientJid)?.device ?? 0) > 0) {
		const forLinked = toLinkedDeviceOfferMessage(interactive)
		return forLinked ? { ...message, interactiveMessage: forLinked } : message
	}

	// the patch for phones moves or drops a copy button, which could change the first button
	if (named || !hasCopyButton(interactive)) {
		return message
	}

	const asOffer = toCopyOfferMessage(interactive)
	if (asOffer) {
		return {
			...message,
			interactiveMessage: asOffer
		}
	}

	const { messageContextInfo, ...inner } = message
	return {
		documentWithCaptionMessage: { message: inner },
		...(messageContextInfo ? { messageContextInfo } : {})
	}
}

/**
 * Builds the message content for `interactive`.
 *
 * iPhone shows a `single_select` only next to other lists, so quick replies next to one become the rows of
 * one more list.
 *
 * With the default `copyButtonFormat: 'auto'`, this returns `{ interactiveMessage }` and 1:1 sends apply
 * {@link patchInteractiveMessageForDevice} per device. Explicit `'offer'`, `'wrapped'` and `'interactive'`
 * modes send one uniform payload to every device instead.
 *
 * @param options - what you would pass as `interactive` to `sendMessage()`
 * @param prepareMedia - uploads a file
 * @param logger - gets warnings
 * @returns the message content
 * @throws `Boom` 400 if the options are invalid, or a named `bizMode` meets a copy button that becomes an offer card
 */
export const buildInteractiveContent = async (
	options: InteractiveMessageOptions,
	prepareMedia: InteractiveMediaPreparer,
	logger?: ILogger
): Promise<WAMessageContent> => {
	const interactiveMessage = await buildInteractiveMessage(options, prepareMedia, logger)
	const format = options.nativeFlow?.copyButtonFormat ?? 'auto'

	if (options.nativeFlow && hasCopyButton(interactiveMessage)) {
		if (format === 'interactive') {
			noHybridInteractivePatch.add(interactiveMessage)
			return { interactiveMessage }
		}

		if (format === 'offer') {
			const asOffer = toCopyOfferMessage(interactiveMessage)
			if (asOffer) {
				const bizMode = bizModes.get(interactiveMessage)
				// the offer card takes the copy button out, so it can't be the button that names the flow
				if (
					bizMode &&
					bizMode !== 'compat' &&
					interactiveMessage.nativeFlowMessage?.buttons?.[0]?.name === COPY_NATIVE_FLOW
				) {
					throw new Boom(
						`bizMode "${bizMode}" can't name a copy button that copyButtonFormat "offer" turns into a card`,
						{
							statusCode: 400
						}
					)
				}

				if (bizMode) {
					bizModes.set(asOffer, bizMode)
				}

				noHybridInteractivePatch.add(asOffer)
				return { interactiveMessage: asOffer }
			}

			logger?.warn(
				'copyButtonFormat "offer" applies only to a text-only cta_copy message without custom messageParamsJson'
			)
			noHybridInteractivePatch.add(interactiveMessage)
			return { interactiveMessage }
		}

		if (format === 'wrapped') {
			if (!hasHeaderMedia(interactiveMessage.header)) {
				logger?.warn(
					'a wrapped text-only cta_copy message is hidden on consumer Android in 1:1 chats from non-enterprise accounts; add header media or use copyButtonFormat "auto" / "offer"'
				)
			}

			return { documentWithCaptionMessage: { message: { interactiveMessage } } }
		}
	}

	return { interactiveMessage }
}

/** Native flow button for a reply button: a quick reply, or the native flow the proto button names */
const replyButtonToNativeFlow = (button: ReplyButton): Exclude<NativeFlowButton, PaymentButton> => {
	if ('text' in button && 'id' in button) {
		return { type: 'quick_reply', id: button.id, text: button.text }
	}

	if (button.nativeFlowInfo?.name) {
		return { name: button.nativeFlowInfo.name, buttonParamsJson: button.nativeFlowInfo.paramsJson ?? '{}' }
	}

	return { type: 'quick_reply', id: button.buttonId ?? '', text: button.buttonText?.displayText ?? '' }
}

/**
 * Turns reply buttons into an interactive message with quick replies, which every app can show.
 *
 * @param options - the reply buttons
 * @returns the options for {@link buildInteractiveMessage}
 * @throws `Boom` 400 if there are no buttons
 */
export const replyButtonsToInteractive = (
	options: ReplyButtonsOptions
): Omit<InteractiveMessageOptions, 'nativeFlow' | 'carousel'> & {
	nativeFlow: Omit<NativeFlowOptions, 'buttons'> & { buttons: Exclude<NativeFlowButton, PaymentButton>[] }
} => {
	if (!options.buttons.length) {
		throw new Boom('buttons must not be empty', { statusCode: 400 })
	}

	return {
		header: options.header,
		body: options.body,
		footer: options.footer,
		nativeFlow: { buttons: options.buttons.map(replyButtonToNativeFlow) }
	}
}

const BUTTONS_MESSAGE_RETIRED =
	'buttonsMessage is no longer sent; use replyButtons or interactive (native flow) instead'

/**
 * Built the old kind of reply buttons.
 *
 * @param options - the reply buttons
 * @param prepareMedia - uploads a file
 * @returns nothing: it always throws
 * @throws `Boom` 400, always
 * @deprecated WhatsApp no longer shows them. Send `replyButtons` instead, see {@link replyButtonsToInteractive}.
 */
export const buildButtonsMessage: (
	options: ReplyButtonsOptions,
	prepareMedia: InteractiveMediaPreparer
) => Promise<proto.Message.IButtonsMessage> = async () => {
	throw new Boom(BUTTONS_MESSAGE_RETIRED, { statusCode: 400 })
}

/**
 * Built the buttons of the old kind of reply buttons.
 *
 * @param buttons - the buttons
 * @returns nothing: it always throws
 * @throws `Boom` 400, always
 * @deprecated WhatsApp no longer shows them. Send `replyButtons` instead.
 */
export const buildReplyButtons: (buttons: ReplyButton[]) => proto.Message.ButtonsMessage.IButton[] = () => {
	throw new Boom(BUTTONS_MESSAGE_RETIRED, { statusCode: 400 })
}

/**
 * Builds a template message.
 *
 * @param options - the text, header and buttons
 * @param prepareMedia - uploads a file
 * @returns the message
 * @throws `Boom` 400 if there are no buttons
 */
export const buildTemplateMessage = async (
	options: TemplateOptions,
	prepareMedia: InteractiveMediaPreparer
): Promise<proto.Message.ITemplateMessage> => {
	const template: proto.Message.TemplateMessage.IHydratedFourRowTemplate = {
		hydratedContentText: options.body,
		hydratedFooterText: options.footer,
		hydratedButtons: buildTemplateButtons(options.buttons),
		templateId: options.templateId
	}
	const header = options.header && (await buildHeaderMedia(options.header, prepareMedia))
	if (header) {
		Object.assign(template, header.media)
	} else if (options.header?.title) {
		template.hydratedTitleText = options.header.title
	}

	// WA Web reads hydratedTemplate first and falls back to hydratedFourRowTemplate
	return { hydratedTemplate: template, hydratedFourRowTemplate: template, templateId: options.templateId }
}

/**
 * Builds a list where people pick one row.
 *
 * @param options - the text and the rows
 * @returns the message
 * @throws `Boom` 400 if there are no rows
 */
export const buildListMessage = (options: ListOptions): proto.Message.IListMessage => ({
	title: options.title,
	description: options.body,
	buttonText: options.buttonText,
	footerText: options.footer,
	listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
	sections: buildListSections(options.sections)
})

/**
 * Builds the buttons of a template.
 *
 * @param buttons - the buttons
 * @returns the buttons in WhatsApp's format
 * @throws `Boom` 400 if there are none
 */
export const buildTemplateButtons = (buttons: TemplateButton[]): proto.IHydratedTemplateButton[] => {
	if (!buttons.length) {
		throw new Boom('templateButtons must not be empty', { statusCode: 400 })
	}

	return buttons.map((button, index) => {
		if (!('type' in button)) {
			return { index, ...button }
		}

		switch (button.type) {
			case 'quick_reply':
				return { index, quickReplyButton: { displayText: button.text, id: button.id } }
			case 'url':
				return { index, urlButton: { displayText: button.text, url: button.url } }
			case 'call':
				return { index, callButton: { displayText: button.text, phoneNumber: button.phoneNumber } }
		}
	})
}

/**
 * Builds the sections of a list.
 *
 * @param sections - the sections
 * @returns the sections in WhatsApp's format
 * @throws `Boom` 400 if none has a row
 */
export const buildListSections = (sections: ListSection[]): proto.Message.ListMessage.ISection[] => {
	if (!sections.some(section => section.rows.length)) {
		throw new Boom('A list needs at least one row', { statusCode: 400 })
	}

	return sections.map(section => ({
		title: section.title,
		rows: section.rows.map(row =>
			'id' in row
				? { rowId: row.id, title: row.title, description: row.description }
				: { rowId: row.rowId, title: row.title, description: row.description }
		)
	}))
}

/**
 * Builds the answer to a button.
 *
 * @param options - the button's flow and your answer
 * @returns the message
 */
export const buildNativeFlowResponse = (
	options: NativeFlowResponseOptions
): proto.Message.IInteractiveResponseMessage => ({
	body: { text: options.body ?? '' },
	nativeFlowResponseMessage: {
		name: options.name,
		paramsJson: options.paramsJson ?? JSON.stringify(options.params ?? {}),
		version: options.version ?? 1
	}
})

/** Own keys only, so a button named like an Object.prototype member (`constructor`) is unknown */
const knownNativeFlow = (name: string | null | undefined) =>
	name && Object.prototype.hasOwnProperty.call(BUTTON_NAME_TO_NATIVE_FLOW, name)
		? BUTTON_NAME_TO_NATIVE_FLOW[name]!
		: undefined

/**
 * Native flow name for the `<biz>` node.
 *
 * - `menu_options` when the message has only lists, or a list next to reply buttons of a `buttonsMessage`:
 *   iPhone hides a list sent as `mixed`. Android shows it too, unless the message is in a view once wrapper.
 * - the name of its own flow when the buttons are all of a kind phones refuse inside `mixed`, for example
 *   `location_request_message` for `send_location`.
 * - `mixed` for any other interactive message. WA Web accepts it for any button set
 *   (WAWebE2EProtoUtils.isValidNativeFlowName) and still validates each flow from the buttons themselves.
 *
 * @param content - the message content
 * @returns the name, or `undefined` if the message has no native flow
 */
export const getNativeFlowName = (content: WAMessageContent | null | undefined): string | undefined => {
	const interactive = content?.interactiveMessage
	if (interactive && !interactive.shopStorefrontMessage) {
		const buttons = interactive.nativeFlowMessage?.buttons ?? []
		const flows = new Set(buttons.map(bizFlowOf))
		return flows.size === 1 ? [...flows][0] : MIXED_NATIVE_FLOW
	}

	return content?.buttonsMessage?.buttons?.some(button => button.nativeFlowInfo?.name === LIST_NATIVE_FLOW)
		? LIST_BIZ_FLOW
		: undefined
}

const unwrap = (content: WAMessageContent | null | undefined) => {
	for (let i = 0; i < 5 && content; i++) {
		const inner = getFutureProofMessage(content) || content.deviceSentMessage
		if (!inner?.message) {
			break
		}

		content = inner.message
	}

	return content
}

/** `<biz>` of a native flow sent as from a hosted business (the official API), see `nativeFlow.hosted` */
const hostedBizNode = (child: BinaryNode): BinaryNode => ({
	tag: 'biz',
	attrs: { actual_actors: '2', host_storage: '2', privacy_mode_ts: String(Math.floor(Date.now() / 1000)) },
	content: [child, { tag: 'quality_control', attrs: { source_type: 'third_party' } }]
})

/**
 * The `<biz>` node WhatsApp requires next to an outgoing list or interactive message,
 * decided in one place for every send path. Each type gets the node WA Web reads on receive
 * (WAWebHandleMsgParser, WAWebHandleMsgValidate):
 *
 * - interactive message, and reply button with a list:
 *   `<biz><interactive type="native_flow" v="1"><native_flow v="9" name="mixed"/></interactive></biz>`, named by {@link getNativeFlowName}. WA Web omits `v` on `<native_flow>`, but receivers show no buttons
 *   without `v="9"`. With `nativeFlow.bizMode`, and for forms and payment buttons, the node names the flow of the
 *   first button instead, in one of the two shapes of WAWebSendMsgCreateFanoutStanza.
 * - list: `<biz><list type="product_list" v="2"/></biz>`, for every list type. Receivers drop a list without the
 *   node, and the server does not deliver one sent with `type="single_select"` (it can answer with error 405).
 *
 * Returns `undefined` for every other message, templates included: they render only with an `<hsm>`
 * node the server adds for Business API senders.
 *
 * @param message - the message content
 * @returns the node, or `undefined`
 */
export const getBizNodeForMessage = (
	message: WAMessageContent | null | undefined,
	{ hosted = false }: { hosted?: boolean } = {}
): BinaryNode | undefined => {
	const content = unwrap(message)
	if (!content) {
		return undefined
	}

	// a native flow sent as from a hosted business (official API)
	if (hosted && content.interactiveMessage?.nativeFlowMessage) {
		const name = getNativeFlowName(content) || MIXED_NATIVE_FLOW
		return hostedBizNode({
			tag: 'interactive',
			attrs: { type: 'native_flow', v: '1' },
			content: [{ tag: 'native_flow', attrs: { v: '9', name } }]
		})
	}

	if (content.listMessage) {
		return { tag: 'biz', attrs: {}, content: [{ tag: 'list', attrs: { type: 'product_list', v: '2' } }] }
	}

	const { interactiveMessage } = content
	const bizMode = interactiveMessage ? getBizMode(interactiveMessage) : 'compat'
	const namedFlow = interactiveMessage && bizMode !== 'compat' ? firstNativeFlow(interactiveMessage) : undefined
	if (namedFlow && bizMode === 'merchant') {
		return { tag: 'biz', attrs: { native_flow_name: namedFlow } }
	}

	if (namedFlow) {
		return {
			tag: 'biz',
			attrs: {},
			content: [
				{
					tag: 'interactive',
					attrs: { type: 'native_flow', v: '1' },
					content: [{ tag: 'native_flow', attrs: { name: namedFlow } }]
				}
			]
		}
	}

	const nativeFlowName = getNativeFlowName(content)
	if (nativeFlowName) {
		return {
			tag: 'biz',
			attrs: {},
			content: [
				{
					tag: 'interactive',
					attrs: { type: 'native_flow', v: '1' },
					content: [{ tag: 'native_flow', attrs: { v: '9', name: nativeFlowName } }]
				}
			]
		}
	}

	return undefined
}

const isWebMessageInfo = (value: proto.IWebMessageInfo | WAMessageContent): value is proto.IWebMessageInfo =>
	'key' in value || 'message' in value

/**
 * Reads what someone chose on buttons, a list, a template, a carousel or a native flow.
 *
 * @param message - a message from `messages.upsert`, or its content
 * @returns the choice, or `undefined` if the message isn't one
 */
export const getInteractiveResponse = (
	message: WAMessage | proto.IWebMessageInfo | WAMessageContent | null | undefined
): InteractiveResponse | undefined => {
	if (!message) {
		return undefined
	}

	const content = unwrap(isWebMessageInfo(message) ? message.message : message)
	if (!content) {
		return undefined
	}

	const quoted = (contextInfo: proto.IContextInfo | null | undefined) => ({
		quotedId: contextInfo?.stanzaId ?? undefined,
		quotedParticipant: contextInfo?.participant ?? undefined
	})

	if (content.buttonsResponseMessage) {
		const res = content.buttonsResponseMessage
		return {
			type: 'buttons',
			id: res.selectedButtonId ?? '',
			text: res.selectedDisplayText ?? '',
			...quoted(res.contextInfo)
		}
	}

	if (content.templateButtonReplyMessage) {
		const res = content.templateButtonReplyMessage
		return {
			type: 'template',
			id: res.selectedId ?? '',
			text: res.selectedDisplayText ?? '',
			index: res.selectedIndex ?? 0,
			carouselCardIndex: res.selectedCarouselCardIndex ?? undefined,
			...quoted(res.contextInfo)
		}
	}

	if (content.listResponseMessage) {
		const res = content.listResponseMessage
		return {
			type: 'list',
			id: res.singleSelectReply?.selectedRowId ?? '',
			title: res.title ?? '',
			description: res.description ?? undefined,
			...quoted(res.contextInfo)
		}
	}

	if (content.interactiveResponseMessage) {
		const res = content.interactiveResponseMessage
		const flow = res.nativeFlowResponseMessage
		let params: unknown
		try {
			params = flow?.paramsJson ? JSON.parse(flow.paramsJson) : undefined
		} catch {
			params = undefined
		}

		const id =
			params && typeof params === 'object' && typeof (params as { id?: unknown }).id === 'string'
				? (params as { id: string }).id
				: undefined
		return {
			type: 'native_flow',
			name: flow?.name ?? '',
			version: flow?.version ?? undefined,
			paramsJson: flow?.paramsJson ?? undefined,
			params,
			...(flow?.name === FORM_NATIVE_FLOW ? { answers: parseFormAnswers(params) } : {}),
			id,
			text: res.body?.text ?? '',
			...quoted(res.contextInfo)
		}
	}

	return undefined
}
