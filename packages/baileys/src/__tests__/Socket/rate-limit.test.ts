import { jest } from '@jest/globals'
import P from 'pino'
import { AbstractSocketClient } from '../../Socket/Client/types'
import type { BinaryNode } from '../../WABinary'

class FakeSocketClient extends AbstractSocketClient {
	answer?: (frame: Uint8Array) => void
	get isOpen() {
		return true
	}
	get isClosed() {
		return false
	}
	get isClosing() {
		return false
	}
	get isConnecting() {
		return false
	}
	connect() {}
	close() {}
	send(data: Uint8Array | string, cb?: (err?: Error) => void) {
		cb?.()
		if (typeof data !== 'string') this.answer?.(Uint8Array.from(data))
		return true
	}
}

jest.unstable_mockModule('../../Socket/Client/index', () => ({
	AbstractSocketClient,
	WebSocketClient: FakeSocketClient
}))

const { DEFAULT_CONNECTION_CONFIG } = await import('../../Defaults')
const { default: makeWASocket } = await import('../../Socket')
const { initAuthCreds } = await import('../../Utils/auth-utils')
const { decodeBinaryNode } = await import('../../WABinary')

const ME = '5511999999999:1@s.whatsapp.net'
const GROUP = '120363000000000001@g.us'

const decodeFrame = (frame: Uint8Array) => {
	const intro = [0, 4].find(i => ((frame[i]! << 16) | (frame[i + 1]! << 8) | frame[i + 2]!) === frame.length - i - 3)!
	return decodeBinaryNode(Buffer.from(frame.subarray(intro + 3)))
}

const iq = (type: string, xmlns: string): BinaryNode => ({ tag: 'iq', attrs: { to: GROUP, type, xmlns } })

describe('requests WhatsApp refuses with 429', () => {
	let sock: ReturnType<typeof makeWASocket>
	let asked: { id: string; kind: string; at: number }[]

	/** the server refuses the first `refusals` requests with this code */
	const setup = (refusals: number, code = '429') => {
		asked = []
		const creds = initAuthCreds()
		creds.me = { id: ME, name: 'Me' }
		sock = makeWASocket({
			...DEFAULT_CONNECTION_CONFIG,
			logger: P({ level: 'silent' }),
			auth: { creds, keys: { get: async () => ({}), set: async () => {} } }
		})
		const ws = sock.ws as unknown as FakeSocketClient
		ws.answer = async frame => {
			const { attrs } = await decodeFrame(frame)
			asked.push({ id: attrs.id!, kind: attrs.xmlns!, at: Date.now() })
			const content = asked.length <= refusals ? [{ tag: 'error', attrs: { code, text: 'rate-overlimit' } }] : []
			ws.emit(`TAG:${attrs.id}`, { tag: 'iq', attrs: { id: attrs.id, type: 'result' }, content })
		}
	}

	beforeEach(() => jest.useFakeTimers({ now: 1_000_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] }))
	afterEach(async () => {
		jest.useRealTimers()
		await sock.end(undefined)
	})

	const settle = async (ms: number) => {
		for (let i = 0; i < 20; i++) {
			await new Promise(resolve => setImmediate(resolve))
			await jest.advanceTimersByTimeAsync(ms / 20)
		}
	}

	it('asks again later, with a new id', async () => {
		setup(1)
		const result = sock.query(iq('get', 'w:g2'))
		await settle(5000)
		await expect(result).resolves.toMatchObject({ tag: 'iq' })
		expect(asked).toHaveLength(2)
		expect(asked[1]!.id).not.toBe(asked[0]!.id)
		expect(asked[1]!.at - asked[0]!.at).toBeGreaterThanOrEqual(2000)
	})

	it('gives up after two more tries', async () => {
		setup(99)
		const result = sock.query(iq('get', 'w:g2')).catch(error => error)
		await settle(30_000)
		expect(await result).toMatchObject({ data: 429 })
		expect(asked).toHaveLength(3)
	})

	it('holds back requests of the same kind only', async () => {
		setup(1)
		const first = sock.query(iq('get', 'w:g2'))
		await settle(100)
		const same = sock.query(iq('get', 'w:g2'))
		const other = sock.query(iq('get', 'usync'))
		await settle(100)
		expect(asked.map(({ kind }) => kind)).toEqual(['w:g2', 'usync'])
		await settle(5000)
		await Promise.all([first, same, other])
		expect(asked).toHaveLength(4)
	})

	it('never repeats a change, nor a request refused for another reason', async () => {
		setup(1)
		await expect(sock.query(iq('set', 'w:g2'))).rejects.toMatchObject({ data: 429 })
		expect(asked).toHaveLength(1)

		await sock.end(undefined)
		setup(1, '403')
		await expect(sock.query(iq('get', 'w:g2'))).rejects.toMatchObject({ data: 403 })
		expect(asked).toHaveLength(1)
	})
})
