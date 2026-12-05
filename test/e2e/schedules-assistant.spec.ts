// The cards of Schedules in the Assistant's chat (worfy-schedules ticket 09), on the built app with the fake agent
// (WORFY_AGENT=fake, set by launchApp) and main's clock pinned with WORFY_NOW. No model runs: the proposals are what the
// fake Assistant's `schedule_propose` and `schedule_change_propose` keep, written into the Assistant's memory file
// (<data>/assistant/memory.json) before the start, as assistant.spec.ts does for a card «before → after»:
// - a card of a new Schedule shows the fields and the dates main counts; the time changed on the card, Accept makes the
//   Schedule, from the chat with the proposal named; the card goes, and the Schedules view shows it Active at that time;
// - a card that changes the model says it needs a new Accept, and until Accept the Schedule keeps its model and its
//   consent; Accept writes the new model with a new consent.
// What main did is read from its data folder. Every Project, Schedule and text is invented.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { launchApp, showSidebarSection, viewButton, type LaunchedApp } from './helpers'
import { ms } from '../time-scale'

test.setTimeout(ms(120_000))

const SHOP = 'shop-0000000e'
const ID = '00000000-0000-4000-8000-000000000001'
const PROMPT = 'Audit the modules.\nReport only what you reproduced.'
const OPUS = 'claude-opus-5-5'
const SONNET = 'claude-sonnet-5'
/** Saturday 28 November 2026, 11:00 in Berlin: the first date of the rule is Monday 30 November. */
const NOW = Date.parse('2026-11-28T10:00:00.000Z')
const RULE = { freq: 'WEEKLY', interval: 1, byDay: ['MO', 'TU', 'WE', 'TH', 'FR'], byHour: [7], byMinute: 30, start: '2026-11-30T07:30', timeZone: 'Europe/Berlin' }

let scratch: string
let dataDir: string
let app: LaunchedApp | null = null

/** A repository with one commit on main, and a data folder that lists it as the one Project. */
test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-schedules-09-')))
  const repo = join(scratch, 'shop')
  mkdirSync(repo, { recursive: true })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, env })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'README.md'), 'shop')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  dataDir = join(scratch, 'data')
  mkdirSync(join(dataDir, SHOP), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: SHOP, name: 'shop', path: realpathSync.native(repo) }], activeId: SHOP }))
})

test.afterEach(async () => {
  await app?.close()
  app = null
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** The proposal the fake Assistant kept, in its memory file. */
function proposal(id: string, title: string, schedule: Record<string, unknown>): void {
  mkdirSync(join(dataDir, 'assistant'), { recursive: true })
  writeFileSync(
    join(dataDir, 'assistant', 'memory.json'),
    JSON.stringify({ duties: {}, rules: [], items: {}, proposals: [{ id, title, why: 'You asked for it in the chat.', item: null, prepare: null, schedule, createdAt: NOW, updatedAt: NOW }] }),
  )
}

const fingerprint = (model: string): string => createHash('sha256').update(JSON.stringify([PROMPT, SHOP, 'claude', model])).digest('hex')

interface KeptSchedule {
  id: string
  name: string
  model: string
  rule: { byMinute: number; start: string }
  consent: { fingerprint: string; from: { kind: string; proposalId?: string } } | null
}

/** The Schedules main keeps. */
const kept = (): KeptSchedule[] => {
  const file = join(dataDir, 'schedules', 'schedules.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { schedules: KeptSchedule[] }).schedules : []
}

const launch = async (): Promise<Page> => {
  app = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_NOW: new Date(NOW).toISOString() } })
  return app.window
}

/** The Assistant's Chat, where the cards of Schedules follow the conversation. */
async function chat(window: Page): Promise<Locator> {
  await showSidebarSection(window, 'Assistant')
  const section = window.getByRole('region', { name: 'Assistant', exact: true })
  await section.getByRole('tab', { name: 'Chat' }).click()
  return section.getByTestId('assistant-chat')
}

