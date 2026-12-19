import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { launchApp, showSidebarSection, viewButton, type LaunchedApp } from './helpers'
import { snapshotThemes } from './snapshots'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'

// The Pull requests view (worfy-pr-inbox ticket 03) against the built app: two Projects, `web` and `ops`, each a
// temporary git repository whose `origin` is on github.com, and gh the stub of launchApp over a graphql.json of
// invented PRs (test/fixtures/gh/gh-stub.mjs). The reader of ticket 02 searches them; the view shows them.
// - the toolbar tab opens the view, the sidebar section counts the groups, the palette opens the view too;
// - two panes (worfy-polish 96): the list by group on the left, the selected PR on the right with its threads; a click
//   or ↑ / ↓ selects a PR, and its "N new since you looked" goes; Send all (2) of the strip opens its dialog and posts
//   nothing on Cancel; a long repository name at 1280 px is cut alone, the list never scrolls sideways; a long Epic
//   name in the Ticket chip is cut after the repository name and never covers #N (worfy-polish 103); screenshots at
//   1280 and 1600 px, both themes;
// - opening the view reads GitHub at once (worfy-polish 125): a review comment left after the last search shows
//   without waiting for the timer, and opening it again within 30 seconds reads nothing;
// - openPrInboxOf with a PR of the other Project selects that Project and opens its view on the PR;
// - the switch of Project settings: off, main runs no gh for the Project; on again, it reads;
// - the stub's log holds no write of any kind after all of it: the view only reads (ADR-0105);
// - a draft reply (worfy-pr-inbox ticket 05): shown under its thread in the pane of the selected PR, nothing posted
//   without a click — not on selecting, not on ↑ / ↓; edited and sent, one POST whose body is the edited text (the Profile folder and review-draft-lint are the repository's own scripts
//   over a temporary Harness home, through stand-ins in the temporary Claude home);
// - Fix checks in the strip of a red PR (worfy-pr-follow ticket 04): a new Session Node whose first message is the
//   Project's template with the head the stub gives, on the fake agent; a screenshot of the strip in both themes.
// - an organization's SAML SSO (worfy-auth-check ticket 06): the stub's search and repository answer 403 with
//   X-GitHub-SSO; the Health check dot turns red and the Project's GitHub access row names the organization with
//   Open link, which is never clicked (it would open the system's browser).
// Every name, login and text is invented.

const PROFILE = join(import.meta.dirname, '..', '..', 'harness', 'bin', 'profile')
const REVIEW_DRAFT_LINT = join(import.meta.dirname, '..', '..', 'harness', 'bin', 'review-draft-lint')

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const WEB = 'web-0000000w'
const OPS = 'ops-0000000o'
const ME = 'dev-me'
const ANA = 'dev-ana'
/** The reader's look at the Projects (INBOX_TICK_MS of src/main/github/inbox.ts) and a margin: a Project never read is read at the next one. */
const TICK_AND_MARGIN_MS = 35_000

let scratch: string
let dataDir: string
let claudeHome: string
let ghDir: string
let ghLog: string

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

const at = (hoursAgo: number): string => new Date(Date.now() - hoursAgo * 3_600_000).toISOString()
const comment = (id: string, author: string, hoursAgo: number, body: string, repo: string, number: number) => ({
  id,
  databaseId: Number(id.replace(/\D/gu, '')) || 1,
  author: { login: author },
  body,
  createdAt: at(hoursAgo),
  url: `https://github.com/${repo}/pull/${number}#discussion_r${id.replace(/\D/gu, '')}`,
})

interface StubPull {
  repo: string
  number: number
  updatedAt: string
  headRefOid: string
  reviewRequested: boolean
  involves: boolean
  pull: Record<string, unknown>
}

/** A PR of the stub in the shape of the reader's details query; mine unless `author` says otherwise. */
function stubPull(
  repo: string,
  number: number,
  title: string,
  over: { author?: string; requested?: { login?: string; team?: string }[]; reviewDecision?: string | null; ci?: string; threads?: unknown[]; draft?: boolean; size?: [number, number]; merge?: string; branch?: string; head?: string } = {},
): StubPull {
  const author = over.author ?? ME
  const requested = over.requested ?? []
  return {
    repo,
    number,
    updatedAt: at(1),
    headRefOid: over.head ?? `sha${number}`,
    reviewRequested: requested.length > 0,
    involves: true,
    pull: {
      title,
      url: `https://github.com/${repo}/pull/${number}`,
      state: 'OPEN',
      isDraft: over.draft ?? false,
      createdAt: at(72),
      author: { login: author },
      headRefName: over.branch ?? `feature/${number}`,
      reviewDecision: over.reviewDecision ?? null,
      mergeable: 'MERGEABLE',
      mergeStateStatus: over.merge ?? 'CLEAN',
      additions: over.size?.[0] ?? 40,
      deletions: over.size?.[1] ?? 6,
      commits: { nodes: [{ commit: { statusCheckRollup: { state: over.ci ?? 'SUCCESS' } } }] },
      reviewRequests: { nodes: requested.map((who) => ({ requestedReviewer: who.team ? { __typename: 'Team', slug: who.team } : { __typename: 'User', login: who.login } })) },
      latestOpinionatedReviews: { nodes: [] },
      reviewThreads: { nodes: over.threads ?? [] },
      comments: { nodes: [] },
    },
  }
}

const WEB_REPO = 'example-org/web'
const OPS_REPO = 'example-org/ops'

/** A review comment in GitHub markdown: bold, a list, inline code, a code block and a reference (worfy-polish ticket 104). */
const C12_BODY = ['A **comment** would help, see #40:', '', '- above the loop', '- in `retryUpload()` too', '', '```ts', 'const tries = 3', '```'].join('\n')

/** web: a review asked of my team, my PR owing an answer with two new comments, one with red CI; ops: one review asked of me. */
const PULLS: StubPull[] = [
  stubPull(WEB_REPO, 41, 'Add the export button', { author: ANA, requested: [{ team: 'web-team' }], reviewDecision: 'REVIEW_REQUIRED', ci: 'PENDING', size: [96, 310], merge: 'BLOCKED' }),
  stubPull(WEB_REPO, 118, 'Retry the upload', {
    size: [184, 22],
    reviewDecision: 'REVIEW_REQUIRED',
    merge: 'BLOCKED',
    threads: [
      {
        id: 'T1',
        isResolved: false,
        isOutdated: false,
        path: 'src/upload.ts',
        line: 12,
        viewerCanReply: true,
        comments: { nodes: [comment('C11', ANA, 5, 'Why three tries here?', WEB_REPO, 118), comment('C12', ANA, 4, C12_BODY, WEB_REPO, 118)] },
      },
    ],
  }),
  stubPull(WEB_REPO, 40, 'Fix the date picker', { ci: 'FAILURE', size: [12, 9], merge: 'UNSTABLE' }),
  stubPull(OPS_REPO, 5, 'Rotate the keys', { author: ANA, requested: [{ login: ME }] }),
]

function repo(name: string, slug: string): string {
  const path = join(scratch, name)
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'README.md'), `# ${name}\n`)
  git(path, 'init', '-q')
  git(path, 'add', '.')
  git(path, 'commit', '-q', '-m', 'init')
  git(path, 'remote', 'add', 'origin', `https://github.com/${slug}.git`)
  return path
}

