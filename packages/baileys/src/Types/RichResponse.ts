import type { proto } from 'protococktail'

export type RichImageUrl =
	| string
	| {
			/** small copy shown before the full image loads */
			previewUrl?: string
			/** full size image */
			highResUrl?: string
			/** page the image comes from */
			sourceUrl?: string
	  }

export type RichExtractOptions = {
	/** false leaves markdown-like inline entities as plain text */
	extract?: boolean
	hyperlink?: boolean
	citation?: boolean
	latex?: boolean
	deeplink?: boolean
}

export type RichInlineEntity =
	| {
			key: string
			metadata: {
				__typename: 'GenAIInlineLinkItem'
				display_name: string
				is_trusted: boolean
				url: string
			}
	  }
	| {
			key: string
			metadata: {
				__typename: 'GenAIDeeplinkItem'
				deeplink_url: string
				text: string
			}
	  }
	| {
			key: string
			metadata: {
				__typename: 'GenAISearchCitationItem'
				reference_id: number
				reference_url: string
				reference_title: string
				reference_display_name: string
				sources: unknown[]
			}
	  }
	| {
			key: string
			metadata: {
				__typename: 'GenAILatexItem'
				latex_expression: string
				latex_image: {
					url: string
					width: number
					height: number
				}
				font_height: number
				padding: number
			}
	  }

export type RichImageAlignment = 'leading' | 'trailing' | 'center'

/**
 * One piece of a card, for example `{ component: 'Header', title: 'Hi' }`. The other fields depend on the
 * component. Where a component takes others (`child`, `children`, the `child` of a tab) you can write them
 * in place: they get an `id` on their own.
 */
export type A2uiComponent = {
	/** the kind, for example `Text`, `Stats`, `Table`, `Chart`, `Timeline`, `QuizQuestion` */
	component: string
	/** needed only to refer to it by name */
	id?: string
	[field: string]: unknown
}

/** A native card in the `a2ui/1.0` format: charts, tables, quizzes, timelines */
export type A2uiCard = {
	/** the pieces, one under the other */
	components: A2uiComponent[]
	/** shown by the apps that don't draw the card */
	fallbackText: string
	/** colours of the card, for example `blue` or `violet` */
	palette?: string
	/** values read by the components with `{ '@path': '/name' }` */
	data?: Record<string, unknown>
}

/** One block of a rich response, shown in the order given */
export type RichResponsePart =
	/** text with WhatsApp formatting; markdown-like links become inline entities */
	| {
			text: string
			/** extra inline entities to merge with the extracted ones */
			inlineEntities?: RichInlineEntity[]
			extract?: boolean | RichExtractOptions
	  }
	/** code, coloured for the common languages (`js`, `ts`, `python`, `java`, `c`, `cpp`, `go`, `rust`, `php`, `bash`, `sql`) */
	| { code: string; language?: string }
	/** rows of cells; the first row is the heading unless `heading` is false */
	| {
			table: string[][]
			title?: string
			heading?: boolean
			extract?: boolean | RichExtractOptions
	  }
	/** an image with an optional caption and link opened on tap */
	| {
			imageUrl: RichImageUrl
			caption?: string
			link?: string
			alignment?: RichImageAlignment
	  }
	/** a grid of images with a main image */
	| {
			gridImage: {
				gridImageUrl: RichImageUrl
				imageUrls: RichImageUrl[]
			}
	  }
	/** an animated image or gif */
	| {
			dynamic: {
				url: string
				type?: 'image' | 'gif'
				version?: number
				loopCount?: number
			}
	  }
	/** a map with one or more annotated places */
	| {
			map: {
				centerLatitude: number
				centerLongitude: number
				latitudeDelta: number
				longitudeDelta: number
				annotations?: {
					annotationNumber?: number
					latitude?: number
					longitude?: number
					title?: string
					body?: string
				}[]
				showInfoList?: boolean
			}
	  }
	/** a LaTeX block, with rendered expression images */
	| {
			latex: {
				text?: string
				expressions?: {
					latexExpression?: string
					url?: string
					width?: number
					height?: number
					fontHeight?: number
					imageTopPadding?: number
					imageLeadingPadding?: number
					imageBottomPadding?: number
					imageTrailingPadding?: number
				}[]
			}
	  }
	/** a reel or carousel of content items */
	| {
			contentItems: {
				contentType?: 'default' | 'carousel'
				items: {
					title?: string
					profileIconUrl?: string
					thumbnailUrl?: string
					videoUrl?: string
				}[]
			}
	  }
	/** a native card; WhatsApp decides which accounts see it, the others get `fallbackText` */
	| { a2ui: A2uiCard }
	/** a section made by a helper (`htmlSection`, `suggestSection`, `fileSection`...) */
	| { section: object }

/**
 * A message in the format WhatsApp uses for AI answers. It goes out as a forwarded AI message, the only
 * form other users can receive, and which apps draw it is up to WhatsApp: check it on real phones.
 */
export type RichResponseOptions = {
	parts: RichResponsePart[]
	/** adds the forwarding metadata; default true */
	forwarded?: boolean
	forwardingScore?: number
	/** default META_AI */
	forwardOrigin?: proto.ContextInfo.ForwardOrigin
	/** bot shown in forwardedAiBotMessageInfo; default the Meta AI bot */
	botJid?: string
	/** default META_AI_FORWARD */
	botEntryPointOrigin?: proto.BotMetricsEntryPoint
	/** adds botMessageSharingInfo; default true when forwarded */
	messageSharing?: boolean
	/** id inside unifiedResponse; a random one when omitted */
	responseId?: string
	/** botMetadata.botResponseId; defaults to responseId */
	botResponseId?: string
	/** botMetadata.messageDisclaimerText */
	disclaimerText?: string
	/** session transparency metadata, with a disclaimer and hcaId */
	notification?:
		| boolean
		| {
				disclaimerText?: string
				hcaId?: string
				sessionTransparencyType?: proto.SessionTransparencyType
		  }
	/** preserved as-is, never generated: only a real Meta signature is useful */
	verificationMetadata?: proto.IBotSignatureVerificationMetadata
	/** preserved as-is for relays of existing responses */
	originalRecipientMetadata?: proto.IAIRichResponseUnifiedResponse
	/** send the unified JSON form; default true */
	unifiedResponse?: boolean
	/** compress unifiedResponse into gzipData instead of data */
	gzip?: boolean
}
