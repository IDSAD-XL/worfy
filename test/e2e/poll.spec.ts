import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './helpers'

// A round of questions as a poll (worfy-live-blocks ticket 02) against the built app, on the fake agent:
// test/fixtures/agent-scripts/poll.jsonl calls the skill `grilling` and asks three questions in its first turn, two more
// in its second, and settles the plan in its third. The first round is answered with the buttons, the second in words.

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
