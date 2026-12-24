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

async function memberFixture(rows = new Map<string, unknown>()) {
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
		await sock.end(new Error('authored perMember test complete'))
	}

	return { rows, sock, plaintexts, unreachable, stanzaOf, keyedDevices, groupEnc, end }
}

const textOf = (bytes: Uint8Array | undefined) => {
	const message = proto.Message.decode(unpadRandomMax16(bytes!))
	return (message.deviceSentMessage?.message ?? message).extendedTextMessage
}

const hello = (member: GroupParticipant) => ({ text: `ciao @${member.id.split('@')[0]}`, mentions: [member.id] })

describe('perMember messages', () => {
	it('sends one message that every member reads differently', async () => {
		const { sock, plaintexts, stanzaOf, keyedDevices, groupEnc, end } = await memberFixture()
		try {
			const sent = await sock.sendMessage(GROUP, { text: 'ciao' }, { perMember: hello, useCachedGroupMetadata: true })
			const stanza = await stanzaOf(sent!.key.id!)
			expect(keyedDevices(stanza)).toEqual([MY_PHONE, deviceOf(ALICE), deviceOf(BOB), deviceOf(CAROL)])
			expect(groupEnc(stanza).content).toBeUndefined()
			expect(groupEnc(stanza).attrs['decrypt-fail']).toBeUndefined()
			for (const member of [ALICE, BOB, CAROL]) {
				const content = textOf(plaintexts.get(deviceOf(member)))
				expect(content?.text).toBe(hello(member).text)
				expect(content?.contextInfo?.mentionedJid).toEqual([member.id])
			}

			expect(textOf(plaintexts.get(MY_PHONE))?.text).toBe('ciao')
			expect(sent!.message?.extendedTextMessage?.text).toBe('ciao')
		} finally {
			await end()
		}
	})

	it('gives a retry the version of the member who asks, by LID or PN', async () => {
		const { sock, end } = await memberFixture()
		try {
			const sent = await sock.sendMessage(GROUP, { text: 'ciao' }, { perMember: hello, useCachedGroupMetadata: true })
			const versionFor = async (jid: string) =>
				(await sock.getMemberVersion(GROUP, sent!.key.id!, jid))?.extendedTextMessage?.text
			expect(await versionFor('200000000002:2@lid')).toBe(hello(ALICE).text)
			expect(await versionFor('390000000002:7@s.whatsapp.net')).toBe(hello(ALICE).text)
			expect(await versionFor(deviceOf(BOB))).toBe(hello(BOB).text)
			expect(await versionFor('999999999999@lid')).toBeUndefined()
		} finally {
			await end()
		}
	})

	it('still reaches the others when a member is unreachable', async () => {
		const { sock, unreachable, stanzaOf, keyedDevices, end } = await memberFixture()
		unreachable.add(deviceOf(BOB))
		try {
			const sent = await sock.sendMessage(GROUP, { text: 'ciao' }, { perMember: hello, useCachedGroupMetadata: true })
			expect(keyedDevices(await stanzaOf(sent!.key.id!))).toEqual([MY_PHONE, deviceOf(ALICE), deviceOf(CAROL)])
		} finally {
			await end()
		}
	})

	it('keeps to the readers of a ghost message', async () => {
		const { sock, plaintexts, stanzaOf, keyedDevices, end } = await memberFixture()
		try {
			const sent = await sock.sendMessage(
				GROUP,
				{ text: 'ciao' },
				{ perMember: hello, ghostJids: [ALICE.id], useCachedGroupMetadata: true }
			)
			expect(keyedDevices(await stanzaOf(sent!.key.id!))).toEqual([MY_PHONE, deviceOf(ALICE)])
			expect(textOf(plaintexts.get(deviceOf(ALICE)))?.text).toBe(hello(ALICE).text)
		} finally {
			await end()
		}
	})

	it('refuses a version of another kind, and chats that are not groups', async () => {
		const { sock, end } = await memberFixture()
		try {
			await expect(
				sock.sendMessage(
					GROUP,
					{ text: 'ciao' },
					{ perMember: () => ({ location: { degreesLatitude: 1, degreesLongitude: 1 } }), useCachedGroupMetadata: true }
				)
			).rejects.toThrow('same kind')
			await expect(
				sock.sendMessage('390000000002@s.whatsapp.net', { text: 'ciao' }, { perMember: hello })
			).rejects.toThrow('only be sent to a group')
		} finally {
			await end()
		}
	})
})
