// The app's reporter (appGithubHealth, src/main/github/github-health.ts; worfy-polish 490) takes the repositories of a
// Project from its layout: the refusal of one that is gone holds the GitHub access row no longer. The store and the
// layout are stand-ins; the Health check report is the app's own.
import { beforeEach, expect, it, vi } from 'vitest'
import { healthReports } from '../../src/main/first-run/health-reports'
import { appGithubHealth } from '../../src/main/github/github-health'
import type { Check } from '../../src/shared/ipc/first-run'

const app = vi.hoisted(() => ({ id: '', path: '', layout: { failed: false, reason: null as string | null, repos: [] as { path: string }[] }, asked: [] as string[] }))
vi.mock('../../src/main/projects/store', () => ({
  projectStore: () => ({ list: () => [{ id: app.id, name: 'Shop', path: app.path }], get: () => ({ id: app.id, name: 'Shop', path: app.path }) }),
}))
vi.mock('../../src/main/workflow/folder', () => ({
  projectLayouts: () => ({ get: async (root: string) => (app.asked.push(root), app.layout) }),
}))

let runs = 0
beforeEach(() => {
  // The report is one for the process, and CI repeats a test in it.
  runs += 1
  app.id = `shop-${runs}`
  app.path = `/work/shop-${runs}`
  app.asked = []
})

const status = (): string | undefined => healthReports().current()?.checks.find((check) => check.project?.id === app.id)?.status

/** `refused` is refused, then `api` answers with this layout of the Project. */
async function afterAnswer(layout: { failed: boolean; reason?: string; repos: string[] }, refused: string): Promise<string | undefined> {
  app.layout = { failed: layout.failed, reason: layout.reason ?? null, repos: layout.repos.map((name) => ({ path: `${app.path}/${name}` })) }
  const reports = healthReports()
  const row: Check = { id: 'github-access', group: 'Projects', title: 'GitHub access', project: { id: app.id, name: 'Shop' }, status: 'ok', severity: 'critical', detail: '', hint: '', command: null, actions: [], opensFirstRun: false }
  reports.setChecks({ checks: [row], checkedAt: '2026-12-26T08:00:00Z' }, reports.begin())
  const health = appGithubHealth('PR badges')
  health.failed(app.path, 'gh: Bad credentials (HTTP 401)', `${app.path}/${refused}`)
  expect(status()).toBe('fail')
  health.answered(app.path, `${app.path}/api`)
  await new Promise((resolve) => setImmediate(resolve))
  expect(app.asked).toEqual([app.path])
  return status()
}

it.each([
  ['fail while the layout holds the refused repository', { failed: false, repos: ['api', 'web'] }, 'web', 'fail'],
  ['ok when the layout holds it no longer', { failed: false, repos: ['api'] }, 'web', 'ok'],
  ['ok when the common folder of several repositories was refused', { failed: false, repos: ['api'] }, '', 'ok'],
  ['ok when the Project is one repository now', { failed: false, repos: [] }, 'web', 'ok'],
  ['fail when that one repository, its own folder, is refused', { failed: false, repos: [] }, '', 'fail'],
  ['fail when the layout could not be read', { failed: true, repos: [] }, 'web', 'fail'],
  // The Full-mode fallback of the Harness names no repositories: that is no word that there is one (worfy-polish 498).
  ['fail when the Harness gave a reason in place of the repositories', { failed: false, reason: 'the Project has no Profile', repos: [] }, 'web', 'fail'],
])('the row is %s', async (_name, layout, refused, expected) => {
  expect(await afterAnswer(layout, refused)).toBe(expected)
})
