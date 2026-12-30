import { cusToPnJid } from '../WABinary'

// the names of the fields that hold JIDs; every other text, such as a caption, is left as it is
const JID_FIELD = /(?:jids?(?:Alt|String|List)?|participants?(?:Alt)?|mentions)$/i
const TARGET_FIELDS = new Set(['hidetag', 'ghost'])
// their texts are names and descriptions, or a node to send as it is written
const UNTOUCHED = new Set([
	'query',
	'sendNode',
	'sendRawMessage',
	'updateProfileName',
	'updateProfileStatus',
	'end',
	'logout',
	// takes no JIDs, and what it uploaded is remembered for this very function
	'waUploadToServer'
])

const convertTarget = (value: string) => (value.startsWith('!') ? `!${cusToPnJid(value.slice(1))}` : cusToPnJid(value))

const isWalkable = (value: object) => {
	if (Array.isArray(value)) return true
	const proto: unknown = Object.getPrototypeOf(value)
	// plain objects and protobuf messages; not buffers, streams or numbers
	return proto === null || proto === Object.prototype || typeof (value.constructor as any)?.toObject === 'function'
}

const convert = (value: unknown, isJid: boolean, seen: Map<object, unknown>): unknown => {
	if (typeof value === 'string') return isJid ? convertTarget(value) : value
	if (!value || typeof value !== 'object' || !isWalkable(value)) return value
	if (seen.has(value)) return seen.get(value)
	seen.set(value, value)

	if (Array.isArray(value)) {
		const items = value.map(item => convert(item, isJid, seen))
		const result = items.some((item, i) => item !== value[i]) ? items : value
		seen.set(value, result)
		return result
	}

	let changed = false
	const entries = Object.entries(value).map(([key, item]) => {
		const newKey = convertTarget(key)
		const newItem =
			key === 'perMember' && typeof item === 'function'
				? async (member: unknown) => convertCusJids(await item(member))
				: convert(
						item,
						TARGET_FIELDS.has(key) || JID_FIELD.test(key) || (isJid && (key === 'to' || key === 'id')),
						seen
					)
		changed ||= newKey !== key || newItem !== item
		return [newKey, newItem] as const
	})
	const result = changed
		? Object.assign(Object.create(Object.getPrototypeOf(value)), Object.fromEntries(entries))
		: value
	seen.set(value, result)
	return result
}

/**
 * Turns the `@c.us` JIDs of people into `@s.whatsapp.net` ones, in every field that holds JIDs. A value without any is
 * returned as it is, not copied.
 */
export const convertCusJids = <T>(value: T, isJid = false): T => convert(value, isJid, new Map()) as T

/**
 * Makes the methods of a socket take `@c.us` JIDs. They are converted once, on the way in: sessions, stored keys and
 * requests only see `@s.whatsapp.net`.
 */
export const acceptCusJids = <T extends object>(sock: T): T => {
	for (const [name, method] of Object.entries(sock)) {
		if (typeof method !== 'function' || UNTOUCHED.has(name)) continue
		const converted = (...args: unknown[]) => method(...args.map(arg => convertCusJids(arg, true)))
		;(sock as Record<string, unknown>)[name] = Object.assign(converted, method)
	}

	return sock
}
