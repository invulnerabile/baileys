/**
 * Baileys by Horus: a TypeScript library for the WhatsApp Web API.
 *
 * - Source: https://github.com/invulnerabile/baileys
 *
 * @packageDocumentation
 */
import chalk from 'chalk'

const ACCENT = chalk.hex('#b81414')

if (process.env.NODE_ENV !== 'test' && process.env.SUPPRESS_BANNER !== 'true') {
	console.log('\n' + ACCENT('@invulnerabile/baileys by Horus') + '\n')
}

import makeWASocket from './Socket/index'

export { proto } from 'protococktail'
export * from './Utils/index'
export * from './Types/index'
export * from './Defaults/index'
export * from './WABinary/index'
export * from './WAM/index'
export * from './WAUSync/index'

export { makeWASocket }
export default makeWASocket
