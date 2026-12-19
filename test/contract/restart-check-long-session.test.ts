// The check of a Session a restart cut off reads only the end of a long transcript and the Subagents written in the
// cut-off turn (src/main/agent/continuity.ts, claudeTranscript; src/main/claude-home/tail.ts, lastLinesOf). Read whole,
// a Session of 383 MB with 2,800 Subagents held more than the main process's heap: worfy crashed at every start.
import { mkdirSync, mkdtempSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeTranscript, cutOffTurn, SUBAGENT_WRITTEN_MARGIN_MS } from '../../src/main/agent/continuity'
import { lastLinesOf } from '../../src/main/claude-home/tail'
import { parseTranscriptLines } from '../../src/shared/transcript/parse'
import { removeTestTree } from '../remove'

const MINUTE = 60_000
let scratch: string

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-restart-check-')))
})

afterEach(() => {
  removeTestTree(scratch)
})

const stamp = (minutesAgo: number): string => new Date(Date.now() - minutesAgo * MINUTE).toISOString()
const record = (extra: Record<string, unknown>, minutesAgo: number): string =>
  JSON.stringify({ isSidechain: false, timestamp: stamp(minutesAgo), cwd: scratch, sessionId: 'S', ...extra })
const said = (text: string, minutesAgo: number): string => record({ type: 'user', message: { role: 'user', content: text } }, minutesAgo)
const call = (id: string, minutesAgo: number): string =>
  record({ type: 'assistant', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: `echo ${id}` } }] } }, minutesAgo)
/** An answer of the model padded to about a kilobyte, so a few hundred of them span several windows. */
const filler = (index: number, minutesAgo: number): string =>
  record({ type: 'assistant', message: { id: `f-${index}`, role: 'assistant', content: [{ type: 'text', text: `step ${index} ${'x'.repeat(1000)}` }] } }, minutesAgo)

const fullRead = {
  lines: async (path: string) => (await readFile(path, 'utf8')).split('\n').filter((line) => line !== ''),
  names: async (dir: string) => readdir(dir).catch(() => []),
  parse: (lines: readonly string[]) => parseTranscriptLines(lines),
}

describe('lastLinesOf', () => {
  it('reads back only to the window that holds what is looked for', async () => {
    const lines = Array.from({ length: 3000 }, (_, index) => (index === 2500 ? 'MARK' : `line ${index} ${'y'.repeat(500)}`))
    const file = join(scratch, 'long.jsonl')
    writeFileSync(file, `${lines.join('\n')}\n`)
    const last = (await lastLinesOf(file, (window) => window.includes('MARK')))!
    expect(last.whole).toBe(false)
    expect(last.lines).toContain('MARK')
    expect(last.found).toContain('MARK')
    expect(last.lines.length).toBeLessThan(lines.length)
    // The lines read are the file's last ones, in order.
    expect(last.lines).toEqual(lines.slice(lines.length - last.lines.length))
  })

  it('gives the whole file when nothing is found, and stops at the bound', async () => {
    const lines = Array.from({ length: 2000 }, (_, index) => `line ${index} ${'z'.repeat(500)}`)
    const file = join(scratch, 'plain.jsonl')
    writeFileSync(file, `${lines.join('\n')}\n`)
    expect(await lastLinesOf(file, () => false)).toEqual({ lines, whole: true, found: null })
    const bounded = (await lastLinesOf(file, () => false, 300 * 1024))!
    expect(bounded.whole).toBe(false)
    expect(bounded.found).toBeNull()
    expect(bounded.lines.length).toBeLessThan(lines.length)
    expect(bounded.lines).toEqual(lines.slice(lines.length - bounded.lines.length))
  })

  it('past the bound still finds the window looked for, keeping only the lines within the bound', async () => {
    const lines = Array.from({ length: 2000 }, (_, index) => (index === 5 ? 'MARK' : `line ${index} ${'w'.repeat(500)}`))
    const file = join(scratch, 'marked-early.jsonl')
    writeFileSync(file, `${lines.join('\n')}\n`)
    const bounded = (await lastLinesOf(file, (window) => window.includes('MARK'), 300 * 1024))!
    expect(bounded.found).toContain('MARK')
    expect(bounded.lines).not.toContain('MARK')
    expect(bounded.whole).toBe(false)
  })

  it('reads a missing file as empty and whole', async () => {
    expect(await lastLinesOf(join(scratch, 'none.jsonl'), () => false)).toEqual({ lines: [], whole: true, found: null })
  })
})

