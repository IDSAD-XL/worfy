// scripts/agent-cost.mjs: the cost of the agents by role and the prompt cache rewritten after an
// idle pause, from Claude Code transcripts. The fixture (test/fixtures/agent-cost/project/) is one
// main session and two of its subagents on 2026-10-20, all on claude-opus-5-5:
//   - s-main.jsonl, the Orchestrator: msg_m3 comes 6 min after msg_m2 and writes most of its context
//     to the cache; msg_m4 comes 4 min after msg_m3 and is written twice (two content blocks, the
//     output count grows from 10 to 300); msg_m5 comes 6 min after msg_m4 but reads its context
//     from the cache;
//   - subagents/agent-aimpl.jsonl with meta.json of agentType worfy:implementer: msg_i2 comes 7 min
//     after msg_i1 and writes 25k tokens to the 1-hour cache;
//   - subagents/agent-arev.jsonl without meta.json: the first line of its brief says "Review".
// The by-ticket fixture (test/fixtures/agent-cost/by-ticket/) is one main session and four of its
// subagents on 2026-10-21, all on claude-opus-5-5:
//   - s-wave.jsonl, the Orchestrator: msg_o1 before any Wave; then the command
//     `/worfy:epic-wave tickets 01, 02 of epic demo-epic`; msg_o2 and msg_o3 after it, with a tool
//     result between them that quotes another wave command (not a Wave start); then a second
//     command `/worfy:epic-wave tickets 02 of epic demo-epic` and msg_o4 after it;
//   - agent-aimpl1, implementer of demo-epic/01 (first line of the brief): reads src/a.ts and
//     src/b.ts (msg_a1, msg_a2), then edits in msg_a3, written on two lines (text, then the Edit),
//     then reads src/z.ts (msg_a4);
//   - agent-ascout, scout of demo-epic/02 (a `Ticket:` line): reads /repo/src/a.ts and src/c.ts;
//     its own implementer reading src/c.ts later is not a file read "earlier";
//   - agent-aimpl2, implementer of demo-epic/02 (named on the second line of the brief): reads
//     src/a.ts with Read, then src/c.ts and src/b.ts with one shell command (msg_b2), then writes
//     src/c.ts; ticket 01's implementer read src/a.ts and src/b.ts before it;
//   - agent-aimpl3, a rework round of demo-epic/01 that only runs the shell, no Edit or Write;
//   - agent-adocs, without meta.json and without a ticket in its brief.
// The waits fixture (test/fixtures/agent-cost/waits/, synthetic) is one main session and one
// implementer on 2026-10-22, all on claude-opus-5-5. s-wait.jsonl, the Orchestrator, one response a
// minute: msg_w1 after a prompt starts a background command; msg_w2 after the tool result that says
// it started; msg_w3 after the notice "Background command … completed", written on two lines, the
// second calls `gh pr checks 12 --watch`; msg_w4 after the result of that CI wait and a meta line;
// msg_w5 after an ordinary tool result; msg_w6 after the notice 'Agent "impl-t1" finished'; msg_w7
// after 'Monitor event: "gate verdict"' (a Monitor's notice of one event); msg_w8 after a prompt;
// msg_w9 after two notices, a subagent finished and a background command completed; msg_w10 after
// "2 background agents didn't finish …", and it starts `gh run watch 99` in the background; msg_w11
// after the tool result that says it started; msg_w12 after its notice "Background command …
// completed". agent-await, the implementer, also answers a background command notice: --waits
// counts the Orchestrator only.
// The idle fixture (test/fixtures/agent-cost/idle/, synthetic) is one main session, three
// implementers and a reviewer, all on claude-opus-5-5:
//   - s-idle.jsonl, the Orchestrator on the 1-hour cache: msg_m2 comes 30 min after msg_m1 and reads
//     its whole context (its input of 50 makes the context it lost negative, counted as none);
//   - agent-ai1: msg_a3 comes 10 min after msg_a2 and msg_a4 7 min after msg_a3, each rewrites its
//     context; msg_a6 comes 80 min after msg_a5 (over an hour); msg_a7 comes 11 min after msg_a6,
//     reads 1300 of the 1401 tokens msg_a6 had and writes 10, so a 1-hour cache keeps only those 10;
//   - agent-ai2: msg_b2 comes 6 min after msg_b1 and msg_b3 exactly 60 min after msg_b2, both
//     rewrite their context;
//   - agent-ai3 on 2026-10-24, one response; agent-arv, the reviewer, two responses 2 min apart.
// The report runs in this process: spawning the script takes seconds on a loaded Windows runner.
// Two tests spawn it, once each: the one that checks it writes nothing and the missing folder.
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { projectDirName } from '../../src/main/claude-home/project-dir'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'

const SCRIPT = join(import.meta.dirname, '..', '..', 'scripts', 'agent-cost.mjs')
const FIXTURE = join(import.meta.dirname, '..', 'fixtures', 'agent-cost', 'project')
const BY_TICKET = join(import.meta.dirname, '..', 'fixtures', 'agent-cost', 'by-ticket')
const WAITS = join(import.meta.dirname, '..', 'fixtures', 'agent-cost', 'waits')
const IDLE = join(import.meta.dirname, '..', 'fixtures', 'agent-cost', 'idle')