test('a card of a new Schedule: main\'s dates, the time changed on the card, Accept; the Schedule is in the Schedules view', async () => {
  proposal('prop-new', 'Daily audit', { kind: 'new', fields: { name: 'daily-audit', projectId: SHOP, vendor: 'claude', model: OPUS, modelAlias: null, prompt: PROMPT, rule: RULE, limits: 'global' } })
  const window = await launch()
  const card = (await chat(window)).getByRole('article', { name: 'Daily audit' })
  await expect(card.getByLabel('Name', { exact: true })).toHaveValue('daily-audit')
  await expect(card.getByLabel('Prompt', { exact: true })).toHaveValue(PROMPT)
  // main counts the dates by its pinned clock; the window's own clock is not pinned, so a year may follow the day.
  await expect(card.getByTestId('schedule-next-run')).toHaveText([/^Mon 30 Nov( 2026)?, 07:30/, /^Tue 1 Dec( 2026)?, 07:30/, /^Wed 2 Dec( 2026)?, 07:30/])
  expect(kept()).toEqual([])

  await card.getByLabel('Time', { exact: true }).fill('07:40')
  await expect(card.getByTestId('schedule-next-run').first()).toHaveText(/^Mon 30 Nov( 2026)?, 07:40/)
  await card.getByRole('button', { name: 'Accept' }).click()
  await expect(card).toHaveCount(0)
  await expect.poll(() => kept().map((each) => [each.name, each.model, each.rule.start, each.consent?.from])).toEqual([['daily-audit', OPUS, '2026-11-30T07:40', { kind: 'chat', proposalId: 'prop-new' }]])

  await viewButton(window, 'schedules').click()
  const schedule = window.getByRole('article', { name: 'daily-audit', exact: true })
  await expect(schedule.getByTestId('schedule-state')).toHaveText('Active')
  await expect(schedule.getByTestId('schedule-next')).toHaveText(/^Next: Mon 30 Nov( 2026)?, 07:40/)
})

test('a card that changes the model says it needs a new Accept; the Schedule keeps its model and consent until Accept', async () => {
  mkdirSync(join(dataDir, 'schedules'), { recursive: true })
  writeFileSync(
    join(dataDir, 'schedules', 'schedules.json'),
    JSON.stringify({
      schedules: [
        {
          id: ID,
          slug: 'daily-audit',
          name: 'daily-audit',
          projectId: SHOP,
          vendor: 'claude',
          model: OPUS,
          modelAlias: null,
          prompt: PROMPT,
          rule: RULE,
          limits: 'global',
          handledUntil: NOW,
          paused: null,
          consent: { fingerprint: fingerprint(OPUS), acceptedAt: NOW - 86_400_000, from: { kind: 'form' } },
        },
      ],
    }),
  )
  proposal('prop-model', 'Move daily-audit to Sonnet', { kind: 'change', scheduleId: ID, action: 'edit', fields: { model: SONNET } })
  const window = await launch()
  const card = (await chat(window)).getByRole('article', { name: 'Move daily-audit to Sonnet' })
  await expect(card.getByTestId('schedule-needs-accept')).toHaveText('Changing the model needs a new Accept')
  await expect(card).toContainText(OPUS)
  await expect(card).toContainText(SONNET)
  // Shown, not applied: the Schedule runs as it was.
  expect(kept().map((each) => [each.model, each.consent?.fingerprint])).toEqual([[OPUS, fingerprint(OPUS)]])

  await card.getByRole('button', { name: 'Accept' }).click()
  await expect(card).toHaveCount(0)
  await expect.poll(() => kept().map((each) => [each.model, each.consent?.fingerprint, each.consent?.from])).toEqual([[SONNET, fingerprint(SONNET), { kind: 'chat', proposalId: 'prop-model' }]])
  await viewButton(window, 'schedules').click()
  await expect(window.getByRole('article', { name: 'daily-audit', exact: true }).getByTestId('schedule-state')).toHaveText('Active')
})
