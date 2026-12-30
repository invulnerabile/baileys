import { jest } from '@jest/globals'
import { EventEmitter } from 'events'
import P from 'pino'
import type {
	AnyMessageContent,
	AuthenticationState,
	CacheStore,
	GroupMember,
	GroupParticipant,
	SignalDataTypeMap
} from '../../Types'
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
		owners: () => ['+39 000 000 0002'],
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

const cached = { useCachedGroupMetadata: true }
const TAGS = { [ALICE.id]: '@390000000002', [BOB.id]: '@390000000003', [CAROL.id]: '@400000000004' }

describe('who gets what in a group', () => {
	let fixture: Awaited<ReturnType<typeof memberFixture>>
	beforeEach(async () => {
		fixture = await memberFixture()
	})

	afterEach(() => fixture.end())

	const readers = async (id: string) => fixture.keyedDevices(await fixture.stanzaOf(id))
	const read = (member: GroupParticipant) => textOf(fixture.plaintexts.get(deviceOf(member)))
	/** sends in both ways, and gives the ID of the message */
	const ways = {
		sendMessage: async (text: string, extra: object) =>
			(await fixture.sock.sendMessage(GROUP, { text, ...extra } as AnyMessageContent, cached))!.key.id!,
		relayMessage: (text: string, extra: object) =>
			fixture.sock.relayMessage(GROUP, { extendedTextMessage: { text } }, { ...cached, ...extra })
	}
	/** a version in the form each way takes */
	const as = (way: string, text: string) => (way === 'relayMessage' ? { extendedTextMessage: { text } } : text)

	describe.each(['sendMessage', 'relayMessage'] as const)('%s', way => {
		it('gives each member the version of the first target they are in, and the others the message', async () => {
			await ways[way]('hello', { perMember: { owner: as(way, 'owner'), admin: as(way, 'boss') } })
			expect([ALICE, BOB, CAROL].map(member => read(member)?.text)).toEqual(['owner', 'boss', 'hello'])
			expect(textOf(fixture.plaintexts.get(MY_PHONE))?.text).toBe('hello')
		})

		it('matches a person by phone number or LID', async () => {
			await ways[way]('hello', { perMember: { '+39 000 000 0002': as(way, 'a'), [CAROL.id]: as(way, 'c') } })
			expect([ALICE, BOB, CAROL].map(member => read(member)?.text)).toEqual(['a', 'hello', 'c'])
		})

		it('tells the function who each member is', async () => {
			const seen = new Map<string, GroupMember>()
			await ways[way]('hello', { perMember: (member: GroupMember) => void seen.set(member.id, member) })
			expect(seen.get(ALICE.id)).toMatchObject({
				isAdmin: false,
				isOwner: true,
				jid: ALICE.phoneNumber,
				tag: TAGS[ALICE.id]
			})
			expect(seen.get(BOB.id)).toMatchObject({ isAdmin: true, isOwner: false, jid: BOB.phoneNumber, tag: TAGS[BOB.id] })
			expect(seen.get(CAROL.id)).toMatchObject({ isAdmin: false, isOwner: false, jid: CAROL.id, tag: TAGS[CAROL.id] })
			expect(seen.size).toBe(3)
			expect([ALICE, BOB, CAROL].map(member => read(member)?.text)).toEqual(['hello', 'hello', 'hello'])
		})

		it('sends nothing to a member whose version is false, not even on a retry', async () => {
			const id = await ways[way]('hello', { perMember: { admin: false } })
			expect(await readers(id)).toEqual([MY_PHONE, deviceOf(ALICE), deviceOf(CAROL)])
			const { record } = (await fixture.sock.getGhostMessage(GROUP, id))!
			expect(await fixture.sock.canReadGhostMessage(record, deviceOf(BOB))).toBe(false)
			expect(await fixture.sock.canReadGhostMessage(record, deviceOf(ALICE))).toBe(true)
		})

		it('refuses a message left with no reader', async () => {
			await expect(ways[way]('hello', { perMember: () => false })).rejects.toThrow('no member')
		})

		it('joins ghost, hidetag and perMember', async () => {
			const id = await ways[way]('hello', {
				ghost: ['!' + CAROL.id],
				hidetag: 'admin',
				perMember: { owner: as(way, 'owner') }
			})
			expect(await readers(id)).toEqual([MY_PHONE, deviceOf(ALICE), deviceOf(BOB)])
			expect([ALICE, BOB].map(member => read(member)?.text)).toEqual(['owner', 'hello'])
			for (const member of [ALICE, BOB]) {
				expect(read(member)?.contextInfo?.mentionedJid).toEqual(expect.arrayContaining([BOB.id, BOB.phoneNumber]))
			}
		})

		it('never sends to a member left out by perMember, even when ghost names them', async () => {
			const id = await ways[way]('hello', { ghost: ['owner', 'admin'], perMember: { admin: false } })
			expect(await readers(id)).toEqual([MY_PHONE, deviceOf(ALICE)])
		})

		it('takes a function or a phone number as a target', async () => {
			const byFunction = await ways[way]('hello', { ghost: ({ isAdmin }: GroupMember) => !isAdmin })
			expect(await readers(byFunction)).toEqual([MY_PHONE, deviceOf(ALICE), deviceOf(CAROL)])
			const byNumber = await ways[way]('hello', { ghost: '390000000003' })
			expect(await readers(byNumber)).toEqual([MY_PHONE, deviceOf(BOB)])
		})

		it('names a target it does not know, and a member to leave out who is not there', async () => {
			await expect(ways[way]('hello', { ghost: 'admins' })).rejects.toThrow('"admins" is not')
			await expect(ways[way]('hello', { hidetag: ['admins'] })).rejects.toThrow('"admins" is not')
			await expect(ways[way]('hello', { ghost: '!399999999999' })).rejects.toThrow('could not be matched')
			await expect(ways[way]('hello', { perMember: { '!399999999999': as(way, 'x') } })).rejects.toThrow(
				'could not be matched'
			)
		})

		it('refuses a version of another kind', async () => {
			const other =
				way === 'relayMessage' ? { imageMessage: {} } : { location: { degreesLatitude: 1, degreesLongitude: 1 } }
			await expect(ways[way]('hello', { perMember: () => other })).rejects.toThrow('same kind')
		})
	})

	it('a text version keeps the rest of the message, and its tag is a mention', async () => {
		await fixture.sock.sendMessage(
			GROUP,
			{ text: 'hello', mentions: [BOB.id], perMember: ({ tag, isAdmin }) => (isAdmin ? 'boss' : `hi ${tag}`) },
			cached
		)
		expect(read(ALICE)?.text).toBe(`hi ${TAGS[ALICE.id]}`)
		expect(read(ALICE)?.contextInfo?.mentionedJid).toEqual([BOB.id, ALICE.phoneNumber])
		expect(read(BOB)?.contextInfo?.mentionedJid).toEqual([BOB.id])
	})

	it('builds a version again for each member when the function reuses its object', async () => {
		const reused = { text: '' }
		const perMember = ({ tag }: GroupMember) => {
			reused.text = tag
			return reused
		}

		await fixture.sock.sendMessage(GROUP, { text: 'hello', perMember }, cached)
		expect([ALICE, BOB, CAROL].map(member => read(member)?.text)).toEqual([ALICE, BOB, CAROL].map(({ id }) => TAGS[id]))
	})

	it('takes ghost and hidetag from the options too, and the content wins', async () => {
		const options = { ...cached, ghost: 'admin', hidetag: 'admin' }
		const first = await fixture.sock.sendMessage(GROUP, { text: 'hello' }, options)
		expect(await readers(first!.key.id!)).toEqual([MY_PHONE, deviceOf(BOB)])
		expect(read(BOB)?.contextInfo?.mentionedJid).toEqual(expect.arrayContaining([BOB.id, BOB.phoneNumber]))
		const second = await fixture.sock.sendMessage(GROUP, { text: 'hello', ghost: 'owner', hidetag: false }, options)
		expect(await readers(second!.key.id!)).toEqual([MY_PHONE, deviceOf(ALICE)])
		expect(read(ALICE)?.contextInfo?.mentionedJid ?? []).toEqual([])
	})

	it('refuses a text where there is none to change, and a ghost inside a version', async () => {
		const poll = { name: 'q', values: ['a', 'b'], selectableCount: 1 }
		await expect(fixture.sock.sendMessage(GROUP, { poll, perMember: { admin: 'x' } }, cached)).rejects.toThrow(
			'no text'
		)
		const perMember = () => ({ text: 'x', ghost: 'admin' })
		await expect(fixture.sock.sendMessage(GROUP, { text: 'hello', perMember }, cached)).rejects.toThrow('Return false')
		await expect(
			fixture.sock.relayMessage(GROUP, { conversation: 'x' }, { ...cached, perMember: { admin: 'x' } as never })
		).rejects.toThrow('not a text')
	})

	it('sends a reaction to a ghost message to its readers only', async () => {
		const ghost = await fixture.sock.sendMessage(GROUP, { text: 'hello', ghost: 'admin' }, cached)
		const reaction = await fixture.sock.sendMessage(GROUP, { react: { text: '👍', key: ghost!.key } }, cached)
		expect(await readers(reaction!.key.id!)).toEqual([MY_PHONE, deviceOf(BOB)])
	})
})
