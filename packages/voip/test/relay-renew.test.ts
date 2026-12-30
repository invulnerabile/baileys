import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import type { RelayDialer, RelayEvents } from '../src/host.ts'
import { allocatedParticipants, renewOnJoin } from '../src/relay/renew.ts'

const endpoint = { ip: '127.0.0.1', port: 3478, iceUfrag: 'u', icePwd: 'p' }
const RTP = Uint8Array.of(0x80, 0x78, 0, 1)

function stun(type: number, attributes: [number, number[]][] = []) {
	const body = attributes.flatMap(([kind, value]) => [
		kind >> 8,
		kind & 255,
		value.length >> 8,
		value.length & 255,
		...value,
		...Array<number>((4 - (value.length % 4)) % 4).fill(0)
	])
	return Uint8Array.from([type >> 8, type & 255, body.length >> 8, body.length & 255, ...Array(16).fill(7), ...body])
}

/** An Allocate with an attribute before the participants, as the engine builds it. */
const allocate = (...pids: number[]) =>
	stun(0x0003, [
		[0x4000, [1, 2, 3]],
		...(pids.length
			? [[0x4021, pids.flatMap(pid => (pid < 128 ? [0x12, 2, 8, pid] : [0x12, 3, 8, (pid & 127) | 128, pid >> 7]))]]
			: ([] as any))
	])

function relay(fails: (channel: number) => boolean = () => false) {
	const log: string[] = []
	const links: RelayEvents[] = []
	const dial: RelayDialer = async (_endpoint, events) => {
		const id = links.push(events)
		await sleep(5)
		if (fails(id)) {
			events.onClose('no answer')
			throw new Error('no answer')
		}

		log.push(`open ${id}`)
		return {
			send: packet =>
				log.push(`${id} ${packet[0] === 0x80 ? 'media' : `allocate ${[...allocatedParticipants(packet)].join(' ')}`}`),
			close() {
				log.push(`close ${id}`)
				events.onClose()
			},
			bufferedAmount: () => id
		}
	}
	return { dial, log, links }
}

const events = () => {
	const seen: string[] = []
	return {
		seen,
		onPacket: (packet: Uint8Array) => seen.push(`packet ${packet[1]}`),
		onClose: (r?: string) => seen.push(`close ${r}`)
	}
}

test('opens a new channel when someone joins, and closes the old one before binding it', async () => {
	const { dial, log, links } = relay()
	const engine = events()
	let renewed = 0
	const channel = await renewOnJoin(dial, () => renewed++)(endpoint, engine)
	channel.send(allocate(1))
	channel.send(allocate(1))
	channel.send(allocate(1, 200))
	channel.send(RTP)
	await sleep(20)
	channel.send(RTP)
	assert.deepEqual(log, [
		'open 1',
		'1 allocate 8,1',
		'1 allocate 8,1',
		'1 allocate 8,1 8,200,1',
		'1 media',
		'open 2',
		'close 1',
		'2 allocate 8,1 8,200,1',
		'2 media'
	])
	assert.equal(channel.bufferedAmount!(), 2)

	assert.equal(renewed, 0)
	links[1]!.onPacket(stun(0x0103))
	links[1]!.onPacket(stun(0x0103))
	links[0]!.onPacket(stun(0x0103))
	assert.equal(renewed, 1)
	assert.deepEqual(engine.seen, ['packet 3', 'packet 3'])
	links[1]!.onClose('lost')
	assert.deepEqual(engine.seen.slice(2), ['close lost'])
})

test('keeps the channel when someone leaves, and renews it when they come back', async () => {
	const { dial, log } = relay()
	const channel = await renewOnJoin(dial)(endpoint, events())
	for (const pids of [[1, 2], [2], [2]]) channel.send(allocate(...pids))
	await sleep(20)
	assert.equal(log.filter(line => line.startsWith('open')).length, 1)
	channel.send(allocate(1, 2))
	await sleep(20)
	assert.equal(log.at(-1), '2 allocate 8,1 8,2')
})

test('someone who joins during a renewal is in the Allocate that binds the new channel', async () => {
	const { dial, log } = relay()
	const channel = await renewOnJoin(dial)(endpoint, events())
	for (const pids of [[1], [1, 2], [1, 2, 3]]) channel.send(allocate(...pids))
	await sleep(20)
	channel.send(allocate(1, 2, 3))
	await sleep(20)
	assert.deepEqual(log.slice(4), ['open 2', 'close 1', '2 allocate 8,1 8,2 8,3', '2 allocate 8,1 8,2 8,3'])
})

test('a 1:1 call never renews', async () => {
	const { dial, log } = relay()
	const channel = await renewOnJoin(dial)(endpoint, events())
	channel.send(allocate())
	channel.send(allocate())
	await sleep(20)
	assert.deepEqual(log, ['open 1', '1 allocate ', '1 allocate '])
})

test('the old channel stays when the new one does not open, and dialing stops after three failures', async () => {
	const { dial, log, links } = relay(id => id > 1)
	const engine = events()
	const channel = await renewOnJoin(dial)(endpoint, engine)
	channel.send(allocate(1))
	for (let i = 0; i < 6; i++) {
		channel.send(allocate(1, 2))
		await sleep(10)
	}

	channel.send(RTP)
	assert.equal(links.length, 4)
	assert.equal(log.at(-1), '1 media')
	assert.ok(!log.includes('close 1'))
	assert.deepEqual(engine.seen, [])
})

test('a channel that opens after the call ended is closed', async () => {
	const { dial, log } = relay()
	const engine = events()
	const channel = await renewOnJoin(dial)(endpoint, engine)
	channel.send(allocate(1))
	channel.send(allocate(1, 2))
	channel.close()
	await sleep(20)
	assert.deepEqual(log.slice(-2), ['open 2', 'close 2'])
	assert.deepEqual(engine.seen, ['close undefined'])
})

test('a first dial that fails is reported as before', async () => {
	const { dial } = relay(() => true)
	const engine = events()
	await assert.rejects(renewOnJoin(dial)(endpoint, engine), /no answer/)
	assert.deepEqual(engine.seen, ['close no answer'])
})
