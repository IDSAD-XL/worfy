import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { canvasReady, launchApp } from './helpers'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'

// The Epic overview in the built app (worfy-epic-overview ticket 05, Seam 5 of its spec): a double click on an Epic
// frame opens the overview over the main area, read from the main branch, with the focus on its heading, and Esc goes
// back to the Canvas; the Command palette's «Open epic overview» opens it too; a double click on the empty plane still
// creates a Note. The Project is a temporary git repository with one Epic of two Tickets; `bin/epic-status` in a
// temporary WORFY_CLAUDE_HOME answers with them. Nothing reaches GitHub and no model is called.

const PROJECT_ID = 'ovw-0000e005'
const EPIC = 'ep'

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
let scratch: string

/** git for the fixture, without GIT_* variables of a surrounding hook. */
function git(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, stdio: 'ignore' })
}

/** The Project, its Layout and the stand-in of epic-status: Ticket 01 done, 02 open. */
function makeProject(): { dataDir: string; claudeHome: string } {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-epic-overview-')))
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const states = [
    ['done', 'done 2026-12-05'],
    ['open', 'open'],
  ] as const
  const tickets = states.map(([state, statusRaw], index) => ({
    epic: EPIC,
    num: index + 1,
    slug: `t${index + 1}`,
    title: `Ticket ${index + 1}`,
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

  const repo = join(scratch, 'ovw')
  mkdirSync(join(repo, '.scratch', EPIC, 'issues'), { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), `# ${EPIC}: checkout\n\nStatus: open\n\n## Problem\n\nThe till is slow.\n\n## Decision\n\nOne till per shop.\n`)
  writeFileSync(join(repo, '.scratch', EPIC, 'issues', '01-t1.md'), '# 01: Ticket 1\n\nStatus: done 2026-12-05\n\n## Result\n\nThe till takes cards.\n')
  writeFileSync(join(repo, '.scratch', EPIC, 'issues', '02-t2.md'), '# 02: Ticket 2\n\nStatus: open\n')
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  // Full mode reads origin/main: a local bare origin, so the overview is read from a commit of main, not the folder.
  const origin = join(scratch, 'origin.git')
  git(scratch, 'clone', '-q', '--bare', repo, origin)
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'fetch', '-q', 'origin')
  mkdirSync(join(dataDir, PROJECT_ID), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT_ID, name: 'ovw', path: repo }], activeId: PROJECT_ID }))
  writeFileSync(join(dataDir, PROJECT_ID, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 40, y: 60, zoom: 1 } }))
  return { dataDir, claudeHome }
}

test.afterEach(async () => {
  if (scratch) await removeDir(scratch)
})

test('a double click on an Epic frame and the palette open the Epic overview, Esc goes back; the empty plane still makes a Note', async () => {
  test.setTimeout(ms(120_000))
  const { dataDir, claudeHome } = makeProject()
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } })
  try {
    const { window } = launched
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const overview = window.locator(`[data-testid="epic-overview"][data-epic="${EPIC}"]`)
    await canvasReady(launched, { size: { width: 1400, height: 900 }, visible: [frame], timeout: ms(30_000) })

    // A double click on the frame's title: the overview, read from main, the focus on its heading.
    await frame.locator('.w-epic__title').dblclick()
    await expect(overview).toBeVisible({ timeout: ms(30_000) })
    await expect(overview.getByTestId('epic-overview-source')).toHaveText(/^read from main · [0-9a-f]{7}$/)
    await expect(overview.getByRole('heading', { level: 1 })).toBeFocused()
    await expect(overview.getByTestId('epic-overview-progress')).toHaveText('1 of 2 done')
    await overview.getByRole('tab', { name: 'Spec' }).click()
    await expect(overview.getByRole('navigation', { name: 'Sections of the spec' }).getByRole('link')).toHaveText(['Problem', 'Decision'])

    // Esc: back to the Canvas.
    await window.keyboard.press('Escape')
    await expect(overview).toBeHidden()
    await expect(frame).toBeVisible()

    // The palette's «Open epic overview», then Esc to the Canvas again.
    await window.keyboard.press('ControlOrMeta+k')
    await expect(window.getByTestId('command-palette')).toBeVisible()
    await window.getByTestId('palette-input').fill(`epic overview ${EPIC}`)
    await window.locator(`[data-testid="palette-option"][data-command="epic-overview:${EPIC}"]`).click()
    await expect(overview).toBeVisible()
    await window.keyboard.press('Escape')
    await expect(overview).toBeHidden()
    await expect(frame).toBeVisible()

    // The empty plane under the frame: a Note, as before. The frame is wider than the window and runs past its right
    // edge, so a point to its right is outside the window; one under its left end is on the visible plane.
    const pane = window.locator('.react-flow__pane')
    const [box, plane] = [await frame.boundingBox(), await pane.boundingBox()]
    if (box === null || plane === null) throw new Error('the frame or the plane has no box')
    const point = { x: Math.round(box.x + 40 - plane.x), y: Math.round(box.y + box.height + 120 - plane.y) }
    expect(point.x > 0 && point.x < plane.width && point.y > 0 && point.y < plane.height, `${JSON.stringify(point)} inside the plane`).toBe(true)
    await pane.dblclick({ position: point })
    await expect(window.getByTestId('note-node')).toHaveCount(1)
    await expect(overview).toBeHidden()
  } finally {
    await launched.close()
  }
})
