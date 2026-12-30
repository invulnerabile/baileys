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
const { proto } = await import('protococktail')
const { unpadRandomMax16 } = await import('../../Utils/generics')

const GROUP = '120363000000001@g.us'
const ME = { id: '100000000001:1@s.whatsapp.net', lid: '100000000002:1@lid', name: 'Authored' }
const ALICE: GroupParticipant = { id: '200000000002@lid', phoneNumber: '390000000002@s.whatsapp.net', admin: null }
const BOB: GroupParticipant = { id: '300000000003@lid', phoneNumber: '390000000003@s.whatsapp.net', admin: 'admin' }
const CAROL: GroupParticipant = { id: '400000000004@lid', admin: null }
const PARTICIPANTS = [ALICE, BOB, CAROL, { id: '100000000002@lid', admin: 'superadmin' as const }]
const deviceOf = (participant: GroupParticipant) => participant.id.replace('@', ':2@')
/** my other device always gets the key, so my phone shows the message */
const MY_PHONE = '100000000002:2@lid'

async function targetFixture(rows = new Map<string, unknown>()) {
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
	/** what each device was sent, before encryption */
	const plaintexts = new Map<string, Uint8Array>()
	const unreachable = new Set<string>()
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
		await cache.set(`${user}@lid`, [{ user, server: 'lid', device: 2 }])
	}

	const sock = makeWASocket({
		...DEFAULT_CONNECTION_CONFIG,
		auth,
		logger: P({ level: 'silent' }),
		owners: () => ['+39 000 000 0002', '399999999999@s.whatsapp.net'],
		userDevicesCache: cache,
		cachedGroupMetadata: async () => ({
			id: GROUP,
			subject: 'Authored',
			owner: undefined,
			participants: PARTICIPANTS
		}),
		makeSignalRepository: (state, logger, lookup) => {
			const repo = makeLibSignalRepository(state, logger, lookup)
			repo.validateSession = async () => ({ exists: true })
			repo.encryptMessage = async ({ jid, data }) => {
				if (unreachable.has(jid)) throw new Error('no session')
				plaintexts.set(jid, data)
				return { type: 'msg', ciphertext: Buffer.from('authored distribution') }
			}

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

	/** the message stanza sent with `id` */
	const stanzaOf = async (id: string) => {
		for (let i = 0; i < transport.sent.length; i++) {
			const node = await decodeBinaryNode(transport.sent[i]!.subarray(i === 0 ? 7 : 3))
			if (node.tag === 'message' && node.attrs.id === id) return node
		}

		throw new Error(`no stanza ${id}`)
	}

	/** devices that got our sender key in the stanza */
	const keyedDevices = (stanza: BinaryNode) => {
		const list = (stanza.content as BinaryNode[]).find(node => node.tag === 'participants')
		return ((list?.content as BinaryNode[] | undefined) ?? []).map(node => node.attrs.jid).sort()
	}

	const groupEnc = (stanza: BinaryNode) =>
		(stanza.content as BinaryNode[]).find(node => node.tag === 'enc' && node.attrs.type === 'skmsg')!

	const end = async () => {
		sock.messageRetryManager?.clear()
		await sock.end(new Error('authored targets test complete'))
	}

	return { rows, sock, plaintexts, unreachable, stanzaOf, keyedDevices, groupEnc, end }
}

const contentOf = (bytes: Uint8Array | undefined) => {
	const message = proto.Message.decode(unpadRandomMax16(bytes!))
	const content = message.deviceSentMessage?.message ?? message
	return content.viewOnceMessage?.message ?? content
}

const mentionedIn = (bytes: Uint8Array | undefined) => {
	const content = contentOf(bytes)
	return [...((content.extendedTextMessage ?? content.interactiveMessage)?.contextInfo?.mentionedJid ?? [])].sort()
}

const idsOf = (...members: Partial<GroupParticipant>[]) =>
	members.flatMap(member => [member.id, member.phoneNumber].filter((id): id is string => !!id)).sort()

const OPTIONS = { useCachedGroupMetadata: true }

describe('hidetag and ghost targets', () => {
	it.each([
		['all', idsOf(...PARTICIPANTS)],
		[true, idsOf(...PARTICIPANTS)],
		['admin', idsOf(BOB, { id: '100000000002@lid' })],
		[['owner'], idsOf(ALICE)],
		[['owner', '400000000004@lid'], idsOf(ALICE, CAROL)],
		[['390000000003@s.whatsapp.net', '200000000002@lid'], idsOf(ALICE, BOB)],
		[['399999999999@s.whatsapp.net'], []],
		[['!390000000003@s.whatsapp.net'], idsOf(ALICE, CAROL, { id: '100000000002@lid' })]
	])('hidetag %j mentions only the chosen members', async (hidetag, expected) => {
		const { sock, plaintexts, end } = await targetFixture()
		try {
			await sock.sendMessage(GROUP, { text: 'ciao', hidetag }, OPTIONS)
			await sock.relayMessage(GROUP, { extendedTextMessage: { text: 'ciao' } }, { hidetag, ghost: 'all', ...OPTIONS })
			expect(mentionedIn(plaintexts.get(deviceOf(CAROL)))).toEqual(expected)
		} finally {
			await end()
		}
	})

	it('puts the mentions inside view once', async () => {
		const { sock, plaintexts, end } = await targetFixture()
		try {
			await sock.sendMessage(
				GROUP,
				{
					interactive: { body: 'x', nativeFlow: { buttons: [{ type: 'quick_reply', text: 'a', id: 'a' }] } },
					viewOnce: true,
					hidetag: 'admin',
					ghost: 'all'
				},
				OPTIONS
			)
			expect(mentionedIn(plaintexts.get(deviceOf(ALICE)))).toEqual(idsOf(BOB, { id: '100000000002@lid' }))
		} finally {
			await end()
		}
	})

	it.each([
		['admin', [BOB]],
		[['owner'], [ALICE]],
		[
			['admin', '400000000004@lid'],
			[BOB, CAROL]
		],
		['390000000002@s.whatsapp.net', [ALICE]],
		['all', [ALICE, BOB, CAROL]],
		['!390000000003@s.whatsapp.net', [ALICE, CAROL]],
		[
			['all', '!admin'],
			[ALICE, CAROL]
		],
		[['!owner', '!400000000004@lid'], [BOB]],
		[['390000000002@s.whatsapp.net', 'admin', '!300000000003@lid'], [ALICE]]
	])('ghost %j reaches only the chosen members', async (ghost, readers) => {
		const { sock, stanzaOf, keyedDevices, end } = await targetFixture()
		try {
			const expected = [MY_PHONE, ...readers.map(deviceOf)]
			const sent = await sock.sendMessage(GROUP, { text: 'segreto', ghost }, OPTIONS)
			expect(keyedDevices(await stanzaOf(sent!.key.id!))).toEqual(expected)
			const id = await sock.relayMessage(GROUP, { conversation: 'segreto' }, { ghost, ...OPTIONS })
			expect(keyedDevices(await stanzaOf(id))).toEqual(expected)
		} finally {
			await end()
		}
	})

	it('reaches the other readers when one is unreachable', async () => {
		const { sock, unreachable, stanzaOf, keyedDevices, end } = await targetFixture()
		unreachable.add(deviceOf(BOB))
		try {
			const sent = await sock.sendMessage(GROUP, { text: 'x', ghost: 'all' }, OPTIONS)
			expect(keyedDevices(await stanzaOf(sent!.key.id!))).toEqual([MY_PHONE, deviceOf(ALICE), deviceOf(CAROL)])
		} finally {
			await end()
		}
	})

	it('refuses a ghost when the member to leave out is not recognized', async () => {
		const { sock, plaintexts, end } = await targetFixture()
		try {
			for (const ghost of ['!399999999999@s.whatsapp.net', ['all', '!'], ['admin', '!undefined']]) {
				await expect(sock.sendMessage(GROUP, { text: 'x', ghost }, OPTIONS)).rejects.toThrow(
					/could not be matched|"undefined" is not/
				)
			}

			await expect(sock.sendMessage(GROUP, { text: 'x', ghost: ['!all'] }, OPTIONS)).rejects.toThrow('no member')
			expect(plaintexts.size).toBe(0)
		} finally {
			await end()
		}
	})

	it('never sends to everyone when nobody is chosen', async () => {
		const { sock, plaintexts, end } = await targetFixture()
		try {
			for (const ghost of [[], '', null, ['399999999999@lid'], [undefined]] as unknown as string[][]) {
				await expect(sock.sendMessage(GROUP, { text: 'x', ghost }, OPTIONS)).rejects.toThrow('no member')
				await expect(sock.relayMessage(GROUP, { conversation: 'x' }, { ghost, ...OPTIONS })).rejects.toThrow(
					'no member'
				)
			}

			await expect(sock.sendMessage(ALICE.phoneNumber!, { text: 'x', ghost: 'all' })).rejects.toThrow('only be sent')
			expect(plaintexts.size).toBe(0)
		} finally {
			await end()
		}
	})
})
