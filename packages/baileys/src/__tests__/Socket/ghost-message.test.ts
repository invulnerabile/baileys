import { jest } from '@jest/globals'
import { EventEmitter } from 'events'
import { createServer } from 'http'
import type { AddressInfo } from 'net'
import P from 'pino'
import type {
	AnyMessageContent,
	AuthenticationState,
	CacheStore,
	GroupParticipant,
	MiscMessageGenerationOptions,
	SignalDataTypeMap,
	WAMediaUpload,
	WAMessageKey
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

async function ghostFixture(rows = new Map<string, unknown>(), { keepsMembers = true } = {}) {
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
		await cache.set(`${user}@lid`, [{ user, server: 'lid', device: 2 }])
	}

	const deleteSenderKey = jest.fn<(opts: { group: string; meId: string }) => Promise<void>>()
	/** what each device was sent, before encryption */
	const plaintexts = new Map<string, Uint8Array>()
	const sock = makeWASocket({
		...DEFAULT_CONNECTION_CONFIG,
		auth,
		logger: P({ level: 'silent' }),
		userDevicesCache: cache,
		cachedGroupMetadata: async () =>
			keepsMembers ? { id: GROUP, subject: 'Authored', owner: undefined, participants: PARTICIPANTS } : undefined,
		makeSignalRepository: (state, logger, lookup) => {
			const repo = makeLibSignalRepository(state, logger, lookup)
			const realDelete = repo.deleteSenderKey!
			deleteSenderKey.mockImplementation(realDelete)
			repo.deleteSenderKey = deleteSenderKey
			repo.validateSession = async () => ({ exists: true })
			repo.encryptMessage = async ({ jid, data }) => {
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

	const sentNodes = async () => {
		const nodes: BinaryNode[] = []
		for (let i = 0; i < transport.sent.length; i++) {
			nodes.push(await decodeBinaryNode(transport.sent[i]!.subarray(i === 0 ? 7 : 3)))
		}

		return nodes
	}

	/** a synthetic server: answers group metadata and prekey queries until stopped */
	const answerServer = () => {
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

		return () => {
			running = false
		}
	}

	/** asks for a message again as `participant`, and returns what goes out for it */
	const retryFrom = async (id: string, participant: string, receiptId: string) => {
		const before = (await sentNodes()).length
		sock.ws.emit('CB:receipt', {
			tag: 'receipt',
			attrs: { id, from: GROUP, participant, type: 'retry', t: String(Math.floor(Date.now() / 1000)) },
			content: [{ tag: 'retry', attrs: { count: '1', id: receiptId } }]
		})
		for (let i = 0; i < 50; i++) {
			const after = (await sentNodes()).slice(before)
			if (after.some(node => node.tag === 'ack' && node.attrs.id === id)) break
			await new Promise(resolve => setTimeout(resolve, 10))
		}

		await new Promise(resolve => setTimeout(resolve, 50))
		return (await sentNodes()).slice(before).filter(node => node.tag === 'message' && node.attrs.id === id)
	}

	const end = async () => {
		sock.messageRetryManager?.clear()
		await sock.end(new Error('authored ghost test complete'))
	}

	return {
		rows,
		sock,
		plaintexts,
		cache,
		deleteSenderKey,
		stanzaOf,
		keyedDevices,
		groupEnc,
		sentNodes,
		answerServer,
		retryFrom,
		end
	}
}

const textOf = (bytes: Uint8Array | undefined) =>
	proto.Message.decode(unpadRandomMax16(bytes!)).extendedTextMessage?.text

describe('ghost messages', () => {
	it('sends the message pairwise to the chosen members only, matched by PN', async () => {
		const { rows, sock, deleteSenderKey, stanzaOf, keyedDevices, groupEnc, end } = await ghostFixture()
		rows.set(`sender-key-memory/${GROUP}`, { [deviceOf(CAROL)]: true })
		try {
			const sent = await sock.sendMessage(
				GROUP,
				{ text: 'only alice' },
				{ ghostJids: ['390000000002@s.whatsapp.net'], useCachedGroupMetadata: true }
			)
			const stanza = await stanzaOf(sent!.key.id!)
			expect(keyedDevices(stanza)).toEqual([MY_PHONE, deviceOf(ALICE)])
			// no group ciphertext: the server has nothing to deliver to the other members
			expect(groupEnc(stanza).content).toBeUndefined()
			expect(deleteSenderKey).not.toHaveBeenCalled()
			expect(rows.get(`sender-key-memory/${GROUP}`)).toEqual({ [deviceOf(CAROL)]: true })
			const record = rows.get(`ghost-message/${GROUP}/${sent!.key.id}`) as { allow: string[] }
			expect(record.allow).toEqual(expect.arrayContaining(['200000000002', '390000000002', '100000000002']))
			expect(record.allow).not.toContain('400000000004')
			expect(sock.messageRetryManager?.getRecentMessage(GROUP, sent!.key.id!)).toBeUndefined()
		} finally {
			await end()
		}
	})

	it('sends to everyone but the excluded member, and leaves normal sends unchanged', async () => {
		const { rows, sock, stanzaOf, keyedDevices, end } = await ghostFixture()
		try {
			const ghost = await sock.sendMessage(
				GROUP,
				{ text: 'not for bob' },
				{ ghostExcludeJids: ['390000000003@s.whatsapp.net'], useCachedGroupMetadata: true }
			)
			expect(keyedDevices(await stanzaOf(ghost!.key.id!))).toEqual([MY_PHONE, deviceOf(ALICE), deviceOf(CAROL)])
			const next = await sock.sendMessage(GROUP, { text: 'for all' }, { useCachedGroupMetadata: true })
			expect(keyedDevices(await stanzaOf(next!.key.id!))).toEqual([
				MY_PHONE,
				deviceOf(ALICE),
				deviceOf(BOB),
				deviceOf(CAROL)
			])
			expect(rows.get(`sender-key-memory/${GROUP}`)).toEqual({
				[MY_PHONE]: true,
				[deviceOf(ALICE)]: true,
				[deviceOf(BOB)]: true,
				[deviceOf(CAROL)]: true
			})
		} finally {
			await end()
		}
	})

	it('lets only the admins read with ghostAdmins', async () => {
		const { sock, stanzaOf, keyedDevices, end } = await ghostFixture()
		try {
			const sent = await sock.sendMessage(
				GROUP,
				{ text: 'admins' },
				{ ghostAdmins: true, useCachedGroupMetadata: true }
			)
			expect(keyedDevices(await stanzaOf(sent!.key.id!))).toEqual([MY_PHONE, deviceOf(BOB)])
		} finally {
			await end()
		}
	})

	it.each([
		['an edit', (key: WAMessageKey): AnyMessageContent => ({ text: 'changed', edit: key })],
		['a delete', (key: WAMessageKey): AnyMessageContent => ({ delete: key })]
	])('sends %s of a ghost message to its readers only', async (_name, change) => {
		const { sock, stanzaOf, keyedDevices, groupEnc, end } = await ghostFixture()
		const cached = { useCachedGroupMetadata: true }
		try {
			const ghost = await sock.sendMessage(GROUP, { text: 'for alice', ghost: ALICE.phoneNumber! }, cached)
			const changed = await stanzaOf((await sock.sendMessage(GROUP, change(ghost!.key), cached))!.key.id!)
			expect(keyedDevices(changed)).toEqual([MY_PHONE, deviceOf(ALICE)])
			expect(groupEnc(changed)?.content).toBeUndefined()

			const normal = await sock.sendMessage(GROUP, { text: 'for all' }, cached)
			const all = await stanzaOf((await sock.sendMessage(GROUP, change(normal!.key), cached))!.key.id!)
			expect(groupEnc(all).content).toBeDefined()
		} finally {
			await end()
		}
	})

	it('refuses to send when an excluded jid cannot be matched to a member', async () => {
		const { rows, sock, deleteSenderKey, end } = await ghostFixture()
		try {
			await expect(
				sock.sendMessage(
					GROUP,
					{ text: 'x' },
					{ ghostExcludeJids: ['399999999999@s.whatsapp.net'], useCachedGroupMetadata: true }
				)
			).rejects.toThrow('could not be matched')
			expect(deleteSenderKey).not.toHaveBeenCalled()
			expect([...rows.keys()].some(key => key.startsWith('ghost-message/'))).toBe(false)
		} finally {
			await end()
		}
	})

	it('refuses a ghost message nobody else can read, or outside a group', async () => {
		const { sock, end } = await ghostFixture()
		try {
			await expect(
				sock.sendMessage(GROUP, { text: 'x' }, { ghostJids: ['399999999999@lid'], useCachedGroupMetadata: true })
			).rejects.toThrow('no member')
			await expect(
				sock.sendMessage('390000000002@s.whatsapp.net', { text: 'x' }, { ghostJids: ['390000000002@s.whatsapp.net'] })
			).rejects.toThrow('only be sent to a group')
		} finally {
			await end()
		}
	})

	it('serves retries only to readers, also after a restart', async () => {
		const first = await ghostFixture()
		let id: string
		try {
			const sent = await first.sock.sendMessage(
				GROUP,
				{ text: 'only alice' },
				{ ghostJids: ['200000000002@lid'], useCachedGroupMetadata: true }
			)
			id = sent!.key.id!
		} finally {
			await first.end()
		}

		const second = await ghostFixture(first.rows)
		try {
			const ghost = await second.sock.getGhostMessage(GROUP, id)
			expect(ghost).toBeDefined()
			expect(await second.sock.canReadGhostMessage(ghost!.record, '200000000002:2@lid')).toBe(true)
			expect(await second.sock.canReadGhostMessage(ghost!.record, '390000000002:2@s.whatsapp.net')).toBe(true)
			expect(await second.sock.canReadGhostMessage(ghost!.record, '400000000004:2@lid')).toBe(false)
			expect(await second.sock.canReadGhostMessage(ghost!.record, '100000000002:3@lid')).toBe(true)
			expect(await second.sock.getGhostMessage(GROUP, 'not-a-ghost')).toBeUndefined()
		} finally {
			await second.end()
		}
	})

	it('reveals the message to the others pairwise, with the same id', async () => {
		const { rows, sock, sentNodes, answerServer, end } = await ghostFixture()
		try {
			const sent = await sock.sendMessage(
				GROUP,
				{ text: 'surprise' },
				{ ghostJids: ['200000000002@lid'], useCachedGroupMetadata: true }
			)
			const id = sent!.key.id!
			const before = (await sentNodes()).length
			const stop = answerServer()
			const result = await sock.revealGhostMessage(GROUP, id, ['390000000003@s.whatsapp.net']).finally(stop)
			expect(result).toEqual({ delivered: 1, failed: 0 })
			const resent = (await sentNodes()).slice(before).filter(node => node.tag === 'message')
			expect(resent).toHaveLength(1)
			expect(resent[0]!.attrs).toMatchObject({ id, to: GROUP })
			const list = (resent[0]!.content as BinaryNode[]).find(node => node.tag === 'participants')
			const receivers = ((list?.content as BinaryNode[]) ?? []).map(node => node.attrs.jid).sort()
			expect(receivers).toEqual([MY_PHONE, deviceOf(BOB)])
			const record = rows.get(`ghost-message/${GROUP}/${id}`) as { allow: string[] }
			expect(record.allow).toEqual(expect.arrayContaining(['300000000003', '390000000003']))
			expect(record.allow).not.toContain('400000000004')
		} finally {
			await end()
		}
	})

	it('reveals by key to the targets only, each with their own version, and to nobody with an empty list', async () => {
		const { sock, plaintexts, answerServer, end } = await ghostFixture()
		try {
			const sent = await sock.sendMessage(
				GROUP,
				{ text: 'surprise', ghost: ALICE.id, perMember: { admin: 'boss' } },
				{ useCachedGroupMetadata: true }
			)
			const stop = answerServer()
			try {
				expect(await sock.revealGhostMessage(GROUP, sent!.key, [])).toEqual({ delivered: 0, failed: 0 })
				expect(await sock.revealGhostMessage(GROUP, sent!.key, 'admin')).toEqual({ delivered: 1, failed: 0 })
				expect(textOf(plaintexts.get(deviceOf(BOB)))).toBe('boss')
				expect(plaintexts.has(deviceOf(CAROL))).toBe(false)
				expect(await sock.revealGhostMessage(GROUP, sent!.key)).toEqual({ delivered: 1, failed: 0 })
				expect(textOf(plaintexts.get(deviceOf(CAROL)))).toBe('surprise')
			} finally {
				stop()
			}
		} finally {
			await end()
		}
	})

	it('reveals by itself after the time given in ghost', async () => {
		const { rows, sock, answerServer, end } = await ghostFixture()
		const stop = answerServer()
		try {
			const sent = await sock.sendMessage(
				GROUP,
				{ text: 'surprise', ghost: { to: 'admin', revealAfterMs: 20 } },
				{ useCachedGroupMetadata: true }
			)
			const allow = () => (rows.get(`ghost-message/${GROUP}/${sent!.key.id}`) as { allow: string[] }).allow
			expect(allow()).not.toContain('400000000004')
			await new Promise(resolve => setTimeout(resolve, 300))
			expect(allow()).toEqual(expect.arrayContaining(['200000000002', '400000000004']))
		} finally {
			stop()
			await end()
		}
	})

	it('reveals to the reachable members and tries the others again later', async () => {
		const { rows, sock, cache, sentNodes, answerServer, end } = await ghostFixture()
		try {
			const sent = await sock.sendMessage(
				GROUP,
				{ text: 'surprise' },
				{ ghostJids: ['200000000002@lid'], useCachedGroupMetadata: true }
			)
			const id = sent!.key.id!
			await cache.set('400000000004@lid', [])
			const before = (await sentNodes()).length
			const stop = answerServer()
			try {
				expect(await sock.revealGhostMessage(GROUP, id)).toEqual({ delivered: 1, failed: 1 })
				const allow = () => (rows.get(`ghost-message/${GROUP}/${id}`) as { allow: string[] }).allow
				expect(allow()).toEqual(expect.arrayContaining(['200000000002', '300000000003']))
				expect(allow()).not.toContain('400000000004')

				await cache.set('400000000004@lid', [{ user: '400000000004', server: 'lid', device: 2 }])
				expect(await sock.revealGhostMessage(GROUP, id)).toEqual({ delivered: 1, failed: 0 })
				expect(allow()).toContain('400000000004')
			} finally {
				stop()
			}

			const resent = (await sentNodes()).slice(before).filter(node => node.tag === 'message')
			expect(resent).toHaveLength(2)
		} finally {
			await end()
		}
	})

	it('answers a retry receipt only from a reader, and only to that device', async () => {
		const { sock, answerServer, retryFrom, end } = await ghostFixture()
		try {
			const sent = await sock.sendMessage(
				GROUP,
				{ text: 'only alice' },
				{ ghostJids: ['200000000002@lid'], useCachedGroupMetadata: true }
			)
			const id = sent!.key.id!
			const stop = answerServer()
			try {
				expect(await retryFrom(id, deviceOf(CAROL), 'r1')).toHaveLength(0)
				const served = await retryFrom(id, deviceOf(ALICE), 'r2')
				expect(served).toHaveLength(1)
				expect(served[0]!.attrs).toMatchObject({ to: GROUP, participant: deviceOf(ALICE) })
			} finally {
				stop()
			}
		} finally {
			await end()
		}
	})

	it('answers retries from the first and the revealed readers even when the server gives no member list', async () => {
		const { sock, answerServer, retryFrom, end } = await ghostFixture(new Map(), { keepsMembers: false })
		const stop = answerServer()
		try {
			const sent = await sock.sendMessage(GROUP, { text: 'surprise' }, { ghostJids: ['200000000002@lid'] })
			const id = sent!.key.id!
			await sock.revealGhostMessage(GROUP, id, ['300000000003@lid'])
			stop()
			expect(await retryFrom(id, deviceOf(ALICE), 'r1')).toHaveLength(1)
			expect(await retryFrom(id, deviceOf(BOB), 'r2')).toHaveLength(1)
			expect(await retryFrom(id, deviceOf(CAROL), 'r3')).toHaveLength(0)
		} finally {
			stop()
			await end()
		}
	})
})

describe('default media cache', () => {
	it('downloads a link on every send and uploads the same buffer once', async () => {
		const { sock, end } = await ghostFixture()
		let requests = 0
		const server = createServer((_req, res) => res.end(Buffer.from(`file ${++requests}`)))
		await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
		const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/random`
		const upload = jest.fn(async () => ({ mediaUrl: 'https://mmg.whatsapp.net/x', directPath: '/x' }))
		const send = async (document: WAMediaUpload) =>
			(
				await sock.sendMessage(GROUP, { document, mimetype: 'text/plain' }, {
					useCachedGroupMetadata: true,
					upload
				} as MiscMessageGenerationOptions)
			)?.message?.documentMessage?.fileSha256
		try {
			expect(await send({ url })).not.toEqual(await send({ url }))
			expect(requests).toBe(2)
			expect(await send(Buffer.from('same'))).toEqual(await send(Buffer.from('same')))
			expect(upload).toHaveBeenCalledTimes(3)
		} finally {
			server.close()
			await end()
		}
	})
})
