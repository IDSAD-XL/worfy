import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { expectAccessible } from './axe'
import { canvasReady, launchApp } from './helpers'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'

// «Returns» in an Epic frame's header (worfy-ticket-path ticket 06) in the built app: the action opens from the
// keyboard, the summary reads the paths of the Epic's Tickets — gh is the launch's stand-in, which knows no PR, so
// nothing reaches GitHub — and shows it in place of «Reading …»; the popover has no serious axe violation, and Esc
// gives the focus back to the button. The Project is a temporary git repository with one Epic of three Tickets;
// `bin/epic-status` in a temporary WORFY_CLAUDE_HOME answers with them.

const PROJECT_ID = 'ret-0000e001'
const EPIC = 'ep'

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
let scratch: string

/** git for the fixture, without GIT_* variables of a surrounding hook. */
function git(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, stdio: 'ignore' })
}

/** The Project, its Layout and the stand-in of epic-status: Tickets 01 done, 02 in work, 03 open. */
function makeProject(): { dataDir: string; claudeHome: string } {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-epic-returns-')))
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const states = [
    ['done', 'done 2026-11-20'],
    ['work', 'claimed 2026-11-21T08:00Z'],
    ['open', 'open'],
  ] as const
  const tickets = states.map(([state, statusRaw], index) => ({
    epic: EPIC,
    num: index + 1,
    slug: `t${index + 1}`,
    title: `0${index + 1} — Ticket ${index + 1}`,
    statusRaw,
    state,
    blockedRaw: '—',
    blockedNums: [],
    blockedParsed: true,
  }))
  const answer = join(claudeHome, 'epic-status.json')
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: EPIC, hasSpec: true, hasMap: false }], tickets }))
  const script = join(claudeHome, 'bin', 'epic-status')
  writeFileSync(script, catScript(answer))
  chmodSync(script, 0o755)

  const repo = join(scratch, 'ret')
  mkdirSync(join(repo, '.scratch', EPIC), { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), `# ${EPIC}\n`)
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  mkdirSync(join(dataDir, PROJECT_ID), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT_ID, name: 'ret', path: repo }], activeId: PROJECT_ID }))
  writeFileSync(join(dataDir, PROJECT_ID, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 40, y: 60, zoom: 1 } }))
  return { dataDir, claudeHome }
}

test.afterEach(async () => {
  if (scratch) await removeDir(scratch)
})

test('Returns of an Epic frame opens from the keyboard, shows the summary once read, and has no serious axe violation', async () => {
  test.setTimeout(ms(120_000))
  const { dataDir, claudeHome } = makeProject()
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } })
  try {
    const { window } = launched
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    await canvasReady(launched, { size: { width: 1400, height: 900 }, visible: [frame], timeout: ms(30_000) })

    const button = frame.getByTestId('epic-returns-button')
    await expect(button).toHaveText('Returns')
    await button.focus()
    await window.keyboard.press('Enter')
    const dialog = window.getByRole('dialog', { name: `Returns · ${EPIC}` })
    await expect(dialog).toBeVisible()
    await expect(button).toHaveAttribute('aria-expanded', 'true')

    // The paths are read: the summary takes the place of «Reading …».
    await expect(dialog.getByTestId('epic-returns-sub')).toBeVisible({ timeout: ms(30_000) })
    await expect(dialog.getByTestId('epic-returns-reading')).toHaveCount(0)
    await expectAccessible(window, 'Returns of an Epic', { include: '[data-testid="epic-returns"]' })

    await window.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(button).toBeFocused()
  } finally {
    await launched.close()
  }
})
