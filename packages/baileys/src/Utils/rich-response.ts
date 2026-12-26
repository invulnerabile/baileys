import { Boom } from '@hapi/boom'
import { randomUUID } from 'crypto'
import { gzipSync } from 'node:zlib'
import { proto } from 'protococktail'
import type {
	RichExtractOptions,
	RichImageAlignment,
	RichImageUrl,
	RichInlineEntity,
	RichResponseOptions,
	RichResponsePart
} from '../Types/RichResponse'
import { a2uiSection } from './rich-response-layouts'

const { AIRichResponseCodeHighlightType: Highlight } = proto.AIRichResponseCodeMetadata
const { AIRichResponseImageAlignment: Alignment } = proto.AIRichResponseInlineImageMetadata
const { AIRichResponseDynamicMetadataType: DynamicType } = proto.AIRichResponseDynamicMetadata
const { ContentType } = proto.AIRichResponseContentItemsMetadata

export const DEFAULT_RICH_RESPONSE_BOT_JID = '867051314767696@bot'

const ALIGNMENTS: Record<RichImageAlignment, proto.AIRichResponseInlineImageMetadata.AIRichResponseImageAlignment> = {
	leading: Alignment.AI_RICH_RESPONSE_IMAGE_LAYOUT_LEADING_ALIGNED,
	trailing: Alignment.AI_RICH_RESPONSE_IMAGE_LAYOUT_TRAILING_ALIGNED,
	center: Alignment.AI_RICH_RESPONSE_IMAGE_LAYOUT_CENTER_ALIGNED
}

type CodeBlock = proto.AIRichResponseCodeMetadata.IAIRichResponseCodeBlock

const words = (list: string) => new Set(list.split(' '))

const JAVASCRIPT =
	'async await break case catch class const continue debugger default delete do else export extends false finally for from function get if import in instanceof let new null of return set static super switch this throw true try typeof undefined var void while yield'
const C =
	'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while'

const KEYWORDS = new Map<string, Set<string>>(
	Object.entries({
		javascript: words(JAVASCRIPT),
		typescript: words(
			`${JAVASCRIPT} abstract any as boolean declare enum implements interface is keyof namespace never number private protected public readonly satisfies string type unknown`
		),
		python: words(
			'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'
		),
		java: words(
			'abstract boolean break byte case catch char class const continue default do double else enum extends false final finally float for if implements import instanceof int interface long native new null package private protected public return short static super switch synchronized this throw throws true try void volatile while'
		),
		c: words(C),
		cpp: words(
			`${C} bool catch class constexpr delete explicit false friend mutable namespace new nullptr operator override private protected public template this throw true try typename using virtual`
		),
		go: words(
			'break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var'
		),
		rust: words(
			'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while'
		),
		php: words(
			'abstract as break case catch class const continue default do echo else elseif extends false final finally fn for foreach function if implements include interface namespace new null private protected public require return static switch throw true try use while'
		),
		bash: words('case do done elif else esac exit export fi for function if in local return then until while'),
		sql: words(
			'ALTER AND AS ASC BY CREATE DELETE DESC DISTINCT DROP EXISTS FROM GROUP HAVING IN INDEX INNER INSERT INTO IS JOIN LEFT LIKE LIMIT NOT NULL ON OR ORDER OUTER PRIMARY RIGHT SELECT SET TABLE UNION UPDATE VALUES WHERE'
		)
	})
)

const ALIASES = new Map<string, string>(
	Object.entries({
		js: 'javascript',
		ts: 'typescript',
		py: 'python',
		'c++': 'cpp',
		rs: 'rust',
		sh: 'bash',
		shell: 'bash'
	})
)

const HASH_COMMENTS = new Set(['python', 'bash', 'php'])
const DASH_COMMENTS = new Set(['sql'])
const SLASH_COMMENTS = new Set(['javascript', 'typescript', 'java', 'c', 'cpp', 'go', 'rust', 'php'])

const STRING = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/.source
const WORD = /[A-Za-z_$][\w$]*/.source
const NUMBER = /\b\d[\w.]*/.source

