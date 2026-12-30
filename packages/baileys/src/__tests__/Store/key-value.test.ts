import { proto } from 'protococktail'
import { useStoreAuthState } from '../../Store/auth-state'
import {
	type KeyValueStore,
	memoryKeyValueStore,
	mongoStore,
	mysqlStore,
	postgresStore,
	redisStore
} from '../../Store/key-value'

const collect = async (keys: AsyncIterable<string>) => {
	const all: string[] = []
	for await (const key of keys) all.push(key)
	return all.sort()
}

/** Fakes that answer the exact commands the stores send. They do not stand in for a real database. */
const fakes = {
	memory: () => memoryKeyValueStore(),
	redis: () => {
		const data = new Map<string, string>()
		return redisStore({
			mGet: async keys => keys.map(key => data.get(key) ?? null),
			multi: () => {
				const steps: (() => void)[] = []
				return {
					set: (key, value) => steps.push(() => data.set(key, value)),
					del: key => steps.push(() => data.delete(key)),
					exec: async () => steps.map(step => (step(), 'OK'))
				}
			},
			async *scanIterator({ MATCH }) {
				const keys = [...data.keys()].filter(key => key.startsWith(MATCH.slice(0, -1).replace(/\\/g, '')))
				// a scan may give a key twice
				yield keys
				yield keys.slice(0, 1)
			}
		})
	},
	ioredis: () => {
		const data = new Map<string, string>()
		return redisStore({
			mget: async keys => keys.map(key => data.get(key) ?? null),
			multi: () => {
				const steps: (() => void)[] = []
				return {
					set: (key, value) => steps.push(() => data.set(key, value)),
					del: key => steps.push(() => data.delete(key)),
					exec: async () => steps.map(step => (step(), [null, 'OK']))
				}
			},
			async *scanStream({ match }) {
				yield [...data.keys()].filter(key => key.startsWith(match.slice(0, -1).replace(/\\/g, '')))
			}
		})
	},
	postgres: () => {
		const data = new Map<string, string>()
		return postgresStore({
			query: async (text, values = []) => {
				if (text.startsWith('CREATE')) return { rows: [] }
				if (text.includes('starts_with')) {
					return { rows: [...data.keys()].filter(k => k.startsWith(values[0] as string)).map(k => ({ k })) }
				}

				if (text.startsWith('SELECT')) {
					return { rows: (values[0] as string[]).filter(k => data.has(k)).map(k => ({ k, v: data.get(k) })) }
				}

				const [keys, texts, gone] = values as string[][]
				gone!.forEach(k => data.delete(k))
				keys!.forEach((k, i) => data.set(k, texts![i]!))
				return { rows: [] }
			}
		})
	},
	mysql: () => {
		const data = new Map<string, string>()
		const query = async (sql: string, values: unknown[] = []) => {
			if (sql.startsWith('SELECT k, v')) {
				return [(values[0] as string[]).filter(k => data.has(k)).map(k => ({ k, v: data.get(k) }))]
			}

			if (sql.startsWith('SELECT k FROM')) {
				return [[...data.keys()].filter(k => k.startsWith(values[0] as string)).map(k => ({ k }))]
			}

			if (sql.startsWith('INSERT')) (values[0] as [string, string][]).forEach(([k, v]) => data.set(k, v))
			if (sql.startsWith('DELETE')) (values[0] as string[]).forEach(k => data.delete(k))
			return [[]]
		}

		const nothing = async () => {}

		return mysqlStore({
			query,
			getConnection: async () => ({
				query,
				beginTransaction: nothing,
				commit: nothing,
				rollback: nothing,
				release: () => {}
			})
		})
	},
	mongo: () => {
		const data = new Map<string, string>()
		type Operation = {
			updateOne?: { filter: { _id: string }; update: { $set: { v: string } } }
			deleteOne?: { filter: { _id: string } }
		}
		return mongoStore({
			async *find(filter) {
				const { _id } = filter as { _id: { $in?: string[]; $regex?: string } }
				for (const [key, v] of data) {
					if (_id.$in ? _id.$in.includes(key) : new RegExp(_id.$regex!).test(key)) yield { _id: key, v }
				}
			},
			bulkWrite: async operations => {
				for (const { updateOne, deleteOne } of operations as Operation[]) {
					if (updateOne) data.set(updateOne.filter._id, updateOne.update.$set.v)
					if (deleteOne) data.delete(deleteOne.filter._id)
				}
			}
		})
	}
} satisfies Record<string, () => KeyValueStore>

