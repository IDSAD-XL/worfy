// One Assistant for two Linked machines on two built worfy (worfy-assistant-home ticket 05; ADR-0129): the pair is made in
// Settings → Assistant, the Assistant moves to the other worfy and back, each time by «Run here», and both windows show one
// chat. The fake agent answers; no model runs. What each step writes, and a step that is cut off, are checked in
// test/contract/assistant-home-move.test.ts, each state of the row in test/unit/assistant-home-row.test.tsx.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeSettings, launchLinkedPair, setProjectsAccess, showSidebarSection } from './helpers'
import { ms } from '../time-scale'

test.setTimeout(ms(180_000))

/** A step that goes over the link, and there and back. */
const OVER_THE_LINK = { timeout: ms(30_000) }

const section = (window: Page): Locator => window.getByRole('region', { name: 'Assistant', exact: true })
const pairRow = (dialog: Locator): Locator => dialog.getByTestId('settings-assistant-pair-home')

/** Settings → Assistant, by the button of the Assistant's section in the sidebar. */
async function openAssistantSettings(window: Page): Promise<Locator> {
  await showSidebarSection(window, 'Assistant')
  await section(window).getByRole('button', { name: 'Assistant settings' }).click()
  const dialog = window.getByRole('dialog', { name: 'Settings' })
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Assistant')
  return dialog
}

/** Presses `button`, and «yes» in the window that asks. */
async function confirm(window: Page, button: Locator, yes: string): Promise<void> {
  await expect(button).toBeEnabled(OVER_THE_LINK)
  await button.click()
  const question = window.getByTestId('assistant-pair-dialog')
  await question.getByRole('button', { name: yes, exact: true }).click()
  await expect(question).toHaveCount(0, OVER_THE_LINK)
}

/** Says `text` to the Assistant in `window`. */
async function say(window: Page, text: string): Promise<void> {
  await showSidebarSection(window, 'Assistant')
  await section(window).getByRole('tab', { name: /^Chat/u }).click()
  const box = section(window).getByRole('textbox', { name: 'Message to Assistant' })
  await expect(box).toBeEnabled(OVER_THE_LINK)
  await box.fill(text)
  await box.press('Enter')
}

/** The chat of `window` holds each of `texts` once. */
async function chatHas(window: Page, texts: readonly string[]): Promise<void> {
  await showSidebarSection(window, 'Assistant')
  await section(window).getByRole('tab', { name: /^Chat/u }).click()
  for (const text of texts) await expect(section(window).getByTestId('assistant-your-message').filter({ hasText: text })).toHaveCount(1, OVER_THE_LINK)
}

test('two worfy share one Assistant: it moves to the other one and back, and both show one chat', async () => {
  const pair = await launchLinkedPair()
  const [first, second] = [pair.a.window, pair.b.window]
  try {
    await setProjectsAccess(pair.a, true)
    await setProjectsAccess(pair.b, true)

    // One for both, by a click in the first worfy.
    let here = await openAssistantSettings(first)
    const toggle = here.getByTestId('settings-assistant-switch')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await confirm(first, here.getByTestId('settings-assistant-pair-machine').getByRole('button', { name: 'Use one for both…' }), 'Use one for both')
    await expect(pairRow(here)).toContainText('Assistant runs on this')
    await closeSettings(first)
    await say(first, 'Said in the first window')

    // The second worfy shows the same chat, and the settings of the first one, which are changed there.
    await chatHas(second, ['Said in the first window'])
    let there = await openAssistantSettings(second)
    await expect(there.getByTestId('settings-assistant-home-note')).toContainText('Change these on', OVER_THE_LINK)
    await expect(there.getByTestId('settings-assistant-switch')).toHaveAttribute('aria-checked', 'true')
    await expect(there.getByTestId('settings-assistant-switch')).toBeDisabled()
    await expect(there.getByRole('switch', { name: 'System notifications' })).toBeEnabled()

    // To the second one.
    await confirm(second, pairRow(there).getByRole('button', { name: 'Run here' }), 'Run here')
    await expect(pairRow(there).getByRole('button', { name: /^Move to /u })).toBeEnabled(OVER_THE_LINK)
    await expect(there.getByTestId('settings-assistant-switch')).toBeEnabled(OVER_THE_LINK)
    await expect(there.getByTestId('settings-assistant-switch')).toHaveAttribute('aria-checked', 'true')
    await closeSettings(second)
    await say(second, 'Said in the second window')
    await chatHas(second, ['Said in the first window', 'Said in the second window'])
    await chatHas(first, ['Said in the first window', 'Said in the second window'])

    // And back.
    here = await openAssistantSettings(first)
    await confirm(first, pairRow(here).getByRole('button', { name: 'Run here' }), 'Run here')
    await expect(pairRow(here).getByRole('button', { name: /^Move to /u })).toBeEnabled(OVER_THE_LINK)
    await expect(here.getByTestId('settings-assistant-switch')).toHaveAttribute('aria-checked', 'true', OVER_THE_LINK)
    await closeSettings(first)
    await chatHas(first, ['Said in the first window', 'Said in the second window'])
    there = await openAssistantSettings(second)
    await expect(pairRow(there).getByRole('button', { name: 'Run here' })).toBeEnabled(OVER_THE_LINK)
    await expect(there.getByTestId('settings-assistant-switch')).toBeDisabled(OVER_THE_LINK)
    await closeSettings(second)
  } finally {
    await pair.close()
  }
})
