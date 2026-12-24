import { jest } from '@jest/globals'
import { EventEmitter } from 'events'
import P from 'pino'
import type { AuthenticationState, CacheStore, GroupParticipant, SignalDataTypeMap } from '../../Types'
import type { BinaryNode } from '../../WABinary'

class SyntheticSocket extends EventEmitter {
	sent: Buffer[] = []
	isOpen = true
	isClosed = false
	isClosing = false
	isConnecting = false
	connect() {}
	async close() {
		this.isOpen = false
	}
	send(bytes: Uint8Array, done?: (error?: Error) => void) {
		this.sent.push(Buffer.from(bytes))
		done?.()
		return true
	}
}

jest.unstable_mockModule('../../Socket/Client/websocket', () => ({ WebSocketClient: SyntheticSocket }))
const { default: makeWASocket } = await import('../../Socket')
const { DEFAULT_CONNECTION_CONFIG } = await import('../../Defaults')
const { initAuthCreds } = await import('../../Utils/auth-utils')
const { makeLibSignalRepository } = await import('../../Signal/libsignal')
const { decodeBinaryNode } = await import('../../WABinary')

const GROUP = '120363000000001@g.us'
const ME = { id: '100000000001:1@s.whatsapp.net', lid: '100000000002:1@lid', name: 'Authored' }
const ALICE: GroupParticipant = { id: '200000000002@lid', phoneNumber: '390000000002@s.whatsapp.net', admin: null }
const BOB: GroupParticipant = { id: '300000000003@lid', phoneNumber: '390000000003@s.whatsapp.net', admin: null }
const CAROL: GroupParticipant = { id: '400000000004@lid', phoneNumber: '390000000004@s.whatsapp.net', admin: null }
const PARTICIPANTS = [ALICE, BOB, CAROL, { id: '100000000002@lid', admin: 'superadmin' as const }]

async function fixture() {
	const rows = new Map<string, unknown>()
	const auth: AuthenticationState = {
		creds: { ...initAuthCreds(), me: ME },
		keys: {
			get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) =>
				Object.fromEntries(ids.filter(id => rows.has(`${type}/${id}`)).map(id => [id, rows.get(`${type}/${id}`)])) as {
					[id: string]: SignalDataTypeMap[T]
				},
			set: async data => {
				for (const [type, entries] of Object.entries(data))
					for (const [id, value] of Object.entries(entries)) {
						if (value === null) rows.delete(`${type}/${id}`)
						else rows.set(`${type}/${id}`, value)
					}
			}
		}
	}
	const cacheRows = new Map<string, unknown>()
	const cache: CacheStore = {
		get: <T>(key: string) => cacheRows.get(key) as T | undefined,
		set: (key, value) => {
			cacheRows.set(key, value)
		},
		del: key => cacheRows.delete(key),
		flushAll: () => cacheRows.clear()
	}
	for (const participant of PARTICIPANTS) {
		const user = participant.id.split('@')[0]!
		await cache.set(user, [{ user, server: 'lid', device: 2 }])
	}

	const sock = makeWASocket({
		...DEFAULT_CONNECTION_CONFIG,
		auth,
		logger: P({ level: 'silent' }),
		userDevicesCache: cache,
		makeSignalRepository: (state, logger, lookup) => {
			const repo = makeLibSignalRepository(state, logger, lookup)
			repo.validateSession = async () => ({ exists: true })
			repo.encryptMessage = async () => ({ type: 'msg', ciphertext: Buffer.from('authored distribution') })
			repo.encryptGroupMessage = async () => ({
				ciphertext: Buffer.from('authored group'),
				senderKeyDistributionMessage: Buffer.from('authored sender key')
			})
			return repo
		}
	})
	await new Promise<void>(resolve => process.nextTick(resolve))
	sock.ev.emit('connection.update', { receivedPendingNotifications: true })
	await sock.signalRepository.lidMapping.storeLIDPNMappings([
		{ lid: '200000000002@lid', pn: '390000000002@s.whatsapp.net' },
		{ lid: '300000000003@lid', pn: '390000000003@s.whatsapp.net' }
	])
	const transport = sock.ws as unknown as SyntheticSocket

	const sentNodes = async () => {
		const nodes: BinaryNode[] = []
		for (let i = 0; i < transport.sent.length; i++) {
			nodes.push(await decodeBinaryNode(transport.sent[i]!.subarray(i === 0 ? 7 : 3)))
		}

		return nodes
	}

	const messages = async () => (await sentNodes()).filter(node => node.tag === 'message')
	const groupQueries = async () => (await sentNodes()).filter(node => node.tag === 'iq' && node.attrs.xmlns === 'w:g2')
	const presences = async () => (await sentNodes()).filter(node => node.tag === 'chatstate' || node.tag === 'presence')

	const answered = new Set<string>()
	let running = true
	void (async () => {
		while (running) {
			for (const node of await sentNodes()) {
				if (node.tag !== 'iq' || answered.has(node.attrs.id!)) continue
				answered.add(node.attrs.id!)
				const content: BinaryNode[] =
					node.attrs.xmlns === 'w:g2'
						? [
								{
									tag: 'group',
									attrs: { id: GROUP.split('@')[0]!, subject: 'Authored', creation: '0', addressing_mode: 'lid' },
									content: PARTICIPANTS.map(p => ({
										tag: 'participant',
										attrs: {
											jid: p.id,
											...(p.phoneNumber ? { phone_number: p.phoneNumber } : {}),
											...(p.admin ? { type: p.admin } : {})
										}
									}))
								}
							]
						: [{ tag: 'list', attrs: {}, content: [] }]
				sock.ws.emit(`TAG:${node.attrs.id}`, { tag: 'iq', attrs: { id: node.attrs.id!, type: 'result' }, content })
			}

			await new Promise(resolve => setTimeout(resolve, 5))
		}
	})()

	const end = async () => {
		running = false
		sock.messageRetryManager?.clear()
		await sock.end(new Error('ios fallback test complete'))
	}

	return { sock, messages, groupQueries, presences, sentNodes, end }
}

