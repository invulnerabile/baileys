import { EventEmitter } from 'events'
import { proto } from 'protococktail'
import { makeMessageStore } from '../../Store/message-store'
import type { BaileysEventEmitter, WAMessage, WAMessageKey } from '../../Types'
import { WAMessageStubType } from '../../Types'

const GROUP = '120363000000000000@g.us'
const ANNA = '100000000000001@lid'
const PN = '5550001111@s.whatsapp.net'

const message = (id: string, text: string, key: Partial<WAMessageKey> = {}, at = 1_800_000_000): WAMessage => ({
	key: { remoteJid: GROUP, participant: ANNA, fromMe: false, id, ...key },
	message: { conversation: text, messageContextInfo: { messageSecret: new Uint8Array(32).fill(5) } },
	messageTimestamp: at
})

const setup = (options: Parameters<typeof makeMessageStore>[0] = {}) => {
	const ev = new EventEmitter() as unknown as BaileysEventEmitter
	const store = makeMessageStore(options)
	const unbind = store.bind(ev)
	const receive = (...messages: WAMessage[]) => ev.emit('messages.upsert', { messages, type: 'notify' })
	return { ev, store, unbind, receive }
}

const revoke = (id: string, by = ANNA) => ({
	key: { remoteJid: GROUP, participant: by, fromMe: false, id },
	update: {
		message: null,
		messageStubType: WAMessageStubType.REVOKE,
		key: { remoteJid: GROUP, participant: by, fromMe: false, id: 'R' }
	}
})

const edit = (id: string, text: string) => ({
	key: { remoteJid: GROUP, participant: ANNA, id },
	update: { message: { editedMessage: { message: { conversation: text } } } }
})

