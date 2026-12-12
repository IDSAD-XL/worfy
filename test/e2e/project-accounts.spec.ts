import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { launchApp } from './helpers'
import { printScript, profileJsonScript } from '../harness-node'

// The Vendor account of a Project (worfy-accounts ticket 05; the spec's Seam 4 of its tests), against the built app
// on the fake agent. The Machine has two Claude accounts — «Personal», the first, and «Work» — in its
// vendor-accounts.json: no sign-in, no real Claude Code. "Add project" asks which account the new Project uses, with
// nothing chosen beforehand, and writes the choice into the Project's settings.json. Project settings then move it back
// to «Personal»: the confirmation names the Project's running Orchestrator, and the account is written only after it.

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const WORK = 'a1b2c3d4e5f60718'
/** A `bin/profile` stub that knows every folder: "Add project" puts a repository into the list at once. */
const KNOWS_ALL = profileJsonScript('{"name":"stub","_resolved":{"workspace":null}}')
/** An `epic-status` stub that answers with no Epics. */
const NO_EPICS = printScript('{"ref":"main","epics":[],"tickets":[]}\n')

let scratch: string
let dataDir: string

function makeRepo(name: string): string {
  const dir = join(scratch, name)
  mkdirSync(dir, { recursive: true })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, env, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'README.md'), name)
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  return realpathSync.native(dir)
}

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-project-accounts-')))
  dataDir = join(scratch, 'data')
  mkdirSync(dataDir, { recursive: true })
  writeFileSync(
    join(dataDir, 'vendor-accounts.json'),
    JSON.stringify({
      version: 1,
      accounts: [
        { id: 'claude-first', vendor: 'claude', label: 'Personal', folder: null, signIn: null, addedAt: null },
        { id: WORK, vendor: 'claude', label: 'Work', folder: join(scratch, '.claude-work'), signIn: null, addedAt: '2026-12-08T10:00:00.000Z' },
      ],
    }),
  )
})

test.afterEach(async () => {
  await removeDir(scratch)
})

const rowPath = (window: Page): Promise<string> => window.getByTestId('project-row').filter({ hasText: 'auberge' }).getAttribute('title').then((title) => title ?? '')

test('Add project asks the account with nothing chosen; Project settings name the running Orchestrator before the change', async () => {
  const repo = makeRepo('auberge')
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_AGENT_SCRIPT: 'turn' } })
  try {
    const { app, window, claudeHome } = launched
    mkdirSync(join(claudeHome, 'bin'), { recursive: true })
    writeFileSync(join(claudeHome, 'bin', 'profile'), KNOWS_ALL, { mode: 0o755 })
    writeFileSync(join(claudeHome, 'bin', 'epic-status'), NO_EPICS, { mode: 0o755 })
    await expect(window.getByTestId('app-shell')).toBeVisible()

    // "Add project": the account step first, nothing chosen; Continue waits for the choice.
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog
    }, repo)
    await window.getByRole('button', { name: 'Add project' }).first().click()
    const step = window.getByTestId('add-project-accounts')
    await expect(step).toBeVisible()
    const claude = step.getByRole('radiogroup', { name: 'Claude account' })
    await expect(claude.getByRole('radio', { name: 'Personal' })).not.toBeChecked()
    await expect(claude.getByRole('radio', { name: 'Work' })).not.toBeChecked()
    await expect(step.getByRole('button', { name: 'Continue' })).toBeDisabled()
    await claude.getByRole('radio', { name: 'Work' }).check()
    await step.getByRole('button', { name: 'Continue' }).click()
    await expect(step).toHaveCount(0)
    await expect(window.getByTestId('project-row').filter({ hasText: 'auberge' })).toBeVisible()
    expect(await rowPath(window)).toBe(repo)
    const projectId = (readFileSync(join(dataDir, 'projects.json'), 'utf8').match(/"id":\s*"(auberge-[0-9a-f]{8})"/u) ?? [])[1] ?? ''
    const saved = (): unknown => JSON.parse(readFileSync(join(dataDir, projectId, 'settings.json'), 'utf8'))
    expect(saved()).toMatchObject({ vendorAccounts: { claude: WORK } })

    // The Project is active: its Orchestrator runs. Project settings show «Work»; moving to «Personal» names it first.
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()
    await window.getByTestId('project-row').filter({ hasText: 'auberge' }).click({ button: 'right' })
    await window.getByRole('menuitem', { name: 'Project settings…' }).click()
    const settings = window.getByRole('dialog', { name: 'Project settings' })
    await expect(settings).toBeVisible()
    const field = settings.getByTestId('project-account-claude')
    await expect(field).toHaveAttribute('data-value', WORK)
    // The dialog's other sections answer one by one after the field is shown and change the dialog's height, and the
    // list of a Select closes on a scroll of the dialog that holds it (theme/Select.tsx): the CI run of f78425009 had
    // it close under the pointer. The list opens once the dialog has kept its height for a while, with the field in
    // sight first, so that nothing scrolls the dialog while it is open.
    let height = -1
    await expect
      .poll(
        async () => {
          const now = await settings.evaluate((dialog) => dialog.scrollHeight)
          const same = now === height
          height = now
          return same
        },
        { intervals: [300] },
      )
      .toBe(true)
    await field.scrollIntoViewIfNeeded()
    await field.click()
    await window.getByRole('listbox', { name: 'Claude account' }).getByRole('option', { name: 'Personal', exact: true }).click()
    await settings.getByRole('button', { name: 'Change account' }).click()
    const confirm = settings.getByTestId('project-account-confirm')
    await expect(confirm).toBeVisible()
    await expect(confirm.getByTestId('project-account-session')).toContainText(['Orchestrator'])
    // Nothing is written before the confirmation.
    expect(saved()).toMatchObject({ vendorAccounts: { claude: WORK } })
    await window.screenshot({ path: test.info().outputPath('project-account-confirm.png') })
    await confirm.getByRole('button', { name: 'Stop Sessions and change' }).click()
    await expect(settings.getByTestId('project-account-notice')).toContainText('Personal')
    await expect(field).toHaveAttribute('data-value', 'claude-first')
    expect(saved()).toMatchObject({ vendorAccounts: { claude: 'claude-first' } })
  } finally {
    await launched.close()
  }
})
