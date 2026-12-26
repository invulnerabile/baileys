import type { proto } from 'protococktail'
import type { WALocationMessage, WAMediaUpload } from './Message'

/**
 * Header of an interactive message or carousel card.
 * Set at most one of `image`, `video`, `document` or `location`.
 */
export type InteractiveHeader = {
	/** The title, in bold above the text. */
	title?: string
	/** A second line under the title. */
	subtitle?: string
	/** JPEG thumbnail shown when the header has no media. */
	jpegThumbnail?: Uint8Array
	/** An image. */
	image?: WAMediaUpload
	/** A video. */
	video?: WAMediaUpload
	/** A file. Set `mimetype` too. */
	document?: WAMediaUpload
	/** MIME type of `document`. Required with `document`: sending fails with a 400 error without it. */
	mimetype?: string
	/** File name of `document`. */
	fileName?: string
	/** WA Web ignores location headers; the phone apps show them. */
	location?: WALocationMessage
}

/** One row of a `single_select` native flow button. */
export type NativeFlowListRow = {
	/** The ID you get back when someone picks the row. */
	id: string
	/** The text of the row. */
	title: string
	/** A smaller line under the title. */
	description?: string
	/** A heading above the title. */
	header?: string
}

/** A group of rows in a `single_select` button. */
export type NativeFlowListSection = {
	/** The heading of the group. */
	title?: string
	/** A badge next to the heading. */
	highlightLabel?: string
	/** The rows. */
	rows: NativeFlowListRow[]
}

/**
 * The icons a button can ask for: a clipboard, a page, a gift card and a thumbs up.
 *
 * Android reads it on every button. iPhone reads it only on a `flow` button, and gives every other
 * button the icon of its type. Neither app knows other names.
 */
export type NativeFlowButtonIcon = 'default' | 'document' | 'promotion' | 'review'

/**
 * A native flow button.
 *
 * The typed variants build `buttonParamsJson` for you. Use `{ name, buttonParamsJson }` (or
 * `{ name, params }`) for any other flow, for example `review_and_pay` or `galaxy_message`.
 *
 * WhatsApp Web shows either quick replies only (up to 10) or call-to-action buttons only (up to 3).
 * Mixing the two in one message makes WhatsApp Web refuse it.
 */
export type NativeFlowButton =
	| {
			type: 'quick_reply'
			/** The ID you get back when someone taps the button. */
			id: string
			/** The text on the button. */
			text: string
			/** The icon, on Android only. */
			icon?: NativeFlowButtonIcon
	  }
	| {
			type: 'cta_url'
			/** The text on the button. */
			text: string
			/** The link to open. */
			url: string
			/** The link of the business, if it is different. */
			merchantUrl?: string
			/** The icon, on Android only. */
			icon?: NativeFlowButtonIcon
	  }
	| {
			type: 'cta_call'
			/** The text on the button. */
			text: string
			/** The number to call. */
			phoneNumber: string
			/** The icon, on Android only. */
			icon?: NativeFlowButtonIcon
	  }
	| {
			type: 'cta_copy'
			/** The text on the button. */
			text: string
			/** The text to copy. */
			code: string
			/** The icon, on Android only. */
			icon?: NativeFlowButtonIcon
	  }
	/**
	 * Opens a list. iPhone shows it next to other lists, or next to one `quick_reply` in a message with no
	 * sheet or media. With more replies, or with a sheet or media, the replies become the rows of one more
	 * list. A list next to any other button is refused with an error, because iPhone hides the message.
	 * Not shown on WhatsApp Web: `list` is shown by every client.
	 */
	| {
			type: 'single_select'
			/** The text on the button that opens the list. */
			title: string
			/** The rows to pick from, in groups. */
			sections: NativeFlowListSection[]
			/** The icon, on Android only. */
			icon?: NativeFlowButtonIcon
	  }
	/**
	 * Opens a WhatsApp Flow (a form), sent as `galaxy_message`. The Flow must exist on Meta's side and
	 * belong to the business that sends the message: from a normal account the button shows, but the form
	 * does not open.
	 */
	| {
			type: 'flow'
			/** The text on the button. */
			text: string
			/** The ID of the Flow. */
			flowId: string
			/** Comes back with the answer. A random one when missing. */
			flowToken?: string
			/** `navigate` (default) opens `screen`; `data_exchange` asks the Flow's endpoint for it. */
			action?: 'navigate' | 'data_exchange'
			/** The first screen to open, for `navigate`. */
			screen?: string
			/** Data for the first screen, for `navigate`. Needs `screen`. */
			data?: Record<string, unknown>
			/** `draft` opens a Flow that isn't published yet. Defaults to `published`. */
			mode?: 'draft' | 'published'
			/** The icon, on iPhone and Android. */
			icon?: NativeFlowButtonIcon
			/** Defaults to `'3'`, the current version. */
			messageVersion?: string
	  }
	/** Asks for a location. Send it alone: iPhone hides a message that has another button next to it. */
	| {
			type: 'send_location'
			/** The text on the button. iPhone shows its own text instead. */
			text?: string
	  }
	| {
			/** The name of the flow, for example `review_and_pay`. */
			name: string
			/** The flow's parameters as JSON. Used instead of `params` when both are set. */
			buttonParamsJson?: string
			/** The flow's parameters. */
			params?: Record<string, unknown>
	  }

