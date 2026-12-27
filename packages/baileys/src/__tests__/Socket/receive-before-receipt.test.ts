import { jest } from '@jest/globals'
import { proto } from 'protococktail'
import { AbstractSocketClient } from '../../Socket/Client/types'
import type { WAMessage } from '../../Types'
import { type BinaryNode, decodeBinaryNode } from '../../WABinary'

const sent: BinaryNode[] = []
/** holds back the end of every write, as a slow network does */
let stalled: Array<(err?: Error) => void> = []

class FakeSocketClient extends AbstractSocketClient {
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
		if (typeof data !== 'string') void decodeBinaryNode(Buffer.from(data)).then(node => sent.push(node))
		if (cb) stalled.push(cb)
		return true
	}
}

jest.unstable_mockModule('../../Utils/noise-handler', () => ({
	verifyNoiseCertificateChain: () => {},
	makeNoiseHandler: () => ({ encodeFrame: (data: Uint8Array) => data })
}))
jest.unstable_mockModule('../../Socket/Client/index', () => ({
	AbstractSocketClient,
	WebSocketClient: FakeSocketClient
}))

const { DEFAULT_CONNECTION_CONFIG } = await import('../../Defaults')
const { default: makeWASocket } = await import('../../Socket')
const { unixTimestampSeconds, writeRandomPadMax16 } = await import('../../Utils')
const { makeSession } = await import('../TestUtils/session')

const SENDER = '100000000000000@lid'
const settle = () => new Promise(resolve => setTimeout(resolve, 100))

const receive = async (ids: string[], finishWrite: (cb: (err?: Error) => void) => void) => {
	sent.length = 0
	stalled = []
	const { state, clear } = await makeSession()
	state.creds.me = { id: '15550000001:1@s.whatsapp.net', lid: '100000000000001:1@lid', name: 'Test User' }
	const sock = makeWASocket({
		...DEFAULT_CONNECTION_CONFIG,
		logger: DEFAULT_CONNECTION_CONFIG.logger.child({}),
		auth: state,
		markOnlineOnConnect: false,
		makeSignalRepository: (auth, logger) => ({
			...DEFAULT_CONNECTION_CONFIG.makeSignalRepository(auth, logger, async () => undefined),
			decryptMessage: async ({ ciphertext }) => ciphertext
		})
	})
	const upserts: WAMessage[] = []
	sock.ev.on('messages.upsert', ({ messages }) => upserts.push(...messages))
	try {
		const [handle] = sock.ws.listeners('CB:message')
		for (const id of ids) {
			void handle!({
				tag: 'message',
				attrs: { id, from: SENDER, type: 'text', t: String(unixTimestampSeconds()) },
				content: [
					{
						tag: 'enc',
						attrs: { v: '2', type: 'msg' },
						content: writeRandomPadMax16(proto.Message.encode({ conversation: id }).finish())
					}
				]
			})
		}

		await settle()
		const beforeWrite = upserts.map(({ message }) => message?.conversation)
		for (const cb of stalled.splice(0)) finishWrite(cb)
		await settle()
		return { beforeWrite, upserts }
	} finally {
		for (const cb of stalled.splice(0)) cb()
		await sock.end(undefined)
		await clear()
	}
}

const answers = (tag: string) => sent.filter(node => node.tag === tag).map(node => node.attrs.id)

describe('a received message', () => {
	it('reaches the app while its delivery receipt is still being written', async () => {
		const { beforeWrite, upserts } = await receive(['A1', 'A2'], cb => cb())
		expect(beforeWrite).toEqual(['A1', 'A2'])
		expect(upserts).toHaveLength(2)
		expect(answers('receipt')).toEqual(['A1', 'A2'])
		expect(answers('ack')).toEqual([])
	})

	it('is still acked when the receipt cannot be written', async () => {
		const { upserts } = await receive(['B1'], cb => cb(new Error('write failed')))
		expect(upserts).toHaveLength(1)
		expect(answers('ack')).toEqual(['B1'])
	})
})