type RoleName = 'orchestrator' | 'implementer' | 'reviewer' | 'scout' | 'other'
interface Role {
  calls: number
  cost: number
  share: number
}
interface Report {
  transcripts: number
  calls: number
  duplicates: number
  cost: number
  roles: Record<RoleName, Role>
  idleRewrite: { calls: number; cost: number; share: number; byRole: Record<RoleName, { calls: number; cost: number }> }
  orchestratorContext: { calls: number; meanContext: number; meanCacheRead: number }
  startContext: Record<Exclude<RoleName, 'orchestrator'>, { agents: number; median: number; mean: number; byDay: Record<string, { agents: number; median: number }> }>
  unpricedModels: string[]
}
interface Part {
  tokens: number
  cost: number
}
interface TicketRow extends Part {
  ticket: string | null
  orchestrator: Part
  scout: Part & { agents: number }
  noEdit: Part & { agents: number }
  beforeFirstEdit: Part & { agents: number; filesRead: number; filesReadEarlier: number }
  scoutingShare: Part
}
type Deps = { env: Record<string, string | undefined>; home: string; cwd: string; now?: () => number; out: (text: string) => void; err: (line: string) => void }
interface AgentCost {
  agentCost: (args: string[], deps: Deps) => Promise<number>
  ticketOf: (brief: string) => string | null
  waveTickets: (text: string) => string[] | null
  shellReads: (command: string) => string[]
  parseArgs: (args: string[]) => unknown
  defaultTranscriptFolders: (env: Record<string, string | undefined>, home: string, root: string) => string[]
  roleOf: (agent: { subagent: boolean; agentType?: string; name?: string; description?: string; brief?: string }) => string
  ciWait: (command: string) => boolean
  dataFolder: (env: Record<string, string | undefined>, home: string, platform: string) => string
}
const { agentCost, parseArgs, ticketOf, waveTickets, shellReads, defaultTranscriptFolders, roleOf, ciWait, dataFolder } = (await import(pathToFileURL(SCRIPT).href)) as AgentCost

const dirs: string[] = []
const locked: string[] = []
afterEach(() => {
  for (const dir of locked.splice(0)) unlock(dir)
  for (const dir of dirs.splice(0)) removeTestTree(dir)
})

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-agent-cost-')))
  dirs.push(dir)
  return dir
}

const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'CLAUDE_CONFIG_DIR'))

