import type { RelayDialer } from '../host.js'
import type { RelayDialerOptions } from './connection.js'
import { createNodeDatachannelDialer } from './node.js'
import { renewOnJoin } from './renew.js'
import { createUdpDialer } from './udp.js'

/** Longest ICE ufrag there is. An `auth_token` fits; a relay token, sent in its place, does not. */
const MAX_ICE_UFRAG = 256

export interface NodeDialerOptions extends RelayDialerOptions {
	/** Called when a participant joined and the call moved to a new relay channel that reaches them. */
	onRenew?: () => void
}

/**
 * Picks how to reach each relay in Node. A login with an Android identity gets relays without an
 * `auth_token`, which only answer plain UDP; the others are reached over the data channel. In a
 * group call the channel is opened again when someone joins; see `renewOnJoin`.
 */
export function createNodeDialer(
	options: NodeDialerOptions = {},
	{ dataChannel, udp } = {
		dataChannel: createNodeDatachannelDialer(options),
		udp: createUdpDialer(options)
	}
): RelayDialer {
	return renewOnJoin(
		(endpoint, events) => (endpoint.iceUfrag.length > MAX_ICE_UFRAG ? udp : dataChannel)(endpoint, events),
		options.onRenew
	)
}
