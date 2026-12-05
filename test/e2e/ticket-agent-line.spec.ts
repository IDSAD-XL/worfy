import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { canvasReady, launchApp } from './helpers'
import { catScript } from '../harness-node'

// The status line on a Ticket's card (worfy-agent-activity ticket 06) in the built app on the fake agent, with no
// Autopilot: "Ship ticket" starts a Session bound by launch to its Ticket, as a wave run by hand does, and the card of
// that Ticket says what the Session does now. A Session bound by hand to another Ticket gives that Ticket's card the
// line instead. The fake agent (test/fixtures/agent-scripts/ticket-agent-line.jsonl) runs `pnpm test` and holds the
// turn until it is interrupted; it never calls the model. The Project is a git repository with the Epic `worfy-mvp`,
// `epic-status` a script under the temporary Claude home that prints a fixed answer.

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const PROJECT = 'worfy-00000606'
const EPIC = 'worfy-mvp'
const STEP = 'Running pnpm test'

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }> }
type Stored = { sessionId: string; agentId: string | null; target: Record<string, unknown>; source?: string }

let scratch: string

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

// 01 is done; 07 and 09 wait on it no more, so both can be shipped.
const TICKETS: { num: number; status: string; state: string; blocked: number[] }[] = [
  { num: 1, status: 'done — 2026-12-01', state: 'done', blocked: [] },
  { num: 7, status: 'open', state: 'open', blocked: [1] },
  { num: 9, status: 'open', state: 'open', blocked: [1] },
]
const nn = (num: number): string => String(num).padStart(2, '0')
const slug = (num: number): string => `ticket-${num}`

function ticketFile({ num, status, blocked }: (typeof TICKETS)[number]): string {
  const blockers = blocked.length ? blocked.map(nn).join(', ') : '—'
  return [`# ${nn(num)} — Ticket ${num}`, '', 'Type: task', `Status: ${status}`, `Blocked by: ${blockers}`, '', '## Где в коде', '', `- \`src/f${num}.ts\``, ''].join('\n')
}

const bridgeCall = (window: Page, channel: string, input?: unknown) =>
  window.evaluate(([name, value]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, value), [channel, input] as const)

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-agent-line-')))
})

test.afterEach(async () => {
  await removeDir(scratch)
})

/** The Project under `scratch`: a git repository with the Epic, `epic-status` under the Claude home, an empty Layout. */
function makeProject() {
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  const repo = join(scratch, 'worfy')

  const issues = join(repo, '.scratch', EPIC, 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), '# worfy MVP\n')
  for (const ticket of TICKETS) writeFileSync(join(issues, `${nn(ticket.num)}-${slug(ticket.num)}.md`), ticketFile(ticket))
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')

  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const answer = join(claudeHome, 'epic-status.json')
  writeFileSync(
    answer,
    JSON.stringify({
      ref: 'main',
      epics: [{ epic: EPIC, hasSpec: true, hasMap: false }],
      tickets: TICKETS.map(({ num, status, state, blocked }) => ({
        epic: EPIC,
        num,
        slug: slug(num),
        title: `${nn(num)} — Ticket ${num}`,
        statusRaw: status,
        state,
        blockedRaw: blocked.length ? blocked.map(nn).join(', ') : '—',
        blockedNums: blocked,
        blockedParsed: true,
      })),
    }),
  )
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), catScript(answer))
  chmodSync(join(claudeHome, 'bin', 'epic-status'), 0o755)

  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'worfy', path: repo }], activeId: PROJECT }))
  writeFileSync(join(dataDir, PROJECT, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 20, y: 20, zoom: 0.7 } }))
  return { dataDir, claudeHome }
}

type Box = { x: number; y: number; width: number; height: number }
const boxOf = async (locator: Locator): Promise<Box> => {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('not on screen')
  return box
}
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

test('a Session shipped by hand gives its Ticket\'s card its status line; one bound by hand gives it to that Ticket', async () => {
  const { dataDir, claudeHome } = makeProject()
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'ticket-agent-line' }
  const launched = await launchApp({ env })
  try {
    const { window } = launched
    await canvasReady(launched, { size: { width: 1600, height: 1000 } })
    const ticket = (num: number): Locator => window.locator(`[data-testid="ticket-node"][data-ticket="${num}"]`)
    const lineOf = (num: number): Locator => ticket(num).getByTestId('ticket-agent-line')
    await expect(ticket(7)).toBeVisible()
    // No agent works on any Ticket yet: no card has a line.
    await expect(window.getByTestId('ticket-agent')).toHaveCount(0)
    const before = await boxOf(ticket(7))

    // Ship ticket, with no Autopilot: the new Session is bound by launch to 07, and 07's card says what it does now.
    await ticket(7).getByTestId('action-ship-ticket').click()
    const bindingsFile = join(dataDir, PROJECT, 'bindings.json')
    await expect
      .poll(() => (existsSync(bindingsFile) ? (JSON.parse(readFileSync(bindingsFile, 'utf8')) as { bindings: Stored[] }).bindings : []))
      .toEqual([{ sessionId: expect.any(String) as unknown as string, agentId: null, target: { kind: 'ticket', epic: EPIC, num: 7 }, source: 'launch' }])
    const sessionId = (JSON.parse(readFileSync(bindingsFile, 'utf8')) as { bindings: Stored[] }).bindings[0]!.sessionId
    await expect(lineOf(7).getByTestId('ticket-agent-line-text')).toHaveText(STEP)
    await expect(lineOf(7).getByTestId('ticket-agent-line-time')).toHaveText(/^· \d+ (s|min)$/u)
    await expect(lineOf(7)).toHaveAttribute('title', STEP)
    await expect(ticket(9).getByTestId('ticket-agent')).toHaveCount(0)

    // The card grew by the line's room once the layout took it in, and the line is whole inside it, over no other card.
    await expect.poll(async () => (await boxOf(ticket(7))).height).toBeGreaterThan(before.height)
    const card7 = await boxOf(ticket(7))
    const line7 = await boxOf(lineOf(7))
    expect(line7.y).toBeGreaterThanOrEqual(card7.y)
    expect(line7.y + line7.height).toBeLessThanOrEqual(card7.y + card7.height)
    // 09 stands in the same column (both wait on 01 only), so it is the neighbour the taller card could reach.
    expect(overlaps(card7, await boxOf(ticket(9))), '07 over 09').toBe(false)
    await window.screenshot({ path: test.info().outputPath('ticket-agent-line-shipped.png') })

    // The same Session bound by hand to 09: the manual Binding wins, so 09's card has the line and 07's is as before.
    const bound = await bridgeCall(window, 'bindings.set', { projectId: PROJECT, sessionId, agentId: null, target: { kind: 'ticket', epic: EPIC, num: 9 } })
    expect(bound.ok).toBe(true)
    await expect(lineOf(9).getByTestId('ticket-agent-line-text')).toHaveText(STEP)
    await expect(ticket(7).getByTestId('ticket-agent')).toHaveCount(0)
    await window.screenshot({ path: test.info().outputPath('ticket-agent-line-manual.png') })

    // The turn ends: no card has a line.
    expect(await bridgeCall(window, 'agent.interrupt', { sessionId })).toMatchObject({ ok: true })
    await expect(window.getByTestId('ticket-agent')).toHaveCount(0)
  } finally {
    await launched.close()
  }
})
