import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { launchApp, type LaunchedApp } from './helpers'
import { clickMenuItem } from './menu'
import { ms } from '../time-scale'

// Settings → Vendors up to the Terminal of a sign-in (worfy-accounts ticket 04, Seam 4 of the spec): Add account has no
// button (it comes with worfy-accounts ticket 08), so the test opens the flow through the hook `__worfyAddAccount` the
// section sets only when the page defined it. The flow adds a Claude Code account in an existing folder, opens the
// Terminal of its sign-in on the Canvas — the shell gets CLAUDE_CONFIG_DIR of the account and `claude` typed in — and,
// after the fake agent's accountInfo() (fixture script `account-work`: work@example.com of Example Org), the person
// confirms «Work: e-mail · organisation»; Settings → Vendors then lists both accounts.
//
// No real Claude Code runs and nobody signs in: the login shell of this spec puts a stand-in `claude` first on PATH,
// which only prints the folder it was given. Not on Windows: the stand-in and the shell are POSIX shell scripts.

const PROJECT = 'alpha-0000000a'

let scratch: string
let dataDir: string
let accountFolder: string
let shell: string

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

test.skip(process.platform === 'win32', 'the stand-in claude and the login shell of this spec are POSIX shell scripts')

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-vendor-accounts-')))
  dataDir = join(scratch, 'data')
  accountFolder = join(scratch, 'claude-work')
  const projectPath = join(scratch, 'alpha')
  mkdirSync(projectPath)
  mkdirSync(accountFolder)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path: projectPath }], activeId: PROJECT }))
  // The stand-in `claude`: says which folder it was started for, and nothing else.
  const bin = join(scratch, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "fake claude: config dir $CLAUDE_CONFIG_DIR"\n')
  chmodSync(join(bin, 'claude'), 0o755)
  // The login shell of the app (as test/fixtures/e2e-shell/sh): no rc file, the test's PATH with the stand-in first.
  shell = join(scratch, 'sh')
  writeFileSync(
    shell,
    [
      '#!/bin/sh',
      `PATH='${bin}':'${process.env.PATH ?? '/usr/bin:/bin'}'`,
      'export PATH',
      'case "$1" in',
      '  -*)',
      `    flags=$(printf '%s' "$1" | tr -d 'il')`,
      '    shift',
      '    if [ "$flags" != "-" ]; then set -- "$flags" "$@"; fi',
      '    ;;',
      'esac',
      'exec /bin/sh "$@"',
      '',
    ].join('\n'),
  )
  chmodSync(shell, 0o755)
})

test.afterEach(async () => {
  await removeDir(scratch)
})

const launch = (): Promise<LaunchedApp> => launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_AGENT_SCRIPT: 'account-work', SHELL: shell } })

/** Opens Settings → Vendors the way a person does: "Settings…" of the app menu, then the row "Vendors". */
async function openVendors(launched: LaunchedApp): Promise<Locator> {
  await clickMenuItem(launched.app, 'app.settings')
  const dialog = launched.window.getByRole('dialog', { name: 'Settings' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Vendors', exact: true }).click()
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Vendors')
  return dialog
}

test('Add account through its hook: an existing folder, the Terminal of the sign-in with CLAUDE_CONFIG_DIR, and «Work: e-mail · organisation» confirmed', async () => {
  const launched = await launch()
  try {
    const { window } = launched
    await launched.app.context().addInitScript(() => {
      ;(globalThis as unknown as { __worfyAddAccount: object }).__worfyAddAccount = {}
    })
    await window.reload()
    await expect(window.getByTestId('app-shell')).toBeVisible()
    const dialog = await openVendors(launched)

    // No button opens Add account until worfy-accounts ticket 08.
    await expect(dialog.getByRole('button', { name: /add account/iu })).toHaveCount(0)
    await expect.poll(() => window.evaluate(() => typeof (globalThis as unknown as { __worfyAddAccount?: { open?: unknown } }).__worfyAddAccount?.open)).toBe('function')
    await window.evaluate(() => (globalThis as unknown as { __worfyAddAccount: { open: (vendor: string) => void } }).__worfyAddAccount.open('claude'))

    const flow = dialog.getByTestId('vendor-add-account')
    await flow.getByRole('textbox', { name: 'Label', exact: true }).fill('Work')
    await expect(flow.getByRole('textbox', { name: 'Label of the account you have now' })).toHaveValue('Default')
    await flow.getByRole('button', { name: 'Next' }).click()
    await flow.getByRole('radio', { name: 'Use existing folder' }).check()
    await flow.getByRole('textbox', { name: 'Folder' }).fill(accountFolder)
    await flow.getByRole('button', { name: 'Add' }).click()

    await flow.getByRole('button', { name: 'Open the Terminal' }).click()
    const terminal = window.getByTestId('terminal-node')
    await expect(terminal).toHaveCount(1, { timeout: ms(15_000) })
    await expect(terminal.locator('.xterm-rows')).toContainText(`fake claude: config dir ${accountFolder}`, { timeout: ms(15_000) })

    await flow.getByRole('button', { name: 'Check' }).click()
    await expect(flow.getByTestId('vendor-add-account-who')).toHaveText('Work: work@example.com · Example Org', { timeout: ms(30_000) })
    await flow.getByRole('button', { name: 'Confirm' }).click()
    await expect(flow).toHaveCount(0)

    // Claude Code now has two accounts: the list, the first named «Default».
    const rows = dialog.getByTestId('vendor-account-row')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0).getByTestId('vendor-account-label')).toHaveText('Default')
    await expect(rows.nth(1).getByTestId('vendor-account-label')).toHaveText('Work')
    await expect(rows.nth(1).getByTestId('vendor-account-who')).toHaveText('work@example.com · Example Org')
    const saved = JSON.parse(readFileSync(join(dataDir, 'vendor-accounts.json'), 'utf8')) as { accounts: { label: string; folder: string | null; signIn: unknown }[] }
    expect(saved.accounts.map(({ label, folder, signIn }) => ({ label, folder, signIn }))).toEqual([
      { label: 'Default', folder: null, signIn: null },
      { label: 'Work', folder: accountFolder, signIn: { email: 'work@example.com', organization: 'Example Org' } },
    ])
    // Nothing was written in the folder the account was connected with.
    expect(readdirSync(accountFolder)).toEqual([])
  } finally {
    await launched.close()
  }
})