const lexerFor = (language: string) => {
	const comments = [
		...(SLASH_COMMENTS.has(language) ? ['\\/\\/[^\\n]*', '\\/\\*[\\s\\S]*?\\*\\/'] : []),
		...(HASH_COMMENTS.has(language) ? ['#[^\\n]*'] : []),
		...(DASH_COMMENTS.has(language) ? ['--[^\\n]*'] : [])
	]
	// `(?!)` never matches: a language without known comments has none
	return new RegExp(`(${comments.join('|') || '(?!)'})|(${STRING})|(${NUMBER})|(${WORD})(\\s*\\()?`, 'g')
}

/** Splits code into the coloured blocks of a rich response; joined together they give the code back unchanged */
export const highlightCode = (code: string, language = ''): CodeBlock[] => {
	const name = ALIASES.get(language.toLowerCase()) ?? language.toLowerCase()
	const keywords = KEYWORDS.get(name) ?? new Set<string>()
	const isKeyword = (word: string) => keywords.has(name === 'sql' ? word.toUpperCase() : word)
	const blocks: CodeBlock[] = []
	const push = (
		codeContent: string,
		highlightType: proto.AIRichResponseCodeMetadata.AIRichResponseCodeHighlightType
	) => {
		const last = blocks[blocks.length - 1]
		if (!codeContent) {
			return
		}

		if (last?.highlightType === highlightType) {
			last.codeContent += codeContent
		} else {
			blocks.push({ highlightType, codeContent })
		}
	}

	let end = 0
	for (const match of code.matchAll(lexerFor(name))) {
		const [whole, comment, string, number, word, call = ''] = match
		push(code.slice(end, match.index), Highlight.AI_RICH_RESPONSE_CODE_HIGHLIGHT_DEFAULT)
		end = match.index + whole.length
		if (comment) {
			push(comment, Highlight.AI_RICH_RESPONSE_CODE_HIGHLIGHT_COMMENT)
		} else if (string) {
			push(string, Highlight.AI_RICH_RESPONSE_CODE_HIGHLIGHT_STRING)
		} else if (number) {
			push(number, Highlight.AI_RICH_RESPONSE_CODE_HIGHLIGHT_NUMBER)
		} else if (word) {
			push(
				word,
				isKeyword(word)
					? Highlight.AI_RICH_RESPONSE_CODE_HIGHLIGHT_KEYWORD
					: call
						? Highlight.AI_RICH_RESPONSE_CODE_HIGHLIGHT_METHOD
						: Highlight.AI_RICH_RESPONSE_CODE_HIGHLIGHT_DEFAULT
			)
			push(call, Highlight.AI_RICH_RESPONSE_CODE_HIGHLIGHT_DEFAULT)
		}
	}

	push(code.slice(end), Highlight.AI_RICH_RESPONSE_CODE_HIGHLIGHT_DEFAULT)
	return blocks
}

const EXTRACT_DEFAULTS: Required<RichExtractOptions> = {
	extract: true,
	hyperlink: true,
	citation: true,
	latex: true,
	deeplink: true
}

const resolveExtract = (value?: boolean | RichExtractOptions): Required<RichExtractOptions> => {
	if (value === false) {
		return { ...EXTRACT_DEFAULTS, extract: false }
	}

	if (typeof value === 'object') {
		return { ...EXTRACT_DEFAULTS, ...value }
	}

	return EXTRACT_DEFAULTS
}

type ExtractedInline = {
	text: string
	inlineEntities: RichInlineEntity[]
}

/**
 * Extracts the inline entities of a rich text:
 * `[label](url)`, `[label](!url)`, `[label](>whatsapp://...)`, `[](url)` and `[x^2]<imageUrl>`.
 */
