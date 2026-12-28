// An unhandled rejection of main reaches worfy's log (src/main/diagnostics/uncaught-log.ts, worfy-insights ticket 01) in
// the mode Electron runs main in, `--unhandled-rejections=warn-with-error-code`, and listening changes nothing of what
// Node does with it: its warning on stderr and the exit code stay. A real node child: the order and the text of Node's
// two warnings are its own. The child loads the file as it is; it imports nothing.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'

const MODULE = join(__dirname, '..', '..', 'src', 'main', 'diagnostics', 'uncaught-log.ts')

const CHILD = `
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const [modulePath, marker, listen] = process.argv.slice(2)
const reports = []
if (listen === 'listen') (await import(pathToFileURL(modulePath).href)).reportUncaught(process, (origin, what) => reports.push([origin, String(what)]))
Promise.reject(new Error('nobody caught me'))
Promise.reject('only a text')
setTimeout(() => writeFileSync(marker, JSON.stringify(reports)), 50)
`

let scratch: string

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-uncaught-log-')))
})

afterEach(() => {
  removeTestTree(scratch)
})

function run(listen: 'listen' | 'no'): { status: number | null; warnings: number; reports: [string, string][] } {
  const script = join(scratch, 'child.mjs')
  const marker = join(scratch, `${listen}.json`)
  writeFileSync(script, CHILD)
  const child = spawnSync(scriptNode(), ['--unhandled-rejections=warn-with-error-code', script, MODULE, marker, listen], { encoding: 'utf8', windowsHide: true })
  return {
    status: child.status,
    warnings: child.stderr.split('UnhandledPromiseRejectionWarning').length - 1,
    reports: JSON.parse(readFileSync(marker, 'utf8')) as [string, string][],
  }
}

it('reports each unhandled rejection once, with its stack or its text, and leaves Node\'s warning and exit code', () => {
  const silent = run('no')
  const heard = run('listen')
  expect(heard.reports).toHaveLength(2)
  expect(heard.reports[0]![0]).toBe('unhandledRejection')
  expect(heard.reports[0]![1]).toMatch(/^Error: nobody caught me\n\s+at /)
  expect(heard.reports[1]).toEqual(['unhandledRejection', 'only a text'])
  expect(silent.warnings).toBeGreaterThan(0)
  expect([heard.status, heard.warnings]).toEqual([silent.status, silent.warnings])
  expect(heard.status).toBe(1)
})
