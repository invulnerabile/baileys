import { Buffer } from 'node:buffer'
import {
	assertMeId,
	type BinaryNode,
	type ConnectionState,
	decodeBinaryNode,
	DEF_TAG_PREFIX,
	encodeBinaryNode,
	encodeSignedDeviceIdentity,
	isHostedLidUser,
	isHostedPnUser,
	isLidUser,
	isPnUser,
	issueTcTokenIfNeeded,
	jidDecode,
	jidEncode,
	jidNormalizedUser,
	readTcToken,
	transferDevice,
	type WASocket
} from '@solaceproject/baileys'
import type { DeviceKeyPolicy, HostCallKeys, HostDeviceKey, RelayDialer, VoipHost } from './host.js'

/** Most users in a group call, us included (WhatsApp's `group_call_max_participants`). */
const MAX_GROUP_CALL_USERS = 32

/** Fits a call roster to the engine, which drops one with more users, or a higher limit, than it knows. */
const fitRoster = (node: BinaryNode): BinaryNode => {
	const attrs =
		Number(node.attrs['connected-limit']) > MAX_GROUP_CALL_USERS
			? { ...node.attrs, 'connected-limit': String(MAX_GROUP_CALL_USERS) }
			: node.attrs
	if (!Array.isArray(node.content)) return { ...node, attrs }

	const users = node.content.filter(({ tag }) => tag === 'user')
	if (users.length <= MAX_GROUP_CALL_USERS) return { ...node, attrs }

	// Who is in the call comes first: the others are only invited or have left.
	const isConnected = (user: BinaryNode) => user.attrs.state === 'connected'
	const kept = new Set(
		[...users.filter(isConnected), ...users.filter(user => !isConnected(user))].slice(0, MAX_GROUP_CALL_USERS)
	)
	return { ...node, attrs, content: node.content.filter(child => child.tag !== 'user' || kept.has(child)) }
}

/**
 * Rewrites the parts of a call stanza that make the engine refuse it whole: a long roster, and a relay
 * endpoint without `auth_token_id`, which the server omits when it grants no auth tokens.
 */
const fitCallNode = (node: BinaryNode): BinaryNode => {
	if (node.tag === 'te2' && node.attrs.auth_token_id === undefined) {
		return { ...node, attrs: { ...node.attrs, auth_token_id: '0' } }
	}

	const fitted = node.tag === 'group_info' ? fitRoster(node) : node
	return Array.isArray(fitted.content) ? { ...fitted, content: fitted.content.map(fitCallNode) } : fitted
}

const encodeCallNode = (node: BinaryNode) => encodeBinaryNode(fitCallNode(node))

/** Stands in for the call key of a device that could not be keyed. It never leaves: see `sendNode`. */
const UNKEYED = Buffer.from('baileys-voip: no key for this device')

const isUnkeyedRekey = ({ content }: BinaryNode) =>
	Array.isArray(content) &&
	content.some(
		({ tag, content }) =>
			tag === 'enc_rekey' &&
			Array.isArray(content) &&
			content.some(({ tag, content }) => tag === 'enc' && content instanceof Uint8Array && UNKEYED.equals(content))
	)

/** Times a device may ask again for one key. */
const MAX_REKEY_RETRIES = 3

const childOf = (node: BinaryNode | undefined, tag: string) =>
	Array.isArray(node?.content) ? node.content.find(child => child.tag === tag) : undefined

