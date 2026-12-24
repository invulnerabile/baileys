import { LRUCache } from 'lru-cache'
import type { SendPacing } from '../Types'
import { delay } from './generics'
import { makeKeyedMutex } from './make-mutex'

const MINUTE_MS = 60_000

/**
 * Spreads messages out over time. Each chat gets a burst that goes out at once, then one message per interval,
 * and all chats share a limit per minute. Messages to one chat keep their order.
 */
export const makeSendPacer = ({ chatBurst = 12, chatIntervalMs = 1500, maxPerMinute = 60 }: SendPacing) => {
	const headStart = (Math.max(1, chatBurst) - 1) * chatIntervalMs
	const accountLimit = Math.max(1, maxPerMinute)
	const chats = makeKeyedMutex()
	/** when each chat has its whole burst back */
	const rested = new LRUCache<string, number>({ max: 1000 })
	const sentAt: number[] = []

	const accountWait = () => {
		const now = Date.now()
		while (sentAt.length && sentAt[0]! <= now - MINUTE_MS) sentAt.shift()
		return sentAt.length < accountLimit ? 0 : sentAt[0]! + MINUTE_MS - now
	}

	/** resolves when the next message to this chat may go out */
	return (jid: string) =>
		chats.mutex(jid, async () => {
			const chatWait = (rested.get(jid) ?? 0) - headStart - Date.now()
			if (chatWait > 0) await delay(chatWait)
			for (let wait = accountWait(); wait > 0; wait = accountWait()) await delay(wait)

			const now = Date.now()
			rested.set(jid, Math.max(rested.get(jid) ?? 0, now) + chatIntervalMs)
			sentAt.push(now)
		})
}
