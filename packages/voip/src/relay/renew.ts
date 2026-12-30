import type { RelayChannel, RelayDialer } from '../host.js'

const STUN_ALLOCATE = 0x0003
const STUN_ALLOCATE_SUCCESS = 0x0103
/** The participants a group Allocate is for, as protobuf: `repeated { 1: pid }` in field 2. */
const RECEIVER_SUBSCRIPTIONS = 0x4021
const PARTICIPANT_TAG = 0x12
/** Dials that may fail in a row before the first channel is kept for good. */
const MAX_FAILURES = 3

const u16 = (packet: Uint8Array, offset: number) => (packet[offset]! << 8) | packet[offset + 1]!

const isStun = (packet: Uint8Array, type: number) => packet.length >= 20 && u16(packet, 0) === type

/** The participants an Allocate names, each as its encoded id. Empty for a 1:1 call. */
export function allocatedParticipants(packet: Uint8Array): Set<string> {
	const participants = new Set<string>()
	for (let offset = 20; offset + 4 <= packet.length; ) {
		const length = u16(packet, offset + 2)
		const value = packet.subarray(offset + 4, offset + 4 + length)
		if (u16(packet, offset) === RECEIVER_SUBSCRIPTIONS) {
			for (let at = 0; value[at] === PARTICIPANT_TAG; at += 2 + value[at + 1]!) {
				participants.add(value.subarray(at + 2, at + 2 + value[at + 1]!).join())
			}
		}

		offset += 4 + ((length + 3) & ~3)
	}

	return participants
}

/**
 * Opens a new relay channel when a participant joins a group call.
 *
 * The engine names the participants in its Allocate and sends a new one when they change, on the
 * channel it already has. The relay answers that one with success, but someone who joined after the
 * channel was bound gets none of our media, even once the others have left. A channel bound with
 * everyone in its first Allocate reaches them all.
 *
 * The old channel carries the call until the new one is open, then closes before the Allocate is
 * sent again, so the relay never holds two binds of ours. If the new one does not open, the old one
 * stays. `onRenew` runs once the relay accepts the new channel.
 */
export function renewOnJoin(dial: RelayDialer, onRenew?: () => void): RelayDialer {
	return async (endpoint, events) => {
		let current: RelayChannel | undefined
		let bound: Set<string> | undefined
		let allocate = new Uint8Array()
		let closed = false
		let renewing = false
		let failures = 0

		const open = async (first: boolean) => {
			let announced = first
			let channel: RelayChannel | undefined
			channel = await dial(endpoint, {
				onPacket(packet) {
					if (closed || (channel && channel !== current)) return
					events.onPacket(packet)
					if (announced || !isStun(packet, STUN_ALLOCATE_SUCCESS)) return
					announced = true
					onRenew?.()
				},
				onClose(reason) {
					if (closed || (first ? current && channel !== current : !channel || channel !== current)) return
					closed = true
					events.onClose(reason)
				}
			})
			return channel
		}

		const renew = async () => {
			renewing = true
			try {
				const next = await open(false)
				if (closed) return next.close()
				const previous = current
				current = next
				previous?.close()
				bound = allocatedParticipants(allocate)
				failures = 0
				next.send(allocate)
			} catch {
				failures++
			} finally {
				renewing = false
			}
		}

		current = await open(true)
		return {
			send(packet) {
				current!.send(packet)
				if (closed || !isStun(packet, STUN_ALLOCATE)) return
				const participants = allocatedParticipants(packet)
				allocate = packet.slice()
				bound ??= participants
				// Someone who left and comes back is new to the relay too.
				for (const known of bound) if (!participants.has(known)) bound.delete(known)
				const joined = [...participants].some(participant => !bound!.has(participant))
				if (joined && !renewing && failures < MAX_FAILURES) void renew()
			},
			close() {
				if (closed) return
				current!.close()
				closed = true
			},
			bufferedAmount: () => current!.bufferedAmount?.() ?? 0
		}
	}
}
