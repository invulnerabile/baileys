import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RelayDialer } from '../src/host.ts'
import { createNodeDialer } from '../src/relay/auto.ts'

const dialedWith = async (iceUfrag: string) => {
	const used: string[] = []
	const dialer =
		(name: string): RelayDialer =>
		async () => {
			used.push(name)
			return { send() {}, close() {} }
		}
	await createNodeDialer({}, { dataChannel: dialer('data channel'), udp: dialer('udp') })(
		{ ip: '127.0.0.1', port: 3478, iceUfrag, icePwd: 'key' },
		{ onPacket() {}, onClose() {} }
	)
	return used
}

test('a relay with an auth_token is dialed over the data channel', async () => {
	assert.deepEqual(await dialedWith(Buffer.alloc(64, 1).toString('base64')), ['data channel'])
})

test('a relay of an Android login, whose only credential is the relay token, is dialed over UDP', async () => {
	assert.deepEqual(await dialedWith(Buffer.alloc(193, 1).toString('base64')), ['udp'])
})
