import { Boom } from '@hapi/boom'
import { operations } from 'protococktail/mex'
import type { NewsletterCreateResponse, SocketConfig, WAMediaUpload } from '../Types'
import type {
	NewsletterCategory,
	NewsletterDirectoryView,
	NewsletterFollower,
	NewsletterInsights,
	NewsletterMetadata,
	NewsletterPage,
	NewsletterUpdate
} from '../Types'
import { QueryIds, XWAPaths } from '../Types'
import { generateMessageIDV2 } from '../Utils/generics'
import { generateProfilePicture } from '../Utils/messages-media'
import { type BinaryNode, getBinaryNodeChild, S_WHATSAPP_NET } from '../WABinary'
import { makeGroupsSocket } from './groups'
import { executeWMexQuery as genericExecuteWMexQuery } from './mex'

/** The parts of an XWA2Newsletter reply the parsed top-level fields are read from */
type RawNewsletter = {
	id: string
	thread_metadata?: {
		creation_time?: string | null
		description?: { text?: string | null } | null
		invite?: string | null
		name?: { text?: string | null } | null
		picture?: { direct_path?: string | null; id?: string | null } | null
		subscribers_count?: string | null
		verification?: 'VERIFIED' | 'UNVERIFIED' | null
	} | null
	viewer_metadata?: {
		mute?: 'ON' | 'OFF' | null
		settings?: { type: string; value: string }[] | null
	} | null
}

/** Reads the top-level metadata fields out of the nested objects WhatsApp replies with (WAWebMexNewsletterParseUtils) */
const parseNewsletterFields = ({ id, thread_metadata: thread, viewer_metadata: viewer }: RawNewsletter) => {
	// muting a channel is the MUTE_ADMIN_ACTIVITY setting; older replies have a `mute` field instead
	const mute = viewer?.mute ?? viewer?.settings?.find(({ type }) => type === 'MUTE_ADMIN_ACTIVITY')?.value
	return {
		id,
		name: thread?.name?.text ?? '',
		creation_time: thread?.creation_time ? parseInt(thread.creation_time, 10) : undefined,
		description: thread?.description?.text ?? undefined,
		invite: thread?.invite ?? undefined,
		subscribers: thread?.subscribers_count ? parseInt(thread.subscribers_count, 10) : undefined,
		verification: thread?.verification ?? undefined,
		// a channel without a picture comes back with `picture: null`
		picture: thread?.picture
			? {
					id: thread.picture.id ?? undefined,
					directPath: thread.picture.direct_path ?? undefined
				}
			: undefined,
		mute_state: mute === 'ON' || mute === 'OFF' ? mute : undefined
	} satisfies NewsletterMetadata
}

const parseNewsletterCreateResponse = (response: NewsletterCreateResponse | null): NewsletterMetadata => {
	if (!response?.id) {
		throw new Boom('Failed to create newsletter, the response has no id', { statusCode: 400, data: response })
	}

	return { owner: undefined, ...parseNewsletterFields(response) }
}

const parseNewsletterMetadata = (result: unknown): NewsletterMetadata | null => {
	if (typeof result !== 'object' || result === null) {
		return null
	}

	// the raw reply is kept next to the parsed fields, callers already read it
	if ('id' in result && typeof result.id === 'string') {
		return { ...result, ...parseNewsletterFields(result as RawNewsletter) }
	}

	if ('result' in result && typeof result.result === 'object' && result.result !== null && 'id' in result.result) {
		return { ...result.result, ...parseNewsletterFields(result.result as RawNewsletter) }
	}

	return null
}

/** Requests whose answer is not under the name of their field (`alias` in the persisted request) */
const MEX_ALIASES: Record<string, string> = { xwa2_newsletters_poll_voter_list: 'voter_list' }

type RawPage = { page_info?: { endCursor?: string | null; hasNextPage?: boolean | null } | null; result?: unknown }

type RawEdges<T> = { edges?: (T | null)[] | null } | null

type RawInsight = {
	id?: string | number | null
	values?: { value?: string | number | null; timestamp?: string | null }[] | null
}