/** The Project's settings.json with the PR inbox switched as asked (the templates empty: not configured). */
function settings(projectId: string, prInbox: boolean): void {
  mkdirSync(join(dataDir, projectId), { recursive: true })
  writeFileSync(join(dataDir, projectId, 'settings.json'), JSON.stringify({ actionTemplates: { shipTicket: '', runWave: '', gateQueue: '', prReply: '' }, prInbox }))
}

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-pr-inbox-')))
  dataDir = join(scratch, 'data')
  claudeHome = join(scratch, 'claude-home')
  ghDir = join(scratch, 'gh')
  ghLog = join(scratch, 'gh-calls.jsonl')
  mkdirSync(claudeHome, { recursive: true })
  mkdirSync(ghDir, { recursive: true })
  writeFileSync(join(ghDir, 'graphql.json'), JSON.stringify({ viewer: ME, pulls: PULLS }))
  const web = repo('web', WEB_REPO)
  const ops = repo('ops', OPS_REPO)
  mkdirSync(join(dataDir, WEB), { recursive: true })
  mkdirSync(join(dataDir, OPS), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: WEB, name: 'web', path: web }, { id: OPS, name: 'ops', path: ops }], activeId: WEB }))
})

test.afterEach(async () => {
  await removeDir(scratch)
})

const launch = (): Promise<LaunchedApp> => launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, GH_STUB_DIR: ghDir, GH_STUB_LOG: ghLog } })

/** Every gh call so far, its arguments. */
const ghCalls = (): string[][] => (existsSync(ghLog) ? readFileSync(ghLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as string[]) : [])
const graphqlCalls = (): string[][] => ghCalls().filter((args) => args[0] === 'api' && args[1] === 'graphql')

/**
 * No call that could write to GitHub: no method but GET; no REST call with a body (`-f`, `-F`, `--field`,
 * `--raw-field`, `--input`) unless it says GET, since gh then sends a POST; no GraphQL mutation, and no GraphQL
 * body from a file; no `gh pr` or `gh issue` subcommand that writes.
 */
function expectNoWrite(): void {
  // A flag as gh takes it: `--name value`, `--name=value`, `-x value` or `-xvalue`.
  const valueOf = (args: string[], names: string[]): string | undefined => {
    for (const [index, arg] of args.entries()) {
      for (const name of names) {
        if (arg === name) return args[index + 1] ?? ''
        if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1)
        if (!name.startsWith('--') && arg.startsWith(name)) return arg.slice(name.length)
      }
    }
    return undefined
  }
  const writes = ghCalls().filter((args) => {
    const named = valueOf(args, ['-X', '--method'])?.toUpperCase()
    if (named !== undefined && named !== 'GET') return true
    if (args.some((arg) => /^(?:-[fF]|--field=|--raw-field=)?query=\s*mutation\b/u.test(arg))) return true
    if (args[0] === 'api') {
      if (valueOf(args, ['--input']) !== undefined) return true
      const body = valueOf(args, ['-f', '-F', '--field', '--raw-field']) !== undefined
      if (args[1] !== 'graphql' && body && named !== 'GET') return true
    }
    return (args[0] === 'pr' || args[0] === 'issue') && ['comment', 'review', 'merge', 'edit', 'create', 'close', 'ready'].includes(args[1] ?? '')
  })
  expect(writes).toEqual([])
}

const section = (window: Page): Locator => window.getByRole('region', { name: 'Pull requests' })
const sectionRow = (window: Page, project: string, group: string): Locator => window.locator(`[data-testid="pr-inbox-section-row"][data-project="${project}"][data-group="${group}"]`)
const view = (window: Page): Locator => window.getByTestId('pr-inbox-view')
const prRow = (window: Page, repo: string, number: number): Locator => window.locator(`[data-testid="pr-inbox-row"][data-repo="${repo}"][data-number="${number}"]`)
const pane = (window: Page): Locator => window.getByTestId('pr-inbox-pane')
/** The PRs the list marks selected, as `owner/name#N`. */
const selectedRows = (window: Page): Promise<string[]> =>
  window.locator('[data-testid="pr-inbox-row"][data-selected="true"]').evaluateAll((rows) => rows.map((row) => `${row.getAttribute('data-repo')}#${row.getAttribute('data-number')}`))

