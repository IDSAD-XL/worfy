import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { projectDirName } from '../../src/main/claude-home/registry'
import { canvasReady, launchApp } from './helpers'
import { catScript } from '../harness-node'

// The share of the week on the Canvas (worfy-limits-ledger ticket 10) in the built app on the fake agent: a Project with
// one Epic of two Tickets, its Orchestrator saved on a Session whose transcript has one model response, and a Session
// bound to Ticket 01 by hand with one response just like it, both in the 7-day window of limits.json (30 % used). k is
// U over the weight of both, so each took half of the week's share: 15 %. The card of Ticket 01 draws the chip
// `≈15% · 90% cached` on a line the card has room for; the card of Ticket 02, which the ledger has no tokens for, has
// none; the Orchestrator Node shows the same chip in place of its dollars, which its tooltip names «API-equivalent».
// The Epic and its Tickets come from a stand-in `epic-status`.
//
// The times are the machine's own, an hour or two ago: the ledger and the chips count the last four weeks of the clock
// main and the window run on.

const PROJECT = 'demo-0000000d'
const EPIC = 'demo-ledger'
const ORCHESTRATOR = '0a0e0000-0000-4000-8000-000000000010'
const WORKER = '0a0e0000-0000-4000-8000-000000000011'

// Each fixture response: 4 000 input tokens and 36 000 read from the prompt cache, so 90 % of its context was cached.
const INPUT = 4_000
const CACHE_READ = 36_000
const CACHED = `${Math.round((CACHE_READ / (INPUT + CACHE_READ)) * 100)}% cached`

const removeDir =(dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
let scratch: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-limits-share-')))
})
test.afterEach(async () => {
  await removeDir(scratch)
})

function git(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' })
}

function prepare() {
  const now = Date.now()
  const root = join(scratch, 'demo')
  const issues = join(root, '.scratch', EPIC, 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(root, '.scratch', EPIC, 'spec.md'), '# Demo ledger\n')
  writeFileSync(join(issues, '01-first.md'), ['# 01 — First', '', 'Type: task', 'Status: open', 'Blocked by: —', ''].join('\n'))
  writeFileSync(join(issues, '02-second.md'), ['# 02 — Second', '', 'Type: task', 'Status: open', 'Blocked by: —', ''].join('\n'))
  git(root, 'init', '-q')
  git(root, 'add', '.')
  git(root, 'commit', '-q', '-m', 'init')

  const claudeHome = join(scratch, 'claude')
  // The Epic and its Tickets come from `bin/epic-status` of the Claude home, a process of its own: a stand-in that
  // prints them, as the other Epic specs have (binding.spec.ts), on every platform.
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const answer = join(scratch, 'epic-status.json')
  const ticket = (num: number, slug: string, title: string) => ({ epic: EPIC, num, slug, title, statusRaw: 'open', state: 'open', blockedRaw: '—', blockedNums: [], blockedParsed: true })
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: EPIC, hasSpec: true, hasMap: false }], tickets: [ticket(1, 'first', '01 — First'), ticket(2, 'second', '02 — Second')] }))
  const script = join(claudeHome, 'bin', 'epic-status')
  writeFileSync(script, catScript(answer))
  chmodSync(script, 0o755)
  const sessions = join(claudeHome, 'projects', projectDirName(root))
  mkdirSync(sessions, { recursive: true })
  const at = (ms: number) => new Date(ms).toISOString()
  const transcript = (session: string, id: string): string =>
    [
      { type: 'user', message: { role: 'user', content: 'Go on' }, timestamp: at(now - 2 * 3_600_000) },
      {
        type: 'assistant',
        timestamp: at(now - 2 * 3_600_000 + 60_000),
        message: { type: 'message', role: 'assistant', id, model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Done' }], usage: { input_tokens: INPUT, output_tokens: 0, cache_read_input_tokens: CACHE_READ, cache_creation_input_tokens: 0 } },
      },
    ]
      .map((entry) => `${JSON.stringify({ sessionId: session, cwd: root, isSidechain: false, ...entry })}\n`)
      .join('')
  writeFileSync(join(sessions, `${ORCHESTRATOR}.jsonl`), transcript(ORCHESTRATOR, 'msg_limits_orchestrator'))
  writeFileSync(join(sessions, `${WORKER}.jsonl`), transcript(WORKER, 'msg_limits_worker'))

  const dataDir = join(scratch, 'data')
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'demo', path: root }], activeId: PROJECT }))
  writeFileSync(join(dataDir, 'app-settings.json'), JSON.stringify({ sessionArchive: { after: 'never' } }))
  writeFileSync(
    join(dataDir, PROJECT, 'layout.json'),
    JSON.stringify({
      nodes: [{ id: 'orch', kind: 'orchestrator', x: 0, y: 0, w: 360, h: 200, hidden: false, locked: true, pinned: false, tags: [], data: { sessionId: ORCHESTRATOR } }],
      viewport: { x: 20, y: 20, zoom: 0.5 },
    }),
  )
  // The worker Session is bound to Ticket 01 by hand (src/main/layout/bindings.ts): its responses are that Ticket's.
  writeFileSync(join(dataDir, PROJECT, 'bindings.json'), JSON.stringify({ bindings: [{ sessionId: WORKER, agentId: null, target: { kind: 'ticket', epic: EPIC, num: 1 } }] }))
  const week = { utilization: 0.3, resetsAt: Math.floor((now + 3 * 86_400_000) / 1000), status: 'allowed', receivedAt: now - 60_000, source: 'sdk' }
  writeFileSync(join(dataDir, 'limits.json'), JSON.stringify({ windows: { seven_day: week } }))
  return { env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } }
}

