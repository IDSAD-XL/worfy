// The marks file of a Ticket (src/main/workflow/marks.ts): the name `bin/ticket mark` gives it, with the number as the
// Ticket file spells it.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { markFilePath, SilentMarks } from '../../src/main/workflow/marks'
import { removeTestTree } from '../remove'

const SHA = 'a'.repeat(40)
let home: string
let dir: string

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'worfy-marks-'))
  dir = join(home, 'runs', 'demo', 'marks')
  mkdirSync(dir, { recursive: true })
})
afterEach(() => removeTestTree(home))

/** A marks file as `bin/ticket mark` leaves it: `name` is `<epic>-<NN>` with the Ticket file's own digits. */
const write = (name: string, kind: string, at: string): void =>
  writeFileSync(join(dir, `${name}.json`), JSON.stringify({ epic: 'pay', num: name, marks: [{ kind, verdict: 'success', sha: SHA, at }] }))
const kinds = async (num: number): Promise<string[]> => (await new SilentMarks({ harnessHome: home, project: 'demo' }).read('pay', num)).map((mark) => mark.kind)

describe('the marks file of a Ticket', () => {
  it('has the number as the Ticket file spells it', () => {
    expect(markFilePath(home, 'demo', 'pay', '007')).toBe(join(dir, 'pay-007.json')) // 007-x.md
    expect(markFilePath(home, 'demo', 'pay', '05')).toBe(join(dir, 'pay-05.json')) // 05-x.md
    expect(markFilePath(home, 'demo', 'pay', '5')).toBe(join(dir, 'pay-5.json')) // 5-x.md
  })

  it.each(['pay-5', 'pay-05', 'pay-005'])('reads %s for Ticket 5', async (name) => {
    write(name, 'review', '2026-10-17T11:00:00.000Z')
    expect(await kinds(5)).toEqual(['review'])
  })

  it('reads no file of another Ticket or Epic', async () => {
    for (const name of ['pay-50', 'pay-15', 'pay-x-5', 'other-5', 'pay-5-1', 'pay-0x5']) write(name, 'review', '2026-10-17T11:00:00.000Z')
    expect(await kinds(5)).toEqual([])
  })

  it('keeps the marks of both spellings when the Ticket file was renamed, oldest first', async () => {
    write('pay-05', 'check/new', '2026-10-18T11:00:00.000Z')
    write('pay-5', 'review', '2026-10-17T11:00:00.000Z')
    expect(await kinds(5)).toEqual(['review', 'check/new'])
  })
})
