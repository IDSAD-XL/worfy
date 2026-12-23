// A small asar archive, as electron-builder packs an app into (worfy-polish ticket 336). Electron's own node:fs shows it as a
// folder on a volume of its own, `dev` 1; `original-fs` shows the file it is, and writes and looks at it here.
import type * as NodeFs from 'node:fs'

/** node:fs without Electron's asar support. The tests run in Electron's Node (scripts/vitest-electron.mjs), which has it. */
export const plainFs = process.getBuiltinModule('original-fs') as unknown as typeof NodeFs

/** Writes an archive with one file, `a.txt`, to `at`. */
export function writeAsar(at: string): void {
  // The format: a pickle of the header's size, then a pickle of the header as a string, then the files.
  const header = Buffer.from(JSON.stringify({ files: { 'a.txt': { offset: '0', size: 1 } } }))
  const padded = header.length + ((4 - (header.length % 4)) % 4)
  const head = Buffer.alloc(16 + padded)
  head.writeUInt32LE(4, 0)
  head.writeUInt32LE(8 + padded, 4)
  head.writeUInt32LE(4 + padded, 8)
  head.writeUInt32LE(header.length, 12)
  header.copy(head, 16)
  plainFs.writeFileSync(at, Buffer.concat([head, Buffer.from('x')]))
}