test('the chip of the share of the week on a Ticket card, room for it on the card, and the share in place of the dollars on the Orchestrator Node', async () => {
  const { env } = prepare()
  const launched = await launchApp({ env })
  try {
    const { window } = launched
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const node = window.getByTestId('orchestrator-node')
    await canvasReady(launched, { size: { width: 1600, height: 900 }, visible: [frame, node] })

    // Ticket 01: the chip, whole, on its card.
    const first = window.locator(`[data-testid="ticket-node"][data-epic="${EPIC}"][data-ticket="1"]`)
    const chip = first.getByTestId('limits-share')
    await expect(chip).toHaveText(`≈15% · ${CACHED}`)
    await expect(chip).toHaveAttribute('title', /≈15% of the week: an estimate from tokens at this window’s rate \(week at 30%\)/u)
    await expect(chip).toHaveAttribute('title', /API-equivalent/u)
    const [card, mark] = [await first.boundingBox(), await chip.boundingBox()]
    expect(mark!.y + mark!.height).toBeLessThanOrEqual(card!.y + card!.height)
    // Ticket 02 has no tokens: no chip, and its card is one line shorter.
    const second = window.locator(`[data-testid="ticket-node"][data-epic="${EPIC}"][data-ticket="2"]`)
    await expect(second).toBeVisible()
    await expect(second.getByTestId('limits-share')).toHaveCount(0)
    expect((await second.boundingBox())!.height).toBeLessThan(card!.height)

    // The pointer on the chip reads the Ticket's own ledger for the tooltip.
    await chip.hover()
    await expect(chip).toHaveAttribute('title', /Roles: /u)

    // The Orchestrator: the chip of its share of the week where its dollars were, and on hover its Session's details.
    const share = node.getByTestId('orchestrator-cost')
    await expect(share).toHaveText(`≈15% · ${CACHED}`)
    await expect(share).toHaveAttribute('title', /This Session’s share of the week/u)
    await expect(share).toHaveAttribute('title', /API-equivalent/u)
    await share.hover()
    await expect(share).toHaveAttribute('title', /Models: claude-opus-5-5/u)

    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      await first.screenshot({ path: test.info().outputPath(`limits-share-card-${scheme}.png`), animations: 'disabled' })
      await node.screenshot({ path: test.info().outputPath(`limits-share-orchestrator-${scheme}.png`), animations: 'disabled' })
    }
    await window.emulateMedia({ colorScheme: null })
  } finally {
    await launched.close()
  }
})
