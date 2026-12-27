import type { RelayDialer } from '../host.js'
import type { RelayDialerOptions } from './connection.js'
import { createNodeDatachannelDialer } from './node.js'
import { createUdpDialer } from './udp.js'

/** Longest ICE ufrag there is. An `auth_token` fits; a relay token, sent in its place, does not. */
const MAX_ICE_UFRAG = 256

/**
 * Picks how to reach each relay in Node. A login with an Android identity gets relays without an
 * `auth_token`, which only answer plain UDP; the others are reached over the data channel.
 */
export function createNodeDialer(
	options: RelayDialerOptions = {},
	{ dataChannel, udp } = {
		dataChannel: createNodeDatachannelDialer(options),
		udp: createUdpDialer(options)
	}
): RelayDialer {
	return (endpoint, events) => (endpoint.iceUfrag.length > MAX_ICE_UFRAG ? udp : dataChannel)(endpoint, events)
}