describe('group sends without an app cache', () => {
	it('fetch the group metadata once and reuse it', async () => {
		const { sock, groupQueries, messages, end } = await fixture()
		try {
			await sock.sendMessage(GROUP, { text: 'one' })
			await sock.sendMessage(GROUP, { text: 'two' })
			expect(await messages()).toHaveLength(2)
			expect(await groupQueries()).toHaveLength(1)
		} finally {
			await end()
		}
	})

	it('fetch again after the members change', async () => {
		const { sock, groupQueries, end } = await fixture()
		try {
			await sock.sendMessage(GROUP, { text: 'one' })
			sock.ev.emit('group-participants.update', { id: GROUP, author: ME.id, participants: [], action: 'add' })
			sock.ev.flush()
			await new Promise(resolve => setTimeout(resolve, 10))
			await sock.sendMessage(GROUP, { text: 'two' })
			expect(await groupQueries()).toHaveLength(2)
		} finally {
			await end()
		}
	})
})

describe('resolveJid', () => {
	it('gives both forms from the stored mapping and from the group members', async () => {
		const { sock, end } = await fixture()
		try {
			expect(await sock.resolveJid('200000000002@lid')).toEqual({
				lid: '200000000002@lid',
				pn: '390000000002@s.whatsapp.net'
			})
			expect(await sock.resolveJid('390000000003:4@s.whatsapp.net')).toEqual({
				lid: '300000000003@lid',
				pn: '390000000003@s.whatsapp.net'
			})
			// carol has no stored mapping: her number comes from the group roster
			await sock.sendMessage(GROUP, { text: 'roster' })
			expect(await sock.resolveJid('400000000004@lid')).toEqual({
				lid: '400000000004@lid',
				pn: '390000000004@s.whatsapp.net'
			})
			expect(await sock.resolveJid(GROUP)).toEqual({})
		} finally {
			await end()
		}
	})

	it('never invents a number for an unknown LID', async () => {
		const { sock, end } = await fixture()
		try {
			expect(await sock.resolveJid('999999999999@lid')).toEqual({ lid: '999999999999@lid' })
		} finally {
			await end()
		}
	})
})

describe('typingMs', () => {
	it('shows typing before the message and stops it', async () => {
		const { sock, sentNodes, end } = await fixture()
		try {
			await sock.sendMessage(GROUP, { text: 'typed' }, { typingMs: 30 })
			const tags = (await sentNodes())
				.filter(node => node.tag === 'chatstate' || node.tag === 'message')
				.map(node => (node.tag === 'message' ? 'message' : (node.content as BinaryNode[])[0]!.tag))
			expect(tags).toEqual(['composing', 'paused', 'message'])
		} finally {
			await end()
		}
	})
})
