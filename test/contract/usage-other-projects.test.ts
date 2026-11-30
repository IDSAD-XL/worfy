// The pass over the other folders of the Claude home (src/main/usage/other-projects.ts; Epic worfy-limits-ledger,
// ticket 05): the window of the Limits is one per account, so the calibration needs the responses of every Project of
// this Machine. Of the other Projects' transcripts only the numbers go on — the time, the model, the Session, the
// Subagent and the counts — never a text, a folder name or a `cwd`; a file last written before the window began is
// not opened, and the Project's own Sessions (its root and its worktrees) are left to its readers.
import { mkdtemp, readdir, realpath, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readOtherProjectsUsage } from '../../src/main/usage/other-projects'
import { fileLines, TranscriptCache } from '../../src/main/work-track/transcripts'
import { removeTestTree } from '../remove'
import { ledgerHome, LEDGER_ROOT, OTHER_RESPONSES, S1, S2, S3, S4, S5 } from './limits-ledger-fixture'

let base: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-other-projects-')))
})
afterAll(() => {
  removeTestTree(base)
})

/** The default line source, counting the files it opens. */
function counted(): { lines: (file: string) => AsyncIterable<string>; opened: string[] } {
  const opened: string[] = []
  return {
    opened,
    lines: (file) => {
      opened.push(file)
      return fileLines(file)
    },
  }
}

/** Every file under a folder with its size and modification time: what a read must leave as it was. */
async function snapshot(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
  return (await Promise.all(files.map(async (file) => `${file} ${(await stat(file)).size} ${(await stat(file)).mtimeMs}`))).sort()
}

const SINCE = '2026-03-02T00:00:00.000Z'

describe('the responses of the other Projects of this Machine', () => {
  it('give only the numbers of each response since the start, once each, with no text, folder name or cwd', async () => {
    const claude = await ledgerHome(base, 'other')
    const before = await snapshot(claude)
    const lines = counted()
    const usage = await readOtherProjectsUsage({ root: LEDGER_ROOT, since: SINCE }, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', cache: new TranscriptCache(), lines: lines.lines })
    expect(usage).toEqual(OTHER_RESPONSES)
    expect(await snapshot(claude)).toEqual(before)
    // Nothing of a text, of a folder (`-work-other-place`, `-work-acme-shop-old`) or of a cwd.
    expect(JSON.stringify(usage)).not.toMatch(/SECRET|work|acme|other|place|shop/u)
    // The record of a response is its numbers only: no field beyond those of UsageRecord.
    for (const record of usage) expect(Object.keys(record).sort()).toEqual(['cacheRead', 'compacted', 'fast', 'id', 'input', 'limitsRefused', 'model', 'output', 'session', 'subagent', 'ts', 'write1h', 'write5m'])
    // February's file is not opened; the Project's own Session S1 is opened only to learn it is the Project's, and its Subagent's file not at all.
    expect(lines.opened.some((file) => file.includes(S3))).toBe(false)
    expect(lines.opened.some((file) => file.includes('agent-u1'))).toBe(false)
    expect(lines.opened.filter((file) => file.includes(S2))).toHaveLength(2)
    expect(lines.opened.some((file) => file.includes(S4))).toBe(true)
    // The Project's own Sessions are its readers' to count.
    expect(usage.map((record) => record.session)).not.toContain(S1)
    expect(usage.map((record) => record.session)).not.toContain(S5)
  })

  it('reads a file again only when it changed, and starts at the time given', async () => {
    const claude = await ledgerHome(base, 'other-cache')
    const cache = new TranscriptCache()
    const options = { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux' as const, cache }
    const first = await readOtherProjectsUsage({ root: LEDGER_ROOT, since: SINCE }, options)
    const again = counted()
    expect(await readOtherProjectsUsage({ root: LEDGER_ROOT, since: SINCE }, { ...options, lines: again.lines })).toEqual(first)
    expect(again.opened).toEqual([])
    // From March 5: only S4's response; S2's files were last written on March 4 and are not opened.
    const later = counted()
    expect(await readOtherProjectsUsage({ root: LEDGER_ROOT, since: '2026-03-05T00:00:00.000Z' }, { ...options, cache: new TranscriptCache(), lines: later.lines })).toEqual(OTHER_RESPONSES.filter((record) => record.session === S4))
    expect(later.opened.some((file) => file.includes(S2))).toBe(false)
    // February's Session counts for a start before it.
    const all = await readOtherProjectsUsage({ root: LEDGER_ROOT, since: '2026-01-01T00:00:00.000Z' }, options)
    expect(all.map((record) => record.id)).toEqual(['msg_old', ...OTHER_RESPONSES.map((record) => record.id)])
  })

  it('a Claude home with no projects folder gives nothing', async () => {
    expect(await readOtherProjectsUsage({ root: LEDGER_ROOT, since: SINCE }, { env: { WORFY_CLAUDE_HOME: join(base, 'none') }, cache: new TranscriptCache() })).toEqual([])
  })
})
