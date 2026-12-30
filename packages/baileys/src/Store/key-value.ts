import { Boom } from '@hapi/boom'

/** A place that keeps texts by key, such as Redis or a table of a database. Write your own to use any other. */
export type KeyValueStore = {
	/** Reads the values of the keys, in the same order. `null` or `undefined` for a key that is not there. */
	get(keys: string[]): Promise<(string | null | undefined)[]>
	/** Writes values, and deletes the keys whose value is `null`. All of it or none of it, where the store can. */
	set(entries: [key: string, value: string | null][]): Promise<void>
	/** The keys that start with `prefix`. */
	keys(prefix: string): AsyncIterable<string>
}

const splitEntries = (entries: [string, string | null][]) => {
	// the last value of a repeated key counts: one statement may not touch a row twice
	const last = new Map(entries)
	const writes = [...last].filter((entry): entry is [string, string] => entry[1] !== null)
	const deletes = [...last].filter(([, value]) => value === null).map(([key]) => key)
	return { writes, deletes }
}

/** The names go in the SQL as they are, so only plain ones are allowed */
const checkTable = (table: string) => {
	if (!/^[a-z_][\w]*(\.[a-z_][\w]*)?$/i.test(table)) {
		throw new Boom(`Invalid table name: ${table}`, { statusCode: 400 })
	}

	return table
}

/** Keeps everything in memory. For tests, or as a base for your own store. */
export const memoryKeyValueStore = (data = new Map<string, string>()): KeyValueStore => ({
	get: async keys => keys.map(key => data.get(key)),
	set: async entries => {
		for (const [key, value] of entries) {
			if (value === null) data.delete(key)
			else data.set(key, value)
		}
	},
	async *keys(prefix) {
		for (const key of [...data.keys()]) if (key.startsWith(prefix)) yield key
	}
})

type RedisMulti = {
	set(key: string, value: string): unknown
	del(key: string): unknown
	exec(): Promise<unknown>
}

/** The parts of a Redis client that are used. Both `redis` and `ioredis` fit. */
export type RedisLike = {
	/** Starts a transaction. */
	multi(): RedisMulti
	/** Reads several keys (`redis`). */
	mGet?(keys: string[]): Promise<(string | null)[]>
	/** Reads several keys (`ioredis`). */
	mget?(keys: string[]): Promise<(string | null)[]>
	/** Goes through the keys (`redis`). */
	scanIterator?(options: { MATCH: string; COUNT: number }): AsyncIterable<string | string[]>
	/** Goes through the keys (`ioredis`). */
	scanStream?(options: { match: string; count: number }): AsyncIterable<string[]>
}

/**
 * Keeps the data in Redis.
 *
 * @param client - a connected client of `redis` or `ioredis`
 *
 * @example
 * ```ts
 * const { state, saveCreds } = await useStoreAuthState(redisStore(client), { session: 'bot' })
 * ```
 */
export const redisStore = (client: RedisLike): KeyValueStore => ({
	get: async keys => {
		if (!keys.length) return []
		if (client.mGet) return client.mGet(keys)
		if (client.mget) return client.mget(keys)
		throw new Boom('The Redis client has neither mGet nor mget', { statusCode: 400 })
	},
	set: async entries => {
		if (!entries.length) return
		const multi = client.multi()
		for (const [key, value] of entries) {
			if (value === null) multi.del(key)
			else multi.set(key, value)
		}

		const replies = await multi.exec()
		// ioredis does not reject when a command fails: each reply is [error, result], and null is an aborted transaction
		if (replies === null) throw new Boom('Redis did not run the transaction', { statusCode: 500 })
		for (const reply of Array.isArray(replies) ? replies : []) {
			const error = Array.isArray(reply) ? reply[0] : reply
			if (error instanceof Error) throw error
		}
	},
	async *keys(prefix) {
		const match = prefix.replace(/[\\*?[\]]/g, '\\$&') + '*'
		const pages = client.scanIterator
			? client.scanIterator({ MATCH: match, COUNT: 500 })
			: client.scanStream?.({ match, count: 500 })
		if (!pages) throw new Boom('The Redis client has neither scanIterator nor scanStream', { statusCode: 400 })
		// a scan can return a key twice
		const seen = new Set<string>()
		for await (const page of pages) {
			for (const key of Array.isArray(page) ? page : [page]) {
				if (!seen.has(key)) {
					seen.add(key)
					yield key
				}
			}
		}
	}
})

/** The part of a `pg` pool or client that is used. */
export type PostgresLike = {
	/** Runs a query. */
	query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>
}

/**
 * Keeps the data in a PostgreSQL table, which is created if it is missing.
 *
 * @param pool - a `Pool` or a connected `Client` of `pg`
 * @param table - the name of the table
 */
