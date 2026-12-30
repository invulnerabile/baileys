import type { BinaryNode } from '../../WABinary/types'
import type { WAMediaUpload } from '../Message'
import type {
	NewsletterCategory,
	NewsletterDirectoryView,
	NewsletterFollower,
	NewsletterInsights,
	NewsletterMetadata,
	NewsletterPage,
	NewsletterUpdate
} from '../Mex'

/**
 * Creating, following and managing channels. WhatsApp's protocol calls them newsletters, and their JIDs
 * end in `@newsletter`. Post to one with `sendMessage()`.
 *
 * Every method throws a `Boom` when WhatsApp refuses the request.
 *
 * @see https://baileys.wiki/features/newsletters
 */
export type WASocketNewsletters = {
	/**
	 * Creates a channel. You become its owner.
	 *
	 * @param name - the channel's name
	 * @param description - its description
	 * @returns the new channel
	 */
	newsletterCreate: (name: string, description?: string) => Promise<NewsletterMetadata>

	/**
	 * Fetches a channel's info. You don't have to follow it.
	 *
	 * @param type - `'jid'` to look it up by JID, `'invite'` by its link
	 * @param key - the JID, the link, or the code at the end of the link
	 * @returns the channel, or `null` if there is none
	 *
	 * @example
	 * ```ts
	 * const channel = await sock.newsletterMetadata('invite', 'https://whatsapp.com/channel/<code>')
	 * ```
	 */
	newsletterMetadata: (type: 'invite' | 'jid', key: string) => Promise<NewsletterMetadata | null>

	/**
	 * Counts a channel's followers.
	 *
	 * @param jid - the channel
	 * @returns the number of followers, as `subscribers`
	 */
	newsletterSubscribers: (jid: string) => Promise<{ subscribers: number }>

	/**
	 * Follows a channel.
	 *
	 * @param jid - the channel
	 * @returns WhatsApp's raw answer
	 */
	newsletterFollow: (jid: string) => Promise<unknown>

	/**
	 * Stops following a channel.
	 *
	 * @param jid - the channel
	 * @returns WhatsApp's raw answer
	 */
	newsletterUnfollow: (jid: string) => Promise<unknown>

	/**
	 * Mutes a channel's notifications.
	 *
	 * @param jid - the channel
	 * @returns WhatsApp's raw answer
	 */
	newsletterMute: (jid: string) => Promise<unknown>

	/**
	 * Turns a channel's notifications back on.
	 *
	 * @param jid - the channel
	 * @returns WhatsApp's raw answer
	 */
	newsletterUnmute: (jid: string) => Promise<unknown>

	/**
	 * Changes a channel's name, description and picture together.
	 *
	 * @param jid - the channel
	 * @param updates - what to change; `picture` is a base64 JPEG, or an empty string to remove it
	 * @returns WhatsApp's raw answer
	 */
	newsletterUpdate: (jid: string, updates: NewsletterUpdate) => Promise<unknown>

	/**
	 * Renames a channel.
	 *
	 * @param jid - the channel
	 * @param name - the new name
	 * @returns WhatsApp's raw answer
	 */
	newsletterUpdateName: (jid: string, name: string) => Promise<unknown>

	/**
	 * Changes a channel's description.
	 *
	 * @param jid - the channel
	 * @param description - the new description
	 * @returns WhatsApp's raw answer
	 */
	newsletterUpdateDescription: (jid: string, description: string) => Promise<unknown>

	/**
	 * Changes a channel's picture. Needs `sharp` or `jimp` installed.
	 *
	 * @param jid - the channel
	 * @param content - the image
	 * @returns WhatsApp's raw answer
	 */
	newsletterUpdatePicture: (jid: string, content: WAMediaUpload) => Promise<unknown>

	/**
	 * Removes a channel's picture.
	 *
	 * @param jid - the channel
	 * @returns WhatsApp's raw answer
	 */
	newsletterRemovePicture: (jid: string) => Promise<unknown>

	/**
	 * Reacts to a post.
	 *
	 * @param jid - the channel
	 * @param serverId - the post's server ID (`server_id` in its key), not its message ID
	 * @param reaction - an emoji; leave it out to remove your reaction
	 */
	newsletterReactMessage: (jid: string, serverId: string, reaction?: string) => Promise<void>

	/**
	 * Fetches a channel's posts, or the changes to their view and reaction counts.
	 *
	 * @param jid - the channel
	 * @param count - how many posts
	 * @param since - a Unix time in seconds. Fetches the counts that changed since then instead of posts;
	 * needs `after` or `before`
	 * @param after - only posts after this server ID
	 * @param before - only posts before this server ID
	 * @returns the raw stanza with the posts
	 * @throws `Boom` 400 for both `after` and `before`, or for `since` with neither
	 */
	newsletterFetchMessages: (
		jid: string,
		count: number,
		since?: number,
		after?: number,
		before?: number
	) => Promise<BinaryNode>

	/**
	 * Asks for live updates of a channel's reactions and views. They stop after a while, so subscribe
	 * again when `duration` has passed.
	 *
	 * @param jid - the channel
	 * @returns how long the updates last, in seconds, or `null` if WhatsApp didn't say
	 */
	subscribeNewsletterUpdates: (jid: string) => Promise<{ duration: string } | null>

	/**
	 * Counts a channel's admins.
	 *
	 * @param jid - the channel
	 * @returns the number of admins
	 */
	newsletterAdminCount: (jid: string) => Promise<number>

	/**
	 * Lists what you may do as an admin in each of your channels, with one request for all of them.
	 *
	 * WhatsApp adds capabilities over time, so expect names you don't know. A channel you don't manage is left out.
	 *
	 * @returns the names of the capabilities by channel JID, or an empty object if you manage no channel
	 *
	 * @example
	 * ```ts
	 * const capabilities = await sock.newsletterAdminCapabilities()
	 * for (const [jid, names] of Object.entries(capabilities)) {
	 * 	console.log(jid, names)
	 * }
	 * ```
	 */
	newsletterAdminCapabilities: () => Promise<Record<string, string[]>>

	/**
	 * Gives a channel to another admin.
	 *
	 * @param jid - the channel
	 * @param newOwnerJid - the new owner
	 */
	newsletterChangeOwner: (jid: string, newOwnerJid: string) => Promise<void>

	/**
	 * Takes away someone's admin role.
	 *
	 * @param jid - the channel
	 * @param userJid - the admin
	 */
	newsletterDemote: (jid: string, userJid: string) => Promise<void>

	/**
	 * Lists the channels you follow or manage.
	 *
	 * @returns the channels
	 */
	newsletterFollowed: () => Promise<NewsletterMetadata[]>

	/**
	 * Searches the public channels by name.
	 *
	 * @param text - what to look for
	 * @param options - only some categories, how many to get (20 by default), and the `cursor` of the page before
	 * @returns the channels and the cursor of the next page
	 *
	 * @example
	 * ```ts
	 * const { channels, cursor } = await sock.newsletterSearch('football', { categories: ['SPORTS'] })
	 * ```
	 */
	newsletterSearch: (
		text: string,
		options?: { categories?: NewsletterCategory[]; limit?: number; cursor?: string }
	) => Promise<NewsletterPage>

	/**
	 * Lists the public channels: the recommended ones, or those that are new, popular, featured or trending.
	 *
	 * @param options - the list, two-letter country codes such as `'IT'`, categories, how many, and the `cursor`
	 * @returns the channels and the cursor of the next page
	 */
	newsletterDirectory: (options?: {
		view?: NewsletterDirectoryView
		countries?: string[]
		categories?: NewsletterCategory[]
		limit?: number
		cursor?: string
	}) => Promise<NewsletterPage>

	/**
	 * Lists some channels of each category.
	 *
	 * @param categories - the categories
	 * @param options - a two-letter country code, and how many channels of each (10 by default)
	 * @returns each category with its title and channels
	 */
	newsletterDirectoryCategories: (
		categories: NewsletterCategory[],
		options?: { country?: string; limit?: number }
	) => Promise<{ category: NewsletterCategory; title: string; channels: NewsletterMetadata[] }[]>

	/**
	 * Lists the channels WhatsApp suggests to you.
	 *
	 * @param options - two-letter country codes, and how many (20 by default)
	 * @returns the channels
	 */
	newsletterRecommended: (options?: { countries?: string[]; limit?: number }) => Promise<NewsletterMetadata[]>

	/**
	 * Lists channels like this one.
	 *
	 * @param jid - the channel
	 * @param options - two-letter country codes, and how many (10 by default)
	 * @returns the channels
	 */
	newsletterSimilar: (jid: string, options?: { countries?: string[]; limit?: number }) => Promise<NewsletterMetadata[]>

	/**
	 * Reads the numbers of a channel you manage, over the last 30 days.
	 *
	 * @param jid - the channel
	 * @returns the followers, and who came and left each day
	 */
	newsletterInsights: (jid: string) => Promise<NewsletterInsights>

	/**
	 * Lists the followers of a channel you manage.
	 *
	 * @param jid - the channel
	 * @param count - how many (50 by default)
	 * @returns the followers
	 */
	newsletterFollowers: (jid: string, count?: number) => Promise<NewsletterFollower[]>

	/**
	 * Lists who reacted to a post of a channel you manage.
	 *
	 * @param jid - the channel
	 * @param serverId - the server ID of the post (`server_id` in its key), not its message ID
	 * @returns each emoji with the JIDs of the people who used it
	 * @throws `Boom` 400 for a message ID
	 */
	newsletterReactionSenders: (jid: string, serverId: string) => Promise<{ reaction: string; senders: string[] }[]>

	/**
	 * Lists who voted in a poll of a channel you manage.
	 *
	 * @param jid - the channel
	 * @param serverId - the server ID of the poll
	 * @param limit - how many voters of each option (50 by default)
	 * @returns each option, as the SHA-256 of its text in hex, with its voters and when they voted, in Unix seconds
	 * @throws `Boom` 400 for a message ID
	 */
	newsletterPollVoters: (
		jid: string,
		serverId: string,
		limit?: number
	) => Promise<{ optionHash: string; voters: { id: string; votedAt: number }[] }[]>

	/**
	 * Lists who was invited to be an admin of your channel and has not accepted yet.
	 *
	 * @param jid - the channel
	 * @returns their JIDs
	 */
	newsletterPendingAdminInvites: (jid: string) => Promise<string[]>

	/**
	 * Keeps posts at the top of a channel you manage.
	 *
	 * @param jid - the channel
	 * @param serverIds - the server IDs of the posts (`server_id` in their key), not their message IDs
	 * @throws `Boom` 400 for a message ID
	 */
	newsletterPinMessages: (jid: string, serverIds: string | string[]) => Promise<void>

	/**
	 * Stops keeping posts at the top of a channel.
	 *
	 * @param jid - the channel
	 * @param serverIds - the server IDs of the posts
	 */
	newsletterUnpinMessages: (jid: string, serverIds: string | string[]) => Promise<void>

	/**
	 * Lets someone become an admin of your channel. They see it only after you also send them the invitation,
	 * a `newsletterAdminInviteMessage`.
	 *
	 * @param jid - the channel
	 * @param userJid - who to invite
	 * @returns WhatsApp's raw answer
	 */
	newsletterInviteAdmin: (jid: string, userJid: string) => Promise<unknown>

	/**
	 * Takes back an admin invitation that was not accepted yet.
	 *
	 * @param jid - the channel
	 * @param userJid - who was invited
	 */
	newsletterRevokeAdminInvite: (jid: string, userJid: string) => Promise<void>

	/**
	 * Accepts an invitation to be an admin.
	 *
	 * @param jid - the channel
	 */
	newsletterAcceptAdminInvite: (jid: string) => Promise<void>

	/**
	 * Deletes a channel. This can't be undone.
	 *
	 * @param jid - the channel
	 */
	newsletterDelete: (jid: string) => Promise<void>
}