/**
 * Puts the buttons in a sheet that opens from one button of the message, as a list.
 * Quick replies and links can be mixed freely in it. A list (`single_select`) can't be next to a link.
 */
export type NativeFlowBottomSheet = {
	/** The text on the button that opens the sheet. */
	buttonText: string
	/** The title at the top of the sheet. */
	title: string
	/**
	 * How many buttons, from the first, also stay in the message, above the one that opens the sheet.
	 * The sheet needs at least 2 more: without them Android shows every button and no sheet. Defaults to 0.
	 */
	outside?: number
	/** The indices, from 0, of the buttons that start a new group. */
	dividers?: number[]
	/**
	 * WhatsApp's own limit, which counts the button that opens the sheet too: 2 leaves one button outside.
	 * Defaults to 1.
	 *
	 * @deprecated Use `outside`.
	 */
	inlineButtons?: number
}

/**
 * A limited-time offer card rendered at the top of an interactive message on mobile clients
 * (Android, Business Android, iPhone and Mac). Tapping the card copies `copyCode` to the clipboard
 * when set, or opens `url` otherwise.
 */
export type LimitedTimeOfferOptions = {
	/** Bold title shown on the offer card. */
	text: string
	/** Optional URL opened on tap when `copyCode` is omitted. Ignored when `copyCode` is set. Defaults to `''`. */
	url?: string
	/** Code copied to the clipboard when the user taps the card. */
	copyCode?: string
	/** Optional expiration timestamp in Unix milliseconds (or a `Date`). */
	expirationTime?: number | Date
}

