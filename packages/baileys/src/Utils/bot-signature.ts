import { verify as cryptoVerify, X509Certificate } from 'node:crypto'
import type { proto } from 'protococktail'

/** Versione del formato di proof supportato da questa implementazione */
export const BOT_SIGNATURE_VERSION = '1'

/** useCase WhatsApp per le proof dei messaggi bot AI */
export const BOT_SIGNATURE_USE_CASE_WA_BOT_MSG = 1

/** Versione del root certificate Meta WA Feature Root CA in uso */
export const BOT_SIGNATURE_ROOT_VERSION = '2025-10'

/** Certificato root Meta WA Feature Root CA (self-signed, EC P-256 prime256v1) */
export const BOT_SIGNATURE_ROOT_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIC7TCCApOgAwIBAgIUAtu5QuxmVhfGT8LPkjfm40mSl0AwCgYIKoZIzj0EAwIw
dzEgMB4GA1UEAwwXTWV0YSBXQSBGZWF0dXJlIFJvb3QgQ0ExCzAJBgNVBAYTAlVT
MRMwEQYDVQQIDApDYWxpZm9ybmlhMRMwEQYDVQQHDApNZW5sbyBQYXJrMRwwGgYD
VQQKDBNNZXRhIFBsYXRmb3JtcyBJbmMuMCAXDTI1MDkwNDE3MzEyNFoYDzIwNjUw
OTA0MTczMTI0WjB3MSAwHgYDVQQDDBdNZXRhIFdBIEZlYXR1cmUgUm9vdCBDQTEL
MAkGA1UEBhMCVVMxEzARBgNVBAgMCkNhbGlmb3JuaWExEzARBgNVBAcMCk1lbmxv
IFBhcmsxHDAaBgNVBAoME01ldGEgUGxhdGZvcm1zIEluYy4wWTATBgcqhkjOPQIB
BggqhkjOPQMBBwNCAAT60blw90ebreMkw8+Wpcs0ETAkr1VQjoZoyi7PSSQbsoiP
qYRnzfRrR+xiahaXbYU83qXiTHjVUiOU9wDxI83qo4H6MIH3MA8GA1UdEwEB/wQF
MAMBAf8wHQYDVR0OBBYEFNO7KMTVSYUxkL6VS3LyWJw7m76zMIG0BgNVHSMEgaww
gamAFNO7KMTVSYUxkL6VS3LyWJw7m76zoXukeTB3MSAwHgYDVQQDDBdNZXRhIFdB
IEZlYXR1cmUgUm9vdCBDQTELMAkGA1UEBhMCVVMxEzARBgNVBAgMCkNhbGlmb3Ju
aWExEzARBgNVBAcMCk1lbmxvIFBhcmsxHDAaBgNVBAoME01ldGEgUGxhdGZvcm1z
IEluYy6CFALbuULsZlYXxk/Cz5I35uNJkpdAMA4GA1UdDwEB/wQEAwIBhjAKBggq
hkjOPQQDAgNIADBFAiAINhjk9DbP416vx/WjqdUfexgic08aQsxnpDDsNE5M0gIh
ANorq7KwCQVMtS2or5uKJAQsx1FxCHyDafq2GCk9t0AN
-----END CERTIFICATE-----`

let rootCertificate: X509Certificate | null = null

export const loadBotSignatureRoot = (): X509Certificate => {
	if (!rootCertificate) {
		rootCertificate = new X509Certificate(BOT_SIGNATURE_ROOT_CERTIFICATE)
	}

	return rootCertificate
}

/** Payload firmato: version || botFbid || messageDigest (byte del unifiedResponse.data) */
export const constructSignaturePayload = ({
	botFbid,
	messageDigest,
	version = BOT_SIGNATURE_VERSION
}: {
	botFbid: string
	messageDigest: Uint8Array
	version?: string
}): Buffer => {
	return Buffer.concat([Buffer.from(version, 'utf8'), Buffer.from(String(botFbid), 'utf8'), Buffer.from(messageDigest)])
}

/** Solo parsing X.509 della chain, nessuna verifica di firma/validità */
export const isParsableCertificateChain = (chain: unknown[]): boolean => {
	if (!Array.isArray(chain) || !chain.length) {
		return false
	}

	try {
		for (const entry of chain) {
			new X509Certificate(Buffer.from(entry as Buffer))
		}

		return true
	} catch {
		return false
	}
}

type VerifyResult = { status: 'passed' } | { status: 'failed'; reason: string }

const failed = (reason: string): VerifyResult => ({ status: 'failed', reason })

const validAt = (certificate: X509Certificate, at: number): boolean => {
	const from = Date.parse(certificate.validFrom)
	const to = Date.parse(certificate.validTo)
	return Number.isFinite(from) && Number.isFinite(to) && at >= from && at <= to
}

/**
 * Verifica una proof di firma bot su byte di unifiedResponse.
 * Usa solo API native Node (X509Certificate + crypto.verify). Non genera mai proof.
 */
export const verifyBotSignature = ({
	botJid,
	unifiedResponseBytes,
	proof,
	at = Date.now(),
	root
}: {
	botJid: string
	unifiedResponseBytes: Uint8Array
	proof: proto.IBotSignatureVerificationUseCaseProof
	at?: number
	root?: X509Certificate
}): VerifyResult => {
	const rootCert = root ?? loadBotSignatureRoot()

	if (!proof) {
		return failed('no WA_BOT_MSG proof')
	}

	if (Number(proof.version) !== 1) {
		return failed(`unsupported signature version ${proof.version}`)
	}

	if (!proof.signature?.length) {
		return failed('proof carries no signature')
	}

	if (!proof.certificateChain?.length) {
		return failed('empty certificate chain')
	}

	if (!unifiedResponseBytes?.length) {
		return failed('no unified response bytes to verify')
	}

	const botFbid = String(botJid ?? '').split('@')[0]
	if (!botFbid) {
		return failed('no bot jid, the fbid is part of the signed payload')
	}

	let chain: X509Certificate[]
	try {
		chain = proof.certificateChain.map(entry => new X509Certificate(Buffer.from(entry)))
	} catch (error) {
		return failed(`certificate did not parse: ${error instanceof Error ? error.message : String(error)}`)
	}

	const leaf = chain[0]
	if (!leaf) {
		return failed('empty certificate chain')
	}

	if (!validAt(leaf, at)) {
		return failed('leaf certificate is outside its validity window')
	}

	const full = [...chain, rootCert]
	for (let index = 0; index < full.length - 1; index += 1) {
		const issuer = full[index + 1]
		if (!issuer) {
			return failed(`missing issuer at position ${index + 1}`)
		}

		if (!validAt(issuer, at)) {
			return failed(`issuer at position ${index + 1} is outside its validity window`)
		}

		let ok = false
		try {
			ok = full[index]!.verify(issuer.publicKey)
		} catch {
			return failed(`chain verification threw at position ${index}`)
		}

		if (!ok) {
			return failed(`chain broken at position ${index}`)
		}
	}

	const payload = constructSignaturePayload({ botFbid, messageDigest: unifiedResponseBytes })
	let ok = false
	try {
		ok = cryptoVerify(null, payload, leaf.publicKey, Buffer.from(proof.signature))
	} catch (error) {
		return failed(`signature verification threw: ${error instanceof Error ? error.message : String(error)}`)
	}

	return ok ? { status: 'passed' } : failed('signature does not match the unified response bytes')
}

const toBytes = (value: unknown): Buffer | undefined => {
	if (value === undefined || value === null) {
		return undefined
	}

	if (Buffer.isBuffer(value)) {
		return value
	}

	if (value instanceof Uint8Array) {
		return Buffer.from(value)
	}

	return Buffer.from(String(value), 'base64')
}

const richResponseOf = (
	message: proto.IMessage
): { richResponseMessage: proto.IAIRichResponseMessage | undefined; botMetadata: proto.IBotMetadata | undefined } => {
	const botForwarded = message.botForwardedMessage
	const rich = botForwarded?.message?.richResponseMessage ?? undefined
	const botMetadata = message.messageContextInfo?.botMetadata ?? undefined
	return { richResponseMessage: rich, botMetadata }
}

/** Legge una rich response firmata da un messaggio (senza alterarla) */
export const readSignedRichResponse = (
	message: proto.IMessage
): {
	richResponseMessage: proto.IAIRichResponseMessage | null
	botMetadata: proto.IBotMetadata | undefined
	botJid: string | undefined
	unifiedResponseBytes: Buffer | undefined
	proof: proto.IBotSignatureVerificationUseCaseProof | undefined
	hasProof: boolean
} | null => {
	const { richResponseMessage, botMetadata } = richResponseOf(message)
	if (!richResponseMessage) {
		return null
	}

	const proofs = botMetadata?.verificationMetadata?.proofs ?? []
	const proof = proofs.find(item => Number(item?.useCase) === BOT_SIGNATURE_USE_CASE_WA_BOT_MSG)
	const data = toBytes(richResponseMessage.unifiedResponse?.data)
	return {
		richResponseMessage,
		botMetadata,
		botJid: richResponseMessage.contextInfo?.forwardedAiBotMessageInfo?.botJid ?? undefined,
		unifiedResponseBytes: data,
		proof,
		hasProof: !!(proof?.signature?.length && proof?.certificateChain?.length && data?.length)
	}
}

/** Verifica la firma di una rich response ricevuta */
export const verifyRichResponseSignature = (message: proto.IMessage, opts: { at?: number } = {}): VerifyResult => {
	const signed = readSignedRichResponse(message)
	if (!signed) {
		return failed('not a rich response')
	}

	if (!signed.unifiedResponseBytes || !signed.proof) {
		return failed('no verifiable signed rich response')
	}

	return verifyBotSignature({
		botJid: signed.botJid ?? '',
		unifiedResponseBytes: signed.unifiedResponseBytes,
		proof: signed.proof,
		at: opts.at
	})
}
