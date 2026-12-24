/**
 * `useSqliteAuthState` without `better-sqlite3`: falls back to the SQLite built into Node.
 */
import { jest } from '@jest/globals'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

jest.unstable_mockModule('better-sqlite3', () => {
	throw new Error('better-sqlite3 not installed')
})

const { useSqliteAuthState } = await import('../../Utils/use-sqlite-auth-state')

describe('useSqliteAuthState on node:sqlite', () => {
	let dir: string

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'baileys-node-sqlite-'))
	})

	afterEach(() => {
		rmSync(dir, { recursive: true, force: true })
	})

	it('keeps creds and keys across a reopen', async () => {
		const dbPath = join(dir, 'auth.db')
		const first = await useSqliteAuthState({ dbPath })
		first.state.creds.advSecretKey = 'sentinel'
		await first.saveCreds()
		await first.state.keys.set({
			session: { 'a.0': Buffer.from([1]), 'b.0': Buffer.from([2]) },
			'sender-key-memory': { group: { 'a:0': true } }
		})
		await first.state.keys.set({ session: { 'b.0': null } })
		first.close()

		const second = await useSqliteAuthState({ dbPath })
		expect(second.state.creds.advSecretKey).toBe('sentinel')
		const sessions = await second.state.keys.get('session', ['a.0', 'b.0'])
		expect(Buffer.from(sessions['a.0']!)).toEqual(Buffer.from([1]))
		expect(sessions['b.0']).toBeUndefined()
		expect(await second.state.keys.get('sender-key-memory', ['group'])).toEqual({ group: { 'a:0': true } })
		const ids: string[] = []
		for await (const id of second.state.keys.listIds!('session')) ids.push(id)
		expect(ids).toEqual(['a.0'])
		const rows: string[] = []
		for await (const [id] of second.state.keys.list!('session')) rows.push(id)
		expect(rows).toEqual(['a.0'])
		second.close()
	})

	it('rolls back a set that fails half way', async () => {
		const { state, close } = await useSqliteAuthState({ dbPath: join(dir, 'auth.db') })
		const circular: Record<string, unknown> = {}
		circular.self = circular

		await expect(
			state.keys.set({
				session: { 'a.0': Buffer.from([1]) },
				'sender-key-memory': { group: circular as never }
			})
		).rejects.toThrow()
		expect(await state.keys.get('session', ['a.0'])).toEqual({})
		close()
	})
})