/** The buttons of an interactive message. */
export type NativeFlowOptions = {
	/**
	 * The buttons, up to 20: iPhone hides a message with more. WhatsApp Web shows up to 10 quick replies, or
	 * up to 3 other buttons.
	 */
	buttons: NativeFlowButton[]
	/** Shows the buttons in a sheet, as a list. */
	bottomSheet?: NativeFlowBottomSheet
	/**
	 * The button of the list that holds the quick replies, when they are next to a `single_select`. Defaults
	 * to the text of the reply when there is one, else to `Menu`.
	 */
	repliesTitle?: string
	/**
	 * Experimental: mark the message as sent by a hosted business (the official API), as the
	 * phone apps expect for flows (`galaxy_message`). Not verified to make them open.
	 */
	hosted?: boolean
	/** Extra parameters of the message as JSON. `limitedTimeOffer` is added to them. */
	messageParamsJson?: string
	/** Optional limited-time offer card serialized into `messageParamsJson.limited_time_offer`. */
	limitedTimeOffer?: LimitedTimeOfferOptions
	/** WhatsApp renders only version 1. Defaults to 1. */
	messageVersion?: number
	/**
	 * How a message carrying a `cta_copy` button goes out.
	 *
	 * - `'auto'` (default): in 1:1 chats, primary phones (`device === 0`) receive a `limited_time_offer`
	 *   copy card for text-only `cta_copy` (renders and copies natively on consumer Android, Business Android
	 *   and iPhone with no media header) or a `documentWithCaptionMessage`-wrapped `interactiveMessage` when
	 *   header media is present, while linked devices (`device > 0`, e.g. WhatsApp Web) receive the unwrapped
	 *   `interactiveMessage` with `cta_copy` so one-click copying works on Web too. Groups send one unwrapped
	 *   `interactiveMessage`.
	 * - `'offer'`: sends a text-only `cta_copy` as a `limited_time_offer` copy card to every device (renders
	 *   and copies on consumer Android, Business Android, iPhone and Mac; WhatsApp Web does not render offer
	 *   cards).
	 * - `'wrapped'`: wraps the `interactiveMessage` in `documentWithCaptionMessage` for every device (renders
	 *   and copies on iPhone, Mac, Business Android, and consumer Android when header media is present; WhatsApp
	 *   Web cannot load wrapped native flow messages).
	 * - `'interactive'`: sends the unwrapped `interactiveMessage` untouched to every device.
	 */
	copyButtonFormat?: 'auto' | 'offer' | 'wrapped' | 'interactive'
}

/** A card of a carousel. The header must carry an image or a video. */
export type InteractiveCarouselCard = {
	/** The card's image or video, and its title. */
	header: InteractiveHeader
	/** The card's text. */
	body?: string
	/** Small text at the bottom of the card. */
	footer?: string
	/** The card's buttons. */
	buttons: NativeFlowButton[]
}

/** Cards people can swipe through. */
export type InteractiveCarouselOptions = {
	/** The cards. */
	cards: InteractiveCarouselCard[]
	/** How the cards look. */
	cardType?: proto.Message.InteractiveMessage.CarouselMessage.CarouselCardType
	/** WhatsApp renders only version 1. Defaults to 1. */
	messageVersion?: number
}

/**
 * An `interactiveMessage`. Set exactly one of `nativeFlow` or `carousel`.
 *
 * @example
 * ```ts
 * await sock.sendMessage(jid, {
 * 	interactive: {
 * 		body: 'Pick a size',
 * 		footer: 'Shop',
 * 		nativeFlow: {
 * 			buttons: [
 * 				{ type: 'quick_reply', id: 'size_s', text: 'Small' },
 * 				{ type: 'quick_reply', id: 'size_l', text: 'Large' }
 * 			]
 * 		}
 * 	}
 * })
 * ```
 */
export type InteractiveMessageOptions = {
	/** The main text. */
	body?: string
	/** Small text under the main text. */
	footer?: string
	/** A title, or an image, video, file or location above the text. */
	header?: InteractiveHeader
	/** Buttons under the message. */
	nativeFlow?: NativeFlowOptions
	/** Cards people can swipe through. */
	carousel?: InteractiveCarouselOptions
}

/**
 * Header of `replyButtons` or a `templateMessage`: a title or one media item.
 * `subtitle` and `jpegThumbnail` are not used.
 */
export type ButtonsHeader = Omit<InteractiveHeader, 'subtitle' | 'jpegThumbnail'>

/** A message with reply buttons. */
export type ReplyButtonsOptions = {
	/** Main text, or the caption of the header media. */
	body: string
	/** Small text under the main text. */
	footer?: string
	/** A title, or an image, video, file or location above the text. */
	header?: ButtonsHeader
	/** The buttons. */
	buttons: ReplyButton[]
}

/** A message built like a WhatsApp Business template. */
export type TemplateOptions = {
	/** Main text, or the caption of the header media. */
	body: string
	/** Small text under the main text. */
	footer?: string
	/** A title, or an image, video, file or location above the text. */
	header?: ButtonsHeader
	/** The buttons. */
	buttons: TemplateButton[]
	/** The template's ID. */
	templateId?: string
}