export const extractIE = (text: string, options?: boolean | RichExtractOptions): ExtractedInline => {
	const opts = resolveExtract(options)
	if (!opts.extract) {
		return { text, inlineEntities: [] }
	}

	const inlineEntities: RichInlineEntity[] = []
	const opens: number[] = []
	let result = ''
	let last = 0
	let citations = 1
	let hyperlinks = 0
	let latexes = 0
	let deeplinks = 0

	for (let i = 0; i < text.length; i++) {
		const char = text[i]
		if (char === '[' && text[i - 1] !== '\\') {
			opens.push(i)
			continue
		}

		if (char !== ']' || text[i - 1] === '\\') {
			continue
		}

		// every bracket closes its own, so the ones inside a label do not take the place of the label's
		const start = opens.pop()
		const open = text[i + 1]
		if (start === undefined || (open !== '(' && open !== '<')) {
			continue
		}

		const close = open === '(' ? ')' : '>'
		const isLatex = open === '<'
		let end = i + 2
		let depth = 1
		while (end < text.length && depth) {
			if (text[end] === open && text[end - 1] !== '\\' && open === '(') {
				depth++
			} else if (text[end] === close && text[end - 1] !== '\\') {
				depth--
			}

			end++
		}

		if (depth) {
			continue
		}

		const raw = text.slice(start + 1, i).trim()
		const url = text.slice(i + 2, end - 1).trim()
		let key: string
		let tag: string
		let entity: RichInlineEntity | undefined

		if (isLatex) {
			if (!opts.latex) {
				continue
			}

			const [expression = '', width, height, fontHeight, padding] = raw.split('|')
			key = `NIXEL_LATEX_${latexes++}`
			tag = `{{${key}}}${expression || 'image'}{{/${key}}}`
			entity = {
				key,
				metadata: {
					__typename: 'GenAILatexItem',
					latex_expression: expression,
					latex_image: {
						url,
						width: Number(width) || 100,
						height: Number(height) || 100
					},
					font_height: Number(fontHeight) || 83.333333333333,
					padding: Number(padding) || 15
				}
			}
		} else if (raw) {
			const isDeeplink = url.startsWith('>')
			if (isDeeplink) {
				if (!opts.deeplink) {
					continue
				}

				const deeplink = url.slice(1)
				key = `NIXEL_DEEPLINK_${deeplinks++}`
				tag = `{{${key}}}${deeplink}{{/${key}}}`
				entity = {
					key,
					metadata: {
						__typename: 'GenAIDeeplinkItem',
						deeplink_url: deeplink,
						text: raw
					}
				}
			} else {
				if (!opts.hyperlink) {
					continue
				}

				const trusted = !url.startsWith('!')
				const link = trusted ? url : url.slice(1)
				key = `NIXEL_HYPERLINK_${hyperlinks++}`
				tag = `{{${key}}}${link}{{/${key}}}`
				entity = {
					key,
					metadata: {
						__typename: 'GenAIInlineLinkItem',
						display_name: raw,
						is_trusted: trusted,
						url: link
					}
				}
			}
		} else {
			if (!opts.citation) {
				continue
			}

			const referenceId = citations++
			key = `NIXEL_CITATION_${referenceId - 1}`
			tag = `{{${key}}}${url}{{/${key}}}`
			entity = {
				key,
				metadata: {
					__typename: 'GenAISearchCitationItem',
					reference_id: referenceId,
					reference_url: url,
					reference_title: url,
					reference_display_name: url,
					sources: []
				}
			}
		}

		result += text.slice(last, start) + tag
		last = end
		// a link cannot hold another one: the labels still open around it stay text
		opens.length = 0
		inlineEntities.push(entity)
		i = end - 1
	}

	result += text.slice(last)
	return { text: result, inlineEntities }
}

const extractText = (
	text: string,
	options?: boolean | RichExtractOptions,
	extra?: RichInlineEntity[]
): ExtractedInline => {
	const extracted = extractIE(text, options)
	if (!extra?.length) {
		return extracted
	}

	return { text: extracted.text, inlineEntities: [...extracted.inlineEntities, ...extra] }
}

const toImageUrl = (value: RichImageUrl): proto.IAIRichResponseImageURL =>
	typeof value === 'string'
		? { imagePreviewUrl: value, imageHighResUrl: value }
		: {
				imagePreviewUrl: value.previewUrl,
				imageHighResUrl: value.highResUrl,
				sourceUrl: value.sourceUrl
			}

const imageJson = (value: proto.IAIRichResponseImageURL) => ({
	image_preview_url: value.imagePreviewUrl ?? null,
	image_high_res_url: value.imageHighResUrl ?? null,
	source_url: value.sourceUrl ?? null
})

const section = (primitive: { __typename: string; [key: string]: unknown }) => ({
	__typename: 'GenAIUnifiedResponseSection',
	view_model: { __typename: 'GenAISingleLayoutViewModel', primitive }
})

