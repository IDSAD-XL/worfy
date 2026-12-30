import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { canvasReady, chooseLevel, closeSettings, launchApp, linkThroughUi, machineIdOf, openMachinesSettings, PROJECTS_ACCESS_LABEL, showSidebarSection, type LaunchedApp } from './helpers'
import { answerText } from '../../src/shared/polls/answer'
import { orchestratorSessionId, writePollTranscript } from './poll-transcript'
import { ms } from '../time-scale'

// A round of questions as a poll on two Machines (worfy-live-blocks ticket 04) on two built worfy: B runs the Session on the
// fake agent (test/fixtures/agent-scripts/poll.jsonl), A looks at it over the link. An answer from A folds the poll on both,
// what B had filled in stays in sight there, and with read-only access A shows the next round and answers nothing.

test.setTimeout(ms(180_000))

/** B's Project, and A's own. */
const PROJECT = 'alpha-0000000a'
const ALPHA = 'alpha-0000000b'
const SIZE = { width: 1400, height: 900 }
const HINT = /^.+ gives this Machine read-only access$/
let scratch: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-linked-poll-')))
  mkdirSync(join(scratch, 'claude-home'))
  mkdirSync(join(scratch, 'alpha'))
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  writeFileSync(join(scratch, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path: join(scratch, 'alpha') }], activeId: PROJECT }))
})

test.afterEach(() => rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

/** Opens the Orchestrator's Session view with a double click on its Node, once it is idle. */
async function openOrchestrator(window: Page): Promise<Locator> {
  await window.getByRole('group', { name: 'View', exact: true }).getByRole('button', { name: 'Canvas' }).click()
  const node = window.getByTestId('orchestrator-node')
  await expect(node.getByTestId('orchestrator-state')).toHaveText('idle', { timeout: ms(20_000) })
  await node.locator('.w-orchestrator__header').dblclick()
  const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
  await expect(view).toBeVisible()
  return view
}

test('on two Machines: an answer from one folds the poll on the other; read-only access shows it and answers nothing', async () => {
  const own = join(scratch, 'own')
  mkdirSync(own)
  mkdirSync(join(scratch, 'a-data', ALPHA), { recursive: true })
  writeFileSync(join(scratch, 'a-data', 'projects.json'), JSON.stringify({ projects: [{ id: ALPHA, name: 'own', path: own }], activeId: ALPHA }))
  const a = await launchApp({ env: { WORFY_DATA_DIR: join(scratch, 'a-data') } })
  let b: LaunchedApp | undefined
  try {
    b = await launchApp({ env: { WORFY_DATA_DIR: join(scratch, 'data'), WORFY_CLAUDE_HOME: join(scratch, 'claude-home'), WORFY_AGENT_SCRIPT: 'poll' } })
    await canvasReady(b, { size: SIZE })
    await canvasReady(a, { size: SIZE })
    await linkThroughUi(a.window, b.window)
    const aId = await machineIdOf(a.window)
    const bId = await machineIdOf(b.window)
    const settings = await openMachinesSettings(b)
    await settings.getByRole('switch', { name: PROJECTS_ACCESS_LABEL, exact: true }).click()
    await chooseLevel(b.window, settings.getByTestId(`link-machine-access-${aId}`), 'all')
    await closeSettings(b.window)

    const onB = await openOrchestrator(b.window)
    await showSidebarSection(a.window, 'Projects')
    const row = a.window.locator(`[data-testid="machine-group"][data-machine-id="${bId}"] [data-testid="project-row"][data-project-id="${PROJECT}"]`)
    await expect(row).toContainText('alpha', { timeout: ms(20_000) })
    await row.getByRole('button').click()
    await expect(a.window).toHaveURL(new RegExp(`[?&]machine=${bId}`, 'u'))
    const onA = await openOrchestrator(a.window)

    const field = onB.getByRole('textbox', { name: 'Message Orchestrator' })
    await field.fill('grill me about the shop')
    await field.press('Enter')
    const first = (view: Locator) => view.getByTestId('poll').nth(0)
    const next = (view: Locator) => view.getByTestId('poll').nth(1)
    await expect(first(onA)).toHaveAttribute('data-state', 'open', { timeout: ms(20_000) })

    // B has begun with it; what it filled in stays in B's window, and the answer from A folds both.
    await first(onB).getByTestId('poll-question').nth(1).getByTestId('poll-option').nth(0).click()
    await expect(first(onA).getByTestId('poll-status')).toContainText('0 of 3 answered')
    await first(onA).getByTestId('poll-yes-to-all').click()
    await first(onA).getByTestId('poll-send').click()
    for (const view of [onA, onB]) {
      await expect(first(view)).toHaveAttribute('data-state', 'answered', { timeout: ms(20_000) })
      await expect(first(view).getByTestId('poll-answer').nth(1)).toHaveText('Q2Refund targetYes, as advised')
      await expect(next(view)).toHaveAttribute('data-state', 'open', { timeout: ms(20_000) })
    }
    await expect(first(onB).getByTestId('poll-unsent-answer')).toHaveText('Q2Refund targetCard')

    // Read only: A shows the second round with the reason, and a press there does nothing. With another access level A's
    // window loads again (src/main/link/event-stream.ts) and reads the two turns so far from the transcript on B.
    const answer = answerText(['Storage', 'Refund target', 'Logs'].map((title, at) => ({ n: at + 1, title, given: { kind: 'yes' } })))
    writePollTranscript({ claudeHome: join(scratch, 'claude-home'), cwd: join(scratch, 'alpha'), sessionId: await orchestratorSessionId(b.window, PROJECT), prompts: ['grill me about the shop', answer] })
    const loadedAgain = a.window.waitForEvent('load', { timeout: ms(60_000) })
    const again = await openMachinesSettings(b)
    await chooseLevel(b.window, again.getByTestId(`link-machine-access-${aId}`), 'read')
    await closeSettings(b.window)
    await loadedAgain
    const readOnly = await openOrchestrator(a.window)
    await expect(next(readOnly).getByTestId('poll-status')).toHaveText(HINT, { timeout: ms(20_000) })
    await expect(next(readOnly).getByTestId('poll-send')).toHaveAttribute('aria-disabled', 'true')
    // Playwright waits for an aria-disabled button to become enabled; the click is forced, as a person's would land.
    await next(readOnly).getByTestId('poll-yes').nth(0).click({ force: true })
    await expect(next(readOnly).getByTestId('poll-question').nth(0)).toHaveAttribute('data-answered', 'false')
    await next(onB).getByTestId('poll-yes-to-all').click()
    await next(onB).getByTestId('poll-send').click()
    for (const view of [readOnly, onB]) await expect(next(view)).toHaveAttribute('data-state', 'answered', { timeout: ms(20_000) })
  } finally {
    await a.close()
    await b?.close()
  }
})
