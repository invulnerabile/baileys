import { jest } from '@jest/globals'
import type { SocketConfig } from '../../Types'
import type { BinaryNode } from '../../WABinary'

const query = jest.fn<(node: BinaryNode) => Promise<BinaryNode>>()

jest.unstable_mockModule('../../Socket/groups', () => ({
	makeGroupsSocket: () => ({ query, generateMessageTag: () => 'tag-1' })
}))

const { makeNewsletterSocket } = await import('../../Socket/newsletter')
const { default: mexData } = await import('protococktail/mex')

const CHANNEL = '120363000000000000@newsletter'
const USER = '100000000000001@lid'

const mexReply = (data: unknown): BinaryNode => ({
	tag: 'iq',
	attrs: { type: 'result' },
	content: [{ tag: 'result', attrs: {}, content: Buffer.from(JSON.stringify({ data })) }]
})

const sentRequest = () => {
	expect(query).toHaveBeenCalledTimes(1)
	const [child] = query.mock.calls[0]![0].content as BinaryNode[]
	const { variables } = JSON.parse((child!.content as Buffer).toString())
	return { id: child!.attrs.query_id, variables }
}

describe('channel requests', () => {
	const sock = makeNewsletterSocket({} as SocketConfig)

	beforeEach(() => query.mockReset())

	// the operation names are those of the persisted requests in WhatsApp Web
	it.each([
		{
			operation: 'WAWebMexCreateNewsletterJobMutation',
			root: 'xwa2_newsletter_create',
			reply: { id: CHANNEL },
			run: () => sock.newsletterCreate('Name', 'Text'),
			variables: { input: { name: 'Name', description: 'Text', picture: null } }
		},
		{
			operation: 'WAWebMexFetchNewsletterAdminInfoJobQuery',
			root: 'xwa2_newsletter_admin',
			reply: { id: CHANNEL, admin_count: 3 },
			run: () => sock.newsletterAdminCount(CHANNEL),
			variables: { newsletter_id: CHANNEL },
			result: 3
		},
		{
			operation: 'WAWebMexUpdateNewsletterUserSettingJobMutation',
			root: 'xwa2_newsletter_update_user_setting',
			reply: { id: CHANNEL, state: { type: 'ACTIVE' } },
			run: () => sock.newsletterMute(CHANNEL),
			variables: { input: { newsletter_id: CHANNEL, type: 'MUTE_ADMIN_ACTIVITY', value: 'ON' } }
		},
		{
			operation: 'WAWebMexUpdateNewsletterUserSettingJobMutation',
			root: 'xwa2_newsletter_update_user_setting',
			reply: { id: CHANNEL, state: { type: 'ACTIVE' } },
			run: () => sock.newsletterUnmute(CHANNEL),
			variables: { input: { newsletter_id: CHANNEL, type: 'MUTE_ADMIN_ACTIVITY', value: 'OFF' } }
		},
		{
			operation: 'WAWebMexChangeNewsletterOwnerJobMutation',
			root: 'xwa2_newsletter_change_owner',
			reply: { id: CHANNEL },
			run: () => sock.newsletterChangeOwner(CHANNEL, USER),
			variables: { newsletter_id: CHANNEL, user_id: USER }
		},
		{
			operation: 'WAWebMexDemoteNewsletterAdminJobMutation',
			root: 'xwa2_newsletter_admin_demote',
			reply: { id: CHANNEL },
			run: () => sock.newsletterDemote(CHANNEL, USER),
			variables: { newsletter_id: CHANNEL, user_id: USER }
		},
		{
			operation: 'WAWebMexNewsletterPinMessagesJobMutation',
			root: 'xwa2_newsletter_pin_messages',
			reply: { id: CHANNEL },
			run: () => sock.newsletterPinMessages(CHANNEL, '101'),
			variables: { newsletter_id: CHANNEL, input: { message_ids: ['101'] } }
		},
		{
			operation: 'WAWebMexNewsletterUnpinMessagesJobMutation',
			root: 'xwa2_newsletter_unpin_messages',
			reply: { id: CHANNEL },
			run: () => sock.newsletterUnpinMessages(CHANNEL, ['101', '102']),
			variables: { newsletter_id: CHANNEL, input: { message_ids: ['101', '102'] } }
		},
		{
			operation: 'WAWebMexCreateNewsletterAdminInviteJobMutation',
			root: 'xwa2_newsletter_admin_invite_create',
			reply: { id: CHANNEL },
			run: () => sock.newsletterInviteAdmin(CHANNEL, USER),
			variables: { newsletter_id: CHANNEL, user_id: USER }
		},
		{
			operation: 'WAWebMexRevokeNewsletterAdminInviteJobMutation',
			root: 'xwa2_newsletter_admin_invite_revoke',
			reply: { id: CHANNEL },
			run: () => sock.newsletterRevokeAdminInvite(CHANNEL, USER),
			variables: { newsletter_id: CHANNEL, user_id: USER }
		},
		{
			operation: 'WAWebMexAcceptNewsletterAdminInviteJobMutation',
			root: 'xwa2_newsletter_admin_invite_accept',
			reply: { id: CHANNEL },
			run: () => sock.newsletterAcceptAdminInvite(CHANNEL),
			variables: { newsletter_id: CHANNEL }
		},
		{
			operation: 'WAWebMexFetchNewsletterFollowersJobQuery',
			root: 'xwa2_newsletter_followers',
			reply: { id: CHANNEL },
			run: () => sock.mexQuery('WAWebMexFetchNewsletterFollowersJobQuery', { input: { a: 1 } }),
			variables: { input: { a: 1 } }
		}
	])('sends $operation', async ({ operation, root, reply, run, variables, result }) => {
		query.mockResolvedValueOnce(mexReply({ [root]: reply }))

		const answer = await run()

		if (result !== undefined) {
			expect(answer).toBe(result)
		}

		expect(sentRequest()).toEqual({ id: mexData.operations[operation]!.id, variables })
		expect(mexData.operations[operation]!.roots).toEqual([root])
	})

	it('lists the channels you follow', async () => {
		query.mockResolvedValueOnce(
			mexReply({ xwa2_newsletter_subscribed: [{ id: CHANNEL, thread_metadata: { name: { text: 'News' } } }, null] })
		)
		expect(await sock.newsletterFollowed()).toMatchObject([{ id: CHANNEL, name: 'News' }])
		expect(sentRequest().id).toBe(mexData.operations.WAWebMexFetchAllNewslettersMetadataJobQuery!.id)
	})

	const RAW = { id: CHANNEL, thread_metadata: { name: { text: 'News' }, subscribers_count: '7' } }
	const PARSED = [{ id: CHANNEL, name: 'News', subscribers: 7 }]
	const NO_STATUS = { fetch_status_metadata: false }

	it.each([
		{
			operation: 'WAWebMexFetchNewsletterDirectorySearchResultsJobQuery',
			run: () => sock.newsletterSearch('news', { categories: ['NEWS'], limit: 5, cursor: 'a' }),
			variables: { input: { search_text: 'news', categories: ['NEWS'], limit: 5, start_cursor: 'a' }, ...NO_STATUS },
			reply: { result: [RAW, null], page_info: { hasNextPage: true, endCursor: 'b' } },
			result: { channels: PARSED, cursor: 'b' }
		},
		{
			operation: 'WAWebMexFetchNewsletterDirectoryListJobQuery',
			run: () => sock.newsletterDirectory({ view: 'POPULAR', countries: ['IT'] }),
			variables: {
				input: { view: 'POPULAR', filters: { country_codes: ['IT'], categories: [] }, limit: 20 },
				...NO_STATUS
			},
			reply: { result: [RAW], page_info: { hasNextPage: false, endCursor: 'b' } },
			result: { channels: PARSED, cursor: undefined }
		},
		{
			operation: 'WAWebMexFetchNewsletterDirectoryCategoriesPreviewJobQuery',
			run: () => sock.newsletterDirectoryCategories(['NEWS'], { country: 'IT', limit: 2 }),
			variables: { input: { categories: ['NEWS'], country_code: 'IT', per_category_limit: 2 }, ...NO_STATUS },
			reply: { result: [{ category: 'NEWS', category_title: 'News', newsletters: [RAW] }] },
			result: [{ category: 'NEWS', title: 'News', channels: PARSED }]
		},
		{
			operation: 'WAWebMexFetchRecommendedNewslettersJobQuery',
			run: () => sock.newsletterRecommended(),
			variables: { input: { limit: 20, country_codes: [] }, ...NO_STATUS },
			reply: { result: [RAW] },
			result: PARSED
		},
		{
			operation: 'WAWebMexFetchSimilarNewslettersJobQuery',
			run: () => sock.newsletterSimilar(CHANNEL),
			variables: { input: { newsletter_id: CHANNEL, limit: 10, country_codes: [] }, ...NO_STATUS },
			reply: { result: [RAW] },
			result: PARSED
		},
		{
			operation: 'WAWebMexFetchNewsletterInsightsJobQuery',
			run: () => sock.newsletterInsights(CHANNEL),
			variables: {
				input: {
					newsletter_id: CHANNEL,
					metrics: [
						{ id: 6, type: 'FOLLOWER', group_by: { number_of_days: 30 } },
						{ id: 3, type: 'NET_FOLLOWS', group_by: { number_of_days: 30 } },
						{ id: 8, type: 'FOLLOWS', group_by: { number_of_days: 1 }, limit: 30 },
						{ id: 9, type: 'UNFOLLOWS', group_by: { number_of_days: 1 }, limit: 30 }
					]
				}
			},
			reply: {
				metrics_status: 'OK',
				last_update_time: '1700000000',
				result: [
					{ id: '6', values: [{ value: 0 }] },
					{
						id: '8',
						values: [
							{ value: 2, timestamp: '200' },
							{ value: 1, timestamp: '100' }
						]
					}
				]
			},
			result: {
				available: true,
				updatedAt: 1700000000,
				followers: 0,
				netFollows: undefined,
				followsPerDay: [
					{ timestamp: 100, count: 1 },
					{ timestamp: 200, count: 2 }
				],
				unfollowsPerDay: []
			}
		},
		{
			operation: 'WAWebMexFetchNewsletterFollowersJobQuery',
			run: () => sock.newsletterFollowers(CHANNEL, 5),
			variables: { input: { newsletter_id: CHANNEL, count: 5 } },
			reply: {
				followers: {
					edges: [{ role: 'ADMIN', follow_time: '100', node: { id: USER, display_name: 'Ann' } }, { node: null }]
				}
			},
			result: [{ id: USER, name: 'Ann', role: 'ADMIN', followedAt: 100 }]
		},
		{
			operation: 'WAWebMexFetchNewsletterMessageReactionSenderListJobQuery',
			run: () => sock.newsletterReactionSenders(CHANNEL, '101'),
			variables: { input: { id: CHANNEL, server_id: '101' } },
			reply: { reactions: [{ reaction_code: '👍', sender_list: { edges: [{ node: { id: USER } }, null] } }] },
			result: [{ reaction: '👍', senders: [USER] }]
		},
		{
			operation: 'WAWebMexFetchNewsletterPollVotersJobQuery',
			root: 'voter_list',
			run: () => sock.newsletterPollVoters(CHANNEL, '101', 5),
			variables: { input: { limit: 5, server_id: '101', newsletter_id: CHANNEL } },
			reply: {
				votes: [{ vote_hash: '/wA=', voter_list: { edges: [{ action_time: '1700000000000000', node: { id: USER } }] } }]
			},
			result: [{ optionHash: 'ff00', voters: [{ id: USER, votedAt: 1700000000 }] }]
		},
		{
			operation: 'WAWebMexFetchNewsletterPendingInvitesJobQuery',
			run: () => sock.newsletterPendingAdminInvites(CHANNEL),
			variables: { newsletter_id: CHANNEL },
			reply: { pending_admin_invites: [{ user: { id: USER } }, null] },
			result: [USER]
		}
	])('reads the answer of $operation', async ({ operation, root, run, variables, reply, result }) => {
		const { id, roots } = mexData.operations[operation]!
		query.mockResolvedValueOnce(mexReply({ [root ?? roots[0]!]: reply }))
		const answer = await run()
		if (Array.isArray(result)) {
			expect(answer).toHaveLength(result.length)
		}

		expect(answer).toMatchObject(result)
		expect(sentRequest()).toEqual({ id, variables })
	})

	it('gives nothing when WhatsApp answers null', async () => {
		query.mockImplementation(async () => mexReply({ xwa2_newsletters_directory_search: null, voter_list: null }))
		expect(await sock.newsletterSearch('x')).toEqual({ channels: [], cursor: undefined })
		expect(await sock.newsletterPollVoters(CHANNEL, '101')).toEqual([])
	})

	it('needs the server ID of a post', async () => {
		await expect(sock.newsletterReactionSenders(CHANNEL, '3EB0AA')).rejects.toThrow('server ID')
		await expect(sock.newsletterPollVoters(CHANNEL, '3EB0AA')).rejects.toThrow('server ID')
		expect(query).not.toHaveBeenCalled()
	})

	it.each([[[]], ['3EB0AA'], [['101', '3EB0AA']]])('does not pin %j', async ids => {
		await expect(sock.newsletterPinMessages(CHANNEL, ids)).rejects.toThrow('server IDs')
		expect(query).not.toHaveBeenCalled()
	})

	it.each([
		['constructor', {}, 'Unknown'],
		['WAWebMexNope', {}, 'Unknown'],
		['WAWebMexFetchNewsletterAdminInfoJobQuery', { jid: CHANNEL }, 'takes newsletter_id, not jid']
	])('refuses the request %s', async (name, variables, message) => {
		await expect(sock.mexQuery(name, variables)).rejects.toThrow(message)
		expect(query).not.toHaveBeenCalled()
	})

	it('reads the number of subscribers from the metadata', async () => {
		query.mockResolvedValueOnce(
			mexReply({ xwa2_newsletter: { id: CHANNEL, thread_metadata: { subscribers_count: '42' } } })
		)

		await expect(sock.newsletterSubscribers(CHANNEL)).resolves.toEqual({ subscribers: 42 })
		expect(sentRequest().variables.input).toEqual({ key: CHANNEL, type: 'JID' })
	})

	it('rejects when the channel or its count is missing', async () => {
		query.mockResolvedValueOnce(mexReply({ xwa2_newsletter: null }))
		await expect(sock.newsletterSubscribers(CHANNEL)).rejects.toThrow('the response has no count')

		query.mockResolvedValueOnce(mexReply({ xwa2_newsletter: { id: CHANNEL, thread_metadata: null } }))
		await expect(sock.newsletterSubscribers(CHANNEL)).rejects.toThrow('the response has no count')

		query.mockResolvedValueOnce(
			mexReply({ xwa2_newsletter: { id: CHANNEL, thread_metadata: { subscribers_count: 'unknown' } } })
		)
		await expect(sock.newsletterSubscribers(CHANNEL)).rejects.toThrow('the response has no count')
	})
})