const parseNewsletterList = (list: unknown): NewsletterMetadata[] =>
	(Array.isArray(list) ? list : []).map(parseNewsletterMetadata).filter(channel => channel !== null)

const parseNewsletterPage = (page: RawPage | null): NewsletterPage => ({
	channels: parseNewsletterList(page?.result),
	cursor: (page?.page_info?.hasNextPage && page.page_info.endCursor) || undefined
})

const toOptionalNumber = (value: string | number | null | undefined) => {
	const number = value === null || value === undefined || value === '' ? NaN : Number(value)
	return Number.isNaN(number) ? undefined : number
}

const INSIGHT_DAYS = 30

/** The numbers WhatsApp Web asks for on the insights page; the IDs are its own (WAWebNewsletterMetricUtils) */
const INSIGHTS = {
	followers: { id: 6, type: 'FOLLOWER', group_by: { number_of_days: INSIGHT_DAYS } },
	netFollows: { id: 3, type: 'NET_FOLLOWS', group_by: { number_of_days: INSIGHT_DAYS } },
	followsPerDay: { id: 8, type: 'FOLLOWS', group_by: { number_of_days: 1 }, limit: INSIGHT_DAYS },
	unfollowsPerDay: { id: 9, type: 'UNFOLLOWS', group_by: { number_of_days: 1 }, limit: INSIGHT_DAYS }
}

const checkServerId = (serverId: string) => {
	if (!/^\d+$/.test(serverId)) {
		throw new Boom('This needs the server ID of the post, not its message ID', { statusCode: 400 })
	}

	return serverId
}