test('the toolbar, the sidebar and the palette open the view; a click and ↑ / ↓ select a PR, its threads show and its new mark goes; nothing is written to GitHub', async () => {
  const launched = await launch()
  try {
    const { window } = launched
    await showSidebarSection(window, 'Pull requests')
    // The sidebar counts the groups of both Projects once the first search has answered.
    await expect(sectionRow(window, WEB, 'needs-review')).toContainText('Needs my review1', { timeout: ms(30_000) })
    await expect(sectionRow(window, WEB, 'needs-answer')).toContainText('Needs my answer1')
    await expect(sectionRow(window, WEB, 'needs-fix')).toContainText('Needs a fix1')
    await expect(sectionRow(window, OPS, 'needs-review')).toContainText('Needs my review1')
    await expect(section(window).getByTestId('pr-inbox-section-row')).toHaveCount(4)

    // The toolbar: the fifth tab opens the view of the active Project.
    const views = window.getByRole('group', { name: 'View', exact: true })
    await expect(views.getByRole('button')).toHaveText(['Canvas', 'Session'])
    await viewButton(window, 'pull-requests').click()
    await expect(viewButton(window, 'pull-requests')).toHaveAttribute('aria-pressed', 'true')
    await expect(window.getByRole('main', { name: 'Pull requests' })).toBeVisible()
    await expect(view(window)).toHaveAttribute('data-project', WEB)
    // The list holds the groups that have a PR; the view selects the one that waits for an answer by itself.
    await expect(view(window).getByTestId('pr-inbox-group-title')).toHaveText(['Needs my review', 'Needs my answer', 'Needs a fix'])
    await expect(view(window).getByTestId('pr-inbox-next')).toHaveText(/^Next search in \d+ min$/u)
    await expect(pane(window)).toHaveAttribute('data-number', '118')
    expect(await selectedRows(window)).toEqual([`${WEB_REPO}#118`])
    const shots = await snapshotThemes(window, 'pr-inbox-view')
    console.log(`pull requests view: ${shots.light} ${shots.dark}`)

    // The selected PR in full: its thread, what to do next, CI, review, merge state and size.
    const answer = prRow(window, WEB_REPO, 118)
    await expect(pane(window).getByTestId('pr-inbox-thread')).toHaveCount(1)
    await expect(pane(window).getByTestId('pr-inbox-thread-link')).toHaveText('src/upload.ts:12')
    await expect(pane(window).getByTestId('pr-inbox-comment')).toHaveCount(2)
    await expect(pane(window).getByTestId('pr-inbox-comment').first()).toContainText('Why three tries here?')
    // The second comment reads as GitHub markdown: no raw `**`, a list, a code block, #40 a link (worfy-polish ticket 104).
    const marked = pane(window).getByTestId('pr-inbox-comment-body').nth(1)
    await expect(marked.locator('strong')).toHaveText('comment')
    await expect(marked.locator('li')).toHaveText(['above the loop', 'in retryUpload() too'])
    await expect(marked.locator('pre code')).toHaveText('const tries = 3')
    await expect(marked.getByRole('link', { name: '#40' })).toHaveAttribute('href', `https://github.com/${WEB_REPO}/issues/40`)
    await expect(marked).not.toContainText('**')
    await expect(pane(window).getByTestId('pr-inbox-next-step-title')).toHaveText('Answer 1 open thread')
    await expect(pane(window).getByTestId('pr-inbox-size')).toHaveText('+184−22')
    await expect(pane(window).getByTestId('pr-inbox-merge')).toHaveText('Blocked')
    // The row carries approvals (worfy-pr-review ticket 03): the Approvals cell replaces Review. The stub reads no rule
    // while GitHub says REVIEW_REQUIRED, so the rule is not visible to the account: `0/?`.
    await expect(pane(window).getByTestId('pr-inbox-review')).toHaveCount(0)
    await expect(pane(window).locator('[data-fact="approvals"]').getByTestId('approvals-chip')).toHaveText('0/?')
    await expect(pane(window).getByTestId('pr-inbox-approvals-note')).toHaveText('rule not visible to your account')
    // Selected by the view itself: still new. A click is the user's look: "2 new since you looked" goes once main has it.
    await expect(answer.getByTestId('pr-inbox-new')).toHaveAttribute('aria-label', '2 new since you looked')
    await expect(pane(window).getByTestId('pr-inbox-pane-new')).toHaveText('2 new since you looked')
    await answer.getByRole('button', { name: /Retry the upload/u }).click()
    await expect(answer.getByTestId('pr-inbox-new')).toHaveCount(0)
    await expect(pane(window).getByTestId('pr-inbox-pane-new')).toHaveCount(0)
    // What the user has seen is in the Project's data folder, as ids and a time, never a text (ADR-0005).
    const seen = readFileSync(join(dataDir, WEB, 'pr-inbox.json'), 'utf8')
    expect(JSON.parse(seen)).toMatchObject({ pulls: { [`${WEB_REPO}#118`]: { seenHeadOid: 'sha118' } } })
    expect(seen).not.toContain('three tries')

    // ↑ and ↓ move the selection along the list: the review request through a team, then the PR to fix.
    await window.keyboard.press('ArrowUp')
    await expect(pane(window)).toHaveAttribute('data-number', '41')
    await expect(pane(window).getByTestId('pr-inbox-via-team')).toHaveText('via team')
    await expect(pane(window).getByTestId('pr-inbox-next-step-title')).toHaveText('Your review is asked')
    await window.keyboard.press('ArrowDown')
    await window.keyboard.press('ArrowDown')
    await expect(pane(window)).toHaveAttribute('data-number', '40')
    await expect(pane(window).getByTestId('pr-inbox-next-step-title')).toHaveText('CI failing')
    expect(await selectedRows(window)).toEqual([`${WEB_REPO}#40`])

    // The palette opens the view from the Canvas.
    await views.getByRole('button', { name: 'Canvas' }).click()
    await expect(view(window)).toBeHidden()
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill('Pull requests')
    await expect(window.getByTestId('palette-option').first()).toContainText('Pull requests')
    await window.keyboard.press('Enter')
    await expect(view(window)).toBeVisible()

    // A group of the sidebar opens the view on that group.
    await views.getByRole('button', { name: 'Canvas' }).click()
    await sectionRow(window, WEB, 'needs-fix').click()
    await expect(view(window)).toBeVisible()
    await expect(view(window).locator('[data-testid="pr-inbox-group"][data-focused="true"]')).toHaveAttribute('data-group', 'needs-fix')

    // The view open and a thread open: the stub saw reads only.
    expect(graphqlCalls().length).toBeGreaterThan(0)
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

test('opening the view reads GitHub at once: a review comment left after the last search shows without waiting for the timer; opening again within 30 s reads nothing (worfy-polish 125)', async () => {
  const launched = await launch()
  try {
    const { app, window } = launched
    await showSidebarSection(window, 'Pull requests')
    await expect(sectionRow(window, WEB, 'needs-answer')).toContainText('Needs my answer1', { timeout: ms(30_000) })
    // Both Projects read: no first search is still under way when the count is taken.
    await expect(sectionRow(window, OPS, 'needs-review')).toContainText('Needs my review1', { timeout: ms(30_000) })
    const searchCalls = (): number => graphqlCalls().filter((args) => args.some((arg) => arg.includes('search('))).length
    const searched = searchCalls()

    // A colleague comments on #118 after that search: GitHub moves its updatedAt.
    const pulls = PULLS.map((pull) => {
      if (pull.number !== 118) return pull
      const threads = (pull.pull.reviewThreads as { nodes: { comments: { nodes: unknown[] } }[] }).nodes
      const thread = { ...threads[0]!, comments: { nodes: [...threads[0]!.comments.nodes, comment('C13', ANA, 0, 'Rename tries to attempts, please', WEB_REPO, 118)] } }
      return { ...pull, updatedAt: new Date().toISOString(), pull: { ...pull.pull, reviewThreads: { nodes: [thread] } } }
    })
    writeFileSync(join(ghDir, 'graphql.json'), JSON.stringify({ viewer: ME, pulls }))
    // A minute later by main's clock: past the 30 s of the read on opening, far from the timer's next search (5 min).
    await app.evaluate((_electron, ahead) => {
      const real = Date.now.bind(Date)
      Date.now = () => real() + ahead
    }, 60_000)

    const views = window.getByRole('group', { name: 'View', exact: true })
    await viewButton(window, 'pull-requests').click()
    await expect(pane(window)).toHaveAttribute('data-number', '118')
    // Well within the reader's next look (30 s) and its next search (5 min): only the read on opening brings it.
    await expect(pane(window).getByTestId('pr-inbox-comment').last()).toContainText('Rename tries to attempts', { timeout: ms(10_000) })
    expect(searchCalls()).toBe(searched + 1)
    // The read is over: the next search is shown again in place of the reading line.
    await expect(view(window).getByTestId('pr-inbox-reading')).toHaveCount(0)
    await expect(view(window).getByTestId('pr-inbox-next')).toHaveText(/^Next search in \d+ min$/u)

    // Away and back at once: the read on opening is under 30 s old, so main reads nothing.
    await views.getByRole('button', { name: 'Canvas' }).click()
    await viewButton(window, 'pull-requests').click()
    await expect(view(window).getByTestId('pr-inbox-next')).toBeVisible()
    await window.waitForTimeout(ms(1_000))
    expect(searchCalls()).toBe(searched + 1)
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

test('openPrInboxOf with a PR of the other Project selects it and opens its view on that PR', async () => {
  const launched = await launch()
  try {
    const { window } = launched
    await showSidebarSection(window, 'Pull requests')
    await launched.app.context().addInitScript(() => {
      ;(globalThis as unknown as { __worfyPrInbox: object }).__worfyPrInbox = {}
    })
    await window.reload()
    await expect(window.getByTestId('app-shell')).toBeVisible()
    await expect.poll(() => window.evaluate(() => typeof (globalThis as unknown as { __worfyPrInbox?: { open?: unknown } }).__worfyPrInbox?.open)).toBe('function')
    await expect(sectionRow(window, OPS, 'needs-review')).toBeVisible({ timeout: ms(30_000) })

    const refused = await window.evaluate(
      ([project, active, slug]) =>
        (globalThis as unknown as { __worfyPrInbox: { open: (p: string, a: string, pr: { repo: string; number: number }) => Promise<string | undefined> } }).__worfyPrInbox.open(project, active, { repo: slug, number: 5 }),
      [OPS, WEB, OPS_REPO] as const,
    )
    expect(refused ?? null).toBeNull()
    await expect(window.locator('.w-toolbar__subtitle')).toHaveAttribute('title', /^ops · /u)
    await expect(view(window)).toHaveAttribute('data-project', OPS)
    await expect(prRow(window, OPS_REPO, 5)).toHaveAttribute('data-selected', 'true')
    await expect(pane(window)).toHaveAttribute('data-repo', OPS_REPO)
    await expect(pane(window).getByTestId('pr-inbox-pane-title')).toHaveText('Rotate the keys')

    // A PR the inbox does not hold: the view opens and says so.
    await window.evaluate(
      ([project, slug]) =>
        (globalThis as unknown as { __worfyPrInbox: { open: (p: string, a: string, pr: { repo: string; number: number }) => Promise<string | undefined> } }).__worfyPrInbox.open(project, project, { repo: slug, number: 999 }),
      [OPS, OPS_REPO] as const,
    )
    await expect(view(window).getByTestId('pr-inbox-missing')).toHaveText(`This pull request is not in the inbox: ${OPS_REPO}#999`)
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

test('the switch of Project settings: off, main runs no gh for the Project; on, it reads; off again, the view says so', async () => {
  test.setTimeout(ms(180_000))
  // Both Projects start with the switch off.
  settings(WEB, false)
  settings(OPS, false)
  const launched = await launch()
  try {
    const { window } = launched
    await showSidebarSection(window, 'Pull requests')
    await viewButton(window, 'pull-requests').click()
    await expect(view(window).getByTestId('pr-inbox-off')).toBeVisible({ timeout: ms(15_000) })
    await expect(section(window).getByTestId('pr-inbox-section-empty')).toBeVisible()
    const shots = await snapshotThemes(window, 'pr-inbox-off')
    console.log(`pull requests view, off: ${shots.light} ${shots.dark}`)
    // Past one look of the reader, which reads a Project never read: still not one search.
    await window.waitForTimeout(TICK_AND_MARGIN_MS)
    expect(graphqlCalls()).toEqual([])

    // On in Project settings of web: the view asks again on the settings change and main reads web at once, without
    // waiting for the reader's next look (30 s), so the view fills within the usual wait.
    const openSettings = async () => {
      await showSidebarSection(window, 'Projects')
      await window.getByTestId('project-row').filter({ hasText: 'web' }).click({ button: 'right' })
      await window.getByRole('menuitem', { name: 'Project settings…' }).click()
      return window.getByRole('dialog', { name: 'Project settings' })
    }
    let dialog = await openSettings()
    const toggle = dialog.getByRole('switch', { name: 'Read pull requests from GitHub' })
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    expect(JSON.parse(readFileSync(join(dataDir, WEB, 'settings.json'), 'utf8'))).toMatchObject({ prInbox: true })
    await expect(prRow(window, WEB_REPO, 118)).toBeVisible({ timeout: ms(15_000) })
    expect(graphqlCalls().length).toBeGreaterThan(0)
    // ops stays off: no search names its repository.
    expect(graphqlCalls().filter((args) => args.join(' ').includes(OPS_REPO))).toEqual([])

    // Off again: the view says so at once, and the reader runs no more gh for web.
    dialog = await openSettings()
    await expect(dialog.getByRole('switch', { name: 'Read pull requests from GitHub' })).toHaveAttribute('aria-checked', 'true')
    await dialog.getByRole('switch', { name: 'Read pull requests from GitHub' }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await expect(view(window).getByTestId('pr-inbox-off')).toBeVisible()
    await expect(prRow(window, WEB_REPO, 118)).toHaveCount(0)
    const before = graphqlCalls().length
    await window.waitForTimeout(TICK_AND_MARGIN_MS)
    expect(graphqlCalls()).toHaveLength(before)
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

/**
 * A Harness home where `web` is a registered Project with a Profile folder, and stand-ins of `profile` and
 * `review-draft-lint` in the Claude home (the old layout, src/main/harness/locate.ts) that run the repository's own
 * scripts over it: nothing of the machine's own Harness is read or written. Returns the Profile folder.
 */
function harnessForWeb(): string {
  const harnessHome = join(scratch, 'harness-home')
  const home = join(scratch, 'home')
  const profileDir = join(harnessHome, 'projects', 'web')
  for (const dir of [join(harnessHome, 'gate'), profileDir, home, join(claudeHome, 'bin')]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [{ key: 'web', match: join(scratch, 'web'), profile: 'web' }] }))
  // The account replies go from: without one Send refuses.
  writeFileSync(join(profileDir, 'profile.json'), `${JSON.stringify({ schema: 2, name: 'web', mode: 'full', github: { account: ME } }, null, 2)}\n`)
  writeFileSync(join(ghDir, 'tokens.json'), JSON.stringify({ [ME]: 'tok-me' }))
  const env = { HARNESS_HOME: harnessHome, HOME: home, USERPROFILE: home }
  for (const [name, script] of [
    ['profile', PROFILE],
    ['review-draft-lint', REVIEW_DRAFT_LINT],
  ] as const)
    writeFileSync(
      join(claudeHome, 'bin', name),
      [
        "const { spawnSync } = require('node:child_process')",
        `const env = { ...process.env, ...${JSON.stringify(env)} }`,
        'for (const name of ["CLAUDE_GATE_CONFIG", "CLAUDE_GATE_RESOLVE", "CLAUDE_PROFILES_DIR", "CLAUDE_PROFILE_BIN", "CLAUDE_TICKET_BIN", "EVAL_HARNESS_HOME"]) delete env[name]',
        `const run = spawnSync(process.execPath, [${JSON.stringify(script)}, ...process.argv.slice(2)], { stdio: 'inherit', env })`,
        'process.exit(run.status ?? 1)',
        '',
      ].join('\n'),
    )
  return profileDir
}

test('a draft reply under its thread in the pane: nothing is posted on selecting or on ↑ / ↓; edited and sent, one POST with the edited text', async () => {
  const profileDir = harnessForWeb()
  const draftFile = join(profileDir, 'state', 'pr-inbox', 'drafts', 'example-org-web-118.json')
  mkdirSync(dirname(draftFile), { recursive: true })
  const drafted = 'Three tries: the server drops the first one.'
  writeFileSync(
    draftFile,
    JSON.stringify({ schema: 1, repo: WEB_REPO, pr: 118, headOid: 'abc1234', items: [{ kind: 'thread', threadId: 'T1', replyTo: 11, label: 'needs answer', body: drafted, fixPlan: null, state: 'draft', sentUrl: null }] }),
  )
  // The stub may take the reply to thread T1, whose first comment is C11.
  writeFileSync(join(ghDir, 'replies.json'), JSON.stringify({ threads: { T1: 11 } }))
  const launched = await launch()
  try {
    const { window } = launched
    await showSidebarSection(window, 'Pull requests')
    await expect(sectionRow(window, WEB, 'needs-answer')).toBeVisible({ timeout: ms(30_000) })
    await viewButton(window, 'pull-requests').click()
    // Another PR selected: its pane has no draft.
    await prRow(window, WEB_REPO, 41).getByRole('button').click()
    await expect(pane(window)).toHaveAttribute('data-number', '41')
    await expect(pane(window).getByTestId('pr-draft')).toHaveCount(0)
    // ↓ to the PR that waits for an answer: its draft shows under its thread, with the strip that counts it.
    await window.keyboard.press('ArrowDown')
    await expect(pane(window)).toHaveAttribute('data-number', '118')
    const draft = pane(window).getByTestId('pr-inbox-thread').getByTestId('pr-draft')
    await expect(draft.getByTestId('pr-draft-field')).toHaveValue(drafted, { timeout: ms(15_000) })
    await expect(pane(window).getByTestId('pr-inbox-next-step')).toContainText('1 draft reply is ready below: read, edit, then Send under its thread.')
    await expect(pane(window).getByTestId('pr-inbox-draft-replies')).toBeEnabled()
    const shots = await snapshotThemes(window, 'pr-inbox-draft')
    console.log(`pull requests draft: ${shots.light} ${shots.dark}`)
    // ↓ and ↑ again, the view open and the draft read again: not one write.
    await window.keyboard.press('ArrowDown')
    await expect(pane(window)).toHaveAttribute('data-number', '40')
    await window.keyboard.press('ArrowUp')
    await expect(draft.getByTestId('pr-draft-field')).toHaveValue(drafted, { timeout: ms(15_000) })
    await window.waitForTimeout(ms(6_000))
    expectNoWrite()
    expect(ghCalls().filter((args) => args.includes('POST'))).toEqual([])

    const edited = 'Three tries: the server drops the first one.\nI will say so in a comment above the loop.'
    await draft.getByTestId('pr-draft-field').fill(edited)
    expectNoWrite()
    await draft.getByTestId('pr-draft-send').click()
    await expect(draft.getByTestId('pr-draft-sent')).toBeVisible({ timeout: ms(30_000) })
    await expect(draft.getByTestId('pr-draft-sent')).toContainText('View on GitHub')

    const posts = ghCalls().filter((args) => args[0] === 'api' && args.includes('POST'))
    expect(posts).toEqual([['api', '--method', 'POST', `repos/${WEB_REPO}/pulls/118/comments/11/replies`, '-f', `body=${edited}`]])
    expect(JSON.parse(readFileSync(join(ghDir, 'posted.json'), 'utf8'))).toEqual([{ repo: WEB_REPO, pr: 118, replyTo: 11, login: ME, body: edited, url: `https://github.com/${WEB_REPO}/pull/118#discussion_r9001` }])
    const file = JSON.parse(readFileSync(draftFile, 'utf8')) as { items: Record<string, unknown>[] }
    expect(file.items[0]).toMatchObject({ state: 'sent', body: edited, edited: true, sentUrl: `https://github.com/${WEB_REPO}/pull/118#discussion_r9001` })
  } finally {
    await launched.close()
  }
})

/** Where the screenshots of the two panes go for the review of worfy-polish 96: beside Playwright's own output, which each run empties. */
const SCREENS = join(import.meta.dirname, '..', '..', 'test-results', 'worfy-polish-96-screens')

test('two panes at 1280 and 1600 px in both themes: three PRs with a draft, one PR, and none', async () => {
  test.setTimeout(ms(120_000))
  // A third Project whose repository holds no PR: the empty view.
  const docs = repo('docs', 'example-org/docs')
  const DOCS = 'docs-000000d'
  mkdirSync(join(dataDir, DOCS), { recursive: true })
  writeFileSync(
    join(dataDir, 'projects.json'),
    JSON.stringify({
      projects: [
        { id: WEB, name: 'web', path: join(scratch, 'web') },
        { id: OPS, name: 'ops', path: join(scratch, 'ops') },
        { id: DOCS, name: 'docs', path: docs },
      ],
      activeId: WEB,
    }),
  )
  const profileDir = harnessForWeb()
  const draftFile = join(profileDir, 'state', 'pr-inbox', 'drafts', 'example-org-web-118.json')
  mkdirSync(dirname(draftFile), { recursive: true })
  const body = 'Three tries: the server drops the first one. I will say so in a comment above the loop.'
  const item = { kind: 'thread', threadId: 'T1', replyTo: 11, label: 'needs answer', body, fixPlan: 'Add a comment above the retry loop', state: 'draft', sentUrl: null }
  // A second reply, in the conversation: two drafts, so the strip carries Send all (2).
  const thanks = { kind: 'conversation', threadId: null, replyTo: null, label: 'thanks', body: 'Thanks for the quick look, both points are in the next push.', fixPlan: null, state: 'draft', sentUrl: null }
  writeFileSync(draftFile, JSON.stringify({ schema: 1, repo: WEB_REPO, pr: 118, headOid: 'abc1234', items: [item, thanks] }))
  const launched = await launch()
  try {
    const { window } = launched
    await showSidebarSection(window, 'Pull requests')
    await expect(sectionRow(window, WEB, 'needs-answer')).toBeVisible({ timeout: ms(30_000) })
    await viewButton(window, 'pull-requests').click()
    await expect(pane(window).getByTestId('pr-draft-field').first()).toBeVisible({ timeout: ms(15_000) })
    // The strip's main button of a PR with two drafts: Send all (2) opens the dialog with every text; Cancel posts nothing.
    const sendAll = pane(window).getByTestId('pr-inbox-next-step').getByTestId('pr-inbox-next-step-action')
    await expect(sendAll).toHaveText('Send all (2)')
    await sendAll.click()
    const dialog = window.getByTestId('pr-send-all-dialog')
    await expect(dialog.getByTestId('pr-send-all-text')).toHaveText([body, thanks.body])
    await dialog.getByTestId('pr-send-all-cancel').click()
    await expect(dialog).toHaveCount(0)
    expectNoWrite()
    mkdirSync(SCREENS, { recursive: true })
    const shoot = async (name: string): Promise<void> => {
      const shots = await snapshotThemes(window, `pr-inbox-${name}`)
      for (const scheme of ['light', 'dark'] as const) copyFileSync(shots[scheme], join(SCREENS, `${name}-${scheme}.png`))
      console.log(`pull requests ${name}: ${join(SCREENS, `${name}-light.png`)} ${join(SCREENS, `${name}-dark.png`)}`)
    }
    for (const width of [1280, 1600]) {
      await window.setViewportSize({ width, height: 800 })
      await expect(pane(window)).toBeVisible()
      await expect(pane(window).getByTestId('pr-inbox-keys-hint')).toBeVisible()
      // The two panes side by side at both widths.
      const [list, shown] = await Promise.all([window.getByTestId('pr-inbox-list').boundingBox(), pane(window).boundingBox()])
      expect(list !== null && shown !== null && list.x + list.width <= shown.x + 1 && Math.abs(list.y - shown.y) < 2).toBe(true)
      await shoot(`three-prs-${width}`)
    }

    // One PR: ops, from its row of the sidebar; it is selected and shown.
    await sectionRow(window, OPS, 'needs-review').click()
    await expect(view(window)).toHaveAttribute('data-project', OPS)
    await expect(pane(window)).toHaveAttribute('data-number', '5')
    // One PR: no ↑ ↓ to a next one.
    await expect(pane(window).getByTestId('pr-inbox-keys-hint')).toHaveCount(0)
    for (const width of [1280, 1600]) {
      await window.setViewportSize({ width, height: 800 })
      await shoot(`one-pr-${width}`)
    }

    // None: docs, from the Project list.
    await showSidebarSection(window, 'Projects')
    await window.getByTestId('project-row').filter({ hasText: 'docs' }).click()
    await expect(view(window)).toHaveAttribute('data-project', DOCS)
    await expect(view(window).getByTestId('pr-inbox-empty')).toBeVisible({ timeout: ms(45_000) })
    await expect(pane(window)).toHaveCount(0)
    for (const width of [1280, 1600]) {
      await window.setViewportSize({ width, height: 800 })
      await shoot(`no-prs-${width}`)
    }
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

const LONG_REPO = 'example-org/customer-billing-platform-integration-services'

test('a long repository name at 1280 px: the list never scrolls sideways, only the name is cut; #N, the CI text and the Ticket chip stay whole', async () => {
  test.setTimeout(ms(90_000))
  // One Project whose repository has a long name, with Ticket demo 07 (its PR's branch is demo/07).
  const billing = join(scratch, 'billing')
  const issues = join(billing, '.scratch', 'demo', 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(billing, '.scratch', 'demo', 'spec.md'), '# Demo\n')
  writeFileSync(join(issues, '07-ticket-7.md'), ['# 07 — Ticket 7', '', 'Type: task', 'Status: claimed — 2026-10-05', 'Blocked by: —', '', '## Что делаем', '', 'text', ''].join('\n'))
  repo('billing', LONG_REPO)
  const BILLING = 'billing-000000b'
  mkdirSync(join(dataDir, BILLING), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: BILLING, name: 'billing', path: billing }], activeId: BILLING }))
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const answer = join(claudeHome, 'epic-status.json')
  const ticket = { epic: 'demo', num: 7, slug: 'ticket-7', title: '07 — Ticket 7', statusRaw: 'claimed — 2026-10-05', state: 'work', blockedRaw: '—', blockedNums: [], blockedParsed: true }
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: 'demo', hasSpec: true, hasMap: false }], tickets: [ticket] }))
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), catScript(answer))
  chmodSync(join(claudeHome, 'bin', 'epic-status'), 0o755)
  writeFileSync(
    join(ghDir, 'graphql.json'),
    JSON.stringify({
      viewer: ME,
      pulls: [
        stubPull(LONG_REPO, 1207, 'Retry the invoice export when the ledger is busy', { ci: 'FAILURE', merge: 'UNSTABLE', branch: 'demo/07', size: [58, 14] }),
        stubPull(LONG_REPO, 1188, 'Show the currency of each line', { author: ANA, requested: [{ login: ME }], ci: 'PENDING' }),
      ],
    }),
  )
  const launched = await launch()
  try {
    const { window } = launched
    await showSidebarSection(window, 'Pull requests')
    await window.setViewportSize({ width: 1280, height: 800 })
    await expect(sectionRow(window, BILLING, 'needs-fix')).toBeVisible({ timeout: ms(30_000) })
    await viewButton(window, 'pull-requests').click()
    const failing = prRow(window, LONG_REPO, 1207)
    await expect(failing.getByTestId('pr-inbox-ticket')).toHaveText('demo 07', { timeout: ms(30_000) })
    await expect(failing.getByTestId('pr-inbox-ref')).toHaveText('customer-billing-platform-integration-services#1207')
    const list = window.getByTestId('pr-inbox-list')
    // The list does not scroll sideways.
    const widths = await list.evaluate((node) => ({ scroll: node.scrollWidth, client: node.clientWidth }))
    expect(widths.scroll).toBeLessThanOrEqual(widths.client)
    // Only the repository name is cut: it is narrower than its text.
    const name = await failing.getByTestId('pr-inbox-ref-repo').evaluate((node) => ({ scroll: node.scrollWidth, client: node.clientWidth }))
    expect(name.scroll).toBeGreaterThan(name.client)
    // #N, the CI text and the Ticket chip are whole and inside the list.
    const box = await list.boundingBox()
    for (const part of [failing.locator('.w-pr-inbox-item__number'), failing.locator('.w-pr-inbox-ci-text'), failing.getByTestId('pr-inbox-ticket')]) {
      await expect(part).toBeVisible()
      const whole = await part.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)
      const at = await part.boundingBox()
      expect(whole && box !== null && at !== null && at.x >= box.x && at.x + at.width <= box.x + box.width).toBe(true)
    }
    await expect(failing.locator('.w-pr-inbox-item__number')).toHaveText('#1207')
    await expect(failing.locator('.w-pr-inbox-ci-text')).toHaveText('CI failing')
    // Needs fix with failing CI: the strip's main button is Fix checks, and Open checks stays a link (worfy-pr-follow ticket 04).
    await failing.getByRole('button').click()
    await expect(pane(window).getByTestId('pr-inbox-next-step').getByTestId('pr-inbox-follow')).toHaveText(['Fix checks'])
    await expect(pane(window).getByTestId('pr-inbox-next-step-link')).toHaveText('Open checks')
    mkdirSync(SCREENS, { recursive: true })
    const shots = await snapshotThemes(window, 'pr-inbox-long-name-1280')
    for (const scheme of ['light', 'dark'] as const) copyFileSync(shots[scheme], join(SCREENS, `long-name-1280-${scheme}.png`))
    console.log(`pull requests long-name-1280: ${join(SCREENS, 'long-name-1280-light.png')} ${join(SCREENS, 'long-name-1280-dark.png')}`)
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

const LONG_EPIC = 'worfy-very-long-epic-name-for-layout'

test('a long Epic name in the Ticket chip at 1280 px: #N stays whole and uncovered, the repository name gives way first, then the Epic name; the CI text stays whole', async () => {
  test.setTimeout(ms(90_000))
  // One Project, repository example/app, with Ticket 21 of an Epic whose name is longer than the row (its PR's branch
  // is <epic>/21).
  const app = join(scratch, 'app')
  const issues = join(app, '.scratch', LONG_EPIC, 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(app, '.scratch', LONG_EPIC, 'spec.md'), '# Layout\n')
  writeFileSync(join(issues, '21-ticket-21.md'), ['# 21 — Ticket 21', '', 'Type: task', 'Status: claimed — 2026-10-05', 'Blocked by: —', '', '## Что делаем', '', 'text', ''].join('\n'))
  repo('app', 'example/app')
  const APP = 'app-0000000a'
  mkdirSync(join(dataDir, APP), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: APP, name: 'app', path: app }], activeId: APP }))
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const answer = join(claudeHome, 'epic-status.json')
  const ticket = { epic: LONG_EPIC, num: 21, slug: 'ticket-21', title: '21 — Ticket 21', statusRaw: 'claimed — 2026-10-05', state: 'work', blockedRaw: '—', blockedNums: [], blockedParsed: true }
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: LONG_EPIC, hasSpec: true, hasMap: false }], tickets: [ticket] }))
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), catScript(answer))
  chmodSync(join(claudeHome, 'bin', 'epic-status'), 0o755)
  writeFileSync(
    join(ghDir, 'graphql.json'),
    JSON.stringify({
      viewer: ME,
      pulls: [
        stubPull('example/app', 842, 'Retry the export when the queue is busy', { ci: 'FAILURE', merge: 'UNSTABLE', branch: `${LONG_EPIC}/21` }),
        stubPull('example/app', 77, 'A row without a Ticket', { author: ANA, requested: [{ login: ME }], ci: 'PENDING' }),
      ],
    }),
  )
  const launched = await launch()
  try {
    const { window } = launched
    await showSidebarSection(window, 'Pull requests')
    await window.setViewportSize({ width: 1280, height: 800 })
    await expect(sectionRow(window, APP, 'needs-fix')).toBeVisible({ timeout: ms(30_000) })
    await viewButton(window, 'pull-requests').click()
    const row = prRow(window, 'example/app', 842)
    const chip = row.getByTestId('pr-inbox-ticket')
    await expect(chip).toHaveText(`${LONG_EPIC} 21`, { timeout: ms(30_000) })
    await expect(chip).toHaveAttribute('title', `${LONG_EPIC} 21 — Ticket 21`)
    await expect(row.getByTestId('pr-inbox-ref')).toHaveText('app#842')
    await expect(row.locator('.w-pr-inbox-item__number')).toHaveText('#842')
    await expect(row.locator('.w-pr-inbox-ci-text')).toHaveText('CI failing')
    const list = window.getByTestId('pr-inbox-list')
    // The list does not scroll sideways.
    const widths = await list.evaluate((node) => ({ scroll: node.scrollWidth, client: node.clientWidth }))
    expect(widths.scroll).toBeLessThanOrEqual(widths.client)
    // Measured in the page: what is cut, what is whole, and that the parts stand side by side in order — #N, the chip,
    // the CI text, then the age — without one drawn over the next.
    const facts = await row.evaluate((node) => {
      const part = (selector: string) => {
        const found = node.querySelector(selector)
        if (found === null) throw new Error(`no ${selector}`)
        return found
      }
      // Whole within the pixel the two widths are rounded to.
      const cut = (selector: string): boolean => part(selector).scrollWidth > part(selector).clientWidth + 1
      const rect = (selector: string) => part(selector).getBoundingClientRect()
      const number = rect('.w-pr-inbox-item__number')
      const chip = rect('[data-testid="pr-inbox-ticket"]')
      const chipNumber = rect('.w-pr-inbox-ticket__number')
      const ci = rect('.w-pr-inbox-ci-text')
      const side = rect('.w-pr-inbox-item__side')
      return {
        repoCut: cut('[data-testid="pr-inbox-ref-repo"]'),
        epicCut: cut('[data-testid="pr-inbox-ticket-epic"]'),
        numberCut: cut('.w-pr-inbox-item__number'),
        ciCut: cut('.w-pr-inbox-ci-text'),
        chipNumberInside: chipNumber.left >= chip.left && chipNumber.right <= chip.right,
        inOrder: number.width > 0 && number.right <= chip.left && chip.right <= ci.left && ci.right <= side.left,
      }
    })
    expect(facts).toEqual({ repoCut: true, epicCut: true, numberCut: false, ciCut: false, chipNumberInside: true, inOrder: true })
    // A short row of the same list: nothing is cut.
    const plain = prRow(window, 'example/app', 77)
    await expect(plain.getByTestId('pr-inbox-ref')).toHaveText('app#77')
    const plainRepo = await plain.getByTestId('pr-inbox-ref-repo').evaluate((node) => node.scrollWidth <= node.clientWidth)
    expect(plainRepo).toBe(true)
    // The pane's header wraps; the chip there stays inside it.
    await row.getByRole('button').click()
    const meta = await pane(window).evaluate((node) => {
      const chip = node.querySelector('[data-testid="pr-inbox-ticket"]')?.getBoundingClientRect()
      const head = node.querySelector('.w-pr-inbox-pane__meta')?.getBoundingClientRect()
      return chip !== undefined && head !== undefined && chip.left >= head.left && chip.right <= head.right + 0.5
    })
    expect(meta).toBe(true)
    mkdirSync(SCREENS, { recursive: true })
    const shots = await snapshotThemes(window, 'pr-inbox-long-ticket-1280')
    for (const scheme of ['light', 'dark'] as const) copyFileSync(shots[scheme], join(SCREENS, `long-ticket-1280-${scheme}.png`))
    console.log(`pull requests long-ticket-1280: ${join(SCREENS, 'long-ticket-1280-light.png')} ${join(SCREENS, 'long-ticket-1280-dark.png')}`)
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

/** The messages the fake agent got, in order (WORFY_AGENT_LOG, src/main/vendors/claude/query.ts). */
function agentMessages(log: string): string[] {
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { kind: string; text?: string })
    .filter((call) => call.kind === 'message')
    .map((call) => call.text ?? '')
}

