import { jest } from '@jest/globals'
import { makeSendPacer } from '../../Utils/send-pacer'

const A = '1@g.us'
const B = '2@g.us'

describe('makeSendPacer', () => {
	beforeEach(() => jest.useFakeTimers({ now: 1_000_000 }))
	afterEach(() => jest.useRealTimers())

	const record = (pace: ReturnType<typeof makeSendPacer>) => {
		const start = Date.now()
		const sent: { chat: string; n: number; at: number }[] = []
		const send = (chat: string, count: number) => {
			for (let n = 0; n < count; n++) void pace(chat).then(() => sent.push({ chat, n, at: Date.now() - start }))
		}

		return { sent, send, times: (chat: string) => sent.filter(s => s.chat === chat).map(s => s.at) }
	}

	it('sends a burst at once, then one message per interval, in order', async () => {
		const { sent, send, times } = record(makeSendPacer({ chatBurst: 3, chatIntervalMs: 1000 }))
		send(A, 6)
		await jest.advanceTimersByTimeAsync(10_000)
		expect(times(A)).toEqual([0, 0, 0, 1000, 2000, 3000])
		expect(sent.map(s => s.n)).toEqual([0, 1, 2, 3, 4, 5])
	})

	it('does not slow down other chats', async () => {
		const { send, times } = record(makeSendPacer({ chatBurst: 1, chatIntervalMs: 5000 }))
		send(A, 5)
		send(B, 1)
		await jest.advanceTimersByTimeAsync(0)
		expect(times(B)).toEqual([0])
	})

	it('gives the burst back after a quiet time', async () => {
		const { send, times } = record(makeSendPacer({ chatBurst: 2, chatIntervalMs: 1000 }))
		send(A, 2)
		await jest.advanceTimersByTimeAsync(10_000)
		send(A, 2)
		await jest.advanceTimersByTimeAsync(0)
		expect(times(A)).toEqual([0, 0, 10_000, 10_000])
	})

	it('never sends more than the limit in any minute, over all chats', async () => {
		const { sent, send } = record(makeSendPacer({ chatBurst: 50, chatIntervalMs: 10, maxPerMinute: 10 }))
		for (const chat of [A, B, '3@g.us']) send(chat, 12)
		await jest.advanceTimersByTimeAsync(5 * 60_000)
		expect(sent).toHaveLength(36)
		for (const { at } of sent) expect(sent.filter(s => s.at >= at && s.at < at + 60_000).length).toBeLessThanOrEqual(10)
	})
})