/** Accepts a whole https://whatsapp.com/channel/<code> link as well as the code */
const inviteCodeFromLink = (key: string) =>
	key.trim().replace(/^(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([^/?#]+).*$/i, '$1')

export const makeNewsletterSocket = (config: SocketConfig) => {
	const sock = makeGroupsSocket(config)
	const { query, generateMessageTag } = sock

	const executeWMexQuery = <T>(variables: Record<string, unknown>, queryId: string, dataPath: string): Promise<T> => {
		return genericExecuteWMexQuery<T>(variables, queryId, dataPath, query, generateMessageTag)
	}

	const newsletterUpdate = async (jid: string, updates: NewsletterUpdate) => {
		const variables = {
			newsletter_id: jid,
			updates: {
				...updates,
				settings: null
			}
		}
		return executeWMexQuery(variables, QueryIds.UPDATE_METADATA, 'xwa2_newsletter_update')
	}

	const newsletterMetadata = async (type: 'invite' | 'jid', key: string) => {
		const variables = {
			fetch_creation_time: true,
			fetch_full_image: true,
			fetch_viewer_metadata: true,
			input: {
				key: type === 'invite' ? inviteCodeFromLink(key) : key,
				type: type.toUpperCase()
			}
		}
		const result = await executeWMexQuery<unknown>(variables, QueryIds.METADATA, XWAPaths.xwa2_newsletter_metadata)
		return parseNewsletterMetadata(result)
	}

	const mexQuery = async <T = unknown>(name: string, variables: Record<string, unknown> = {}): Promise<T> => {
		const operation = Object.prototype.hasOwnProperty.call(operations, name) ? operations[name] : undefined
		// the ones with a word for an ID go to another server
		if (!operation || !/^\d+$/.test(operation.id) || operation.kind === 'subscription') {
			throw new Boom(`Unknown WhatsApp request: ${name}`, { statusCode: 400 })
		}

		const unknown = Object.keys(variables).filter(variable => !operation.variables.includes(variable))
		if (unknown.length) {
			throw new Boom(`${name} takes ${operation.variables.join(', ') || 'nothing'}, not ${unknown.join(', ')}`, {
				statusCode: 400
			})
		}

		const root = operation.roots[0]!
		return executeWMexQuery<T>(variables, operation.id, MEX_ALIASES[root] ?? root)
	}

	const setPinned = async (jid: string, serverIds: string | string[], pinned: boolean) => {
		const ids = [serverIds].flat()
		if (!ids.length || ids.some(id => !/^\d+$/.test(id))) {
			throw new Boom('Pinning needs the server IDs of the posts, not their message IDs', { statusCode: 400 })
		}

		await executeWMexQuery(
			{ newsletter_id: jid, input: { message_ids: ids } },
			pinned ? QueryIds.NEWSLETTER_PIN : QueryIds.NEWSLETTER_UNPIN,
			pinned ? XWAPaths.xwa2_newsletter_pin_messages : XWAPaths.xwa2_newsletter_unpin_messages
		)
	}

	/** Muting a channel turns on its MUTE_ADMIN_ACTIVITY setting (WAWebNewsletterUpdateUserSettingJob) */
	const setNewsletterMuted = (jid: string, muted: boolean) => {
		return executeWMexQuery(
			{ input: { newsletter_id: jid, type: 'MUTE_ADMIN_ACTIVITY', value: muted ? 'ON' : 'OFF' } },
			QueryIds.NEWSLETTER_USER_SETTING,
			XWAPaths.xwa2_newsletter_update_user_setting
		)
	}

	return {
		...sock,
		newsletterCreate: async (name: string, description?: string): Promise<NewsletterMetadata> => {
			const variables = {
				input: {
					name,
					description: description ?? null,
					picture: null
				}
			}
			const rawResponse = await executeWMexQuery<NewsletterCreateResponse | null>(
				variables,
				QueryIds.NEWSLETTER_CREATE,
				XWAPaths.xwa2_newsletter_create
			)
			return parseNewsletterCreateResponse(rawResponse)
		},

		newsletterUpdate,

		newsletterSubscribers: async (jid: string): Promise<{ subscribers: number }> => {
			const metadata = await newsletterMetadata('jid', jid)
			const subscribers = metadata?.subscribers
			if (subscribers === undefined || Number.isNaN(subscribers)) {
				throw new Boom('Failed to read newsletter subscribers, the response has no count', {
					statusCode: 400,
					data: metadata
				})
			}

			return { subscribers }
		},

		newsletterMetadata,

		newsletterFollow: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.FOLLOW, XWAPaths.xwa2_newsletter_join_v2)
		},

		newsletterUnfollow: (jid: string) => {
			return executeWMexQuery({ newsletter_id: jid }, QueryIds.UNFOLLOW, XWAPaths.xwa2_newsletter_leave_v2)
		},

		newsletterMute: (jid: string) => {
			return setNewsletterMuted(jid, true)
		},

		newsletterUnmute: (jid: string) => {
			return setNewsletterMuted(jid, false)
		},

		newsletterUpdateName: async (jid: string, name: string) => {
			return await newsletterUpdate(jid, { name })
		},

		newsletterUpdateDescription: async (jid: string, description: string) => {
			return await newsletterUpdate(jid, { description })
		},

		newsletterUpdatePicture: async (jid: string, content: WAMediaUpload) => {
			const { img } = await generateProfilePicture(content)
			return await newsletterUpdate(jid, { picture: img.toString('base64') })
		},

		newsletterRemovePicture: async (jid: string) => {
			return await newsletterUpdate(jid, { picture: '' })
		},

		newsletterReactMessage: async (jid: string, serverId: string, reaction?: string) => {
			// WASmaxMessagePublishNewsletterRPC expects a message stanza ID (WAWebMsgKey.newId), not an IQ tag,
			// and reports rejections on the <ack error="..."> attribute rather than an <error> child node.
			const result = await query({
				tag: 'message',
				attrs: {
					to: jid,
					...(reaction ? {} : { edit: '7' }),
					type: 'reaction',
					server_id: serverId,
					id: generateMessageIDV2(sock.authState?.creds?.me?.id, config.browser)
				},
				content: [
					{
						tag: 'reaction',
						attrs: reaction ? { code: reaction } : {}
					}
				]
			})
			if (result?.attrs?.error) {
				throw new Boom('Server rejected the newsletter reaction', {
					statusCode: Number(result.attrs.error) || 502,
					data: result
				})
			}
		},

		/**
		 * Fetches posts of a channel, the latest ones unless a cursor is given.
		 * @param after only posts after this server ID
		 * @param before only posts before this server ID
		 * @param since with a cursor, fetches the view and reaction counts that changed since
		 * this Unix timestamp (in seconds) instead of the posts
		 */
		newsletterFetchMessages: async (jid: string, count: number, since?: number, after?: number, before?: number) => {
			if (after && before) {
				throw new Boom('Pass either after or before, not both', { statusCode: 400 })
			}

			if (since && !after && !before) {
				throw new Boom('Fetching updates with since needs after or before', { statusCode: 400 })
			}

			const attrs: BinaryNode['attrs'] = { count: count.toString() }
			if (after) {
				attrs.after = after.toString()
			} else if (before) {
				attrs.before = before.toString()
			}

			// WhatsApp Web asks the server for posts (GetNewsletterMessagesRPC) and the channel
			// for updates (GetNewsletterMessageUpdatesRPC), which only answers with a cursor
			const isUpdates = typeof since === 'number' && !!(after || before)
			return query({
				tag: 'iq',
				attrs: {
					id: generateMessageTag(),
					type: 'get',
					xmlns: 'newsletter',
					to: isUpdates ? jid : S_WHATSAPP_NET
				},
				content: [
					isUpdates
						? { tag: 'message_updates', attrs: { ...attrs, since: since.toString() } }
						: { tag: 'messages', attrs: { ...attrs, type: 'jid', jid } }
				]
			})
		},

		subscribeNewsletterUpdates: async (jid: string): Promise<{ duration: string } | null> => {
			const result = await query({
				tag: 'iq',
				attrs: {
					id: generateMessageTag(),
					type: 'set',
					xmlns: 'newsletter',
					to: jid
				},
				content: [{ tag: 'live_updates', attrs: {}, content: [] }]
			})
			const liveUpdatesNode = getBinaryNodeChild(result, 'live_updates')
			const duration = liveUpdatesNode?.attrs?.duration
			return duration ? { duration: duration } : null
		},

		newsletterAdminCount: async (jid: string): Promise<number> => {
			const response = await executeWMexQuery<{ admin_count: number }>(
				{ newsletter_id: jid },
				QueryIds.NEWSLETTER_ADMIN_INFO,
				XWAPaths.xwa2_newsletter_admin_count
			)
			return response.admin_count
		},

		newsletterAdminCapabilities: async (): Promise<Record<string, string[]>> => {
			// null when the account manages no channel (WAWebMexFetchNewslettersAdminCapabilitiesJob)
			const channels = await executeWMexQuery<
				({ id?: string | null; capabilities?: (string | null)[] | null } | null)[] | null
			>({}, QueryIds.NEWSLETTERS_ADMIN_CAPABILITIES, XWAPaths.xwa2_newsletters_admin_capabilities)

			const capabilities: Record<string, string[]> = {}
			for (const channel of channels ?? []) {
				if (channel?.id) {
					capabilities[channel.id] = (channel.capabilities ?? []).filter(name => name !== null)
				}
			}

			return capabilities
		},

		newsletterChangeOwner: async (jid: string, newOwnerJid: string) => {
			await executeWMexQuery(
				{ newsletter_id: jid, user_id: newOwnerJid },
				QueryIds.NEWSLETTER_CHANGE_OWNER,
				XWAPaths.xwa2_newsletter_change_owner
			)
		},

		newsletterDemote: async (jid: string, userJid: string) => {
			await executeWMexQuery(
				{ newsletter_id: jid, user_id: userJid },
				QueryIds.NEWSLETTER_DEMOTE,
				XWAPaths.xwa2_newsletter_admin_demote
			)
		},

		mexQuery,

		newsletterFollowed: async (): Promise<NewsletterMetadata[]> => {
			const channels = await executeWMexQuery<unknown[] | null>(
				{ fetch_wamo_sub: false, fetch_status_metadata: false },
				QueryIds.NEWSLETTER_SUBSCRIBED,
				XWAPaths.xwa2_newsletter_subscribed
			)
			return parseNewsletterList(channels)
		},

		newsletterSearch: async (
			text: string,
			{
				categories = [],
				limit = 20,
				cursor
			}: { categories?: NewsletterCategory[]; limit?: number; cursor?: string } = {}
		): Promise<NewsletterPage> => {
			return parseNewsletterPage(
				await mexQuery<RawPage | null>('WAWebMexFetchNewsletterDirectorySearchResultsJobQuery', {
					input: { search_text: text, categories, limit, start_cursor: cursor },
					fetch_status_metadata: false
				})
			)
		},

		newsletterDirectory: async ({
			view = 'RECOMMENDED',
			countries = [],
			categories = [],
			limit = 20,
			cursor
		}: {
			view?: NewsletterDirectoryView
			countries?: string[]
			categories?: NewsletterCategory[]
			limit?: number
			cursor?: string
		} = {}): Promise<NewsletterPage> => {
			return parseNewsletterPage(
				await mexQuery<RawPage | null>('WAWebMexFetchNewsletterDirectoryListJobQuery', {
					input: { view, filters: { country_codes: countries, categories }, limit, start_cursor: cursor },
					fetch_status_metadata: false
				})
			)
		},

		newsletterDirectoryCategories: async (
			categories: NewsletterCategory[],
			{ country, limit = 10 }: { country?: string; limit?: number } = {}
		) => {
			const reply = await mexQuery<{
				result?: { category?: string; category_title?: string | null; newsletters?: unknown }[] | null
			} | null>('WAWebMexFetchNewsletterDirectoryCategoriesPreviewJobQuery', {
				input: { categories, country_code: country || undefined, per_category_limit: limit },
				fetch_status_metadata: false
			})
			return (reply?.result ?? []).map(({ category, category_title: title, newsletters }) => ({
				category: category as NewsletterCategory,
				title: title ?? '',
				channels: parseNewsletterList(newsletters)
			}))
		},

		newsletterRecommended: async ({ countries = [], limit = 20 }: { countries?: string[]; limit?: number } = {}) => {
			const reply = await mexQuery<RawPage | null>('WAWebMexFetchRecommendedNewslettersJobQuery', {
				input: { limit, country_codes: countries },
				fetch_status_metadata: false
			})
			return parseNewsletterList(reply?.result)
		},

		newsletterSimilar: async (
			jid: string,
			{ countries = [], limit = 10 }: { countries?: string[]; limit?: number } = {}
		) => {
			const reply = await mexQuery<RawPage | null>('WAWebMexFetchSimilarNewslettersJobQuery', {
				input: { newsletter_id: jid, limit, country_codes: countries },
				fetch_status_metadata: false
			})
			return parseNewsletterList(reply?.result)
		},

		newsletterInsights: async (jid: string): Promise<NewsletterInsights> => {
			const reply = await mexQuery<{
				metrics_status?: string | null
				last_update_time?: string | null
				result?: RawInsight[] | null
			} | null>('WAWebMexFetchNewsletterInsightsJobQuery', {
				input: { newsletter_id: jid, metrics: Object.values(INSIGHTS) }
			})
			const valuesOf = ({ id }: { id: number }) => reply?.result?.find(metric => Number(metric.id) === id)?.values ?? []
			const perDay = (metric: { id: number }) =>
				valuesOf(metric)
					.map(({ value, timestamp }) => ({
						timestamp: toOptionalNumber(timestamp) ?? 0,
						count: toOptionalNumber(value) ?? 0
					}))
					.filter(day => day.timestamp)
					.sort((a, b) => a.timestamp - b.timestamp)
			return {
				available: reply?.metrics_status === 'OK',
				updatedAt: toOptionalNumber(reply?.last_update_time),
				followers: toOptionalNumber(valuesOf(INSIGHTS.followers)[0]?.value),
				netFollows: toOptionalNumber(valuesOf(INSIGHTS.netFollows)[0]?.value),
				followsPerDay: perDay(INSIGHTS.followsPerDay),
				unfollowsPerDay: perDay(INSIGHTS.unfollowsPerDay)
			}
		},

		newsletterFollowers: async (jid: string, count = 50): Promise<NewsletterFollower[]> => {
			const reply = await mexQuery<{
				followers?: RawEdges<{
					follow_time?: string | null
					role?: string | null
					node?: {
						id?: string | null
						display_name?: string | null
						pn?: string | null
						username_info?: { username?: string | null } | null
					} | null
				}>
			} | null>('WAWebMexFetchNewsletterFollowersJobQuery', { input: { newsletter_id: jid, count } })
			return (reply?.followers?.edges ?? []).flatMap(edge =>
				edge?.node?.id
					? {
							id: edge.node.id,
							phoneNumber: edge.node.pn ?? undefined,
							name: edge.node.display_name ?? undefined,
							username: edge.node.username_info?.username ?? undefined,
							role: edge.role ?? undefined,
							followedAt: toOptionalNumber(edge.follow_time)
						}
					: []
			)
		},

		newsletterReactionSenders: async (jid: string, serverId: string) => {
			const reply = await mexQuery<{
				reactions?:
					| { reaction_code?: string | null; sender_list?: RawEdges<{ node?: { id?: string | null } | null }> }[]
					| null
			} | null>('WAWebMexFetchNewsletterMessageReactionSenderListJobQuery', {
				input: { id: jid, server_id: checkServerId(serverId) }
			})
			return (reply?.reactions ?? []).map(({ reaction_code: reaction, sender_list: senders }) => ({
				reaction: reaction ?? '',
				senders: (senders?.edges ?? []).flatMap(edge => edge?.node?.id ?? [])
			}))
		},

		newsletterPollVoters: async (jid: string, serverId: string, limit = 50) => {
			const reply = await mexQuery<{
				votes?:
					| {
							vote_hash?: string | null
							voter_list?: RawEdges<{ action_time?: string | null; node?: { id?: string | null } | null }>
					  }[]
					| null
			} | null>('WAWebMexFetchNewsletterPollVotersJobQuery', {
				input: { limit, server_id: checkServerId(serverId), newsletter_id: jid }
			})
			return (reply?.votes ?? []).flatMap(({ vote_hash: hash, voter_list: voters }) =>
				hash
					? {
							optionHash: Buffer.from(hash, 'base64').toString('hex'),
							voters: (voters?.edges ?? []).flatMap(edge =>
								// WhatsApp gives this time in microseconds
								edge?.node?.id
									? { id: edge.node.id, votedAt: Math.floor((toOptionalNumber(edge.action_time) ?? 0) / 1e6) }
									: []
							)
						}
					: []
			)
		},

		newsletterPendingAdminInvites: async (jid: string): Promise<string[]> => {
			const reply = await mexQuery<{
				pending_admin_invites?: ({ user?: { id?: string | null } | null } | null)[] | null
			} | null>('WAWebMexFetchNewsletterPendingInvitesJobQuery', { newsletter_id: jid })
			return (reply?.pending_admin_invites ?? []).flatMap(invite => invite?.user?.id ?? [])
		},

		newsletterPinMessages: (jid: string, serverIds: string | string[]) => setPinned(jid, serverIds, true),

		newsletterUnpinMessages: (jid: string, serverIds: string | string[]) => setPinned(jid, serverIds, false),

		newsletterInviteAdmin: (jid: string, userJid: string) => {
			return executeWMexQuery(
				{ newsletter_id: jid, user_id: userJid },
				QueryIds.NEWSLETTER_ADMIN_INVITE,
				XWAPaths.xwa2_newsletter_admin_invite_create
			)
		},

		newsletterRevokeAdminInvite: async (jid: string, userJid: string) => {
			await executeWMexQuery(
				{ newsletter_id: jid, user_id: userJid },
				QueryIds.NEWSLETTER_ADMIN_INVITE_REVOKE,
				XWAPaths.xwa2_newsletter_admin_invite_revoke
			)
		},

		newsletterAcceptAdminInvite: async (jid: string) => {
			await executeWMexQuery(
				{ newsletter_id: jid },
				QueryIds.NEWSLETTER_ADMIN_INVITE_ACCEPT,
				XWAPaths.xwa2_newsletter_admin_invite_accept
			)
		},

		newsletterDelete: async (jid: string) => {
			await executeWMexQuery({ newsletter_id: jid }, QueryIds.DELETE, XWAPaths.xwa2_newsletter_delete_v2)
		}
	}
}

export type NewsletterSocket = ReturnType<typeof makeNewsletterSocket>
