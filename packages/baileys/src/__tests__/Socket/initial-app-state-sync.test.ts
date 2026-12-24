import { afterEach, describe, expect, it, jest } from '@jest/globals'
import { EventEmitter } from 'node:events'
import { deflateSync } from 'node:zlib'
import P from 'pino'
import { proto } from 'protococktail'
import type { WAMessage } from '../../Types'
import { initAuthCreds } from '../../Utils/auth-utils'
import { encodeSyncdPatch, newLTHashState } from '../../Utils/chat-utils'
import { makeEventBuffer } from '../../Utils/event-buffer'
import { type BinaryNode, getBinaryNodeChild } from '../../WABinary'

const logger = P({ level: 'silent' })
const query = jest.fn<(node: BinaryNode) => Promise<BinaryNode>>()
const sendNode = jest.fn<(node: BinaryNode) => Promise<void>>()

let ev: ReturnType<typeof makeEventBuffer>
let ws: EventEmitter & { isOpen: boolean }
let creds: ReturnType<typeof initAuthCreds>
let endConnection: () => void
const store: { [type: string]: { [id: string]: unknown } } = {}
const syncKey = { keyData: Buffer.alloc(32, 7) }
const SYNC_KEY_ID = Buffer.from('sync-key').toString('base64')
const PEER = '5511888888888@s.whatsapp.net'

jest.unstable_mockModule('../../Socket/socket.js', () => ({
	makeSocket: () => ({
		ev,
		ws,
		authState: {
			creds,
			keys: {
				get: async (type: string) => ({ ...store[type] }),
				set: async (data: typeof store) => {
					for (const type in data) store[type] = { ...store[type], ...data[type] }
				},
				transaction: async <T>(work: () => Promise<T>) => work()
			}
		},
		generateMessageTag: () => 'tag-1',
		sendNode,
		query,
		signalRepository: {
			lidMapping: {
				getLIDForPN: async () => null,
				getPNForLID: async () => null,
				storeLIDPNMappings: async () => {}
			}
		},
		onUnexpectedError: jest.fn(),
		sendUnifiedSession: async () => {},
		registerSocketEndHandler: jest.fn(),
		registerConnectionEndHandler: (handler: () => void) => {
			endConnection = handler
		},
		getMediaHost: () => undefined
	})
}))

const { DEFAULT_CONNECTION_CONFIG } = await import('../../Defaults')
const { makeChatsSocket } = await import('../../Socket/chats')

const emptyCollectionReply = (node: BinaryNode): BinaryNode => {
	const sync = getBinaryNodeChild(node, 'sync')
	const col = getBinaryNodeChild(sync, 'collection')
	return {
		tag: 'iq',
		attrs: { type: 'result' },
		content: [
			{
				tag: 'sync',
				attrs: {},
				content: [{ tag: 'collection', attrs: { name: col?.attrs.name || 'regular', has_more_patches: 'false' } }]
			}
		]
	}
}

const skippedFullHistory: WAMessage = {
	key: { id: 'hist-full-1', fromMe: true, remoteJid: '5511999999999@s.whatsapp.net' },
	messageTimestamp: 1700000000,
	message: {
		protocolMessage: {
			type: proto.Message.ProtocolMessage.Type.HISTORY_SYNC_NOTIFICATION,
			historySyncNotification: {
				syncType: proto.Message.HistorySyncType.FULL
			}
		}
	}
}

