// The phone and a real window of worfy, each used as a person uses it: Playwright holds the window, XCUITest the phone in a
// Simulator (uitests/Tests/LinkTest.swift). Run by hand on a Mac, in the root of the repository:
//
//   pnpm build && npm run simulator --prefix mobile && npx playwright test --config mobile/uitests/window.config.ts
import { expect, test } from '@playwright/test'
import { chooseLevel, closeSettings, launchApp, openLinkDialog, openMachinesSettings, PROJECTS_ACCESS_LABEL, shownCode } from '../../test/e2e/helpers'
import { buildHands, hands } from './hands'

/** Runs one test of the phone, which has to pass. */
async function phone(name: string, given: Record<string, string>): Promise<void> {
  const { status, output } = await hands(`LinkTest/${name}`, given)
  expect(status, output).toBe(0)
  expect(output).toContain('Executed 1 test, with 0 failures')
}

test('a phone is linked by the window, follows the access set there, forgets the computer, and is removed by it', async () => {
  const built = await buildHands()
  expect(built.status, built.output).toBe(0)
  const worfy = await launchApp()
  const { window } = worfy
  try {
    // No Project is open, so there is no Canvas to wait for.
    await expect(window.getByText('Add a project to see its canvas.')).toBeVisible({ timeout: 60_000 })
    const row = window.getByTestId('machine-row')

    /** "Link a machine" in the window, and the address and code it shows typed on the phone. */
    const link = async (words: string): Promise<string> => {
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
      await expect(row).toHaveCount(1)
      return name
    }

    // A new Linked machine may do nothing until the person at the computer says so.
    const NAME = await link('Access is off')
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
    await link('Access is off')
    await row.click({ button: 'right' })
    await window.getByRole('menuitem', { name: 'Remove' }).click()
    await window.getByRole('dialog', { name: /^Remove .+\?$/ }).getByRole('button', { name: 'Remove' }).click()
    await expect(row).toHaveCount(0)
    await phone('testTheComputerRemovedThePhone', { NAME })
  } finally {
    await worfy.close()
  }
})
