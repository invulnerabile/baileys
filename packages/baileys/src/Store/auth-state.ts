import { Boom } from '@hapi/boom'
import { proto } from 'protococktail'
import type { AuthenticationCreds, AuthenticationState, SignalDataTypeMap } from '../Types'
import { initAuthCreds } from '../Utils/auth-utils'
import { BufferJSON } from '../Utils/generics'
import type { KeyValueStore } from './key-value'

/** Options of `useStoreAuthState`. */
export type StoreAuthStateOptions = {
	/** The name of the login, so one store can hold several numbers. Defaults to `'default'`. */
	session?: string
	/** What every key starts with. Defaults to `'baileys'`. */
	prefix?: string
}

/** What `useStoreAuthState` returns. */
export type StoreAuthState = {
	/** Pass it to `makeWASocket` as `auth`. */
	state: AuthenticationState
	/** Saves the credentials. Call it on `creds.update`. */
	saveCreds: () => Promise<void>
	/** Deletes the login and all its keys. The number has to be linked again. */
	remove: () => Promise<void>
}

/** Keys are read and written in groups, as databases limit the values of one query */
const BATCH = 500

/**
 * Keeps the login of a number in any {@link KeyValueStore}: Redis, PostgreSQL, MySQL, MongoDB or your own.
 *
 * Whoever can read the store can use the account, so protect it like a password. Never open the same login twice.
 *
 * @param store - where to keep it
 * @param options - the name of the login
 * @returns the state for the socket, and how to save it
 *
 * @example
 * ```ts
 * const { state, saveCreds } = await useStoreAuthState(postgresStore(pool), { session: 'bot' })
 * const sock = makeWASocket({ auth: state })
 * sock.ev.on('creds.update', saveCreds)
 * ```
 */
export const useStoreAuthState = async (
	store: KeyValueStore,
	{ session = 'default', prefix = 'baileys' }: StoreAuthStateOptions = {}
): Promise<StoreAuthState> => {
	// a ':' in the name could reach the keys of another login
	if (!/^[\w.@+-]{1,64}$/.test(session)) {
		throw new Boom('The session name can have 1 to 64 letters, digits and . _ @ + -', { statusCode: 400 })
	}

	const base = `${prefix}:${session}:`
	const credsKey = `${base}creds`
	const encode = (value: unknown) => JSON.stringify(value, BufferJSON.replacer)
	const decode = (type: keyof SignalDataTypeMap, text: string) => {
		const value = JSON.parse(text, BufferJSON.reviver)
		return type === 'app-state-sync-key' ? proto.Message.AppStateSyncKeyData.fromObject(value) : value
	}

	const read = async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
		const found: { [id: string]: SignalDataTypeMap[T] } = {}
		for (let start = 0; start < ids.length; start += BATCH) {
			const batch = ids.slice(start, start + BATCH)
			const values = await store.get(batch.map(id => `${base}key:${type}:${id}`))
			batch.forEach((id, index) => {
				const text = values[index]
				if (text !== null && text !== undefined) found[id] = decode(type, text)
			})
		}

		return found
	}

	const removeAll = async (start: string) => {
		const keys: string[] = []
		for await (const key of store.keys(start)) keys.push(key)
		for (let from = 0; from < keys.length; from += BATCH) {
			await store.set(keys.slice(from, from + BATCH).map(key => [key, null]))
		}
	}

	async function* listIds(type: keyof SignalDataTypeMap): AsyncGenerator<string> {
		const start = `${base}key:${type}:`
		for await (const key of store.keys(start)) yield key.slice(start.length)
	}

	const [saved] = await store.get([credsKey])
	const creds: AuthenticationCreds = saved ? JSON.parse(saved, BufferJSON.reviver) : initAuthCreds()
	return {
		state: {
			creds,
			keys: {
				get: read,
				set: async data => {
					const entries: [string, string | null][] = []
					for (const [type, records] of Object.entries(data)) {
						for (const [id, value] of Object.entries(records ?? {})) {
							entries.push([`${base}key:${type}:${id}`, value ? encode(value) : null])
						}
					}

					await store.set(entries)
				},
				clear: () => removeAll(`${base}key:`),
				listIds,
				async *list(type) {
					const batch: string[] = []
					const load = async () => Object.entries(await read(type, batch.splice(0)))
					for await (const id of listIds(type)) {
						if (batch.push(id) >= BATCH) yield* await load()
					}

					if (batch.length) yield* await load()
				}
			}
		},
		saveCreds: () => store.set([[credsKey, encode(creds)]]),
		remove: async () => {
			await removeAll(base)
		}
	}
}