describe('message store', () => {
	it('gives the content of a message for retries', async () => {
		const { store, receive } = setup()
		receive(message('A', 'hi'))
		expect((await store.getMessage({ remoteJid: GROUP, id: 'A' }))?.conversation).toBe('hi')
		expect(await store.getMessage({ remoteJid: GROUP, id: 'B' })).toBeUndefined()
	})

	it('keeps what was deleted, says who did it, and reports it once', () => {
		const deleted: string[] = []
		const { ev, store, receive } = setup({ onDeleted: ({ message }) => deleted.push(message.message!.conversation!) })
		receive(message('A', 'secret'), message('B', 'stays'))
		ev.emit('messages.update', [revoke('A')])
		ev.emit('messages.update', [revoke('A'), revoke('UNKNOWN')])
		expect(deleted).toEqual(['secret'])
		expect(store.deleted(GROUP)).toHaveLength(1)
		expect(store.get({ remoteJid: GROUP, id: 'A' })?.deleted).toMatchObject({ by: ANNA, byMe: false })
	})

	it('keeps every version of an edited message, and its secret', () => {
		const { ev, store, receive } = setup()
		receive(message('A', 'one'))
		ev.emit('messages.update', [edit('A', 'two')])
		ev.emit('messages.update', [edit('A', 'three')])
		const stored = store.get({ remoteJid: GROUP, id: 'A' })!
		expect(stored.revisions.map(({ message }) => message.conversation)).toEqual(['one', 'two'])
		expect(stored.message.message?.conversation).toBe('three')
		expect(stored.message.message?.messageContextInfo?.messageSecret).toHaveLength(32)
	})

	it('ignores an edit or a deletion by someone who did not write the message', async () => {
		const { ev, store, receive } = setup()
		const EVE = '100000000000009@lid'
		receive(message('A', 'one'), message('MINE', 'from me', { fromMe: true, participant: '100000000000002@lid' }))
		const forged = (id: string) => ({ ...edit(id, 'forged'), key: { remoteJid: GROUP, participant: EVE, id } })
		ev.emit('messages.update', [forged('A'), forged('MINE'), revoke('A', EVE), revoke('MINE', EVE)])
		expect((await store.getMessage({ remoteJid: GROUP, id: 'A' }))?.conversation).toBe('one')
		expect((await store.getMessage({ remoteJid: GROUP, id: 'MINE' }))?.conversation).toBe('from me')
		expect(store.deleted(GROUP)).toEqual([])

		const byAdmin = revoke('A', EVE)
		ev.emit('messages.update', [{ ...byAdmin, update: { ...byAdmin.update, isAdminRevoke: true } }])
		expect(store.get({ remoteJid: GROUP, id: 'A' })?.deleted).toMatchObject({ by: EVE })
	})

	it('ignores an edit of our message by the other side of a private chat', async () => {
		const { ev, store, receive } = setup()
		receive(message('MINE', 'from me', { remoteJid: PN, participant: undefined, fromMe: true }))
		ev.emit('messages.update', [
			{
				key: { remoteJid: PN, fromMe: false, id: 'MINE' },
				update: { message: { editedMessage: { message: { conversation: 'forged' } } } }
			}
		])
		expect((await store.getMessage({ remoteJid: PN, id: 'MINE' }))?.conversation).toBe('from me')
	})

	it('knows an author by the number and by the LID', async () => {
		const { ev, store, receive } = setup()
		receive(message('A', 'one', { participantAlt: PN }))
		ev.emit('messages.update', [{ ...edit('A', 'two'), key: { remoteJid: GROUP, participant: PN, id: 'A' } }])
		expect((await store.getMessage({ remoteJid: GROUP, id: 'A' }))?.conversation).toBe('two')
	})

	it('does not undo an edit when the message arrives again', () => {
		const { ev, store, receive } = setup()
		receive(message('A', 'one'))
		ev.emit('messages.update', [edit('A', 'two')])
		receive(message('A', 'one'))
		expect(store.get({ remoteJid: GROUP, id: 'A' })?.message.message?.conversation).toBe('two')
	})

	it('follows reactions', () => {
		const { ev, store, receive } = setup()
		receive(message('A', 'one'))
		const key = { remoteJid: GROUP, id: 'A' }
		const react = (text: string) =>
			ev.emit('messages.reaction', [{ key, reaction: { key: message('X', '').key, text } }])
		react('👍❤️')
		expect(store.get(key)?.message.reactions?.map(({ text }) => text)).toEqual(['👍❤️'])
		react('')
		expect(store.get(key)?.message.reactions).toEqual([])
	})

	it('finds a private chat by its number and by its LID', () => {
		const { store, receive } = setup()
		receive(message('A', 'one', { remoteJid: ANNA, remoteJidAlt: PN, participant: undefined }))
		receive(message('B', 'two', { remoteJid: PN, participant: undefined }))
		expect(store.list(ANNA).map(({ message }) => message.key.id)).toEqual(['A', 'B'])
		expect(store.list(PN)).toHaveLength(2)
	})

	it('drops the oldest over the limit, and those too old', () => {
		const { store, receive } = setup({ maxMessages: 2, maxAgeMs: 60_000 })
		const now = Date.now() / 1000
		receive(message('OLD', '0', {}, now - 120), message('A', '1', {}, now))
		expect(store.list(GROUP).map(({ message }) => message.key.id)).toEqual(['A'])
		receive(message('B', '2', {}, now), message('C', '3', {}, now))
		expect(store.list(GROUP).map(({ message }) => message.key.id)).toEqual(['B', 'C'])
		expect(store.size).toBe(2)
	})

	it('lists pages before a message', () => {
		const { store, receive } = setup()
		receive(...['A', 'B', 'C', 'D'].map(id => message(id, id)))
		const ids = (options: object) => store.list(GROUP, options).map(({ message }) => message.key.id)
		expect(ids({ limit: 2 })).toEqual(['C', 'D'])
		expect(ids({ limit: 2, before: { id: 'C' } })).toEqual(['A', 'B'])
		expect(ids({ before: { id: 'GONE' } })).toEqual([])
	})

	it('leaves out statuses, changes of other messages, and what the filter refuses', () => {
		const { store, receive } = setup({ filter: ({ key }) => key.id !== 'NO' })
		receive(
			message('S', 's', { remoteJid: 'status@broadcast' }),
			message('NO', 'n'),
			{ ...message('P', ''), message: { protocolMessage: { type: proto.Message.ProtocolMessage.Type.REVOKE } } },
			{ ...message('R', ''), message: { reactionMessage: { text: '👍' } } }
		)
		expect(store.size).toBe(0)
	})

	it('forgets what you delete yourself', () => {
		const { ev, store, receive } = setup()
		receive(message('A', 'a'), message('B', 'b'))
		ev.emit('messages.delete', { keys: [{ remoteJid: GROUP, id: 'A' }] })
		expect(store.size).toBe(1)
		ev.emit('messages.delete', { jid: GROUP, all: true })
		expect(store.size).toBe(0)
	})

	it('comes back from its text, with bytes, versions and deletions', () => {
		const { ev, store, receive } = setup()
		receive(message('A', 'one'), message('B', 'b', { remoteJid: ANNA, remoteJidAlt: PN }))
		ev.emit('messages.update', [edit('A', 'two'), revoke('A')])
		const copy = makeMessageStore()
		copy.import(store.export())
		copy.import(store.export())
		expect(copy.size).toBe(2)
		const stored = copy.get({ remoteJid: GROUP, id: 'A' })!
		expect(stored.message.message?.conversation).toBe('two')
		expect([...stored.message.message!.messageContextInfo!.messageSecret!]).toEqual(Array(32).fill(5))
		expect(stored.revisions[0]?.message.conversation).toBe('one')
		expect(stored.deleted?.by).toBe(ANNA)
		expect(copy.list(PN)).toHaveLength(1)
	})

	it('stops following', () => {
		const { store, unbind, receive } = setup()
		unbind()
		receive(message('A', 'a'))
		expect(store.size).toBe(0)
	})
})
