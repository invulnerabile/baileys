import { Boom } from '@hapi/boom'
import type { BanInfo } from '../Types'
import { DisconnectReason } from '../Types'

/**
 * Reads why WhatsApp banned the account, from the error that closed the connection.
 *
 * @param error - `lastDisconnect.error` from `connection.update`
 * @returns the ban, or `undefined` if the connection closed for another reason
 *
 * @example
 * sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
 *   const ban = connection === 'close' && getBanInfo(lastDisconnect?.error)
 *   if (ban) console.log(ban.permanent ? 'banned' : `banned for ${ban.durationMs} ms`, ban.reason)
 * })
 */
export const getBanInfo = (error: Error | undefined): BanInfo | undefined => {
	if (!(error instanceof Boom)) return
	const { statusCode } = error.output
	if (statusCode === DisconnectReason.banned) return { permanent: true }
	if (statusCode !== DisconnectReason.tempBanned) return

	const { code, expire } = (error.data ?? {}) as { code?: string; expire?: string }
	const seconds = Number(expire)
	return {
		permanent: false,
		reason: Number(code) || undefined,
		durationMs: seconds > 0 ? seconds * 1000 : undefined
	}
}
