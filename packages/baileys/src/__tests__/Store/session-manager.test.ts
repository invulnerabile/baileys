import { Boom } from '@hapi/boom'
import { jest } from '@jest/globals'
import { EventEmitter } from 'events'
import { makeSessionManager, type SessionManagerOptions } from '../../Store/session-manager'
import type { UserFacingSocketConfig, WASocket } from '../../Types'

const tick = () => new Promise(resolve => setImmediate(resolve))

/** A socket with the parts the manager uses */
const fakeSocket = () => {
	const ev = new EventEmitter()
	let status = 'idle'
	let settle: { resolve: () => void; reject: (error: Error) => void } | undefined
	return {
		ev,
		getStatus: () => status,
		connect: jest.fn(() => {
			status = 'connecting'
			return new Promise<void>((resolve, reject) => (settle = { resolve, reject }))
		}),
		destroy: jest.fn(async () => void (status = 'destroyed')),
		logout: jest.fn(async () => {}),
		opened() {
			status = 'open'
			ev.emit('connection.update', { connection: 'open' })
			settle?.resolve()
		},
		/** `next` is what the reconnect policy decided */
		dropped(error: Error, next: 'closed' | 'reconnecting') {
			status = 'closed'
			ev.emit('connection.update', { connection: 'close', lastDisconnect: { error } })
			status = next
			if (next === 'closed') settle?.reject(error)
		}
	}
}

const setup = (options: Partial<SessionManagerOptions> = {}) => {
	const sockets: ReturnType<typeof fakeSocket>[] = []
	const configs: UserFacingSocketConfig[] = []
	const login = {
		state: {} as never,
		saveCreds: jest.fn(async () => {}),
		remove: jest.fn(async () => {}),
		close: jest.fn(async () => {})
	}
	const onStopped = jest.fn()
	const sessions = makeSessionManager({
		auth: () => ({ ...login }),
		makeSocket: config => {
			configs.push(config)
			const sock = fakeSocket()
			sockets.push(sock)
			return sock as unknown as WASocket
		},
		onSocket: () => {},
		onStopped,
		...options
	})
	return { sessions, sockets, configs, login, onStopped }
}

describe('session manager', () => {
	it('starts a number once, and lets its socket reconnect by itself', async () => {
		const { sessions, configs } = setup({ config: id => ({ markOnlineOnConnect: id === 'a' }) })
		const [first, second] = await Promise.all([sessions.start('a'), sessions.start('a')])
		expect(first).toBe(second)
		expect(await sessions.start('a')).toBe(first)
		expect(configs).toHaveLength(1)
		expect(configs[0]).toMatchObject({ autoConnect: false, markOnlineOnConnect: true })
	})

	it('connects a few at a time', async () => {
		const { sessions, sockets } = setup({ concurrency: 1 })
		expect(await sessions.startAll(['a', 'b', 'a'])).toEqual([{ id: 'a' }, { id: 'b' }])
		await tick()
		expect(sockets.map(({ connect }) => connect.mock.calls.length)).toEqual([1, 0])
		sockets[0]!.opened()
		await tick()
		expect(sockets[1]!.connect).toHaveBeenCalledTimes(1)
	})

	it('keeps a number that reconnects, and releases one that was logged out', async () => {
		const { sessions, sockets, login, onStopped } = setup()
		await sessions.startAll(['a', 'b'])
		sockets[0]!.dropped(new Error('lost'), 'reconnecting')
		const loggedOut = new Boom('logged out', { statusCode: 401 })
		sockets[1]!.dropped(loggedOut, 'closed')
		await tick()
		await tick()
		expect(sessions.list().map(({ id }) => id)).toEqual(['a'])
		expect(onStopped.mock.calls).toEqual([['b', loggedOut]])
		expect(login.close).toHaveBeenCalledTimes(1)
		expect(login.remove).not.toHaveBeenCalled()
	})

	it('goes on with the others when one cannot start', async () => {
		const { sessions } = setup({
			onSocket: (_, id) => {
				if (id === 'bad') throw new Error('no')
			}
		})
		const results = await sessions.startAll(['bad', 'good'])
		expect(results.map(({ id, error }) => [id, error?.message])).toEqual([
			['bad', 'no'],
			['good', undefined]
		])
		expect(sessions.list().map(({ id }) => id)).toEqual(['good'])
	})

	it('saves the last credentials before it closes the login', async () => {
		const { sessions, sockets, login } = setup()
		const calls: string[] = []
		login.saveCreds.mockImplementation(async () => {
			await tick()
			calls.push('save')
		})
		login.close.mockImplementation(async () => void calls.push('close'))
		await sessions.start('a')
		sockets[0]!.ev.emit('creds.update', {})
		sockets[0]!.ev.emit('creds.update', {})
		await sessions.stopAll()
		expect(calls).toEqual(['save', 'save', 'close'])
		expect(sessions.get('a')).toBeUndefined()
	})

	it('unlinks and deletes a number', async () => {
		const { sessions, sockets, login } = setup()
		const order: string[] = []
		login.remove.mockImplementation(async () => void order.push('remove'))
		login.close.mockImplementation(async () => void order.push('close'))
		await sessions.start('a')
		sockets[0]!.opened()
		await sessions.remove('a')
		expect(sockets[0]!.logout).toHaveBeenCalledTimes(1)
		expect(order).toEqual(['remove', 'close'])
		await expect(sessions.remove('a')).rejects.toThrow('not running')
	})
})