describe.each(Object.entries(fakes))('%s', (_, make) => {
	it('reads in order, overwrites and deletes', async () => {
		const store = make()
		await store.set([
			['a:1', 'one'],
			['a:2', 'two'],
			['b*:1', 'other']
		])
		await store.set([
			['a:1', null],
			['a:2', 'x'],
			['a:2', 'new']
		])
		expect((await store.get(['b*:1', 'a:1', 'a:2'])).map(value => value ?? null)).toEqual(['other', null, 'new'])
		expect(await collect(store.keys('a:'))).toEqual(['a:2'])
		expect(await collect(store.keys('b*:'))).toEqual(['b*:1'])
		await store.set([])
	})

	it('keeps a login, with its bytes, and one login apart from another', async () => {
		const store = make()
		const bot = await useStoreAuthState(store, { session: 'bot' })
		const shop = await useStoreAuthState(store, { session: 'shop' })
		bot.state.creds.me = { id: '1@s.whatsapp.net' }
		await bot.saveCreds()
		await shop.saveCreds()
		const session = new Uint8Array([1, 2, 255])
		await bot.state.keys.set({
			session: { '1.0': session, '2.0': session },
			'app-state-sync-key': { 'a+/=': proto.Message.AppStateSyncKeyData.fromObject({ keyData: Buffer.from([7]) }) }
		})
		await bot.state.keys.set({ session: { '2.0': null } })

		const again = await useStoreAuthState(store, { session: 'bot' })
		expect(again.state.creds.me?.id).toBe('1@s.whatsapp.net')
		expect(Buffer.from(again.state.creds.noiseKey.private).equals(bot.state.creds.noiseKey.private)).toBe(true)
		const keys = await again.state.keys.get('session', ['1.0', '2.0'])
		expect(Object.keys(keys)).toEqual(['1.0'])
		expect([...keys['1.0']!]).toEqual([1, 2, 255])
		const synced = await again.state.keys.get('app-state-sync-key', ['a+/='])
		expect([...synced['a+/=']!.keyData!]).toEqual([7])
		expect(await collect(again.state.keys.listIds!('session'))).toEqual(['1.0'])

		await again.remove()
		expect(await collect(store.keys('baileys:bot:'))).toEqual([])
		expect(await collect(store.keys('baileys:shop:'))).toEqual(['baileys:shop:creds'])
	})
})

it('lists more keys than one read takes', async () => {
	const { state } = await useStoreAuthState(memoryKeyValueStore())
	const ids = Array.from({ length: 1201 }, (_, i) => String(i))
	await state.keys.set({ session: Object.fromEntries(ids.map(id => [id, new Uint8Array([1])])) })
	let count = 0
	for await (const [, value] of state.keys.list!('session')) count += value.length
	expect(count).toBe(1201)
	await state.keys.clear!()
	expect(await collect(state.keys.listIds!('session'))).toEqual([])
})

it.each(['', 'a:b', 'a/b', 'x'.repeat(65)])('refuses the session name %j', async session => {
	await expect(useStoreAuthState(memoryKeyValueStore(), { session })).rejects.toThrow('session name')
})

it('refuses a table name that could carry SQL', () => {
	expect(() => postgresStore({} as never, 'x; DROP TABLE y')).toThrow('Invalid table name')
	expect(() => mysqlStore({} as never, 'a`b')).toThrow('Invalid table name')
})

it('reports a command that failed inside a Redis transaction', async () => {
	const multi = (replies: unknown) => () => ({ set: () => {}, del: () => {}, exec: async () => replies })
	await expect(redisStore({ multi: multi([[new Error('OOM'), null]]) }).set([['a', 'b']])).rejects.toThrow('OOM')
	await expect(redisStore({ multi: multi(null) }).set([['a', 'b']])).rejects.toThrow('transaction')
})