/** One part, in the two forms a rich response carries: the protobuf submessage and the unified JSON section */
const buildPart = (
	part: RichResponsePart
): { submessage: proto.IAIRichResponseSubMessage | undefined; section: object | undefined } => {
	const type = proto.AIRichResponseSubMessageType
	const submessageOnly = (part as { submessage?: proto.IAIRichResponseSubMessage }).submessage
	if (submessageOnly) {
		return { submessage: submessageOnly, section: undefined }
	}

	if ('a2ui' in part) {
		return {
			submessage: { messageType: type.AI_RICH_RESPONSE_TEXT, messageText: part.a2ui.fallbackText },
			section: a2uiSection(part.a2ui)
		}
	}

	const sectionOnly = (part as { section?: object; text?: string }).section
	if (sectionOnly && !(part as { text?: string }).text) {
		return { submessage: undefined, section: sectionOnly }
	}

	if ('text' in part) {
		const extracted = extractText(part.text, part.extract, part.inlineEntities)
		return {
			submessage: { messageType: type.AI_RICH_RESPONSE_TEXT, messageText: part.text },
			section: section({
				__typename: 'GenAIMarkdownTextUXPrimitive',
				text: extracted.text,
				inline_entities: extracted.inlineEntities
			})
		}
	}

	if ('code' in part) {
		const codeLanguage = part.language ?? ''
		const codeBlocks = highlightCode(part.code, codeLanguage)
		return {
			submessage: { messageType: type.AI_RICH_RESPONSE_CODE, codeMetadata: { codeLanguage, codeBlocks } },
			section: section({
				__typename: 'GenAICodeUXPrimitive',
				language: codeLanguage,
				code_blocks: codeBlocks.map(block => ({
					content: block.codeContent,
					type: Highlight[block.highlightType!].replace('AI_RICH_RESPONSE_CODE_HIGHLIGHT_', '')
				}))
			})
		}
	}

	if ('table' in part) {
		const rows = part.table.map((items, index) => ({ items, isHeading: part.heading !== false && index === 0 }))
		const unifiedRows = rows.map(row => ({
			is_header: row.isHeading,
			cells: row.items,
			markdown_cells: row.items.map(cell => {
				const extracted = extractIE(cell, part.extract)
				return {
					text: extracted.text,
					...(extracted.inlineEntities.length ? { inline_entities: extracted.inlineEntities } : {})
				}
			})
		}))
		return {
			submessage: { messageType: type.AI_RICH_RESPONSE_TABLE, tableMetadata: { title: part.title, rows } },
			section: section({
				__typename: 'GenATableUXPrimitive',
				title: part.title,
				rows: unifiedRows
			})
		}
	}

	if ('imageUrl' in part) {
		const imageUrl = toImageUrl(part.imageUrl)
		const sourceUrl = typeof part.imageUrl === 'string' ? part.link : (part.imageUrl.sourceUrl ?? part.link)
		if (sourceUrl) {
			imageUrl.sourceUrl = sourceUrl
		}

		const alignment = ALIGNMENTS[part.alignment ?? 'center']
		return {
			submessage: {
				messageType: type.AI_RICH_RESPONSE_INLINE_IMAGE,
				imageMetadata: {
					imageUrl,
					imageText: part.caption,
					alignment,
					tapLinkUrl: part.link
				}
			},
			section: section({
				__typename: 'GenAIInlineImageUXPrimitive',
				image_url: imageJson(imageUrl),
				image_text: part.caption ?? null,
				alignment,
				tap_link_url: part.link ?? null
			})
		}
	}

	if ('gridImage' in part) {
		const gridImageUrl = toImageUrl(part.gridImage.gridImageUrl)
		const imageUrls = part.gridImage.imageUrls.map(toImageUrl)
		return {
			submessage: {
				messageType: type.AI_RICH_RESPONSE_GRID_IMAGE,
				gridImageMetadata: { gridImageUrl, imageUrls }
			},
			section: section({
				__typename: 'GenAIGridImageUXPrimitive',
				grid_image_url: imageJson(gridImageUrl),
				image_urls: imageUrls.map(imageJson)
			})
		}
	}

	if ('dynamic' in part) {
		const dynamicType =
			part.dynamic.type === 'gif'
				? DynamicType.AI_RICH_RESPONSE_DYNAMIC_METADATA_TYPE_GIF
				: DynamicType.AI_RICH_RESPONSE_DYNAMIC_METADATA_TYPE_IMAGE
		const dynamic = {
			type: dynamicType,
			version: part.dynamic.version ?? 0,
			url: part.dynamic.url,
			loopCount: part.dynamic.loopCount ?? 0
		}
		return {
			submessage: { messageType: type.AI_RICH_RESPONSE_DYNAMIC, dynamicMetadata: dynamic },
			section: section({
				__typename: 'GenAIDynamicUXPrimitive',
				type: dynamic.type,
				version: dynamic.version,
				url: dynamic.url,
				loop_count: dynamic.loopCount
			})
		}
	}

	if ('map' in part) {
		const { map } = part
		const annotations = map.annotations ?? []
		return {
			submessage: {
				messageType: type.AI_RICH_RESPONSE_MAP,
				mapMetadata: {
					centerLatitude: map.centerLatitude,
					centerLongitude: map.centerLongitude,
					latitudeDelta: map.latitudeDelta,
					longitudeDelta: map.longitudeDelta,
					annotations: annotations.map(annotation => ({
						annotationNumber: annotation.annotationNumber,
						latitude: annotation.latitude,
						longitude: annotation.longitude,
						title: annotation.title,
						body: annotation.body
					})),
					showInfoList: map.showInfoList ?? false
				}
			},
			section: section({
				__typename: 'GenAIMapUXPrimitive',
				center_latitude: map.centerLatitude,
				center_longitude: map.centerLongitude,
				latitude_delta: map.latitudeDelta,
				longitude_delta: map.longitudeDelta,
				show_info_list: map.showInfoList ?? false,
				annotations: annotations.map(annotation => ({
					annotation_number: annotation.annotationNumber,
					latitude: annotation.latitude,
					longitude: annotation.longitude,
					title: annotation.title,
					body: annotation.body
				}))
			})
		}
	}

	if ('latex' in part) {
		const expressions = part.latex.expressions ?? []
		return {
			submessage: {
				messageType: type.AI_RICH_RESPONSE_LATEX,
				latexMetadata: {
					text: part.latex.text,
					expressions: expressions.map(expression => ({
						latexExpression: expression.latexExpression,
						url: expression.url,
						width: expression.width,
						height: expression.height,
						fontHeight: expression.fontHeight,
						imageTopPadding: expression.imageTopPadding,
						imageLeadingPadding: expression.imageLeadingPadding,
						imageBottomPadding: expression.imageBottomPadding,
						imageTrailingPadding: expression.imageTrailingPadding
					}))
				}
			},
			section: section({
				__typename: 'GenAILatexUXPrimitive',
				text: part.latex.text,
				expressions: expressions.map(expression => ({
					latex_expression: expression.latexExpression,
					url: expression.url,
					width: expression.width,
					height: expression.height,
					font_height: expression.fontHeight,
					image_top_padding: expression.imageTopPadding,
					image_leading_padding: expression.imageLeadingPadding,
					image_bottom_padding: expression.imageBottomPadding,
					image_trailing_padding: expression.imageTrailingPadding
				}))
			})
		}
	}

	if ('contentItems' in part) {
		const contentType = part.contentItems.contentType === 'carousel' ? ContentType.CAROUSEL : ContentType.DEFAULT
		const items = part.contentItems.items
		return {
			submessage: {
				messageType: type.AI_RICH_RESPONSE_CONTENT_ITEMS,
				contentItemsMetadata: {
					contentType,
					itemsMetadata: items.map(item => ({
						reelItem: {
							title: item.title,
							profileIconUrl: item.profileIconUrl,
							thumbnailUrl: item.thumbnailUrl,
							videoUrl: item.videoUrl
						}
					}))
				}
			},
			section: section({
				__typename: 'GenAIContentItemsUXPrimitive',
				content_type: contentType,
				items_metadata: items.map(item => ({
					reel_item: {
						title: item.title,
						profile_icon_url: item.profileIconUrl,
						thumbnail_url: item.thumbnailUrl,
						video_url: item.videoUrl
					}
				}))
			})
		}
	}

	throw new Boom('richResponse: every part needs exactly one recognized kind', { statusCode: 400 })
}

