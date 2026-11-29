// A done mark that waits in the docs queue of the Harness's `land` (worfy-dev-speed ticket 04), end to end on worfy's
// side: the real harness/bin/epic-status reads the queue and prints "donePending", the schema keeps it, the reader
// carries it — from the checkout and from a Ticket's worktree branch — and the Wave rules read it: the Ticket is not in
// work, and its dependant is ready.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyBranches, parseEpicStatus, readBranches, readCheckout } from '../../src/main/workflow/reader'
import { inWork, readyWave, waveNumbers } from '../../src/shared/workflow/waves'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'

const EPIC_STATUS = join(import.meta.dirname, '../../harness/bin/epic-status')

let dir = ''
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'done-pending-')))
})
afterEach(async () => {
  await removeTestTree(dir)
})

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A repository with Tickets e 01 (done), 02 (claimed) and 03 (open, after 02), and a docs queue whose entry is PR #41, Ticket e 02. */
function world(): { repo: string; env: NodeJS.ProcessEnv } {
  const repo = join(dir, 'repo')
  const issues = join(repo, '.scratch', 'e', 'issues')
  mkdirSync(issues, { recursive: true })
  const ticket = (name: string, status: string, blocked: string) =>
    writeFileSync(join(issues, `${name}.md`), [`# ${name}`, '', 'Type: task', `Status: ${status}`, `Blocked by: ${blocked}`, '', '## What happens', '', 'Text.', ''].join('\n'))
  ticket('01-a', 'done 2026-11-28T10:00Z', '—')
  ticket('02-b', 'claimed 2026-11-28T10:00Z', '01')
  ticket('03-c', 'open', '02')
  git(dir, 'init', '-q', '-b', 'main', repo)
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '-A')
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'tickets')
  const state = join(dir, 'gate-state')
  mkdirSync(state)
  // the queue as land writes it: common is the git common dir of the checkout the entries were merged in
  const common = git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  writeFileSync(join(state, 'docs-queue-demo.json'), JSON.stringify({ repo, common, prs: [{ number: 41, epic: 'e', ticket: '02', queued: '2026-11-28T10:00:00Z' }], docs: [] }))
  const home = join(dir, 'home')
  mkdirSync(home)
  return { repo, env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_GATE_STATE: state } }
}

const epicStatus = (repo: string, env: NodeJS.ProcessEnv): string =>
  execFileSync(scriptNode(), [EPIC_STATUS, '--json', '--root', join(repo, '.scratch')], { cwd: repo, env, encoding: 'utf8' })

describe('a done mark in the docs queue, from epic-status to the Wave', () => {
  it('epic-status prints donePending, the schema keeps it, the checkout read carries it; the Ticket is not in work and its dependant is ready', async () => {
    const { repo, env } = world()
    const stdout = epicStatus(repo, env)
    expect(parseEpicStatus(stdout).tickets.map((t) => [t.num, t.donePending ?? null])).toEqual([
      [1, null],
      [2, 41],
      [3, null],
    ])
    const model = await readCheckout(repo, async () => stdout, join(repo, '.scratch'))
    expect(model.error).toBeNull()
    const two = model.tickets.find((t) => t.num === 2)!
    expect(two).toMatchObject({ state: 'work', donePending: 41 })
    expect(inWork(two)).toBe(false)
    expect(readyWave(model.tickets, 'e').ready.map((r) => r.num)).toEqual([3])
    expect(Object.fromEntries(waveNumbers(model.tickets, 'e'))).toEqual({ 3: 1 })
  })

  it('a worktree branch that holds the claim carries donePending too', async () => {
    const { repo, env } = world()
    const stdout = epicStatus(repo, env)
    // the checkout says 02 open; its worktree branch says claimed, and epic-status there reads the same queue
    const open = stdout.replace(/"statusRaw":"claimed[^"]*","state":"work"/, '"statusRaw":"open","state":"open"').replace(/,"donePending":41/, '')
    expect(parseEpicStatus(open).tickets.find((t) => t.num === 2)).toMatchObject({ state: 'open' })
    const checkout = await readCheckout(repo, async () => open, join(repo, '.scratch'))
    const run = async (_cwd: string, ref: string | null) => (ref === 'e/02' ? stdout : open)
    const branches = await readBranches(repo, checkout, [{ path: join(dir, 'wt'), branch: 'e/02', head: 'a'.repeat(40) }], new Map(), run)
    const two = applyBranches(checkout, branches).tickets.find((t) => t.num === 2)!
    expect(two).toMatchObject({ state: 'work', fromBranch: 'e/02', donePending: 41 })
    expect(inWork(two)).toBe(false)
  })
})
