import { ProtocolAddress } from 'baileys-core'
import type { SignalAddress } from './address.js'
import type { RecordRef, SignalWrites } from './store.js'

type Lockable = {
	transaction?<T>(records: readonly RecordRef[], work: () => Promise<T>): Promise<T>
}

const queues = new Map<string, Promise<void>>()

/** Runs `work` after every earlier job on `key` in this process settles. */
const serialize = async <T>(key: string, work: () => Promise<T>): Promise<T> => {
	const previous = queues.get(key) ?? Promise.resolve()
	let release!: () => void
	const gate = new Promise<void>(resolve => (release = resolve))
	const tail = previous.then(() => gate)
	queues.set(key, tail)
	await previous
	try {
		return await work()
	} finally {
		release()
		if (queues.get(key) === tail) queues.delete(key)
	}
}

const keyOf = ({ type, id }: RecordRef) => `${type}\u0000${id}`

const serializeAll = <T>(keys: readonly string[], work: () => Promise<T>): Promise<T> => {
	const acquire = (index: number): Promise<T> =>
		index === keys.length ? work() : serialize(keys[index]!, () => acquire(index + 1))
	return acquire(0)
}

/**
 * The store's own transaction when it has one, otherwise an in-process queue
 * on every record the operation touches.
 */
export const withLock = <T>(store: Lockable, records: readonly RecordRef[], work: () => Promise<T>): Promise<T> => {
	if (store.transaction) return store.transaction(records, work)
	const keys = [...new Set(records.map(keyOf))].sort()
	return keys.length ? serializeAll(keys, work) : work()
}

/** The core's address handle lives in WASM memory and must be freed. */
export const withCoreAddress = async <T>(
	address: SignalAddress,
	work: (handle: ProtocolAddress) => Promise<T>
): Promise<T> => {
	const handle = new ProtocolAddress(address.name, address.deviceId)
	try {
		return await work(handle)
	} finally {
		handle.free()
	}
}

export const hasWrites = (writes: SignalWrites): boolean =>
	Object.values(writes).some(group => group && Object.keys(group).length > 0)