export const postgresStore = (pool: PostgresLike, table = 'baileys_store'): KeyValueStore => {
	checkTable(table)
	let ready: Promise<unknown> | undefined
	const prepare = () =>
		(ready ??= pool.query(`CREATE TABLE IF NOT EXISTS ${table} (k TEXT PRIMARY KEY, v TEXT NOT NULL)`).catch(error => {
			ready = undefined
			throw error
		}))
	return {
		get: async keys => {
			await prepare()
			const { rows } = await pool.query(`SELECT k, v FROM ${table} WHERE k = ANY($1::text[])`, [keys])
			const found = new Map(rows.map(({ k, v }) => [k as string, v as string]))
			return keys.map(key => found.get(key))
		},
		set: async entries => {
			if (!entries.length) return
			await prepare()
			const { writes, deletes } = splitEntries(entries)
			// one statement, so it is atomic without holding a connection of the pool
			await pool.query(
				`WITH gone AS (DELETE FROM ${table} WHERE k = ANY($3::text[])) ` +
					`INSERT INTO ${table} (k, v) SELECT * FROM unnest($1::text[], $2::text[]) ` +
					'ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v',
				[writes.map(([key]) => key), writes.map(([, value]) => value), deletes]
			)
		},
		async *keys(prefix) {
			await prepare()
			const { rows } = await pool.query(`SELECT k FROM ${table} WHERE starts_with(k, $1)`, [prefix])
			for (const { k } of rows) yield k as string
		}
	}
}

type MysqlConnection = {
	query(sql: string, values?: unknown[]): Promise<unknown>
	beginTransaction(): Promise<void>
	commit(): Promise<void>
	rollback(): Promise<void>
	release(): void
}

/** The part of a `mysql2/promise` pool that is used. */
export type MysqlLike = {
	/** Runs a query. */
	query(sql: string, values?: unknown[]): Promise<unknown>
	/** Takes a connection, for a transaction. */
	getConnection(): Promise<MysqlConnection>
}

/**
 * Keeps the data in a MySQL or MariaDB table, which is created if it is missing.
 *
 * @param pool - a pool of `mysql2/promise`
 * @param table - the name of the table
 */
export const mysqlStore = (pool: MysqlLike, table = 'baileys_store'): KeyValueStore => {
	checkTable(table)
	let ready: Promise<unknown> | undefined
	const prepare = () =>
		(ready ??= pool
			// binary, or keys that differ only in case would be the same row
			.query(
				`CREATE TABLE IF NOT EXISTS ${table} ` +
					'(k VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PRIMARY KEY, v LONGTEXT NOT NULL)'
			)
			.catch(error => {
				ready = undefined
				throw error
			}))
	const rowsOf = (result: unknown) => (result as [{ k: string; v: string }[]])[0]
	return {
		get: async keys => {
			if (!keys.length) return []
			await prepare()
			const rows = rowsOf(await pool.query(`SELECT k, v FROM ${table} WHERE k IN (?)`, [keys]))
			const found = new Map(rows.map(({ k, v }) => [k, v]))
			return keys.map(key => found.get(key))
		},
		set: async entries => {
			if (!entries.length) return
			await prepare()
			const { writes, deletes } = splitEntries(entries)
			const connection = await pool.getConnection()
			try {
				await connection.beginTransaction()
				if (writes.length) {
					await connection.query(`INSERT INTO ${table} (k, v) VALUES ? ON DUPLICATE KEY UPDATE v = VALUES(v)`, [writes])
				}

				if (deletes.length) await connection.query(`DELETE FROM ${table} WHERE k IN (?)`, [deletes])
				await connection.commit()
			} catch (error) {
				await connection.rollback().catch(() => undefined)
				throw error
			} finally {
				connection.release()
			}
		},
		async *keys(prefix) {
			await prepare()
			const rows = rowsOf(
				await pool.query(`SELECT k FROM ${table} WHERE LEFT(k, CHAR_LENGTH(?)) = ?`, [prefix, prefix])
			)
			for (const { k } of rows) yield k
		}
	}
}

type MongoDocument = { _id: string; v: string }

/** The part of a `mongodb` collection that is used. */
export type MongoLike = {
	/** Finds documents. */
	find(filter: object): AsyncIterable<unknown>
	/** Runs several writes. */
	bulkWrite(operations: object[], options?: { ordered?: boolean }): Promise<unknown>
}

/**
 * Keeps the data in a MongoDB collection.
 *
 * @param collection - a collection of `mongodb`, used for nothing else
 */
export const mongoStore = (collection: MongoLike): KeyValueStore => ({
	get: async keys => {
		const found = new Map<string, string>()
		for await (const document of collection.find({ _id: { $in: keys } })) {
			const { _id, v } = document as MongoDocument
			found.set(_id, v)
		}

		return keys.map(key => found.get(key))
	},
	set: async entries => {
		if (!entries.length) return
		const { writes, deletes } = splitEntries(entries)
		// writes first: if it stops halfway an old record stays, and none is lost
		await collection.bulkWrite(
			[
				...writes.map(([_id, v]) => ({ updateOne: { filter: { _id }, update: { $set: { v } }, upsert: true } })),
				...deletes.map(_id => ({ deleteOne: { filter: { _id } } }))
			],
			{ ordered: true }
		)
	},
	async *keys(prefix) {
		const start = '^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
		for await (const document of collection.find({ _id: { $regex: start } })) yield (document as MongoDocument)._id
	}
})
