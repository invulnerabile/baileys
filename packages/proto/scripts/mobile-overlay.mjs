#!/usr/bin/env node
// Adds to an extracted WAProto.proto the members and types listed in mobile-overlay.json: things the
// Android and iOS apps have and WhatsApp Web does not. Idempotent. A member Web has since added (same
// number or same name) is left as Web has it, and reported.
//
//   node mobile-overlay.mjs <in.proto> <out.proto>

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const OPEN = /^\s*(message|enum|oneof) (\w+) \{$/

/** Finds a type by its dotted path: opening line, closing line, first nested type, its direct members. */
const locate = (lines, path) => {
	const stack = []
	let found
	for (let i = 0; i < lines.length; i++) {
		const open = OPEN.exec(lines[i])
		const named = stack.filter(s => s.kind !== 'oneof').map(s => s.name)
		if (found && !found.end && !open) {
			const member = /(\w+) = (-?\d+)\b/.exec(lines[i])
			if (member && named.join('.') === path) found.members.push({ name: member[1], id: Number(member[2]) })
		}

		if (open) {
			stack.push({ kind: open[1], name: open[2] })
			if (open[1] === 'oneof') continue
			const full = [...named, open[2]].join('.')
			if (full === path) found = { start: i, indent: /^\s*/.exec(lines[i])[0], members: [] }
			else if (found && !found.end && !found.nested) found.nested = i
		} else if (lines[i].trim() === '}') {
			if (found && !found.end && named.join('.') === path && stack.at(-1).kind !== 'oneof') found.end = i
			stack.pop()
		}
	}

	return found
}

export const applyOverlay = (source, { types, members }) => {
	const lines = source.split('\n')
	const skipped = []
	for (const { parent, name, body } of types) {
		if (locate(lines, parent ? `${parent}.${name}` : name)) {
			skipped.push(`${parent ? `${parent}.` : ''}${name}: already defined`)
			continue
		}

		if (parent) {
			const at = locate(lines, parent)
			if (!at) throw new Error(`${parent} is not in the schema`)
			const pad = `${at.indent}    `
			lines.splice(at.end, 0, `${pad}message ${name} {`, ...body.map(l => `${pad}    ${l}`), `${pad}}`, '')
		} else {
			let next = lines.findIndex(l => {
				const top = /^(?:message|enum) (\w+) \{$/.exec(l)
				return top && top[1] > name
			})
			if (next < 0) next = lines.length
			if (next > 0 && lines[next - 1].startsWith('///')) next--
			lines.splice(next, 0, `message ${name} {`, ...body.map(l => `    ${l}`), '}', '')
		}
	}

	for (const { parent, line } of members) {
		const at = locate(lines, parent)
		if (!at) throw new Error(`${parent} is not in the schema`)
		const [, name, id] = /(\w+) = (-?\d+)/.exec(line)
		const clash = at.members.find(m => m.id === Number(id) || m.name === name)
		if (clash) {
			skipped.push(`${parent}.${name} = ${id}: the schema has ${clash.name} = ${clash.id}`)
			continue
		}

		lines.splice(at.nested ?? at.end, 0, `${at.indent}    ${line}`)
	}

	return { schema: lines.join('\n'), skipped }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const [input, output] = process.argv.slice(2)
	const overlay = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'mobile-overlay.json'), 'utf8'))
	const { schema, skipped } = applyOverlay(readFileSync(input, 'utf8'), overlay)
	writeFileSync(output, schema)
	for (const s of skipped) console.log(`skipped ${s}`)
}
