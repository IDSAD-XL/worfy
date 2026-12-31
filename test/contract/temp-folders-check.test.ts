// A run of vitest is red when a test file left a folder in the temporary folder, and green when it removed it in a hook of
// its own after the file (test/setup-temp-folders.ts, worfy-polish ticket 620): a real vitest on the fixture of
// test/fixtures/temp-folders/, over a temporary folder of this test. What counts as left: test/unit/temp-folders.test.ts.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const REPO = join(import.meta.dirname, '..', '..')
const RUN_MS = ms(60_000)

let temp = ''
beforeAll(() => {
  temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-temp-check-')))
})
afterAll(() => removeTestTree(temp))

// Not on Windows: test/setup-temp-folders.ts.
describe.skipIf(process.platform === 'win32')('a run of a test file whose only test passes', () => {
  it.each([
    ['is red when its folder stays, and names it', 'yes', 1],
    ['is green when the file removes it at its end', 'no', 0],
  ])('%s', (_what, leave, status) => {
    const args = ['scripts/vitest-electron.mjs', '--config', 'test/fixtures/temp-folders/vitest.config.ts']
    const run = spawnSync(scriptNode(), args, { cwd: REPO, encoding: 'utf8', timeout: RUN_MS, env: { ...process.env, TMPDIR: temp, LEAVE: leave } })
    const output = stripVTControlCharacters(`${run.stdout}\n${run.stderr}`)
    expect(run.status, output).toBe(status)
    expect(output).toMatch(/Tests\s+1 passed/u)
    expect(output.includes('this test file left 1 folder in the temporary folder:') && /worfy-left-\w+ \(no files\)/u.test(output)).toBe(leave === 'yes')
  }, RUN_MS)
})