test('Fix checks in the strip of a red PR: a new Session Node gets /worfy:pr-fix checks with the head of the stub; Open checks stays a link', async () => {
  // My PR web#118 with red CI and nothing else: Fix checks alone, the main button of its strip.
  const head = '3f2a9c1e5b7d4a6c8e0f1a2b3c4d5e6f7a8b9c0d'
  writeFileSync(join(ghDir, 'graphql.json'), JSON.stringify({ viewer: ME, pulls: [stubPull(WEB_REPO, 118, 'Retry on 429', { ci: 'FAILURE', merge: 'UNSTABLE', head, branch: 'fix/retry-429' })] }))
  mkdirSync(join(dataDir, WEB), { recursive: true })
  writeFileSync(
    join(dataDir, WEB, 'settings.json'),
    JSON.stringify({ actionTemplates: { shipTicket: '', runWave: '', gateQueue: '', prReply: '', fixChecks: '/worfy:pr-fix checks {repo}#{pr} {sha}', resolveConflicts: '', addressComments: '' }, prInbox: true }),
  )
  const log = join(scratch, 'agent.jsonl')
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, GH_STUB_DIR: ghDir, GH_STUB_LOG: ghLog, WORFY_AGENT_LOG: log } })
  try {
    const { window } = launched
    await showSidebarSection(window, 'Pull requests')
    await expect(sectionRow(window, WEB, 'needs-fix')).toContainText('Needs a fix1', { timeout: ms(30_000) })
    const views = window.getByRole('group', { name: 'View', exact: true })
    await viewButton(window, 'pull-requests').click()
    await expect(pane(window)).toHaveAttribute('data-number', '118')
    const strip = pane(window).getByTestId('pr-inbox-next-step')
    await expect(strip.getByTestId('pr-inbox-next-step-title')).toHaveText('CI failing')
    const fix = strip.locator('[data-testid="pr-inbox-follow"][data-action="fixChecks"]')
    await expect(strip.getByTestId('pr-inbox-follow')).toHaveText(['Fix checks'])
    // Active once the Project's templates are read: its title is the text it sends.
    await expect(fix).toHaveAttribute('aria-disabled', 'false')
    await expect(fix).toHaveAttribute('title', `/worfy:pr-fix checks ${WEB_REPO}#118 ${head}`)
    const checks = strip.getByTestId('pr-inbox-next-step-link')
    await expect(checks).toHaveText('Open checks')
    await expect(checks).toHaveAttribute('href', `https://github.com/${WEB_REPO}/pull/118/checks`)
    // The strip with its buttons, for the review (test-results/e2e/snapshots/, kept by CI).
    const shots = await snapshotThemes(window, 'pr-inbox-fix-checks')
    console.log(`pull requests fix checks: ${shots.light} ${shots.dark}`)

    await fix.click()
    // No Ticket names the PR: a new Session Node, its first message the template with the stub's head.
    await expect(window.getByTestId('pr-follow-toast')).toContainText(`Fix checks for ${WEB_REPO}#118: Started a Session`)
    await expect.poll(() => agentMessages(log)).toEqual([`/worfy:pr-fix checks ${WEB_REPO}#118 ${head}`])
    await views.getByRole('button', { name: 'Canvas' }).click()
    await expect(window.locator('[data-testid="session-node"]')).toHaveCount(1)
    // The click read the PR again and wrote nothing to GitHub: the Session asks before it pushes.
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

test('a sign-in GitHub refused in the PR inbox: the line names it with «Open Health check», the Health check dot turns red with no call to GitHub, and the link opens Settings → Health on the Project\'s GitHub access row (worfy-auth-check ticket 07)', async () => {
  test.setTimeout(ms(180_000))
  settings(WEB, true)
  settings(OPS, false)
  harnessForWeb()
  // The Profile of web names dev-me, but gh has no login for it here: `gh auth token -u dev-me` fails, as after a
  // token was taken out of the keyring. The PR inbox stops there, before any call to GitHub.
  writeFileSync(join(ghDir, 'tokens.json'), JSON.stringify({}))
  const launched = await launch()
  try {
    const { window } = launched
    const nav = window.getByRole('navigation', { name: 'Sidebar' })
    const button = nav.getByRole('button', { name: 'Health check', exact: true })

    await showSidebarSection(window, 'Pull requests')
    await viewButton(window, 'pull-requests').click()
    const error = view(window).getByTestId('pr-inbox-error')
    await expect(error).toHaveAttribute('data-sign-in', 'true', { timeout: ms(30_000) })
    await expect(error).toContainText('GitHub refused the sign-in')
    await expect(error).toContainText(ME)
    // The message alone turns the dot red: no search and no `gh api repos/…` — the re-check stops at `gh auth token` too.
    await expect(button).toHaveAttribute('data-health', 'critical')
    await expect(button.getByTestId('health-rail-dot')).toHaveAttribute('data-tone', 'critical')
    expect(ghCalls().filter((args) => args[0] === 'api' && (args[1] === 'graphql' || args.some((arg) => arg.startsWith('repos/'))))).toEqual([])
    const shots = await snapshotThemes(window, 'pr-inbox-sign-in-error')
    console.log(`pull requests view, sign-in refused: ${shots.light} ${shots.dark}`)

    await error.getByRole('button', { name: 'Open Health check' }).click()
    const settingsWindow = window.getByRole('dialog', { name: 'Settings' })
    await expect(settingsWindow.getByRole('heading', { level: 2 })).toHaveText('Health')
    const row = settingsWindow.getByTestId('settings-health').locator('[data-check="github-access"][aria-label="GitHub access, web"]')
    await expect(row).toBeVisible({ timeout: ms(30_000) })
    await expect(row).not.toHaveAttribute('data-status', 'ok')
    await expect(row).toContainText(ME)
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

test("an organization's SAML SSO refuses the PR inbox: the dot turns red, the line and the GitHub access row name the organization, the row offers Open link (worfy-auth-check ticket 06)", async () => {
  test.setTimeout(ms(180_000))
  settings(WEB, true)
  settings(OPS, false)
  harnessForWeb()
  // The token of dev-me works, but example-org enforces SAML SSO it is not authorized for: the search and the
  // repository both answer 403 with X-GitHub-SSO. The link is never clicked here: it would open the system's browser.
  const link = 'https://github.com/orgs/example-org/sso?authorization_request=0000000000000000'
  writeFileSync(join(ghDir, 'sso.json'), JSON.stringify({ [WEB_REPO]: `required; url=${link}` }))
  const launched = await launch()
  try {
    const { window } = launched
    const nav = window.getByRole('navigation', { name: 'Sidebar' })
    const button = nav.getByRole('button', { name: 'Health check', exact: true })

    await showSidebarSection(window, 'Pull requests')
    await viewButton(window, 'pull-requests').click()
    const error = view(window).getByTestId('pr-inbox-error')
    await expect(error).toHaveAttribute('data-sign-in', 'true', { timeout: ms(30_000) })
    await expect(button).toHaveAttribute('data-health', 'critical')
    await expect(button.getByTestId('health-rail-dot')).toHaveAttribute('data-tone', 'critical')
    // After the re-check the line is the reason of the GitHub access row.
    await expect(error).toContainText('is not authorized for example-org', { timeout: ms(30_000) })

    await error.getByRole('button', { name: 'Open Health check' }).click()
    const settingsWindow = window.getByRole('dialog', { name: 'Settings' })
    await expect(settingsWindow.getByRole('heading', { level: 2 })).toHaveText('Health')
    const row = settingsWindow.getByTestId('settings-health').locator('[data-check="github-access"][aria-label="GitHub access, web"]')
    await expect(row).toBeVisible({ timeout: ms(30_000) })
    await expect(row).toHaveAttribute('data-status', 'fail')
    await expect(row).toContainText(`the token from gh's keyring for ${ME} is not authorized for example-org`)
    await expect(row).toContainText('Authorize the token for example-org')
    await expect(row.getByRole('button', { name: 'Open link' })).toBeVisible()
    expect(ghCalls().some((args) => args[0] === 'api' && args.includes(`repos/${WEB_REPO}`))).toBe(true)
    expectNoWrite()
  } finally {
    await launched.close()
  }
})

// The approvals chip (worfy-pr-review ticket 03): main reads the rules of each base branch and the reviews with the
// details (ticket 02); each row carries its chip and the pane's Approvals cell lists the reviewers.
const pullRule = (count: number, extra: Record<string, unknown> = {}) => ({
  type: 'PULL_REQUEST',
  parameters: { requiredApprovingReviewCount: count, dismissStaleReviewsOnPush: false, requireCodeOwnerReview: false, requireLastPushApproval: false, requireExtraApprovalForUnattributedChanges: false, requiredReviewers: [], ...extra },
})
const review = (author: string, state: string, canPush: boolean, oid: string) => ({ author: { login: author }, state, submittedAt: at(2), authorCanPushToRepository: canPush, commit: { oid } })
/** A PR of the stub with the rules of its base branch, its reviews and its open review requests. */
function withApprovals(pull: StubPull, details: { rules: unknown[]; reviews: unknown[]; requests?: unknown[] }): StubPull {
  return {
    ...pull,
    pull: {
      ...pull.pull,
      baseRefName: 'main',
      baseRef: { rules: { nodes: details.rules }, branchProtectionRule: null },
      latestOpinionatedReviews: { nodes: details.reviews },
      ...(details.requests === undefined ? {} : { reviewRequests: { nodes: details.requests } }),
    },
  }
}

test('the approvals chip in each row and the Approvals cell with its reviewers, at 1280 px in both themes', async () => {
  test.setTimeout(ms(90_000))
  const head = 'sha118'
  writeFileSync(
    join(ghDir, 'graphql.json'),
    JSON.stringify({
      viewer: ME,
      pulls: [
        // Changes requested on my PR: every state of a reviewer, a code-owner team still asked.
        withApprovals(stubPull(WEB_REPO, 118, 'Retry the upload', { reviewDecision: 'CHANGES_REQUESTED', merge: 'BLOCKED', size: [184, 22], head }), {
          rules: [pullRule(2, { dismissStaleReviewsOnPush: true, requireCodeOwnerReview: true })],
          reviews: [review(ANA, 'APPROVED', true, head), review('dev-bo', 'CHANGES_REQUESTED', true, head), review('dev-cy', 'COMMENTED', true, head), review('dev-ed', 'APPROVED', true, 'sha-old'), review('dev-fi', 'APPROVED', false, head)],
          requests: [{ asCodeOwner: true, requestedReviewer: { __typename: 'Team', slug: 'payments', combinedSlug: 'example-org/payments' } }],
        }),
        // A review asked of me where the rule is not visible to my account: 1/?.
        withApprovals(stubPull(WEB_REPO, 41, 'Add the export button', { author: ANA, requested: [{ login: ME }], reviewDecision: 'REVIEW_REQUIRED', merge: 'BLOCKED' }), {
          rules: [],
          reviews: [review('dev-bo', 'APPROVED', true, 'sha41')],
        }),
        // Approved by GitHub: ✓ 2/2.
        withApprovals(stubPull(WEB_REPO, 40, 'Fix the date picker', { reviewDecision: 'APPROVED' }), { rules: [pullRule(2)], reviews: [review(ANA, 'APPROVED', true, 'sha40'), review('dev-bo', 'APPROVED', true, 'sha40')] }),
        // Short of the count, waiting on others: 1/2.
        withApprovals(stubPull(WEB_REPO, 39, 'Sketch the settings page', { reviewDecision: 'REVIEW_REQUIRED', merge: 'BLOCKED' }), { rules: [pullRule(2)], reviews: [review(ANA, 'APPROVED', true, 'sha39')] }),
      ],
    }),
  )
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: WEB, name: 'web', path: join(scratch, 'web') }], activeId: WEB }))
  const launched = await launch()
  try {
    const { window } = launched
    await window.setViewportSize({ width: 1280, height: 800 })
    await showSidebarSection(window, 'Pull requests')
    await expect(sectionRow(window, WEB, 'needs-review')).toBeVisible({ timeout: ms(30_000) })
    await viewButton(window, 'pull-requests').click()
    const chipOf = (number: number): Locator => prRow(window, WEB_REPO, number).getByTestId('approvals-chip')
    await expect(chipOf(118)).toHaveText('✕ 1/2', { timeout: ms(30_000) })
    await expect(chipOf(118)).toHaveAttribute('aria-label', '1 of 2 required approvals, changes requested')
    await expect(chipOf(41)).toHaveText('1/?')
    await expect(chipOf(41)).toHaveAttribute('aria-label', '1 approval, rule not visible')
    await expect(chipOf(40)).toHaveText('✓ 2/2')
    await expect(chipOf(39)).toHaveText('1/2')
    await prRow(window, WEB_REPO, 118).getByRole('button').click()
    const cell = pane(window).locator('[data-testid="pr-inbox-fact"][data-fact="approvals"]')
    await expect(cell.getByTestId('pr-inbox-reviewer')).toHaveCount(6)
    await expect(cell.getByTestId('pr-inbox-reviewer-state')).toHaveText(['Approved', 'Changes requested', 'Commented', 'Approved · stale', 'Approved · does not count', 'Requested'])
    await expect(cell.getByTestId('pr-inbox-reviewer-owner')).toHaveText(['code owner'])
    // The cell's list stays inside the cell, and the row's chip inside the list.
    const [cellBox, listBox, chipBox] = await Promise.all([cell.boundingBox(), window.getByTestId('pr-inbox-list').boundingBox(), chipOf(118).boundingBox()])
    expect(cellBox !== null && cellBox.width > 0).toBe(true)
    expect(listBox !== null && chipBox !== null && chipBox.x + chipBox.width <= listBox.x + listBox.width).toBe(true)
    mkdirSync(SCREENS, { recursive: true })
    const shots = await snapshotThemes(window, 'pr-inbox-approvals-1280')
    for (const scheme of ['light', 'dark'] as const) copyFileSync(shots[scheme], join(SCREENS, `approvals-1280-${scheme}.png`))
    console.log(`pull requests approvals-1280: ${join(SCREENS, 'approvals-1280-light.png')} ${join(SCREENS, 'approvals-1280-dark.png')}`)
    expectNoWrite()
  } finally {
    await launched.close()
  }
})
