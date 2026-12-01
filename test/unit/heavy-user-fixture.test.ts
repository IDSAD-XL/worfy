// The heavy-user fixture of worfy-perf (test/contract/perf/heavy-user.ts, ticket 01): its sizes are the ones
// the spec names, one seed writes the same files, and the streaming writer stops with its scenario.
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { projectDirName } from '../../src/main/claude-home/registry'
import { HEAVY_USER, startStreaming, writeHeavyUser } from '../contract/perf/heavy-user'
import { removeTestTree } from '../remove'

const folders: string[] = []
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'worfy-heavy-user-'))
  folders.push(dir)
  return dir
}

afterAll(async () => {
  for (const dir of folders) await removeTestTree(dir)
})

/**
 * Every file of a fixture written under `root`: its path from `root` and the sha1 of its content,
 * with the folder itself — a new temporary one each time, named in the cwd of records and in the
 * folder names of projects/ — written as `<root>`.
 */
function hashes(root: string): Map<string, string> {
  const names = [root, projectDirName(root)]
  const neutral = (text: string): string => names.reduce((out, name) => out.split(name).join('<root>'), text)
  const out = new Map<string, string>()
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else out.set(neutral(relative(root, path)), createHash('sha1').update(neutral(readFileSync(path, 'utf8'))).digest('hex'))
    }
  }
  walk(root)
  return out
}

/** A fixture of `seed` at `scale` in a folder of its own: the hashes of its files. */
function written(seed: number, scale: number): Map<string, string> {
  const root = folder()
  writeHeavyUser(root, { seed, scale })
  return hashes(root)
}

const within = (value: number, target: number): void => {
  expect(value).toBeGreaterThanOrEqual(target * 0.95)
  expect(value).toBeLessThanOrEqual(target * 1.05)
}

/**
 * The heavy user of the spec (owner's answer Q1), written out here rather than read from the
 * generator: a generator shrunk until a budget passes must fail this test.
 */
const SPEC = { transcriptBytes: 142 * 1024 * 1024, subagents: 1700, projects: 30, tickets: 500 } as const

describe('the heavy-user fixture', () => {
  it('holds a transcript of about 142 MB, about 1700 Subagents, 30 Projects and about 500 Tickets', () => {
    const user = writeHeavyUser(folder(), { seed: 1 })
    within(statSync(user.session.transcript).size, SPEC.transcriptBytes)
    expect(user.session.transcriptBytes).toBe(statSync(user.session.transcript).size)
    const names = readdirSync(user.session.subagents)
    within(names.filter((name) => name.endsWith('.jsonl')).length, SPEC.subagents)
    within(names.filter((name) => name.endsWith('.meta.json')).length, SPEC.subagents)
    expect(user.projects).toHaveLength(SPEC.projects)
    // Each Project has its folder of transcripts in the Claude home, under projects/.
    expect(new Set(user.projects.map((project) => project.transcripts)).size).toBe(SPEC.projects)
    expect(readdirSync(join(user.claudeHome, 'projects'))).toHaveLength(SPEC.projects)
    within(user.workflow.tickets, SPEC.tickets)
    const ticketFiles = user.workflow.epics.flatMap((epic) => readdirSync(join(user.workflow.root, '.scratch', epic, 'issues')))
    within(ticketFiles.length, SPEC.tickets)
    expect(user.workflow.epics.length).toBeGreaterThan(1)
    expect(user.workflow.branches.length).toBeGreaterThan(0)
    expect(user.session.running).toHaveLength(HEAVY_USER.running)
    // The Session is registered as running: the readers ask its process.
    expect(readdirSync(join(user.claudeHome, 'sessions'))).toEqual([`${user.session.pid}.json`])
  })

  it('writes the same files from the same seed and other files from another', () => {
    const scale = 0.02
    const first = written(7, scale)
    const again = written(7, scale)
    const other = written(8, scale)
    expect(first.size).toBeGreaterThan(100)
    expect(again).toEqual(first)
    expect(other).not.toEqual(first)
  })

  it('streams records into the Session and its running Subagents until it is stopped', async () => {
    const user = writeHeavyUser(folder(), { seed: 3, scale: 0.01 })
    const files = [user.session.transcript, ...user.session.running.map((agentId) => join(user.session.subagents, `agent-${agentId}.jsonl`))]
    const sizes = () => files.map((file) => statSync(file).size)
    const before = sizes()
    const streaming = startStreaming(user, 20)
    await new Promise((resolve) => setTimeout(resolve, 200))
    const { records } = await streaming.stop()
    const stopped = sizes()
    expect(records).toBeGreaterThanOrEqual(files.length)
    expect(records % files.length).toBe(0)
    stopped.forEach((size, n) => expect(size).toBeGreaterThan(before[n]!))
    // Nothing is appended after stop().
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(sizes()).toEqual(stopped)
  })
})