/** Runs the script under the real node (test/script-node.ts). */
function run(args: string[], options: { cwd?: string; env?: Record<string, string> } = {}): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(scriptNode(), [SCRIPT, ...args], {
    cwd: options.cwd,
    encoding: 'utf8',
    env: { ...inherited, ...options.env },
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

async function report(args: string[] = []): Promise<Report> {
  const result = await inProcess(['--transcripts', FIXTURE, '--json', ...args])
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  return JSON.parse(result.stdout) as Report
}

/** Dollars of a response at claude-opus-5-5's prices: input 4, output 20, read 0.2, write 5 / 8. */
const opus = (input: number, output: number, read: number, write5m: number, write1h = 0): number =>
  (input * 4 + output * 20 + read * 0.2 + write5m * 5 + write1h * 8) / 1e6

describe('agent-cost on the fixture', () => {
  it('counts a cache write after a 6 min pause as a rewrite, and not one after 4 min or one that reads its context', async () => {
    const r = await report()
    expect(r.idleRewrite.calls).toBe(2)
    expect(r.idleRewrite.byRole.orchestrator).toEqual({ calls: 1, cost: expect.closeTo(opus(0, 0, 0, 12000), 9) })
    expect(r.idleRewrite.byRole.implementer).toEqual({ calls: 1, cost: expect.closeTo(opus(0, 0, 0, 0, 25000), 9) })
    expect(r.idleRewrite.share).toBeCloseTo(r.idleRewrite.cost / r.cost, 9)
  })

  it('counts a response written on two lines once, with its final output count', async () => {
    const r = await report()
    expect(r.duplicates).toBe(1)
    expect(r.calls).toBe(9)
    expect(r.roles.orchestrator.calls).toBe(5)
    const orchestrator = opus(3, 100, 0, 10000) + opus(2, 50, 10000, 500) + opus(1, 40, 0, 12000) + opus(1, 300, 0, 13000) + opus(1, 20, 20000, 1000)
    expect(r.roles.orchestrator.cost).toBeCloseTo(orchestrator, 9)
    expect(r.orchestratorContext).toEqual({ calls: 5, meanContext: (10003 + 10502 + 12001 + 13001 + 21001) / 5, meanCacheRead: 30000 / 5 })
  })

  it('takes the implementer role from the subagent transcript and the reviewer role from the brief', async () => {
    const r = await report()
    expect(r.roles.implementer.calls).toBe(3)
    expect(r.roles.reviewer.calls).toBe(1)
    expect(r.roles.other.calls).toBe(0)
    expect(r.startContext.implementer).toEqual({ agents: 1, median: 28003, mean: 28003, byDay: { '2026-10-20': { agents: 1, median: 28003 } } })
    expect(r.startContext.reviewer.median).toBe(15005)
    expect(r.unpricedModels).toEqual([])
  })

  it('measures the pause from a response before --since, and leaves out a subagent that started before it', async () => {
    const r = await report(['--since', '2026-10-20T10:08:00Z', '--until', '2026-10-20'])
    expect(r.calls).toBe(5)
    expect(r.idleRewrite.calls).toBe(1)
    expect(r.idleRewrite.byRole.implementer.calls).toBe(1)
    expect(r.startContext.implementer.agents).toBe(0)
    expect((await report(['--until', '2026-10-19'])).calls).toBe(0)
  })

  it('prints the table without --json', async () => {
    const result = await inProcess(['--transcripts', FIXTURE])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Cache rewritten after a pause > 5 min: 2 responses')
    expect(result.stdout).toMatch(/^implementer\s+3\s/m)
  })

  it('writes nothing: it runs in a read-only copy of the fixture with HOME there', () => {
    const dir = tempDir()
    const copy = join(dir, 'project')
    cpSync(FIXTURE, copy, { recursive: true })
    const before = snapshot(dir)
    lock(dir)
    locked.push(dir)
    const result = run(['--transcripts', 'project', '--json'], { cwd: dir, env: { HOME: dir, USERPROFILE: dir } })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect((JSON.parse(result.stdout) as Report).calls).toBe(9)
    expect(snapshot(dir)).toEqual(before)
  })

  // One spawn per test: a loaded Windows runner takes seconds to start a process.
  it('refuses a wrong argument and a missing folder with exit code 2', async () => {
    expect(() => parseArgs(['--since', 'yesterday'])).toThrow('not a date: yesterday')
    expect(() => parseArgs(['--bogus'])).toThrow('unknown argument: --bogus')
    expect((await inProcess(['--since', 'yesterday'])).status).toBe(2)
    expect((await inProcess(['--bogus'])).status).toBe(2)
    const missing = run(['--transcripts', join(tempDir(), 'none')])
    expect(missing.status).toBe(2)
    expect(missing.stderr).toContain('no transcripts folder')
  })
})

async function inProcess(args: string[]): Promise<{ status: number; stdout: string; stderr: string }> {
  let stdout = ''
  let stderr = ''
  const deps: Deps = { env: {}, home: tempDir(), cwd: process.cwd(), out: (text) => (stdout += text), err: (line) => (stderr += `${line}\n`) }
  const status = await agentCost(args, deps)
  return { status, stdout, stderr }
}

async function byTicket(): Promise<Report & { tickets: TicketRow[] }> {
  const result = await inProcess(['--transcripts', BY_TICKET, '--json', '--by-ticket'])
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  return JSON.parse(result.stdout) as Report & { tickets: TicketRow[] }
}

/** The three rows of the by-ticket fixture: demo-epic/01, demo-epic/02 and the one without a ticket. */
async function threeRows(): Promise<[TicketRow, TicketRow, TicketRow]> {
  const [one, two, none, ...rest] = (await byTicket()).tickets
  if (one === undefined || two === undefined || none === undefined || rest.length > 0) throw new Error('the by-ticket fixture gives three rows')
  return [one, two, none]
}

/** Tokens of a response: input + output + cache read + cache write. */
const tokens = (input: number, output: number, read: number, write: number): number => input + output + read + write

describe('agent-cost --by-ticket on the by-ticket fixture', () => {
  it('gives two tickets and the row without a ticket, and the rows add up to the total without --by-ticket', async () => {
    const r = await byTicket()
    expect(r.tickets.map((row) => row.ticket)).toEqual(['demo-epic/01', 'demo-epic/02', null])
    const plain = await inProcess(['--transcripts', BY_TICKET, '--json'])
    expect(plain.status).toBe(0)
    const total = JSON.parse(plain.stdout) as Report & { tickets?: unknown }
    expect(total.tickets).toBeUndefined()
    expect(r.tickets.reduce((sum, row) => sum + row.cost, 0)).toBeCloseTo(total.cost, 9)
    expect(r.cost).toBeCloseTo(total.cost, 9)
    expect(r.tickets.reduce((sum, row) => sum + row.tokens, 0)).toBe(241335 + tokens(2, 50, 12100, 500))
  })

  it('splits the Orchestrator evenly between the tickets of a Wave, from the wave command on until the next one', async () => {
    const [one, two, none] = await threeRows()
    const wave = tokens(2, 200, 10000, 2000) + tokens(2, 100, 12000, 0)
    expect(one.orchestrator.tokens).toBe(wave / 2)
    // msg_o4 comes after the second wave command, which names demo-epic/02 alone.
    expect(two.orchestrator.tokens).toBe(wave / 2 + tokens(2, 50, 12100, 500))
    expect(two.orchestrator.cost).toBeCloseTo((opus(2, 200, 10000, 2000) + opus(2, 100, 12000, 0)) / 2 + opus(2, 50, 12100, 500), 9)
    expect(none.orchestrator.tokens).toBe(tokens(1, 100, 0, 10000))
    expect(none.tokens).toBe(tokens(1, 100, 0, 10000) + tokens(4, 700, 5000, 9000))
    expect(one.orchestrator.cost + two.orchestrator.cost).toBeCloseTo(opus(2, 200, 10000, 2000) + opus(2, 100, 12000, 0) + opus(2, 50, 12100, 500), 9)
  })

  it('counts the scout of a ticket and its implementer up to the first Edit or Write', async () => {
    const [one, two] = await threeRows()
    expect(one.scout).toEqual({ agents: 0, tokens: 0, cost: 0 })
    expect(two.scout).toEqual({ agents: 1, tokens: tokens(2, 60, 0, 15000) + tokens(1, 400, 15000, 1000), cost: expect.closeTo(opus(2, 60, 0, 15000) + opus(1, 400, 15000, 1000), 9) })
    // msg_a3 carries the Edit only on its second line: it is the first edit, and msg_a4 comes after it.
    expect(one.beforeFirstEdit).toEqual({
      agents: 1,
      tokens: tokens(3, 50, 0, 20000) + tokens(1, 40, 20000, 3000),
      cost: expect.closeTo(opus(3, 50, 0, 20000) + opus(1, 40, 20000, 3000), 9),
      filesRead: 2,
      filesReadEarlier: 0,
    })
    expect(two.beforeFirstEdit).toMatchObject({ agents: 1, tokens: tokens(3, 30, 0, 18000) + tokens(1, 30, 18000, 2000), filesRead: 3, filesReadEarlier: 2 })
    expect(two.scoutingShare.tokens).toBeCloseTo((two.scout.tokens + two.beforeFirstEdit.tokens) / two.tokens, 12)
    expect(two.scoutingShare.cost).toBeCloseTo((two.scout.cost + two.beforeFirstEdit.cost) / two.cost, 12)
  })

  it('keeps an implementer that never calls Edit or Write out of the time before the first edit', async () => {
    const [one, two] = await threeRows()
    expect(one.noEdit).toEqual({ agents: 1, tokens: tokens(2, 80, 10000, 1000), cost: expect.closeTo(opus(2, 80, 10000, 1000), 9) })
    expect(two.noEdit).toEqual({ agents: 0, tokens: 0, cost: 0 })
    expect(one.beforeFirstEdit.agents).toBe(1)
    expect(one.tokens).toBe(tokens(3, 50, 0, 20000) + tokens(1, 40, 20000, 3000) + tokens(1, 300, 23000, 500) + tokens(1, 20, 23500, 100) + tokens(2, 80, 10000, 1000) + one.orchestrator.tokens)
  })

  it('prints a table row per ticket without --json', async () => {
    const result = await inProcess(['--transcripts', BY_TICKET, '--by-ticket'])
    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/^demo-epic\/02\s/m)
    expect(result.stdout).toMatch(/^\(no ticket\)\s/m)
  })
})

interface WaitPart {
  calls: number
  tokens: number
  cost: number
}
interface Waits extends WaitPart {
  orchestratorCalls: number
  orchestratorTokens: number
  share: number
  tokenShare: number
  byKind: { background: WaitPart; ci: WaitPart; agent: WaitPart }
}

/** The four responses right after a background command or a Monitor event: msg_w3, msg_w7, msg_w9, msg_w12. */
const BACKGROUND = tokens(2, 30, 1200, 50) + tokens(1, 35, 1600, 0) + tokens(1, 55, 1800, 0) + tokens(1, 85, 2100, 0)
const BACKGROUND_COST = opus(2, 30, 1200, 50) + opus(1, 35, 1600, 0) + opus(1, 55, 1800, 0) + opus(1, 85, 2100, 0)

async function waits(args: string[] = []): Promise<Report & { waits: Waits }> {
  const result = await inProcess(['--transcripts', WAITS, '--json', '--waits', ...args])
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  return JSON.parse(result.stdout) as Report & { waits: Waits }
}

describe('agent-cost --waits on the waits fixture', () => {
  it('counts an Orchestrator response right after a background command or a Monitor event as a wait, and one after an ordinary tool result or a prompt as none', async () => {
    const r = await waits()
    expect(r.waits.byKind.background).toEqual({ calls: 4, tokens: BACKGROUND, cost: expect.closeTo(BACKGROUND_COST, 9) })
    expect(r.waits.orchestratorCalls).toBe(12)
  })

  it('a response after a background command and a subagent at once counts as a wait', async () => {
    const r = await waits(['--since', '2026-10-22T09:19:30Z', '--until', '2026-10-22T09:20:30Z'])
    expect(r.waits).toMatchObject({ orchestratorCalls: 1, calls: 1, byKind: { background: { calls: 1 }, agent: { calls: 0 } } })
  })

  it('a CI wait run in the background counts once, by its notice, not by the tool result that says it started', async () => {
    const started = await waits(['--since', '2026-10-22T09:23:30Z', '--until', '2026-10-22T09:24:30Z'])
    expect(started.waits).toMatchObject({ orchestratorCalls: 1, calls: 0, byKind: { ci: { calls: 0 } } })
    const ended = await waits(['--since', '2026-10-22T09:25:30Z'])
    expect(ended.waits).toMatchObject({ orchestratorCalls: 1, calls: 1, byKind: { background: { calls: 1 }, ci: { calls: 0 } } })
  })

  it('a notice that background agents of the previous session did not finish is a subagent notice, not a wait', async () => {
    const r = await waits(['--since', '2026-10-22T09:21:30Z', '--until', '2026-10-22T09:22:30Z'])
    expect(r.waits).toMatchObject({ orchestratorCalls: 1, calls: 0, byKind: { agent: { calls: 1 } } })
  })

  it('counts the response after the result of a CI wait (gh pr checks --watch) as a wait, past a meta line between them', async () => {
    const r = await waits()
    expect(r.waits.byKind.ci).toEqual({ calls: 1, tokens: tokens(1, 40, 1300, 0), cost: expect.closeTo(opus(1, 40, 1300, 0), 9) })
  })

  it('keeps a response after a subagent finished apart, out of the waits, and leaves the subagents out', async () => {
    const r = await waits()
    expect(r.waits.byKind.agent).toEqual({ calls: 2, tokens: tokens(1, 25, 1500, 0) + tokens(1, 65, 1900, 0), cost: expect.closeTo(opus(1, 25, 1500, 0) + opus(1, 65, 1900, 0), 9) })
    const waited = BACKGROUND + tokens(1, 40, 1300, 0)
    expect(r.waits).toMatchObject({ calls: 5, tokens: waited, share: 5 / 12 })
    expect(r.waits.tokenShare).toBeCloseTo(waited / r.waits.orchestratorTokens, 9)
    expect(r.roles.implementer.calls).toBe(2)
  })

  it('keeps to the period', async () => {
    const r = await waits(['--until', '2026-10-22T09:10:00Z'])
    expect(r.waits).toMatchObject({ orchestratorCalls: 4, calls: 2 })
  })

  it('is absent without --waits, and prints its lines in the table', async () => {
    expect((await report()) as Report & { waits?: Waits }).not.toHaveProperty('waits')
    const result = await inProcess(['--transcripts', WAITS, '--waits'])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Orchestrator waits: 5 of 12 responses (41.7%)')
    expect(result.stdout).toMatch(/background command or Monitor\s+4\b/)
  })

  it('a CI wait is gh pr checks --watch or gh run watch, not a plain gh pr checks', () => {
    expect(ciWait('gh pr checks 12 --watch')).toBe(true)
    expect(ciWait('cd repo && gh run watch 4711 --exit-status')).toBe(true)
    expect(ciWait('gh pr checks 12 --json name,bucket')).toBe(false)
    expect(ciWait('git status --watch')).toBe(false)
  })
})

describe('ticketOf', () => {
  it('reads the ticket from the first line, then a Ticket: line, then the first lines of the brief', () => {
    expect(ticketOf('Implement ticket 39 of epic `worfy-throughput` in the repo.')).toBe('worfy-throughput/39')
    expect(ticketOf('Review PR #688 (IDSAD-XL/worfy, ticket worfy-harness 51) through the lens')).toBe('worfy-harness/51')
    expect(ticketOf('Второй круг review PR #691, ticket 3 эпика worfy-browser.')).toBe('worfy-browser/03')
    expect(ticketOf('Repo worktree: /x/.claude/worktrees/c (branch worfy-canvas/18, PR #647)')).toBe('worfy-canvas/18')
    expect(ticketOf('Review PR #498 (worfy-windows ticket 40: pin node-pty)')).toBe('worfy-windows/40')
    expect(ticketOf('Lens: correctness.\nTicket: .scratch/worfy-browser/issues/01-прототип.md')).toBe('worfy-browser/01')
    expect(ticketOf('Goal: ticket demo 01 - add the button.')).toBe('demo/01')
    expect(ticketOf('Lens: correctness.\nRead the PR first.\nTicket worfy-ui 27 is the source.')).toBe('worfy-ui/27')
    expect(ticketOf('Review worfy-ui 05 first.\nTicket: worfy-ui/27')).toBe('worfy-ui/05')
    expect(ticketOf('Lens: correctness, depth high, round 2.\nRepo: /repo, Claude Code 2.1.289')).toBe(null)
    expect(ticketOf('PR #1 of IDSAD-XL/worfy, ADR-0075 and round-2 gate')).toBe(null)
    expect(ticketOf('Lens: correctness.\nRead .scratch/worfy-ui/issues/27-pointer.md first.')).toBe('worfy-ui/27')
  })

  it('takes no ticket from a line of the first lines that only mentions one: a branch, a commit, test output', () => {
    const brief = [
      'Repository: /repo. Read the profile first.',
      'Worktree /repo/.claude/worktrees/x on branch worfy-mvp/11.',
      'Test output: blocks:worfy-mvp/11->16 failed after commit "worfy-polish 41: tidy".',
      'Edits of open tickets (05, 11, worfy-polish 41) stay out of this change.',
    ].join('\n')
    expect(ticketOf(brief)).toBe(null)
  })

  it('reads a Ticket: line that comes after the first lines of the brief', () => {
    const lines = Array.from({ length: 8 }, (_, i) => `Step ${i + 1}: read the profile and the rules.`)
    expect(ticketOf([...lines, 'Ticket: worfy-ui/27'].join('\n'))).toBe('worfy-ui/27')
  })
})

describe('shellReads', () => {
  it('takes the files cat, head, tail and sed -n print, and not a write, a search or an edit', () => {
    expect(shellReads(`sed -n '1,40p' /w/src/c.ts && cat src/b.ts | head -n 5`)).toEqual(['/w/src/c.ts', 'src/b.ts'])
    expect(shellReads('cat > notes.md <<EOF')).toEqual([])
    expect(shellReads(`sed -i 's/a/b/' src/a.ts; grep -n x src/a.ts; tail -20 log.txt 2>/dev/null`)).toEqual([])
    expect(shellReads('head -n 30 "$F" README.md /dev/null')).toEqual(['README.md'])
  })
})

describe('waveTickets', () => {
  it('reads the wave command in both forms and nothing else', () => {
    const command = '<command-message>worfy:epic-wave</command-message>\n<command-name>/worfy:epic-wave</command-name>\n'
    expect(waveTickets(`${command}<command-args>tickets 21, 27 of epic worfy-harness</command-args>`)).toEqual(['worfy-harness/21', 'worfy-harness/27'])
    expect(waveTickets('/epic-wave Ticket-ы 11, 23 эпика worfy-daily')).toEqual(['worfy-daily/11', 'worfy-daily/23'])
    expect(waveTickets('/epic-wave волна 3 эпика worfy-daily')).toEqual([])
    expect(waveTickets('Please run /worfy:epic-wave tickets 01 of epic x later')).toBe(null)
  })
})

describe('roleOf', () => {
  it('reads agentType first, then the name and description, then the first line of the brief', () => {
    expect(roleOf({ subagent: false, agentType: 'worfy:reviewer' })).toBe('orchestrator')
    expect(roleOf({ subagent: true, agentType: 'worfy:implementer', name: 'verify-1' })).toBe('implementer')
    expect(roleOf({ subagent: true, agentType: 'worfy:scout' })).toBe('scout')
    expect(roleOf({ subagent: true, agentType: 'Explore' })).toBe('scout')
    expect(roleOf({ subagent: true, agentType: 'general-purpose', name: 'verify-27' })).toBe('reviewer')
    expect(roleOf({ subagent: true, agentType: 'general-purpose', name: 'impl-30' })).toBe('implementer')
    expect(roleOf({ subagent: true, name: 'docs-close-3', brief: 'Review PR #1' })).toBe('other')
    expect(roleOf({ subagent: true, brief: 'Implement ticket 07' })).toBe('implementer')
    expect(roleOf({ subagent: true, brief: 'Goal: write the docs' })).toBe('other')
  })
})

describe('defaultTranscriptFolders', () => {
  it('takes the folders of the repository and its worktrees from CLAUDE_CONFIG_DIR or ~/.claude', () => {
    const home = tempDir()
    const projects = join(home, '.claude', 'projects')
    for (const name of ['-repo-x', '-repo-x--claude-worktrees-a', '-repo-xy', '-other']) mkdirSync(join(projects, name), { recursive: true })
    expect(defaultTranscriptFolders({}, home, '/repo/x').sort()).toEqual([join(projects, '-repo-x'), join(projects, '-repo-x--claude-worktrees-a')])
    expect(defaultTranscriptFolders({ CLAUDE_CONFIG_DIR: join(home, 'none') }, home, '/repo/x')).toEqual([])
  })
})

/** Every path under `dir` with its size and modification time. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    const stat = statSync(path)
    out[path] = `${stat.size}:${stat.mtimeMs}`
  }
  return out
}

function lock(dir: string): void {
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) chmodSync(join(entry.parentPath, entry.name), entry.isDirectory() ? 0o555 : 0o444)
  chmodSync(dir, 0o555)
}

function unlock(dir: string): void {
  chmodSync(dir, 0o755)
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) chmodSync(join(entry.parentPath, entry.name), entry.isDirectory() ? 0o755 : 0o644)
}

interface IdleRole {
  agents: number
  agentsWithPause: number
  medianPauses: number
  pauses: number
  longPauses: number
  rewrite: { calls: number; cost: number }
  writeCost: number
  writeCost1h: number
  saving: number
}

async function idle(args: string[] = []): Promise<Report & { idle: Record<RoleName, IdleRole> }> {
  const result = await inProcess(['--transcripts', IDLE, '--json', '--idle', ...args])
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  return JSON.parse(result.stdout) as Report & { idle: Record<RoleName, IdleRole> }
}

/** Every cache write of the implementers in tokens, all at 5 minutes; and what a 1-hour cache keeps. */
const IMPL_WRITTEN = 1000 + 100 + 1200 + 1300 + 50 + 1400 + 10 + (500 + 600 + 700) + 500
// msg_a3 1100, msg_a4 1200, msg_a7 10, msg_b2 500, msg_b3 600: the previous context less what was read or sent uncached.
const IMPL_KEPT = 1100 + 1200 + 10 + 500 + 600

describe('agent-cost --idle on the idle fixture', () => {
  it('counts per agent the pauses of 5-60 min, 60 min included, and the pauses over an hour apart', async () => {
    const r = await idle()
    expect(r.idle.implementer).toMatchObject({ agents: 3, agentsWithPause: 2, medianPauses: 2, pauses: 5, longPauses: 1 })
    expect(r.idle.reviewer).toMatchObject({ agents: 1, agentsWithPause: 0, medianPauses: 0, pauses: 0, longPauses: 0 })
    expect(r.idle.scout).toMatchObject({ agents: 0, pauses: 0 })
  })

  it('counts the rewrites after a 5-60 min pause, not the one after an hour or a pause that read its context', async () => {
    const r = await idle()
    expect(r.idle.implementer.rewrite).toEqual({ calls: 4, cost: expect.closeTo(opus(0, 0, 0, 1200 + 1300 + 600 + 700), 9) })
    expect(r.idle.orchestrator).toMatchObject({ pauses: 1, rewrite: { calls: 0, cost: 0 } })
  })

  it('prices every write at 1 hour and reads what a 1-hour cache keeps over a 5-60 min pause', async () => {
    const r = await idle()
    const now = opus(0, 0, 0, IMPL_WRITTEN)
    const hour = opus(0, 0, IMPL_KEPT, 0, IMPL_WRITTEN - IMPL_KEPT)
    expect(r.idle.implementer.writeCost).toBeCloseTo(now, 9)
    expect(r.idle.implementer.writeCost1h).toBeCloseTo(hour, 9)
    expect(r.idle.implementer.saving).toBeCloseTo(now - hour, 9)
    expect(r.idle.reviewer.saving).toBeCloseTo(opus(0, 0, 0, 820) - opus(0, 0, 0, 0, 820), 9)
    expect(r.idle.orchestrator.saving).toBeCloseTo(0, 9)
    expect(r.idle.orchestrator.writeCost1h).toBeCloseTo(opus(0, 0, 0, 0, 2100), 9)
  })

  it('keeps to the period and measures a pause from the response before it', async () => {
    const day = await idle(['--until', '2026-10-23'])
    expect(day.idle.implementer).toMatchObject({ agents: 2, medianPauses: 2.5 })
    const one = await idle(['--since', '2026-10-23T10:10:00Z', '--until', '2026-10-23T10:12:00Z'])
    expect(one.idle.implementer).toMatchObject({ agents: 1, pauses: 1, rewrite: { calls: 1 } })
    expect(one.idle.implementer.writeCost1h).toBeCloseTo(opus(0, 0, 1100, 0, 100), 9)
    expect(one.idle.orchestrator.agents).toBe(0)
  })

  it('is absent without --idle, and prints a row per role with an agent in the table', async () => {
    expect((await report()) as Report & { idle?: unknown }).not.toHaveProperty('idle')
    const result = await inProcess(['--transcripts', IDLE, '--idle'])
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Pauses a 1-hour prompt cache keeps (5-60 min)')
    expect(result.stdout).toMatch(/\n {2}implementer +3 +2 +2 +5 +1 +4 /)
    expect(result.stdout).not.toMatch(/\n {2}scout /)
  })
})

// The calibrate fixture (test/fixtures/agent-cost/calibrate/, synthetic): a Claude config folder with two transcript
// folders and a worfy data folder. The 7-day window of data/limits.json resets at 2026-11-30T00:00Z, so it began at
// 2026-11-23T00:00Z; U = 0.58 was read at 2026-11-28T00:00Z. Every response is output only, so its weight is easy to read:
//   - config/projects/-work-repo, the folder --transcripts names: msg_a0 before the window start ($10, left out); msg_a1
//     in the window, written on two lines (output 20 000, then 50 000: $1); msg_a2 after the share was read ($10, left
//     out); its subagent agent-aimpl's msg_i1 ($1);
//   - config/projects/-other-repo: msg_b1 on claude-sonnet-5-5, 200 000 output at $10 per million ($2), and a later copy
//     of msg_i1, counted once, in the folder of its earliest copy;
//   - data/assistant/usage.json: an Assistant call before the window start ($5, left out) and one in it ($0.50).
// So W = $2 of this folder + $2 of the other one + $0.50 of the Assistant = $4.50, and k = 0.58 / 4.5.
const CALIBRATE = join(import.meta.dirname, '..', 'fixtures', 'agent-cost', 'calibrate')
const WORK_FOLDER = join(CALIBRATE, 'config', 'projects', '-work-repo')
const CALIBRATE_ENV = { CLAUDE_CONFIG_DIR: join(CALIBRATE, 'config'), WORFY_DATA_DIR: join(CALIBRATE, 'data') }
const READ_AT = Date.parse('2026-11-28T00:00:00Z')

interface Calibration {
  source: string
  utilization: number | null
  resetsAt: string | null
  since: string | null
  until: string | null
  /** All null when the window is not known: nothing is weighed then. */
  weight: { total: number | null; thisFolder: number | null; otherFolders: number | null; assistant: number | null }
  responses: { thisFolder: number | null; otherFolders: number | null; assistant: number | null }
  otherFolders: number
  estimate: boolean
  reason: string | null
  k: number | null
  low: number | null
  high: number | null
}

async function calibrate(args: string[], env: Record<string, string> = CALIBRATE_ENV): Promise<{ status: number; stdout: string; stderr: string }> {
  let stdout = ''
  let stderr = ''
  const deps = { env, home: tempDir(), cwd: process.cwd(), now: () => READ_AT, out: (text: string) => (stdout += text), err: (line: string) => (stderr += `${line}\n`) }
  const status = await agentCost(['--calibrate', ...args], deps)
  return { status, stdout, stderr }
}

async function calibration(args: string[], env?: Record<string, string>): Promise<Calibration> {
  const result = await calibrate([...args, '--json'], env)
  expect(result.stderr).toBe('')
  expect(result.status).toBe(0)
  return JSON.parse(result.stdout) as Calibration
}

describe('agent-cost --calibrate on the calibrate fixture', () => {
  it('reads U from limits.json of the data folder and gives W of this folder, the other folders and the Assistant, k and its spread', async () => {
    const c = await calibration(['--transcripts', WORK_FOLDER])
    expect(c).toMatchObject({ source: 'limits.json', utilization: 0.58, resetsAt: '2026-11-30T00:00:00.000Z', since: '2026-11-23T00:00:00.000Z', until: '2026-11-28T00:00:00.000Z', estimate: true, reason: null, otherFolders: 1 })
    expect(c.weight.thisFolder).toBeCloseTo(2, 9)
    expect(c.weight.otherFolders).toBeCloseTo(2, 9)
    expect(c.weight.assistant).toBeCloseTo(0.5, 9)
    expect(c.weight.total).toBeCloseTo(4.5, 9)
    expect(c.responses).toEqual({ thisFolder: 2, otherFolders: 1, assistant: 1 })
    expect(c.k).toBeCloseTo(0.58 / 4.5, 12)
    expect(c.low).toBeCloseTo(0.575 / 4.5, 12)
    expect(c.high).toBeCloseTo(0.585 / 4.5, 12)
  })

  it("leaves the transcripts of the Assistant's own Session out: usage.json counts its calls (worfy-polish ticket 371)", async () => {
    const dir = tempDir()
    cpSync(CALIBRATE, dir, { recursive: true })
    const data = realpathSync(join(dir, 'data'))
    const transcripts = join(dir, 'config', 'projects', projectDirName(join(data, 'assistant', 'session')))
    cpSync(join(dir, 'config', 'projects', '-other-repo'), transcripts, { recursive: true })
    const c = await calibration(['--transcripts', join(dir, 'config', 'projects', '-work-repo')], { CLAUDE_CONFIG_DIR: join(dir, 'config'), WORFY_DATA_DIR: data })
    expect(c.otherFolders).toBe(1)
    expect(c.weight.total).toBeCloseTo(4.5, 9)
  })

  it("without --transcripts neither report takes the Assistant's own Session for one of this repository, when worfy's data folder lies in it", async () => {
    const dir = tempDir()
    cpSync(CALIBRATE, dir, { recursive: true })
    const projects = join(dir, 'config', 'projects')
    // A data folder inside this repository, by its name alone: nothing is made there.
    const repository = join(import.meta.dirname, '..', '..')
    const data = join(repository, 'no-such-data')
    renameSync(join(projects, '-work-repo'), join(projects, projectDirName(repository)))
    cpSync(join(projects, '-other-repo'), join(projects, projectDirName(join(data, 'assistant', 'session'))), { recursive: true })
    const env = { CLAUDE_CONFIG_DIR: join(dir, 'config'), WORFY_DATA_DIR: data }
    const callsOf = async (...args: string[]): Promise<number> => {
      let out = ''
      expect(await agentCost(['--json', ...args], { env, home: dir, cwd: dir, out: (text) => (out += text), err: (line) => (out += line) }), out).toBe(0)
      return (JSON.parse(out) as Report).calls
    }
    const here = await callsOf('--transcripts', join(projects, projectDirName(repository)))
    // Named by hand it is read as any folder.
    expect(await callsOf('--transcripts', join(projects, projectDirName(join(data, 'assistant', 'session'))))).toBeGreaterThan(0)
    expect(await callsOf()).toBe(here)
    const c = await calibration(['--utilization', '58', '--resets-at', '2026-11-30T00:00:00Z'], env)
    expect(c.weight.thisFolder).toBeCloseTo(2, 9)
    expect(c.weight.otherFolders).toBeCloseTo(2, 9)
  })

  it('prints U, the window start, W, k and its spread, and no name of another folder', async () => {
    const result = await calibrate(['--transcripts', WORK_FOLDER])
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('U: 58% of the 7-day window, read 2026-11-28T00:00:00.000Z (limits.json)')
    expect(result.stdout).toContain('Window start: 2026-11-23T00:00:00.000Z (resets 2026-11-30T00:00:00.000Z)')
    expect(result.stdout).toContain('W: $4.50 at API list prices: this folder $2.00 (2 responses), 1 other folder $2.00 (1 response), Assistant $0.50 (1 call)')
    expect(result.stdout).toMatch(/^k: 0\.1289 of the window per API dollar \(0\.1278 \.\. 0\.1300 from rounding U to a whole percent\)$/m)
    expect(result.stdout).not.toContain('other-repo')
    expect(result.stdout).not.toContain('work-repo')
  })

  it('takes U and the reset time from --utilization and --resets-at, read now', async () => {
    const c = await calibration(['--transcripts', WORK_FOLDER, '--utilization', '58', '--resets-at', '2026-11-30T00:00:00Z'], { CLAUDE_CONFIG_DIR: CALIBRATE_ENV.CLAUDE_CONFIG_DIR, WORFY_DATA_DIR: tempDir() })
    expect(c).toMatchObject({ source: 'arguments', utilization: 0.58, until: '2026-11-28T00:00:00.000Z', estimate: true })
    expect(c.weight.assistant).toBe(0)
    expect(c.k).toBeCloseTo(0.58 / 4, 12)
  })

  it('takes every folder of the config as another folder without --transcripts when none is this repository', async () => {
    const c = await calibration([])
    expect(c.otherFolders).toBe(2)
    expect(c.weight.thisFolder).toBe(0)
    expect(c.weight.otherFolders).toBeCloseTo(4, 9)
    expect(c.k).toBeCloseTo(0.58 / 4.5, 12)
  })

  it('gives no estimate below 5 points or without a 7-day window, names the reason, and still exits 0', async () => {
    const below = await calibrate(['--transcripts', WORK_FOLDER, '--utilization', '4', '--resets-at', '2026-11-30T00:00:00Z'])
    expect(below.status).toBe(0)
    expect(below.stdout).toContain('No estimate: the window is used less than 5%')
    const none = await calibration(['--transcripts', WORK_FOLDER], { CLAUDE_CONFIG_DIR: CALIBRATE_ENV.CLAUDE_CONFIG_DIR, WORFY_DATA_DIR: tempDir() })
    expect(none).toMatchObject({ source: 'limits.json', estimate: false, reason: 'no-window', utilization: null, k: null })
    expect(none.weight).toEqual({ total: null, thisFolder: null, otherFolders: null, assistant: null })
    expect(none.responses).toEqual({ thisFolder: null, otherFolders: null, assistant: null })
  })

  it('gives no estimate, exit 0, when U was read after its window reset: from --resets-at in the past or from limits.json', async () => {
    const past = ['--transcripts', WORK_FOLDER, '--utilization', '50', '--resets-at', '2020-01-01']
    const table = await calibrate(past)
    expect(table.stderr).toBe('')
    expect(table.status).toBe(0)
    expect(table.stdout).toContain('No estimate: the share of the window, its reset time or its length is unknown, or the share was read outside the window')
    expect(table.stdout).not.toContain('W:')
    expect(table.stdout).not.toContain('Window start')
    const json = await calibration(past)
    expect(json).toMatchObject({ estimate: false, reason: 'no-window', k: null })
    expect(json.weight).toEqual({ total: null, thisFolder: null, otherFolders: null, assistant: null })
    expect(json.responses).toEqual({ thisFolder: null, otherFolders: null, assistant: null })
    const data = tempDir()
    const limits = JSON.parse(readFileSync(join(CALIBRATE_ENV.WORFY_DATA_DIR, 'limits.json'), 'utf8')) as { windows: { seven_day: { resetsAt: number; receivedAt: number } } }
    limits.windows.seven_day.receivedAt = limits.windows.seven_day.resetsAt * 1000 + 1
    writeFileSync(join(data, 'limits.json'), JSON.stringify(limits))
    const env = { CLAUDE_CONFIG_DIR: CALIBRATE_ENV.CLAUDE_CONFIG_DIR, WORFY_DATA_DIR: data }
    const stale = await calibrate(['--transcripts', WORK_FOLDER], env)
    expect(stale.status).toBe(0)
    expect(stale.stdout).toContain('No estimate: the share of the window')
    expect((await calibration(['--transcripts', WORK_FOLDER], env)).weight.total).toBeNull()
  })

  it('keeps the parent of a --transcripts subfolder among the other folders, without the subfolder counted twice', async () => {
    const c = await calibration(['--transcripts', join(WORK_FOLDER, 's-a')])
    expect(c.otherFolders).toBe(2)
    expect(c.weight.thisFolder).toBeCloseTo(1, 9)
    expect(c.weight.otherFolders).toBeCloseTo(3, 9)
    expect(c.weight.total).toBeCloseTo(4.5, 9)
    expect(c.responses).toEqual({ thisFolder: 1, otherFolders: 2, assistant: 1 })
  })

  it('counts a response in the folder of its earliest copy, also when that is another folder', async () => {
    // msg_i1 is written in -work-repo at 09:00:05 and in -other-repo at 09:00:06; here -other-repo is this folder.
    const c = await calibration(['--transcripts', join(CALIBRATE, 'config', 'projects', '-other-repo')])
    expect(c.weight.thisFolder).toBeCloseTo(2, 9)
    expect(c.weight.otherFolders).toBeCloseTo(2, 9)
    expect(c.responses).toEqual({ thisFolder: 1, otherFolders: 2, assistant: 1 })
  })

  it('refuses the options of the report with --calibrate, its own options without it, and half of --utilization and --resets-at', async () => {
    expect(() => parseArgs(['--calibrate', '--by-ticket'])).toThrow('--calibrate takes only --transcripts, --utilization, --resets-at and --json')
    expect(() => parseArgs(['--utilization', '50', '--resets-at', '2026-11-30'])).toThrow('--utilization and --resets-at need --calibrate')
    expect(() => parseArgs(['--calibrate', '--utilization', '50'])).toThrow('--utilization and --resets-at go together')
    expect(() => parseArgs(['--calibrate', '--utilization', 'half', '--resets-at', '2026-11-30'])).toThrow('--utilization needs a number from 0 to 100')
    expect((await calibrate(['--since', '2026-11-01'])).status).toBe(2)
  })

  it('takes the data folder from WORFY_DATA_DIR, else the packaged app folder of the platform', () => {
    expect(dataFolder({ WORFY_DATA_DIR: CALIBRATE_ENV.WORFY_DATA_DIR }, '/home/owner', 'darwin')).toBe(CALIBRATE_ENV.WORFY_DATA_DIR)
    expect(dataFolder({}, '/Users/owner', 'darwin')).toBe('/Users/owner/Library/Application Support/worfy')
    expect(dataFolder({ APPDATA: 'C:\\Users\\owner\\AppData\\Roaming' }, 'C:\\Users\\owner', 'win32')).toBe('C:\\Users\\owner\\AppData\\Roaming\\worfy')
    expect(dataFolder({}, 'C:\\Users\\owner', 'win32')).toBe('C:\\Users\\owner\\AppData\\Roaming\\worfy')
    expect(dataFolder({ APPDATA: 'D:\\Roaming' }, 'C:\\Users\\owner', 'win32')).toBe('D:\\Roaming\\worfy')
    expect(dataFolder({ APPDATA: 'Roaming' }, 'C:\\Users\\owner', 'win32')).toBe('C:\\Users\\owner\\AppData\\Roaming\\worfy')
  })
})