const PART_KEYS = [
	'text',
	'code',
	'table',
	'imageUrl',
	'gridImage',
	'dynamic',
	'map',
	'latex',
	'contentItems',
	'a2ui',
	'section'
] as const

const validatePart = (part: RichResponsePart) => {
	// the builder keeps an empty text next to a ready section
	const isSection = typeof part === 'object' && part !== null && 'section' in part && !(part as { text?: string }).text
	const found = isSection
		? ['section']
		: PART_KEYS.filter(key => typeof part === 'object' && part !== null && key in part)
	if (found.length !== 1) {
		throw new Boom(
			'richResponse: every part needs exactly one of text, code, table, imageUrl, gridImage, dynamic, map, latex, contentItems, a2ui or section',
			{ statusCode: 400 }
		)
	}
}

/** Builds the message of `{ richResponse }`: text, code, tables, images, maps, LaTeX and content items in one bubble */
export const buildRichResponseMessage = (options: RichResponseOptions): proto.IMessage => {
	if (!options.parts?.length) {
		throw new Boom('richResponse needs at least one part', { statusCode: 400 })
	}

	options.parts.forEach(validatePart)
	const parts = options.parts.map(buildPart)
	const responseId = options.responseId ?? randomUUID()
	const botResponseId = options.botResponseId ?? responseId
	const forwarded = options.forwarded !== false
	const forwardingScore = options.forwardingScore ?? 1
	const messageSharing = options.messageSharing !== false

	const contextInfo: proto.IContextInfo | undefined = forwarded
		? {
				isForwarded: true,
				forwardingScore,
				forwardOrigin: options.forwardOrigin ?? proto.ContextInfo.ForwardOrigin.META_AI,
				forwardedAiBotMessageInfo: {
					botJid: options.botJid ?? DEFAULT_RICH_RESPONSE_BOT_JID
				},
				...(messageSharing
					? {
							botMessageSharingInfo: {
								botEntryPointOrigin: options.botEntryPointOrigin ?? proto.BotMetricsEntryPoint.META_AI_FORWARD,
								forwardScore: forwardingScore
							}
						}
					: {})
			}
		: undefined

	const notice = options.notification
	const sessionTransparencyMetadata =
		notice === true
			? {
					hcaId: `hca_${Date.now()}`,
					sessionTransparencyType: proto.SessionTransparencyType.NY_AI_SAFETY_DISCLAIMER
				}
			: notice && typeof notice === 'object'
				? {
						...(notice.disclaimerText ? { disclaimerText: notice.disclaimerText } : {}),
						hcaId: notice.hcaId ?? `hca_${Date.now()}`,
						sessionTransparencyType:
							notice.sessionTransparencyType ?? proto.SessionTransparencyType.NY_AI_SAFETY_DISCLAIMER
					}
				: undefined

	const botMetadata: proto.IBotMetadata = {
		botResponseId,
		...(options.disclaimerText ? { messageDisclaimerText: options.disclaimerText } : {}),
		...(sessionTransparencyMetadata ? { sessionTransparencyMetadata } : {}),
		...(options.verificationMetadata ? { verificationMetadata: options.verificationMetadata } : {})
	}

	let unifiedResponse: proto.IAIRichResponseUnifiedResponse | undefined
	if (options.unifiedResponse !== false) {
		const data = Buffer.from(
			JSON.stringify({
				__typename: 'GenAIUnifiedResponse',
				response_id: responseId,
				sections: parts.map(part => part.section).filter(item => item !== undefined)
			})
		)
		unifiedResponse = options.gzip ? { gzipData: gzipSync(data) } : { data }
	}

	return {
		// first key: the content type of the message, where contextInfo and mentions go
		botForwardedMessage: {
			message: {
				richResponseMessage: {
					messageType: proto.AIRichResponseMessageType.AI_RICH_RESPONSE_TYPE_STANDARD,
					submessages: parts
						.map(part => part.submessage)
						.filter((m): m is proto.IAIRichResponseSubMessage => m !== undefined),
					...(unifiedResponse ? { unifiedResponse } : {}),
					...(contextInfo ? { contextInfo } : {}),
					...(options.originalRecipientMetadata ? { originalRecipientMetadata: options.originalRecipientMetadata } : {})
				}
			}
		},
		messageContextInfo: { botMetadata }
	}
}
