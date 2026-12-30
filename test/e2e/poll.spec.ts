import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { launchApp, repoRoot } from './helpers'
import { ms } from '../time-scale'

// A round of questions as a poll (worfy-live-blocks ticket 02) against the built app, on the fake agent:
// test/fixtures/agent-scripts/poll.jsonl calls the skill `grilling` and asks three questions in its first turn, two more
// in its second, and settles the plan in its third. The first round is answered with the buttons, the second in words.
// Ticket 04: a poll half filled in is there after a restart of worfy, and goes from there. Two Machines: linked-poll.spec.ts.

const PROJECT = 'alpha-0000000a'
let scratch: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-poll-')))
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

test('a round is answered with two presses, «Yes to all advice» and one message; the next one in words', async () => {
  const app = await launchApp({ env: { WORFY_DATA_DIR: join(scratch, 'data'), WORFY_CLAUDE_HOME: join(scratch, 'claude-home'), WORFY_AGENT_SCRIPT: 'poll' } })
  try {
    const { window } = app
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view.getByTestId('session-state')).toHaveText('idle')
    const field = view.getByRole('textbox', { name: 'Message Orchestrator' })
    const polls = view.getByTestId('poll')

    await field.fill('grill me about the shop')
    await field.press('Enter')
    await expect(polls).toHaveCount(1)
    const first = polls.nth(0)
    await expect(first.getByTestId('poll-question')).toHaveCount(3)
    await expect(first.getByTestId('poll-send')).toBeDisabled()

    // ── Two presses: an option, and Yes, each folds its question; then the advice where there is no answer. Nothing goes until «Send answers».
    const refund = first.getByTestId('poll-question').nth(1)
    await refund.getByTestId('poll-option').nth(0).click()
    await expect(refund).toHaveAttribute('data-folded', 'true')
    await expect(refund.getByTestId('poll-done-answer')).toHaveText('Card')
    await expect(first.getByTestId('poll-question').nth(2)).toBeFocused()
    await refund.getByTestId('poll-change').click()
    await expect(refund.getByTestId('poll-option').nth(0)).toHaveAttribute('aria-checked', 'true')
    await expect(refund.getByTestId('poll-option').nth(0)).toBeFocused()
    await refund.getByTestId('poll-option').nth(0).press('Enter')
    await expect(refund).toHaveAttribute('data-folded', 'true')
    await first.getByTestId('poll-yes').nth(0).click()
    await expect(first.getByTestId('poll-status')).toHaveText('2 of 3 answered')
    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      await window.screenshot({ path: test.info().outputPath(`poll-${scheme}.png`) })
    }
    await window.emulateMedia({ colorScheme: null })
    await first.getByTestId('poll-yes-to-all').click()
    await expect(first.getByTestId('poll-status')).toHaveText('3 of 3 answered')
    await expect(refund.getByTestId('poll-done-answer')).toHaveText('Card')
    await expect(view.getByTestId('transcript-prompt')).toHaveCount(1)
    await first.getByTestId('poll-send').click()

    // ── One message, and the poll folds to what was answered.
    const prompts = view.getByTestId('transcript-prompt')
    await expect(prompts).toHaveCount(2)
    await expect(prompts.nth(1)).toContainText('Answers to your questions (3 of 3):')
    await expect(prompts.nth(1)).toContainText('Q2. Refund target: (a) Card')
    await expect(first).toHaveAttribute('data-state', 'answered')
    await expect(first.getByTestId('poll-answer')).toHaveCount(3)
    await expect(first.getByTestId('poll-send')).toHaveCount(0)

    // ── The second round, answered in the field.
    await expect(polls).toHaveCount(2)
    await expect(polls.nth(1)).toHaveAttribute('data-state', 'open')
    await field.fill('4 yes, 5 the one by the station')
    await field.press('Enter')
    await expect(polls.nth(1)).toHaveAttribute('data-state', 'chat')
    await expect(polls.nth(1)).toContainText('Answered in the chat')
    await expect(polls.nth(1).getByTestId('poll-reopen')).toBeVisible()
    await expect(view.getByText('The plan is settled.')).toBeVisible()
  } finally {
    await app.close()
  }
})

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown }> }

