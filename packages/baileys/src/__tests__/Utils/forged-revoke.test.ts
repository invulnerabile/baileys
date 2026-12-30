import { proto } from 'protococktail'
import type { BaileysEventMap, WAMessage, WAMessageKey } from '../../Types'
import { WAMessageStubType } from '../../Types'
import { decodeMessageNode } from '../../Utils/decode-wa-message'
import { makeEventBuffer } from '../../Utils/event-buffer'
import type { ILogger } from '../../Utils/logger'
import { isByAnotherAuthor } from '../../Utils/message-author'

const GROUP = '120363000000000000@g.us'
const ANNA = '100000000000001@lid'
const ANNA_PN = '5550001111@s.whatsapp.net'
const EVE = '100000000000009@lid'
const logger = {
	level: 'silent',
	child: () => logger,
	trace() {},
	debug() {},
	info() {},
	warn() {},
	error() {}
} as unknown as ILogger

const original = (): WAMessage => ({
	key: { remoteJid: GROUP, participant: ANNA, participantAlt: ANNA_PN, fromMe: false, id: 'A' },
	message: { conversation: 'read me' },
	messageTimestamp: 1_800_000_000
})
const revoke = (participant: string, isAdminRevoke = false): BaileysEventMap['messages.update'][number] => {
	const key: WAMessageKey = { remoteJid: GROUP, participant, fromMe: false, id: 'R' }
	return {
		key: { ...key, id: 'A' },
		update: {
			message: null,
			messageStubType: WAMessageStubType.REVOKE,
			key,
			...(isAdminRevoke ? { isAdminRevoke } : {})
		}
	}
}

const deliver = (change: BaileysEventMap['messages.update'][number]) => {
	const ev = makeEventBuffer(logger)
	const received: (proto.IMessage | null | undefined)[] = []
	ev.on('messages.upsert', ({ messages }) => received.push(...messages.map(({ message }) => message)))
	ev.buffer()
	ev.emit('messages.upsert', { messages: [original()], type: 'notify' })
	ev.emit('messages.update', [change])
	ev.flush()
	return received
}

describe('a deletion by someone who did not write the message', () => {
	it('does not take a waiting message from the app', () => {
		expect(deliver(revoke(EVE))).toEqual([{ conversation: 'read me' }])
	})

	it('counts when it comes from the author or an admin', () => {
		expect(deliver(revoke(ANNA))).toEqual([null])
		expect(deliver(revoke(ANNA_PN))).toEqual([null])
		expect(deliver(revoke(EVE, true))).toEqual([null])
	})

	it('is marked as an admin one only when the server says so', () => {
		const decode = (edit?: string) =>
			decodeMessageNode(
				{ tag: 'message', attrs: { id: 'R', from: GROUP, participant: EVE, t: '1', ...(edit ? { edit } : {}) } },
				'5550002222@s.whatsapp.net',
				'100000000000002@lid'
			).fullMessage.isAdminRevoke
		expect([decode('8'), decode('7'), decode()]).toEqual([true, undefined, undefined])
	})

	it('compares numbers with numbers and LIDs with LIDs', () => {
		const { key } = original()
		const by = (participant: string, more: Partial<WAMessageKey> = {}) =>
			isByAnotherAuthor(key, { ...key, participantAlt: undefined, participant, ...more })
		expect([by(ANNA), by(ANNA_PN), by('100000000000001:7@lid')]).toEqual([false, false, false])
		expect([by(EVE), by('100000000000001@s.whatsapp.net'), by(ANNA, { fromMe: true })]).toEqual([true, true, true])
		expect(
			isByAnotherAuthor(
				{ ...key, participantAlt: undefined },
				{ ...key, participantAlt: undefined, participant: ANNA_PN }
			)
		).toBe(false)
	})
})
