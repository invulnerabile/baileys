import { Boom } from '@hapi/boom'
import { DisconnectReason, TempBanReason } from '../../Types'
import { getBanInfo } from '../../Utils'

const failure = (attrs: { [key: string]: string }) =>
	new Boom('Connection Failure', { statusCode: Number(attrs.reason), data: attrs })

describe('getBanInfo', () => {
	it('reads the reason and the length of a temporary ban', () => {
		expect(getBanInfo(failure({ reason: '402', code: '104', expire: '3600' }))).toEqual({
			permanent: false,
			reason: TempBanReason.sentTooManySameMessage,
			durationMs: 3_600_000
		})
	})

	it('keeps codes it does not know, and leaves out what WhatsApp did not send', () => {
		expect(getBanInfo(failure({ reason: '402', code: '199' }))).toEqual({ permanent: false, reason: 199 })
		expect(getBanInfo(new Boom('banned', { statusCode: DisconnectReason.tempBanned }))).toEqual({ permanent: false })
	})

	it('reports a ban without an end', () => {
		expect(getBanInfo(failure({ reason: '406' }))).toEqual({ permanent: true })
	})

	it('ignores every other way to disconnect', () => {
		for (const reason of ['401', '403', '500', '503']) expect(getBanInfo(failure({ reason }))).toBeUndefined()
		expect(getBanInfo(new Error('network'))).toBeUndefined()
		expect(getBanInfo(undefined)).toBeUndefined()
	})
})
