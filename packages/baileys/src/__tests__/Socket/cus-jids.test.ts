import { jest } from '@jest/globals'
import { EventEmitter } from 'events'
import P from 'pino'
import type { AuthenticationState, CacheStore, GroupParticipant, SignalDataTypeMap } from '../../Types'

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
const { acceptCusJids, convertCusJids } = await import('../../Socket/cus-jids')
const { proto } = await import('../../../WAProto/index.js')
const { cusToPnJid, isCusUser, pnToCusJid } = await import('../../WABinary')
const { makeLibSignalRepository } = await import('../../Signal/libsignal')

const GROUP = '120363000000001@g.us'
const ME = { id: '100000000001:1@s.whatsapp.net', lid: '100000000002:1@lid', name: 'Cus' }
const PARTICIPANTS: GroupParticipant[] = [
	{ id: '200000000002@lid', phoneNumber: '390000000002@s.whatsapp.net', admin: null },
	{ id: '390000000003@s.whatsapp.net', lid: '300000000003@lid', admin: 'admin' },
	{ id: '400000000004@lid', admin: null }
]

function fixture() {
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
		cacheRows.set(participant.id, [{ user, server: participant.id.split('@')[1], device: 0 }])
	}

	return makeWASocket({
		...DEFAULT_CONNECTION_CONFIG,
		auth,
		logger: P({ level: 'silent' }),
		userDevicesCache: cache,
		cachedGroupMetadata: async () => ({ id: GROUP, subject: 'Cus', owner: undefined, participants: PARTICIPANTS }),
		makeSignalRepository: (state, logger, lookup) => {
			const repo = makeLibSignalRepository(state, logger, lookup)
			repo.validateSession = async () => ({ exists: true })
			repo.encryptMessage = async () => ({ type: 'msg', ciphertext: Buffer.from('direct') })
			repo.encryptGroupMessage = async () => ({
				ciphertext: Buffer.from('group'),
				senderKeyDistributionMessage: Buffer.from('sender key')
			})
			return repo
		}
	})
}

const CUS = '390000000002@c.us'
const PN = '390000000002@s.whatsapp.net'

describe('@c.us jids', () => {
	it('converts people only', () => {
		expect(cusToPnJid(CUS)).toBe(PN)
		expect(cusToPnJid('390000000002:7@c.us')).toBe('390000000002:7@s.whatsapp.net')
		for (const jid of ['0@c.us', 'server@c.us', '16505361212@c.us', '13135550002@c.us', '1@lid', '1@g.us', PN, 'x']) {
			expect(isCusUser(jid)).toBe(false)
			expect(cusToPnJid(jid)).toBe(jid)
		}

		expect(isCusUser(undefined)).toBe(false)
	})

	it('goes back to @c.us without the device', () => {
		expect(pnToCusJid('390000000002:7@s.whatsapp.net')).toBe(CUS)
		expect(pnToCusJid(CUS)).toBe(CUS)
		for (const jid of ['1@lid', '1@g.us', 'status@broadcast', '']) expect(pnToCusJid(jid)).toBe(jid)
	})

	it('converts the fields that hold jids, not the texts', () => {
		const buffer = Buffer.from('x')
		expect(
			convertCusJids({
				text: CUS,
				mentions: [CUS],
				ghost: { to: ['admin', `!${CUS}`] },
				hidetag: CUS,
				perMember: { [CUS]: { text: CUS, mentions: [CUS] }, admin: CUS },
				delete: { remoteJid: CUS, id: 'A', participant: CUS },
				image: buffer
			})
		).toEqual({
			text: CUS,
			mentions: [PN],
			ghost: { to: ['admin', `!${PN}`] },
			hidetag: PN,
			perMember: { [PN]: { text: CUS, mentions: [PN] }, admin: CUS },
			delete: { remoteJid: PN, id: 'A', participant: PN },
			image: buffer
		})
	})

	it('returns the same object when there is nothing to convert', () => {
		const content: Record<string, unknown> = { text: 'ciao', mentions: [PN], image: Buffer.from('x') }
		content.self = content
		expect(convertCusJids(content)).toBe(content)
	})

	it('keeps protobuf messages, and converts what a perMember function gives', async () => {
		const message = proto.Message.fromObject({
			extendedTextMessage: { text: CUS, contextInfo: { mentionedJid: [CUS], participant: CUS } }
		})
		const converted = proto.Message.decode(proto.Message.encode(convertCusJids(message)).finish())
		expect(converted.extendedTextMessage).toMatchObject({
			text: CUS,
			contextInfo: { mentionedJid: [PN], participant: PN }
		})
		const { perMember } = convertCusJids({ perMember: () => ({ text: CUS, mentions: [CUS] }) }) as any
		expect(await perMember({})).toEqual({ text: CUS, mentions: [PN] })
	})

	it('leaves names and raw nodes as they are', () => {
		const got: unknown[] = []
		const take = (...args: unknown[]) => got.push(args)
		const sock = acceptCusJids({ updateProfileName: take, query: take, block: take, user: { id: CUS } })
		sock.updateProfileName(CUS)
		sock.query({ tag: 'iq', attrs: { jid: CUS } })
		sock.block(CUS, [CUS])
		expect(got).toEqual([[CUS], [{ tag: 'iq', attrs: { jid: CUS } }], [PN, [PN]]])
		expect(sock.user.id).toBe(CUS)
	})

	describe('on a socket', () => {
		let sock: ReturnType<typeof makeWASocket>
		beforeEach(async () => {
			sock = fixture()
			await new Promise<void>(resolve => process.nextTick(resolve))
		})
		afterEach(() => sock.end(undefined))

		it('sends mentions with the server name of the network', async () => {
			const sent = await sock.sendMessage(GROUP, { text: `ciao ${CUS}`, mentions: [CUS] })
			expect(sent!.message!.extendedTextMessage!.text).toBe(`ciao ${CUS}`)
			expect(sent!.message!.extendedTextMessage!.contextInfo!.mentionedJid).toEqual([PN])
		})

		it('finds and saves the lid', async () => {
			const { lidMapping } = sock.signalRepository
			await lidMapping.storeLIDPNMappings([{ lid: '200000000002@lid', pn: CUS }])
			expect(await lidMapping.getLIDForPN(CUS, { useUSync: false })).toBe('200000000002@lid')
			expect(await lidMapping.getPNForLID('200000000002@lid')).toMatch(/^390000000002(:0)?@s\.whatsapp\.net$/)
			expect(await sock.resolveJid(CUS)).toEqual({ pn: PN, lid: '200000000002@lid' })
		})

		it('never writes @c.us in a group request', async () => {
			const ws = sock.ws as unknown as SyntheticSocket
			const before = ws.sent.length
			void sock.groupParticipantsUpdate(GROUP, [CUS], 'remove').catch(() => {})
			await new Promise(resolve => setTimeout(resolve, 20))
			expect(ws.sent.length).toBeGreaterThan(before)
			expect(Buffer.concat(ws.sent.slice(before)).includes(Buffer.from('c.us'))).toBe(false)

			// a raw node is sent as written, so the check above can see a `@c.us` that slips through
			const raw = ws.sent.length
			void sock.sendNode({ tag: 'iq', attrs: { id: '1', to: CUS } }).catch(() => {})
			await new Promise(resolve => setTimeout(resolve, 20))
			expect(Buffer.concat(ws.sent.slice(raw)).includes(Buffer.from('c.us'))).toBe(true)
		})
	})
})
