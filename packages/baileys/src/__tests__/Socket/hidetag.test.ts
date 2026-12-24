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
const { makeLibSignalRepository } = await import('../../Signal/libsignal')

const GROUP = '120363000000001@g.us'
const ME = { id: '100000000001:1@s.whatsapp.net', lid: '100000000002:1@lid', name: 'Hidetag' }
const PARTICIPANTS: GroupParticipant[] = [
	{ id: '200000000002@lid', phoneNumber: '390000000002@s.whatsapp.net', admin: null },
	{ id: '390000000003@s.whatsapp.net', lid: '300000000003@lid', admin: 'admin' },
	{ id: '400000000004@lid', admin: null }
]

function hidetagFixture() {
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
		cachedGroupMetadata: async () => ({ id: GROUP, subject: 'Hidetag', owner: undefined, participants: PARTICIPANTS }),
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

describe('hidetag', () => {
	let sock: ReturnType<typeof makeWASocket>

	beforeEach(async () => {
		sock = hidetagFixture()
		await new Promise<void>(resolve => process.nextTick(resolve))
	})

	afterEach(() => sock.end(undefined))

	it('mentions every member under each of their ids, without touching the text', async () => {
		const sent = await sock.sendMessage(GROUP, {
			text: 'ciao a tutti',
			mentions: ['390000000009@s.whatsapp.net'],
			hidetag: true
		})
		const ext = sent!.message!.extendedTextMessage!
		expect(ext.text).toBe('ciao a tutti')
		expect([...ext.contextInfo!.mentionedJid!].sort()).toEqual(
			[
				'390000000009@s.whatsapp.net',
				'200000000002@lid',
				'390000000002@s.whatsapp.net',
				'390000000003@s.whatsapp.net',
				'300000000003@lid',
				'400000000004@lid'
			].sort()
		)
	})

	it('works on any message, such as an image caption', async () => {
		const sent = await sock.sendMessage(
			GROUP,
			{ image: Buffer.alloc(0), caption: 'foto', hidetag: true } as never,
			{
				upload: async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/x' }) as never
			} as never
		)
		expect(sent!.message!.imageMessage!.contextInfo!.mentionedJid).toHaveLength(5)
	})

	it('is ignored when building a message outside sendMessage', async () => {
		const { generateWAMessageContent } = await import('../../Utils/messages')
		const msg = await generateWAMessageContent({ text: 'ciao', hidetag: true }, { upload: async () => ({}) as never })
		expect(msg.extendedTextMessage?.contextInfo?.mentionedJid ?? []).toEqual([])
	})

	const MEMBERS = [
		'200000000002@lid',
		'390000000002@s.whatsapp.net',
		'390000000003@s.whatsapp.net',
		'300000000003@lid',
		'400000000004@lid'
	].sort()

	it('relayMessage: mentions every member inside view once, keeping the mentions it has', async () => {
		const message = {
			viewOnceMessage: {
				message: {
					interactiveMessage: {
						body: { text: 'menu' },
						contextInfo: { mentionedJid: ['390000000009@s.whatsapp.net'] }
					}
				}
			}
		}
		await sock.relayMessage(GROUP, message, { messageId: 'HIDETAGRELAY1', hidetag: true })
		const mentioned = message.viewOnceMessage.message.interactiveMessage.contextInfo.mentionedJid
		expect([...mentioned].sort()).toEqual([...MEMBERS, '390000000009@s.whatsapp.net'].sort())
	})

	it('relayMessage: a plain conversation becomes a text that can carry the mentions', async () => {
		const message: Record<string, any> = { conversation: 'ciao' }
		await sock.relayMessage(GROUP, message, { messageId: 'HIDETAGRELAY2', hidetag: true })
		expect(message.conversation).toBeUndefined()
		expect(message.extendedTextMessage.text).toBe('ciao')
		expect([...message.extendedTextMessage.contextInfo.mentionedJid].sort()).toEqual(MEMBERS)
	})

	it('relayMessage: works together with a ghost message', async () => {
		const message: Record<string, any> = { extendedTextMessage: { text: 'segreto' } }
		// the ghost send itself waits for the server: the mentions are added before it starts
		void sock
			.relayMessage(GROUP, message, {
				messageId: 'HIDETAGRELAY3',
				hidetag: true,
				ghostExcludeJids: ['390000000003@s.whatsapp.net']
			})
			.catch(() => undefined)
		await new Promise(resolve => setTimeout(resolve, 50))
		expect([...message.extendedTextMessage.contextInfo.mentionedJid].sort()).toEqual(MEMBERS)
	})

	it('relayMessage: reaches the text buried under a note (any message type)', async () => {
		const message: Record<string, any> = {
			requestPaymentMessage: {
				currencyCodeIso4217: 'EUR',
				amount1000: 1000,
				requestFrom: '390000000002@s.whatsapp.net',
				noteMessage: { extendedTextMessage: { text: 'nota' } }
			}
		}
		await sock.relayMessage(GROUP, message, { messageId: 'HIDETAGNOTE', hidetag: true })
		expect([...message.requestPaymentMessage.contextInfo.mentionedJid].sort()).toEqual(MEMBERS)
		expect([...message.requestPaymentMessage.noteMessage.extendedTextMessage.contextInfo.mentionedJid].sort()).toEqual(
			MEMBERS
		)
	})
})