describe('initial app-state sync when history sync is disabled or skipped (#1957, #1816)', () => {
	afterEach(() => {
		ev?.destroy()
		for (const type in store) delete store[type]
		jest.useRealTimers()
		jest.clearAllMocks()
	})

	const setup = (overrides: { accountSyncCounter?: number; shouldSyncHistoryMessage?: () => boolean } = {}) => {
		ev = makeEventBuffer(logger)
		ws = Object.assign(new EventEmitter(), { isOpen: true })
		creds = {
			...initAuthCreds(),
			me: { id: '5511999999999:1@s.whatsapp.net', name: 'Me' },
			accountSyncCounter: overrides.accountSyncCounter ?? 0
		}
		ev.on('creds.update', update => Object.assign(creds, update))
		query.mockImplementation(async node => emptyCollectionReply(node))
		return setupSocket(overrides)
	}

	const setupSocket = (overrides: { shouldSyncHistoryMessage?: () => boolean }) => {
		const sock = makeChatsSocket({
			...DEFAULT_CONNECTION_CONFIG,
			logger,
			fireInitQueries: false,
			markOnlineOnConnect: false,
			shouldSyncHistoryMessage: overrides.shouldSyncHistoryMessage ?? DEFAULT_CONNECTION_CONFIG.shouldSyncHistoryMessage
		})
		return { sock }
	}

	const appStateQueriedCollections = () =>
		query.mock.calls
			.filter(([node]) => node.attrs.xmlns === 'w:sync:app:state')
			.map(([node]) => getBinaryNodeChild(getBinaryNodeChild(node, 'sync'), 'collection')?.attrs.name)

	it('runs initial app-state sync on fresh pairing even when shouldSyncHistoryMessage returns false', async () => {
		setup({ accountSyncCounter: 0, shouldSyncHistoryMessage: () => false })

		ev.emit('connection.update', { receivedPendingNotifications: true })
		await new Promise(resolve => setTimeout(resolve, 60))

		expect(appStateQueriedCollections()).toContain('critical_unblock_low')
		expect(ev.isBuffering()).toBe(false)
		expect(creds.accountSyncCounter).toBe(1)
	})

	it('runs initial app-state sync when the first history sync notification is skipped (e.g. FULL)', async () => {
		const { sock } = setup({ accountSyncCounter: 0 })

		ev.emit('connection.update', { receivedPendingNotifications: true })
		expect(ev.isBuffering()).toBe(true)

		await sock.upsertMessage(skippedFullHistory, 'append')
		await new Promise(resolve => setTimeout(resolve, 150))

		expect(appStateQueriedCollections()).toContain('critical_unblock_low')
		expect(creds.accountSyncCounter).toBe(1)
	})

	it('syncs again on the next connection when a collection failed', async () => {
		setup({ accountSyncCounter: 0, shouldSyncHistoryMessage: () => false })
		query.mockImplementation(async node => {
			const name = getBinaryNodeChild(getBinaryNodeChild(node, 'sync'), 'collection')?.attrs.name
			if (name === 'regular_low') throw new Error('sync failed')
			return emptyCollectionReply(node)
		})

		ev.emit('connection.update', { receivedPendingNotifications: true })
		await new Promise(resolve => setTimeout(resolve, 60))

		expect(appStateQueriedCollections()).toEqual(expect.arrayContaining(['regular_low', 'regular']))
		expect(creds.accountSyncCounter).toBe(0)

		// the next connection starts over and finishes
		endConnection()
		query.mockClear()
		query.mockImplementation(async node => emptyCollectionReply(node))
		setupSocket({ shouldSyncHistoryMessage: () => false })
		ev.emit('connection.update', { receivedPendingNotifications: true })
		await new Promise(resolve => setTimeout(resolve, 60))

		expect(appStateQueriedCollections()).toContain('regular_low')
		expect(creds.accountSyncCounter).toBe(1)
	})

	it('raises the counter after a history timeout only once the sync is complete', async () => {
		jest.useFakeTimers()
		setup({ accountSyncCounter: 0 })
		query.mockImplementation(async () => {
			throw new Error('sync failed')
		})

		ev.emit('connection.update', { receivedPendingNotifications: true })
		await jest.advanceTimersByTimeAsync(20_100)

		expect(appStateQueriedCollections()).toContain('regular')
		expect(creds.accountSyncCounter).toBe(0)
	})

	it("ignores someone else's history notification while waiting for ours", async () => {
		const { sock } = setup({ accountSyncCounter: 0 })

		ev.emit('connection.update', { receivedPendingNotifications: true })
		await sock.upsertMessage(
			{ ...skippedFullHistory, key: { id: 'spoofed', fromMe: false, remoteJid: PEER } },
			'notify'
		)
		await new Promise(resolve => setTimeout(resolve, 60))

		expect(appStateQueriedCollections()).toEqual([])
		expect(ev.isBuffering()).toBe(true)
	})

	it.each(['ON_DEMAND', 'RECENT_CONVERSATIONS_ON_DEMAND'] as const)(
		'keeps waiting for the first sync after a %s answer',
		async type => {
			const { sock } = setup({ accountSyncCounter: 0 })
			const syncType = proto.Message.HistorySyncType[type]
			const payload = proto.HistorySync.encode({ syncType: proto.HistorySync.HistorySyncType[type] }).finish()

			ev.emit('connection.update', { receivedPendingNotifications: true })
			await sock.upsertMessage(
				{
					...skippedFullHistory,
					message: {
						protocolMessage: {
							type: proto.Message.ProtocolMessage.Type.HISTORY_SYNC_NOTIFICATION,
							historySyncNotification: { syncType, initialHistBootstrapInlinePayload: deflateSync(payload) }
						}
					}
				},
				'append'
			)
			await new Promise(resolve => setTimeout(resolve, 60))

			expect(appStateQueriedCollections()).toEqual([])
			expect(ev.isBuffering()).toBe(true)
		}
	)

	it('reports chats deleted or cleared after the first sync, not the ones before it', async () => {
		store['app-state-sync-key'] = { [SYNC_KEY_ID]: syncKey }
		const { sock } = setup({ accountSyncCounter: 0, shouldSyncHistoryMessage: () => false })
		const events: string[] = []
		ev.on('chats.delete', () => events.push('chats.delete'))
		ev.on('chats.clear', () => events.push('chats.clear'))
		ev.on('contacts.upsert', () => events.push('contacts.upsert'))
		ev.on('creds.update', update => {
			if (update.accountSyncCounter) events.push('counter')
		})

		let state = newLTHashState()
		const encode = async (index: string[], syncAction: proto.ISyncActionValue) => {
			const next = await encodeSyncdPatch(
				{ type: 'regular_high', apiVersion: 6, operation: proto.SyncdMutation.SyncdOperation.SET, index, syncAction },
				SYNC_KEY_ID,
				state,
				async () => syncKey
			)
			state = next.state
			const patch = proto.SyncdPatch.encode({ ...next.patch, version: { version: state.version } }).finish()
			return { tag: 'patch', attrs: {}, content: patch }
		}

		const clear = { clearChatAction: { messageRange: { lastMessageTimestamp: 1700000000 } } }
		let patches: BinaryNode[] = [
			await encode(['deleteChat', PEER, '1'], { deleteChatAction: {} }),
			await encode(['clearChat', PEER, '1', '0'], clear),
			await encode(['contact', PEER], { contactAction: { fullName: 'Peer' } })
		]
		query.mockImplementation(async node => {
			const reply = emptyCollectionReply(node)
			const collection = getBinaryNodeChild(getBinaryNodeChild(reply, 'sync'), 'collection')!
			if (collection.attrs.name === 'regular_high') collection.content = patches.splice(0)
			return reply
		})

		ev.emit('connection.update', { receivedPendingNotifications: true })
		await new Promise(resolve => setTimeout(resolve, 200))
		expect(events).toEqual(['contacts.upsert', 'counter'])

		patches = [
			await encode(['deleteChat', PEER, '1'], { deleteChatAction: {} }),
			await encode(['clearChat', PEER, '1', '0'], clear)
		]
		await sock.resyncAppState(['regular_high'], false)
		await new Promise(resolve => setTimeout(resolve, 150))
		expect(events).toEqual(['contacts.upsert', 'counter', 'chats.delete', 'chats.clear'])
	})

	describe('NCT salt of an account that was linked before', () => {
		const { SET, REMOVE } = proto.SyncdMutation.SyncdOperation
		const salt = Buffer.alloc(32, 9)

		/** the server's answers: one page per list of [operation, index, action] */
		const answerWith = async (...pages: [proto.SyncdMutation.SyncdOperation, string[], proto.ISyncActionValue][][]) => {
			store['app-state-sync-key'] = { [SYNC_KEY_ID]: syncKey }
			let state = newLTHashState()
			const replies: BinaryNode[][] = []
			for (const page of pages) {
				const patches: BinaryNode[] = []
				for (const [operation, index, syncAction] of page) {
					const next = await encodeSyncdPatch(
						{ type: 'regular_high', apiVersion: 6, operation, index, syncAction },
						SYNC_KEY_ID,
						state,
						async () => syncKey
					)
					state = next.state
					const content = proto.SyncdPatch.encode({ ...next.patch, version: { version: state.version } }).finish()
					patches.push({ tag: 'patch', attrs: {}, content })
				}

				replies.push(patches)
			}

			query.mockImplementation(async node => {
				const reply = emptyCollectionReply(node)
				const collection = getBinaryNodeChild(getBinaryNodeChild(reply, 'sync'), 'collection')!
				collection.content = replies.shift()
				collection.attrs.has_more_patches = String(replies.length > 0)
				return reply
			})
		}

		const reconnect = async () => {
			ev.emit('connection.update', { receivedPendingNotifications: true })
			await new Promise(resolve => setTimeout(resolve, 100))
		}

		it('is read once, without reporting or saving the other settings', async () => {
			setup({ accountSyncCounter: 1 })
			await answerWith(
				[[SET, ['contact', PEER], { contactAction: { fullName: 'Peer' } }]],
				[[SET, ['nct_salt_sync'], { nctSaltSyncAction: { salt } }]]
			)
			const contacts = jest.fn()
			ev.on('contacts.upsert', contacts)

			await reconnect()
			expect(appStateQueriedCollections()).toEqual(['regular_high', 'regular_high'])
			expect(Buffer.from(creds.nctSalt!)).toEqual(salt)
			expect(contacts).not.toHaveBeenCalled()
			expect(store['app-state-sync-version']).toBeUndefined()

			query.mockClear()
			endConnection()
			setupSocket({})
			await reconnect()
			expect(appStateQueriedCollections()).toEqual([])
		})

		it('is not taken from a setting that was removed, nor searched again', async () => {
			setup({ accountSyncCounter: 1 })
			await answerWith([
				[SET, ['nct_salt_sync'], { nctSaltSyncAction: { salt } }],
				[REMOVE, ['nct_salt_sync'], { nctSaltSyncAction: { salt } }]
			])
			await reconnect()
			expect(creds.nctSalt).toBeUndefined()
			expect(creds.nctSaltChecked).toBe(true)
		})

		it('is searched again on the next connection if the search failed', async () => {
			setup({ accountSyncCounter: 1 })
			query.mockImplementation(async () => {
				throw new Error('offline')
			})
			await reconnect()
			expect(creds.nctSaltChecked).toBeUndefined()
			expect(ev.isBuffering()).toBe(false)
		})
	})

	it('stars every message of the list', async () => {
		store['app-state-sync-key'] = { [SYNC_KEY_ID]: syncKey }
		const { sock } = setup({ accountSyncCounter: 1 })
		creds.myAppStateKeyId = SYNC_KEY_ID

		const starred: WAMessage['key'][] = []
		ev.on('messages.update', updates => starred.push(...updates.map(({ key }) => key)))
		await sock.star(PEER, [{ id: 'A' }, { id: 'B', fromMe: true }], true)

		const patches = query.mock.calls.filter(([node]) => {
			const collection = getBinaryNodeChild(getBinaryNodeChild(node, 'sync'), 'collection')
			return collection?.attrs.name === 'regular_high' && getBinaryNodeChild(collection, 'patch')
		})
		expect(patches).toHaveLength(2)
		await new Promise(resolve => setTimeout(resolve, 150))
		expect(starred).toMatchObject([
			{ id: 'A', fromMe: false },
			{ id: 'B', fromMe: true }
		])
	})

	it('keeps messages flowing while the background sync runs', async () => {
		const { sock } = setup({ accountSyncCounter: 0 })
		let release = () => {}

		const gate = new Promise<void>(resolve => (release = resolve))
		query.mockImplementation(async node => {
			await gate
			return emptyCollectionReply(node)
		})

		ev.emit('connection.update', { receivedPendingNotifications: true })
		// resolves although no collection has answered yet
		await sock.upsertMessage(skippedFullHistory, 'append')
		await new Promise(resolve => setTimeout(resolve, 150))

		expect(appStateQueriedCollections()).toHaveLength(1)
		expect(ev.isBuffering()).toBe(false)
		expect(creds.accountSyncCounter).toBe(0)

		release()
		await new Promise(resolve => setTimeout(resolve, 60))
		expect(creds.accountSyncCounter).toBe(1)
	})

	it('does not run full initial app-state sync on reconnect when accountSyncCounter > 0', async () => {
		setup({ accountSyncCounter: 1, shouldSyncHistoryMessage: () => false })
		creds.nctSaltChecked = true

		ev.emit('connection.update', { receivedPendingNotifications: true })
		await new Promise(resolve => setTimeout(resolve, 60))

		expect(appStateQueriedCollections()).toEqual([])
		expect(ev.isBuffering()).toBe(false)
	})
})