test('a poll half filled in is there after a restart, and is finished and sent from there', async () => {
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome }
  const first = await launchApp({ env: { ...env, WORFY_AGENT_SCRIPT: 'poll' } })
  let sessionId: string | null | undefined
  try {
    const { window } = first
    const view = await openOrchestrator(window)
    const field = view.getByRole('textbox', { name: 'Message Orchestrator' })
    await field.fill('grill me about the shop')
    await field.press('Enter')
    const poll = view.getByTestId('poll')
    await expect(poll).toHaveCount(1)
    const questions = poll.getByTestId('poll-question')
    await questions.nth(1).getByTestId('poll-option').nth(0).click()
    await questions.nth(2).getByRole('button', { name: 'Answer in your own words' }).click()
    await questions.nth(2).getByRole('textbox', { name: 'In your own words' }).fill('ninety days, the bank asks')
    await expect(poll.getByTestId('poll-status')).toHaveText('2 of 3 answered')
    const stored = () => window.evaluate(() => Object.entries((globalThis as unknown as { localStorage: Record<string, string> }).localStorage).filter(([name]) => name.startsWith('worfy.polls:')).map(([, value]) => value).join())
    await expect.poll(stored).toContain('ninety days, the bank asks')
    const nodes = await window.evaluate(async (projectId) => {
      const result = await (globalThis as unknown as { worfy: Bridge }).worfy.invoke('layout.get', { projectId })
      return (result.value as { layout: { nodes: { kind: string; data: { sessionId?: string | null } }[] } }).layout.nodes
    }, PROJECT)
    sessionId = nodes.find((node) => node.kind === 'orchestrator')?.data.sessionId
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/)
  } finally {
    await first.close()
  }

  // What Claude Code wrote of that turn: the fake agent writes no transcript. The messages are the ones it sent.
  const cwd = join(scratch, 'alpha')
  const sent = readFileSync(join(repoRoot, 'test', 'fixtures', 'agent-scripts', 'poll.jsonl'), 'utf8').split('\n').slice(0, 5).map((line) => JSON.parse(line) as { type?: string; message?: unknown })
  const records = [{ type: 'user', message: { role: 'user', content: 'grill me about the shop' } }, ...sent.filter(({ message }) => message !== undefined)]
  const folder = join(claudeHome, 'projects', cwd.normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, `${sessionId}.jsonl`),
    records.map(({ type, message }, at) => `${JSON.stringify({ type, message, uuid: `${sessionId}-${at}`, isSidechain: false, timestamp: '2026-12-29T10:00:00.000Z', cwd, sessionId, entrypoint: 'sdk-ts', gitBranch: 'main' })}\n`).join(''),
  )

  const second = await launchApp({ env: { ...env, WORFY_AGENT_SCRIPT: 'turn' } })
  try {
    const { window } = second
    const view = await openOrchestrator(window)
    const poll = view.getByTestId('poll')
    await expect(poll).toHaveCount(1)
    await expect(poll).toHaveAttribute('data-state', 'open')
    await expect(poll.getByTestId('poll-status')).toHaveText('2 of 3 answered')
    await expect(poll.getByTestId('poll-question').nth(1).getByTestId('poll-done-answer')).toHaveText('Card')
    await expect(poll.getByRole('textbox', { name: 'In your own words' })).toHaveValue('ninety days, the bank asks')
    await poll.getByTestId('poll-yes').nth(0).click()
    await poll.getByTestId('poll-send').click()
    const answer = view.getByTestId('transcript-prompt').nth(1)
    await expect(answer).toContainText('Answers to your questions (3 of 3):')
    await expect(answer).toContainText('Q3. Logs: \u00ABninety days, the bank asks\u00BB')
    await expect(poll).toHaveAttribute('data-state', 'answered')
    const left = () => window.evaluate(() => Object.keys((globalThis as unknown as { localStorage: Record<string, string> }).localStorage).filter((name) => name.startsWith('worfy.polls:')))
    await expect.poll(left).toEqual([])
  } finally {
    await second.close()
  }
})