export function createVoipHost(sock: WASocket, dialRelay: RelayDialer): VoipHost {
	const { authState, signalRepository, ws } = sock
	const { lidMapping } = signalRepository

	const userDevices = async (users: string[]): Promise<string[]> => {
		if (!users.length) return []
		const devices = await sock.getUSyncDevices(
			users.map(user => jidNormalizedUser(user)),
			true,
			false
		)
		return [
			...new Set(
				devices
					.map(({ jid }) => jid)
					.filter(jid => !isHostedPnUser(jid) && !isHostedLidUser(jid) && jidDecode(jid)?.device !== 99)
			)
		]
	}

	/** One device whose prekeys cannot be had fails the whole request, so then each is asked for alone. */
	const assertSessions = async (jids: string[], force = false) => {
		try {
			await sock.assertSessions(jids, force)
		} catch {
			await Promise.allSettled(jids.map(async jid => sock.assertSessions([jid], force)))
		}
	}

	/**
	 * Encrypts the call key for every device at once: the engine sends no audio or video while a key
	 * rotation is out, so the time this takes is a gap that everyone in the call hears.
	 */
	const encryptCallKey = async (jids: string[], data: Uint8Array) => {
		const encrypt = (jid: string) => signalRepository.encryptMessage({ jid, data })
		const results = await Promise.allSettled(jids.map(encrypt))
		const stale = jids.filter((_, index) => results[index]!.status === 'rejected')
		if (!stale.length) return results

		// A stale session would end a group call for everyone, so build new ones and try once more.
		const rebuilt = assertSessions(stale, true)
		const retried = await Promise.allSettled(stale.map(jid => rebuilt.then(() => encrypt(jid))))
		return results.map((result, index) => (result.status === 'rejected' ? retried.shift()! : results[index]!))
	}

	const encryptForDevices = async (
		devices: string[],
		plaintext: Uint8Array,
		policy: DeviceKeyPolicy = 'skipUnverifiablePrekeys'
	): Promise<HostCallKeys> => {
		const requireAll = policy === 'requireAll'
		if (requireAll) lastEpoch = { devices, plaintext: Uint8Array.from(plaintext) }
		assertMeId(authState.creds)
		const ringDevices = [...new Set(devices)]
		if (!ringDevices.length) throw new Error('No devices to key')

		await assertSessions(ringDevices)
		const account = authState.creds.account
		const deviceKeys: HostDeviceKey[] = []
		const unkeyed: string[] = []
		let requiresIdentity = false
		// The Rust caller already wraps and pads the call key before handing us the plaintext.
		const encrypted = await encryptCallKey(ringDevices, plaintext)
		for (const [index, jid] of ringDevices.entries()) {
			const result = encrypted[index]!
			try {
				if (result.status === 'rejected') throw result.reason
				const { type, ciphertext } = result.value
				if (type === 'pkmsg') {
					requiresIdentity = true
					// A pkmsg is only accepted together with our device identity.
					if (!account) throw new Error('Missing call device identity')
				}

				deviceKeys.push({ jid, type, ciphertext })
			} catch (err) {
				unkeyed.push(jid)
				sock.onUnexpectedError(err instanceof Error ? err : new Error(String(err)), 'encrypting a call key')
			}
		}

		if (!deviceKeys.length) {
			throw new Error(requiresIdentity && !account ? 'Missing call device identity' : 'No devices could be keyed')
		}

		// The engine ends the call for everyone unless a key rotation covers every connected device. One
		// that cannot be keyed only has to miss our media, so it gets a stand-in that `sendNode` drops.
		if (requireAll && unkeyed.length) {
			for (const jid of unkeyed) deviceKeys.push({ jid, type: 'msg', ciphertext: UNKEYED })
			deviceKeys.sort((a, b) => ringDevices.indexOf(a.jid) - ringDevices.indexOf(b.jid))
		}

		return {
			deviceKeys,
			ringDevices,
			...(requiresIdentity && account ? { deviceIdentity: encodeSignedDeviceIdentity(account, true) } : {})
		}
	}

	/** The last key rotation sent to each device, for one that cannot decrypt it and asks again. */
	const rekeys = new Map<string, { node: BinaryNode; plaintext: Uint8Array; retries: number }>()
	let lastEpoch: { devices: string[]; plaintext: Uint8Array } | undefined

	const rememberRekey = (node: BinaryNode) => {
		const { to } = node.attrs
		if (!childOf(node, 'enc_rekey') || !to || !lastEpoch?.devices.includes(to)) return
		rekeys.set(to, { node, plaintext: lastEpoch.plaintext, retries: 0 })
		if (rekeys.size > MAX_GROUP_CALL_USERS * 4) rekeys.delete(rekeys.keys().next().value!)
	}

	const resendRekey = async ({ attrs, content }: BinaryNode) => {
		const device = attrs.participant ?? attrs.from
		const sent = device ? rekeys.get(device) : undefined
		const asked = Array.isArray(content) ? content.find(({ tag }) => tag === 'enc_rekey') : undefined
		const rekey = childOf(sent?.node, 'enc_rekey')
		if (!device || !sent || !rekey || !asked || asked.attrs['call-id'] !== rekey.attrs['call-id']) return
		if (++sent.retries > MAX_REKEY_RETRIES) return

		await assertSessions([device], true)
		const { type, ciphertext } = await signalRepository.encryptMessage({ jid: device, data: sent.plaintext })
		const { account } = authState.creds
		if (type === 'pkmsg' && !account) return
		await sock.sendNode({
			...sent.node,
			attrs: { ...sent.node.attrs, id: sock.generateMessageTag() },
			content: [
				{
					...rekey,
					content: [
						{ tag: 'encopt', attrs: { keygen: '2' } },
						{ tag: 'enc', attrs: { v: '2', type, count: asked.attrs.count ?? '1' }, content: ciphertext },
						...(type === 'pkmsg' && account
							? [{ tag: 'device-identity', attrs: {}, content: encodeSignedDeviceIdentity(account, true) }]
							: [])
					]
				}
			]
		})
	}

	ws.on('CB:receipt,type:enc_rekey_retry', (node: BinaryNode) => {
		resendRekey(node).catch(err =>
			sock.onUnexpectedError(err instanceof Error ? err : new Error(String(err)), 'resending a call key')
		)
	})

	return {
		ownLid: () => authState.creds.me?.lid,
		ownPn: () => authState.creds.me?.id,
		isConnected: () => sock.getStatus() === 'open' && ws.isOpen,
		generateRequestId: () => sock.generateMessageTag(),

		async namespaceAlias(jid) {
			if (isHostedLidUser(jid)) {
				const lid = jidDecode(jid)
				const pn = lid && (await lidMapping.getPNForLID(jidEncode(lid.user, 'lid')))
				const user = jidDecode(pn || undefined)?.user
				return user ? transferDevice(jid, jidEncode(user, 'hosted')) : undefined
			}

			if (isLidUser(jid)) {
				return (await lidMapping.getPNForLID(jid)) ?? undefined
			}

			const pn = isHostedPnUser(jid) ? jid : jidNormalizedUser(jid)
			const lid = await lidMapping.getLIDForPN(pn)
			return lid ? transferDevice(jid, lid) : undefined
		},

		async learnIdentity(lid, pn, _offline, hasUsername) {
			// Baileys exposes no username calling privacy props. Treat the PN as private on these offers.
			if (hasUsername) return

			const lidAddress = jidDecode(lid)
			const pnAddress = jidDecode(pn)
			if (
				!lidAddress?.user ||
				!pnAddress?.user ||
				(!isLidUser(lid) && !isHostedLidUser(lid)) ||
				(!isPnUser(jidNormalizedUser(pn)) && !isHostedPnUser(pn))
			) {
				return
			}

			const lidUser = jidEncode(lidAddress.user, 'lid')
			const pnUser = jidEncode(pnAddress.user, 's.whatsapp.net')
			await lidMapping.storeLIDPNMappings([{ lid: lidUser, pn: pnUser }])
			await signalRepository.migrateSession(transferDevice(pn, isHostedPnUser(pn) ? pn : pnUser), lidUser)
		},

		async resolvePeer(jid) {
			const user = jidNormalizedUser(jid)
			if (isLidUser(user)) return user
			if (!isPnUser(user)) throw new Error('Expected a PN or LID call peer')

			let lid = await lidMapping.getLIDForPN(user)
			if (!lid) {
				await sock.getUSyncDevices([user], false, false)
				lid = await lidMapping.getLIDForPN(user)
			}

			if (!lid) throw new Error('No known LID for the call peer')
			return jidNormalizedUser(lid)
		},

		async prepareKeys(peer, plaintext) {
			const ringDevices = await userDevices([peer])
			if (!ringDevices.length) throw new Error('No callable devices for the peer')
			return encryptForDevices(ringDevices, plaintext)
		},

		userDevices,

		async groupParticipants(group) {
			const { participants } = await sock.groupMetadata(group)
			const members = [...new Set(participants.map(({ id }) => jidNormalizedUser(id)))]
			const { lid, id } = authState.creds.me ?? {}
			const own = [lid, id].map(jid => jid && jidNormalizedUser(jid))
			const others = members.filter(jid => !own.includes(jid))

			// The engine refuses the whole call when one member has no device, or when there are too many.
			const users = new Set((await userDevices(others)).map(jid => jidDecode(jid)?.user))
			const reachable = others.filter(jid => users.has(jidDecode(jid)?.user))
			return [
				...members.filter(jid => own.includes(jid)),
				...(reachable.length ? reachable : others).slice(0, MAX_GROUP_CALL_USERS - 1)
			]
		},

		encryptForDevices,

		decrypt: (jid, type, ciphertext) => signalRepository.decryptMessage({ jid, type, ciphertext }),

		readToken: jid => readTcToken(sock, jid),
		issueToken: jid => issueTcTokenIfNeeded(sock, jid),

		async sendNode(bytes) {
			const node = await decodeBinaryNode(Buffer.from(bytes))
			if (isUnkeyedRekey(node)) return
			rememberRekey(node)
			await sock.sendNode(node)
		},

		watchAck(id) {
			const event = DEF_TAG_PREFIX + id
			if (ws.listenerCount(event)) throw new Error('Duplicate call request ID')

			let fail: (error: Error) => void
			const promise = new Promise<Uint8Array>((resolve, reject) => {
				const cleanup = () => {
					ws.off(event, onResponse)
					sock.ev.off('connection.update', onConnectionUpdate)
				}
				const onResponse = (node: BinaryNode) => {
					if (node.tag !== 'ack' && node.tag !== 'receipt' && node.tag !== 'iq') return

					try {
						const encoded = encodeCallNode(node)
						cleanup()
						resolve(encoded)
					} catch (err) {
						cleanup()
						reject(err)
					}
				}
				const onConnectionUpdate = ({ connection, lastDisconnect }: Partial<ConnectionState>) => {
					if (connection === 'close') fail(lastDisconnect?.error ?? new Error('Socket disconnected'))
				}
				fail = error => {
					cleanup()
					reject(error)
				}
				ws.on(event, onResponse)
				sock.ev.on('connection.update', onConnectionUpdate)
			})
			// The WASM caller may drop the waiter on cancellation before attaching a handler.
			void promise.catch(() => {})

			return { promise, cancel: () => fail(new Error('Call ack cancelled')) }
		},

		dialRelay
	}
}