/** A message with a button that opens a list. */
export type ListOptions = {
	/** Main text. */
	body: string
	/** Label of the button that opens the list. */
	buttonText: string
	/** The rows to pick from, in groups. */
	sections: ListSection[]
	/** A title above the main text. */
	title?: string
	/** Small text under the main text. */
	footer?: string
}

/** A reply button of `replyButtons`, sent as a native flow quick reply. The proto shape is accepted too. */
export type ReplyButton =
	| {
			/** The ID you get back when someone taps the button. */
			id: string
			/** The text on the button. */
			text: string
	  }
	| proto.Message.ButtonsMessage.IButton

/** A button of a `templateMessage`. The proto shape is accepted too. */
export type TemplateButton =
	| {
			type: 'quick_reply'
			/** The ID you get back when someone taps the button. */
			id: string
			/** The text on the button. */
			text: string
	  }
	| {
			type: 'url'
			/** The text on the button. */
			text: string
			/** The link to open. */
			url: string
	  }
	| {
			type: 'call'
			/** The text on the button. */
			text: string
			/** The number to call. */
			phoneNumber: string
	  }
	| proto.IHydratedTemplateButton

/** A row of a `listMessage`. The proto shape (`rowId`) is accepted too. */
export type ListRow =
	| {
			/** The ID you get back when someone picks the row. */
			id: string
			/** The text of the row. */
			title: string
			/** A smaller line under the title. */
			description?: string
	  }
	| proto.Message.ListMessage.IRow

/** A group of rows in a list. */
export type ListSection = {
	/** The heading of the group. */
	title?: string
	/** The rows. */
	rows: ListRow[]
}

/** Payload of an `interactiveResponseMessage` you send in reply to a native flow. */
export type NativeFlowResponseOptions = {
	/** Native flow name, for example `galaxy_message`. */
	name: string
	/** Serialised with `JSON.stringify` when `paramsJson` is not set. */
	params?: Record<string, unknown>
	/** The answer as JSON. Used instead of `params` when both are set. */
	paramsJson?: string
	/** Defaults to 1. */
	version?: number
	/** Text shown in the reply bubble. */
	body?: string
}

type InteractiveResponseBase = {
	/** ID of the message that was answered (`contextInfo.stanzaId`). */
	quotedId?: string
	/** Author of the answered message in groups (`contextInfo.participant`). */
	quotedParticipant?: string
}

/** A reply to buttons, a list, a template or a native flow, normalised by `getInteractiveResponse`. */
export type InteractiveResponse = InteractiveResponseBase &
	(
		| {
				/** Reply to a `buttonsMessage` sent by another client */
				type: 'buttons'
				/** The ID of the button. */
				id: string
				/** The text of the button. */
				text: string
		  }
		| {
				/** Reply to a quick reply of a `templateMessage`, `interactiveMessage` or carousel card */
				type: 'template'
				/** The ID of the button. */
				id: string
				/** The text of the button. */
				text: string
				/** The button's place, starting at 0. */
				index: number
				/** The card the button is on, starting at 0. */
				carouselCardIndex?: number
		  }
		| {
				/** Reply to a `listMessage` */
				type: 'list'
				/** The ID of the row. */
				id: string
				/** The text of the row. */
				title: string
				/** The smaller line under the title. */
				description?: string
		  }
		| {
				/** `interactiveResponseMessage` */
				type: 'native_flow'
				/** The name of the flow. */
				name: string
				/** The version of the flow. */
				version?: number
				/** The answer as JSON. */
				paramsJson?: string
				/** `paramsJson` parsed, or `undefined` when it is missing or not valid JSON. */
				params?: unknown
				/** `params.id` when it is a string, as sent for `single_select` rows. */
				id?: string
				/** The text of the reply. */
				text: string
		  }
	)
