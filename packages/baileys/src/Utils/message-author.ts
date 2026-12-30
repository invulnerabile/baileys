import type { WAMessageKey } from '../Types'
import { areJidsSameUser, isHostedLidUser, isJidBroadcast, isJidGroup, isJidNewsletter, isLidUser } from '../WABinary'

const isLid = (jid: string) => !!isLidUser(jid) || !!isHostedLidUser(jid)

const formsOf = ({ participant, participantAlt }: WAMessageKey) =>
	[participant, participantAlt].filter((jid): jid is string => !!jid)

/**
 * Tells whether a change of a message, such as an edit, comes from someone who did not write the message. WhatsApp's
 * server can't check it, as the change is encrypted, so the apps ignore such a change (WAWebDBProcessEditProtocolMsgs).
 *
 * @param original - the key of the message
 * @param change - the key of the one who changes it
 * @returns `false` too when one side has only the number and the other only the LID, which can't be compared
 */
export const isByAnotherAuthor = (original: WAMessageKey, change: WAMessageKey) => {
	const chat = original.remoteJid ?? undefined
	if (isJidNewsletter(chat)) return false
	if (!!original.fromMe !== !!change.fromMe) return true
	if (!isJidGroup(chat) && !isJidBroadcast(chat!)) return false
	const pairs = formsOf(original).flatMap(one =>
		formsOf(change)
			.filter(other => isLid(one) === isLid(other))
			.map(other => areJidsSameUser(one, other))
	)
	return pairs.length > 0 && !pairs.includes(true)
}