/** Who sends the `<ack>` for a call stanza: Baileys' generic one, or the engine's typed one. */
export type CallStanzaAck = 'baileys' | 'handled'

/** Mirrors Baileys' `CallStanzaHandler` (7.2+) structurally, so older typings still compile. */
type CallStanzaHook = (node: BinaryNode) => Promise<{ ack: CallStanzaAck }>
type HookableSocket = WASocket & { setCallStanzaHandler?: (handler: CallStanzaHook | undefined) => void }

/**
 * The handler each socket last had installed by `tapCallStanzas`. Baileys has one handler slot and no
 * getter, so this is how a stale disposer knows not to clear a newer tap's handler.
 */
const installedHandlers = new WeakMap<WASocket, CallStanzaHook>()

/**
 * Forwards every `<call>` stanza to `onNode` as encoded bytes, in arrival order.
 *
 * On Baileys with `setCallStanzaHandler`, `onNode` decides the ack: resolve with `'handled'` when
 * the engine sends its own typed ack (through `VoipHost.sendNode`), anything else to let Baileys send
 * its generic one. A throw or rejection is reported and falls back to Baileys' ack. On older Baileys
 * the stanza is tapped from `CB:call`, Baileys always acks, and the decision is ignored.
 *
 * Returns a function that stops forwarding.
 */
export function tapCallStanzas(
	sock: WASocket,
	onNode: (encoded: Uint8Array) => CallStanzaAck | void | Promise<CallStanzaAck | void>
): () => void {
	const report = (err: unknown) =>
		sock.onUnexpectedError(err instanceof Error ? err : new Error(String(err)), 'forwarding a call stanza')

	const hookable = sock as HookableSocket
	if (hookable.setCallStanzaHandler) {
		const handler: CallStanzaHook = async node => {
			try {
				return { ack: (await onNode(encodeCallNode(node))) === 'handled' ? 'handled' : 'baileys' }
			} catch (err) {
				report(err)
				return { ack: 'baileys' }
			}
		}
		hookable.setCallStanzaHandler(handler)
		installedHandlers.set(sock, handler)
		return () => {
			if (installedHandlers.get(sock) !== handler) return
			installedHandlers.delete(sock)
			hookable.setCallStanzaHandler?.(undefined)
		}
	}

	const listener = (node: BinaryNode) => {
		try {
			const result = onNode(encodeCallNode(node))
			if (result instanceof Promise) result.catch(report)
		} catch (err) {
			report(err)
		}
	}
	sock.ws.on('CB:call', listener)
	return () => sock.ws.off('CB:call', listener)
}
