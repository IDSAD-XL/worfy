// The phone and a real window of worfy, each used as a person uses it: Playwright holds the window, XCUITest the phone in a
// Simulator (uitests/Tests/LinkTest.swift). Run by hand on a Mac, in the root of the repository:
//
//   pnpm build && npm run simulator --prefix mobile && npx playwright test --config mobile/uitests/window.config.ts
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { canvasReady, chooseLevel, closeSettings, launchApp, openLinkDialog, openMachinesSettings, PROJECTS_ACCESS_LABEL, setProjectsAccess, shownCode } from '../../test/e2e/helpers'
import { buildHands, hands } from './hands'

test.beforeAll(async () => {
  const built = await buildHands()
  expect(built.status, built.output).toBe(0)
})

/** Runs one test of the phone, which has to pass. */
async function phone(name: string, given: Record<string, string>): Promise<void> {
  const { status, output } = await hands(`LinkTest/${name}`, given)
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 1 test, with 0 failures')
}

/** "Link a machine" in the window, and the address and code it shows typed on the phone. Gives the name of this computer. */
async function link(window: Page, words: string): Promise<string> {
  const dialog = await openLinkDialog(window)
  const address = (await window.getByTestId('link-own-address').first().textContent())?.trim() ?? ''
  // The phone says the name the window has for this computer.
  const name = await window.evaluate(async () => {
    const answer = await (globalThis as unknown as { worfy: { invoke(channel: string, input: unknown): Promise<{ ok: boolean; value?: { machine?: { name?: string } } }> } }).worfy.invoke('link.state', undefined)
    return answer.value?.machine?.name ?? ''
  })
  expect(name).not.toBe('')
  await phone('testTheAppIsLinkedAndFindsTheComputerAgain', { ADDRESS: address, CODE: await shownCode(window), NAME: name, WORDS: words })
  await expect(window.getByTestId('link-success')).toBeVisible()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(window.getByTestId('machine-row')).toHaveCount(1)
  return name
}

test('a phone is linked by the window, follows the access set there, forgets the computer, and is removed by it', async () => {
  const worfy = await launchApp()
  const { window } = worfy
  try {
    // No Project is open, so there is no Canvas to wait for.
    await expect(window.getByText('Add a project to see its canvas.')).toBeVisible({ timeout: 60_000 })
    const row = window.getByTestId('machine-row')

    // A new Linked machine may do nothing until the person at the computer says so.
    const NAME = await link(window, 'Access is off')
    const settings = await openMachinesSettings(worfy)
    const shared = settings.getByRole('switch', { name: PROJECTS_ACCESS_LABEL, exact: true })
    await expect(shared).toBeEnabled()
    if ((await shared.getAttribute('aria-checked')) !== 'true') await shared.click()
    const level = settings.locator('[data-testid^="link-machine-access-"]').first()
    await chooseLevel(window, level, 'read')
    await phone('testTheComputerIsShownAsItIs', { NAME, WORDS: 'Connected, read only' })
    await chooseLevel(window, level, 'all')
    await phone('testTheComputerIsShownAsItIs', { NAME, WORDS: 'Connected' })
    await closeSettings(window)

    // Forget on the phone: it is gone from the Machines of the window.
    await phone('testForgetEndsTheLink', { NAME, WORDS: 'Connected' })
    await expect(row).toHaveCount(0)

    // Remove in the window: the phone says who did it.
    await link(window, 'Access is off')
    await row.click({ button: 'right' })
    await window.getByRole('menuitem', { name: 'Remove' }).click()
    await window.getByRole('dialog', { name: /^Remove .+\?$/ }).getByRole('button', { name: 'Remove' }).click()
    await expect(row).toHaveCount(0)
    await phone('testTheComputerRemovedThePhone', { NAME })
  } finally {
    await worfy.close()
  }
})

test('what a phone writes to a chat stands in the window, and what the agent answers stands on both', async () => {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-window-')))
  const [data, claudeHome, path] = [join(folder, 'data'), join(folder, 'claude-home'), join(folder, 'returns-shop')]
  for (const one of [data, claudeHome, path]) mkdirSync(one)
  const id = 'returns-shop-0000000a'
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id, name: 'returns-shop', path }], activeId: id }))
  // The fake agent, which gives the same answer to every message.
  const worfy = await launchApp({ env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'turn' } })
  const { window } = worfy
  try {
    await canvasReady(worfy)
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await link(window, 'Access is off')
    await setProjectsAccess(worfy, true)
    await node.locator('.w-orchestrator__header').dblclick()
    const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(view.getByTestId('session-state')).toHaveText('idle')

    const [SAY, ANSWER] = ['Which returns wait for a label?', 'Hello from the fake agent']
    await phone('testAChatIsWrittenTo', { PROJECT: 'returns-shop', CHAT: 'Orchestrator', BEFORE: '', SAY, ANSWER })
    // Once each: nothing was sent a second time.
    await expect(view.getByText(SAY, { exact: true })).toHaveCount(1)
    await expect(view.getByText(ANSWER, { exact: true })).toHaveCount(1)
  } finally {
    await worfy.close()
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
