import { Boom } from '@hapi/boom'
import type { AuthenticationState, ConnectionState, UserFacingSocketConfig, WASocket } from '../Types'
import { DisconnectReason } from '../Types'
import type { ILogger } from '../Utils/logger'

/** How long a number may keep others from connecting */
const MAX_TURN_MS = 30_000

/** The login of one number, as `useMultiFileAuthState`, `useSqliteAuthState` and `useStoreAuthState` give it. */
export type SessionAuth = {
	/** The state for the socket. */
	state: AuthenticationState
	/** Saves the credentials. */
	saveCreds: () => Promise<void> | void
	/** Deletes the login, for `remove()`. */
	remove?: () => Promise<void>
	/** Closes what holds the login, such as a database. */
	close?: () => Promise<void> | void
}

/** Options of `makeSessionManager`. */
export type SessionManagerOptions = {
	/** Opens the login of a number by its name. */
	auth: (id: string) => Promise<SessionAuth> | SessionAuth
	/** Creates the socket. Pass `makeWASocket`. */
	makeSocket: (config: UserFacingSocketConfig) => WASocket
	/** Options for the sockets, or a function that gives them for each number. */
	config?: Partial<UserFacingSocketConfig> | ((id: string) => Partial<UserFacingSocketConfig>)
	/** Called with every new socket, before it connects. Add your listeners here. */
	onSocket: (sock: WASocket, id: string) => void
	/** Called when a number stops for good: logged out, banned, or replaced by another client. */
	onStopped?: (id: string, error: Error | undefined) => void
	/** How many numbers connect at the same time. Defaults to 2. */
	concurrency?: number
	/** Gets the errors. */
	logger?: ILogger
}

/** One number of a session manager. */
export type ManagedSession = {
	/** Its name. */
	id: string
	/** Its socket. The same one after a reconnect. */
	sock: WASocket
	/** The last known state of the connection. */
	state: Partial<ConnectionState>
}

/** What `makeSessionManager` returns. */
export type SessionManager = {
	/** Starts a number, or returns it if it runs. Resolves once its socket exists, before it is connected. */
	start: (id: string) => Promise<ManagedSession>
	/** Starts several numbers. A number that fails does not stop the others; its error is in the result. */
	startAll: (ids: string[]) => Promise<{ id: string; error?: Error }[]>
	/** Finds a number that runs. */
	get: (id: string) => ManagedSession | undefined
	/** The numbers that run. */
	list: () => ManagedSession[]
	/** Stops a number. It stays linked. */
	stop: (id: string) => Promise<void>
	/** Stops every number. */
	stopAll: () => Promise<void>
	/** Unlinks a number and deletes its login. */
	remove: (id: string) => Promise<void>
}

/**
 * Runs several numbers in one process. Each reconnects by itself, and one that fails does not touch the others.
 *
 * @param options - how to open a login, and what to do with each socket
 * @returns the manager
 *
 * @example
 * ```ts
 * const sessions = makeSessionManager({
 * 	makeSocket: makeWASocket,
 * 	auth: id => useStoreAuthState(redisStore(client), { session: id }),
 * 	onSocket: (sock, id) => sock.ev.on('messages.upsert', ({ messages }) => console.log(id, messages.length))
 * })
 * await sessions.startAll(['shop', 'support'])
 * ```
 */
export const makeSessionManager = (options: SessionManagerOptions): SessionManager => {
	const { auth, makeSocket, config, onSocket, onStopped, concurrency = 2, logger } = options
	type Running = ManagedSession & { login: SessionAuth; pendingSave: Promise<void>; stopping?: Promise<void> }
	const running = new Map<string, Running>()
	const starting = new Map<string, Promise<Running>>()

	let free = Math.max(1, Math.floor(concurrency))
	const waiting: (() => void)[] = []
	/** Connects when it is its turn: many logins at once from one address look like an attack */
	const connectInTurn = async (session: Running) => {
		if (free > 0) free--
		else await new Promise<void>(resolve => waiting.push(resolve))
		try {
			if (running.get(session.id) !== session) return
			let timer: NodeJS.Timeout | undefined
			const turnOver = new Promise<void>(resolve => {
				// a number that waits for its QR code to be scanned must not hold up the others
				timer = setTimeout(resolve, MAX_TURN_MS)
			})
			const connected = session.sock.connect()
			connected.catch(error => logger?.warn({ error, id: session.id }, 'the number did not connect'))
			await Promise.race([connected.catch(() => undefined), turnOver]).finally(() => clearTimeout(timer))
		} finally {
			const next = waiting.shift()
			if (next) next()
			else free++
		}
	}

	const release = (session: Running, error?: Error) =>
		(session.stopping ??= (async () => {
			try {
				await session.sock.destroy(error)
			} finally {
				// the last credentials reach the store before it closes
				await session.pendingSave
				await session.login.close?.()
				if (running.get(session.id) === session) running.delete(session.id)
			}
		})())

	const open = async (id: string): Promise<Running> => {
		const login = await auth(id)
		const sock = makeSocket({
			...(typeof config === 'function' ? config(id) : config),
			auth: login.state,
			autoConnect: false
		})
		const session: Running = { id, sock, state: {}, login, pendingSave: Promise.resolve() }
		running.set(id, session)
		sock.ev.on('creds.update', () => {
			// one after the other, so an older save can't land on a newer one
			session.pendingSave = session.pendingSave
				.then(() => login.saveCreds())
				.catch(error => logger?.error({ error, id }, 'failed to save the credentials'))
		})
		sock.ev.on('connection.update', update => {
			Object.assign(session.state, update)
		})

		try {
			onSocket(sock, id)
		} catch (error) {
			await release(session)
			throw error
		}

		void connectInTurn(session)
		sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
			if (connection !== 'close') return
			// the socket decides right after this event whether it tries again
			setImmediate(() => {
				if (session.stopping || sock.getStatus() !== 'closed') return
				release(session, lastDisconnect?.error)
					.catch(error => logger?.error({ error, id }, 'failed to stop the number'))
					.finally(() => onStopped?.(id, lastDisconnect?.error))
			})
		})
		return session
	}

	const start = async (id: string) => {
		const current = running.get(id)
		if (current?.stopping) await current.stopping
		else if (current) return current
		let pending = starting.get(id)
		if (!pending) {
			pending = open(id).finally(() => starting.delete(id))
			starting.set(id, pending)
		}

		return pending
	}

	const stop = async (id: string) => {
		await starting.get(id)?.catch(() => undefined)
		const session = running.get(id)
		if (session) await release(session)
	}

	return {
		start,
		startAll: ids =>
			Promise.all(
				[...new Set(ids)].map(id =>
					start(id).then(
						() => ({ id }),
						(error: Error) => ({ id, error })
					)
				)
			),
		get: id => running.get(id),
		list: () => [...running.values()],
		stop,
		stopAll: async () => {
			await Promise.all([...new Set([...running.keys(), ...starting.keys()])].map(stop))
		},
		remove: async id => {
			const session = running.get(id) ?? (await starting.get(id))
			if (!session) throw new Boom(`The number ${id} is not running`, { statusCode: DisconnectReason.connectionClosed })
			const { login, sock } = session
			if (!login.remove) {
				throw new Boom('This kind of login has no remove(). Stop the number and delete the login yourself', {
					statusCode: 400
				})
			}

			if (sock.getStatus() === 'open') {
				await sock.logout().catch(error => logger?.warn({ error, id }, 'failed to unlink the number'))
			}

			// deleted before close(), which would take the store away
			const { close } = login
			login.close = undefined
			await release(session)
			await login.remove()
			await close?.()
		}
	}
}