describe('claudeTranscript of a long Session', () => {
  it('reads the cut-off turn from the end and only the Subagents written in it', async () => {
    const transcript = join(scratch, 'S.jsonl')
    const older = Array.from({ length: 2000 }, (_, index) => filler(index, 120))
    const lines = [said('the first task', 121), ...older, call('old-call', 100), said('the last task', 30), call('cut-call', 29), filler(9999, 28)]
    writeFileSync(transcript, `${lines.join('\n')}\n`)
    const folder = join(scratch, 'S', 'subagents')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'agent-old.jsonl'), `${record({ type: 'user', message: { role: 'user', content: 'old work' } }, 110)}\n`)
    writeFileSync(join(folder, 'agent-new.jsonl'), `${record({ type: 'user', message: { role: 'user', content: 'new work' } }, 29)}\n`)
    // The old Subagent's file was last written well before the cut-off turn began.
    const oldAt = new Date(Date.now() - 110 * MINUTE)
    utimesSync(join(folder, 'agent-old.jsonl'), oldAt, oldAt)

    const read: string[] = []
    const result = await claudeTranscript(async () => transcript, {
      ...fullRead,
      lines: async (path) => {
        read.push(path)
        return fullRead.lines(path)
      },
      last: lastLinesOf,
      modifiedAt: async (path) => statSync(path).mtimeMs,
    })
    expect(result).not.toBeNull()
    // The Session's own transcript is not read whole: only its end, and the turn's start is in it.
    expect(read).not.toContain(transcript)
    expect(result!.entries.length).toBeLessThan(parseTranscriptLines(lines).length)
    const whole = await claudeTranscript(async () => transcript, fullRead)
    expect(cutOffTurn(result!.entries)).toEqual(cutOffTurn(whole!.entries))
    // Only the Subagent written in the cut-off turn is read.
    expect(result!.subagents.map((subagent) => subagent.agentId)).toEqual(['new'])
    expect(whole!.subagents.map((subagent) => subagent.agentId)).toEqual(['new', 'old'])
  })

  it('in a turn longer than the bound, keeps the Subagents written since the turn began', async () => {
    const transcript = join(scratch, 'S.jsonl')
    const turn = Array.from({ length: 1500 }, (_, index) => filler(index, 60 - index / 100))
    writeFileSync(transcript, `${[said('old task', 200), said('the long task', 61), ...turn].join('\n')}\n`)
    const folder = join(scratch, 'S', 'subagents')
    mkdirSync(folder, { recursive: true })
    // Started early in the long turn and silent since: written before the lines the bound keeps, after the turn began.
    const early = join(folder, 'agent-early.jsonl')
    writeFileSync(early, `${record({ type: 'user', message: { role: 'user', content: 'early' } }, 59)}\n`)
    utimesSync(early, new Date(Date.now() - 59 * MINUTE), new Date(Date.now() - 59 * MINUTE))
    const before = join(folder, 'agent-before.jsonl')
    writeFileSync(before, `${record({ type: 'user', message: { role: 'user', content: 'before' } }, 150)}\n`)
    utimesSync(before, new Date(Date.now() - 150 * MINUTE), new Date(Date.now() - 150 * MINUTE))
    const result = await claudeTranscript(async () => transcript, {
      ...fullRead,
      last: (file, enough) => lastLinesOf(file, enough, 200 * 1024),
      modifiedAt: async (path) => statSync(path).mtimeMs,
    })
    expect(result!.entries.length).toBeLessThan(turn.length)
    expect(result!.subagents.map((subagent) => subagent.agentId)).toEqual(['early'])
  })

  it('reads as unreadable a transcript whose end cannot be read', async () => {
    const transcript = join(scratch, 'S.jsonl')
    writeFileSync(transcript, `${said('task', 1)}\n`)
    expect(await claudeTranscript(async () => transcript, { ...fullRead, last: async () => null })).toBeNull()
  })

  it('keeps a Subagent written within the margin before the turn', async () => {
    const transcript = join(scratch, 'S.jsonl')
    writeFileSync(transcript, `${[said('task', 10), call('c', 9)].join('\n')}\n`)
    const folder = join(scratch, 'S', 'subagents')
    mkdirSync(folder, { recursive: true })
    const file = join(folder, 'agent-edge.jsonl')
    writeFileSync(file, `${record({ type: 'user', message: { role: 'user', content: 'edge' } }, 10)}\n`)
    const edge = new Date(Date.now() - 10 * MINUTE - SUBAGENT_WRITTEN_MARGIN_MS / 2)
    utimesSync(file, edge, edge)
    const result = await claudeTranscript(async () => transcript, { ...fullRead, last: lastLinesOf, modifiedAt: async (path) => statSync(path).mtimeMs })
    expect(result!.subagents.map((subagent) => subagent.agentId)).toEqual(['edge'])
  })
})
