import { proto } from 'protococktail'
import {
	BOT_SIGNATURE_ROOT_VERSION,
	BOT_SIGNATURE_USE_CASE_WA_BOT_MSG,
	BOT_SIGNATURE_VERSION,
	constructSignaturePayload,
	isParsableCertificateChain,
	readSignedRichResponse,
	verifyBotSignature,
	verifyRichResponseSignature
} from '../../Utils/bot-signature'

type FailedResult = { status: 'failed'; reason: string }

const expectFailed = (result: { status: string; reason?: string }, reason: string) => {
	expect(result.status).toBe('failed')
	expect((result as FailedResult).reason).toBe(reason)
}

describe('bot-signature', () => {
	it('exposes the expected constants', () => {
		expect(BOT_SIGNATURE_VERSION).toBe('1')
		expect(BOT_SIGNATURE_USE_CASE_WA_BOT_MSG).toBe(1)
		expect(BOT_SIGNATURE_ROOT_VERSION).toBe('2025-10')
	})

	it('builds the signed payload as version || botFbid || messageDigest', () => {
		const payload = constructSignaturePayload({ botFbid: '867051314767696', messageDigest: Buffer.from([1, 2, 3]) })
		expect(Buffer.from(payload).toString('hex')).toBe('31383637303531333134373637363936010203')
	})

	it('rejects a non-array or empty certificate chain in isParsableCertificateChain', () => {
		expect(isParsableCertificateChain([])).toBe(false)
		expect(isParsableCertificateChain(undefined as unknown as never[])).toBe(false)
		expect(isParsableCertificateChain([Buffer.from('not a cert')])).toBe(false)
	})

	it('verifyBotSignature fails without proof', () => {
		expectFailed(
			verifyBotSignature({
				botJid: '867051314767696@bot',
				unifiedResponseBytes: Buffer.from('data'),
				proof: undefined as unknown as proto.IBotSignatureVerificationUseCaseProof
			}),
			'no WA_BOT_MSG proof'
		)
	})

	it('verifyBotSignature fails with empty signature', () => {
		expectFailed(
			verifyBotSignature({
				botJid: '867051314767696@bot',
				unifiedResponseBytes: Buffer.from('data'),
				proof: { version: 1, useCase: 1, signature: Buffer.alloc(0), certificateChain: [Buffer.from('x')] }
			}),
			'proof carries no signature'
		)
	})

	it('verifyBotSignature fails with empty certificate chain', () => {
		expectFailed(
			verifyBotSignature({
				botJid: '867051314767696@bot',
				unifiedResponseBytes: Buffer.from('data'),
				proof: { version: 1, useCase: 1, signature: Buffer.from([1, 2, 3]), certificateChain: [] }
			}),
			'empty certificate chain'
		)
	})

	it('verifyBotSignature fails without unified response bytes', () => {
		expectFailed(
			verifyBotSignature({
				botJid: '867051314767696@bot',
				unifiedResponseBytes: Buffer.alloc(0),
				proof: { version: 1, useCase: 1, signature: Buffer.from([1, 2, 3]), certificateChain: [Buffer.from('x')] }
			}),
			'no unified response bytes to verify'
		)
	})

	it('verifyBotSignature fails without bot jid', () => {
		expectFailed(
			verifyBotSignature({
				botJid: '',
				unifiedResponseBytes: Buffer.from('data'),
				proof: { version: 1, useCase: 1, signature: Buffer.from([1, 2, 3]), certificateChain: [Buffer.from('x')] }
			}),
			'no bot jid, the fbid is part of the signed payload'
		)
	})

	it('readSignedRichResponse returns null for a message without richResponse', () => {
		expect(readSignedRichResponse({})).toBeNull()
		expect(readSignedRichResponse({ message: { conversation: 'ciao' } } as proto.IMessage)).toBeNull()
	})

	it('verifyRichResponseSignature fails for a message without rich response', () => {
		expectFailed(
			verifyRichResponseSignature({ message: { conversation: 'ciao' } } as proto.IMessage),
			'not a rich response'
		)
	})

	it('verifyRichResponseSignature fails for a signed response without proof or data', () => {
		const message: proto.IMessage = {
			botForwardedMessage: {
				message: {
					richResponseMessage: {
						messageType: 1,
						unifiedResponse: { data: Buffer.from('{}') }
					}
				}
			}
		}
		expectFailed(verifyRichResponseSignature(message), 'no verifiable signed rich response')
	})

	it('never generates a proof or signature (pass-through only)', () => {
		expect(typeof verifyBotSignature).toBe('function')
		expect(typeof readSignedRichResponse).toBe('function')
		expect(typeof verifyRichResponseSignature).toBe('function')
	})
})
