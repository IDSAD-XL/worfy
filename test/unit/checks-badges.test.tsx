// The checks badges on Tickets and Sessions (src/renderer/canvas/badges/ChecksBadges.tsx and use-checks.ts, ticket 17):
// what each subject shows from one `checks.get` snapshot, which Ticket branches the renderer asks
// about, and that it is subscribed to main’s checks only while the window has focus.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { ChecksSnapshot, ProjectRepos } from '../../src/shared/ipc/checks'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'

const ROOT = '/Users/test/projects/demo'
const WT07 = `${ROOT}/.claude/worktrees/07`
const S7 = '77777777-0000-4000-8000-000000000007'
const SROOT = '88888888-0000-4000-8000-000000000008'

const ticket = (num: number, state: Ticket['state'], fromBranch: string | null = null): Ticket => ({
  epic: 'demo',
  num,
  slug: `t${num}`,
  title: `Ticket ${num}`,
  statusRaw: state,
  state,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch,
})

const tickets = [ticket(7, 'work', 'demo/07'), ticket(8, 'work'), ticket(9, 'open'), ticket(10, 'done')]
const MODEL: WorkflowModel = { root: ROOT, epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }], tickets, error: null, branchErrors: [] }
let model: WorkflowModel = MODEL

let snapshot: ChecksSnapshot
/** What checks.get answers for a folder other than ROOT; ROOT gets `snapshot`. */
let snapshotsByRoot: Record<string, ChecksSnapshot>
/** What checks.repos answers: one repository unless a test says otherwise. */
let repos: ProjectRepos
/** What workflow.open and checks.repos answer for a Project root other than ROOT, when a test sets them. */
let modelsByRoot: Record<string, WorkflowModel>
let reposByRoot: Record<string, ProjectRepos>
/** What checks.get answers by the Project that asks, before `snapshotsByRoot`. */
let snapshotsByProject: Record<string, ChecksSnapshot>
/** What was asked of main: a subscription, or the plain `checks.get`. */
let checksCalls: unknown[]
let closes: unknown[]
/** When set, what the plain `checks.get` answers, once it resolves. */
let getAnswer: Promise<ChecksSnapshot> | undefined
/** The inputs of the plain `checks.get`, and whether it fails. */
let gets: unknown[]
let getFails: boolean
/** When set, a subscription is answered once it resolves, with what there was when it was asked for. */
let watchHeld: Promise<void> | undefined
let workflowChanged: ((payload: unknown) => void) | undefined
/** Whether main pushes the checks: false is an older Linked machine. */
let pushes: boolean
let version: number
let pushed: ((payload: unknown) => void) | undefined
let focused: boolean

beforeEach(() => {
  model = MODEL
  snapshotsByRoot = {}
  modelsByRoot = {}
  reposByRoot = {}
  snapshotsByProject = {}
  repos = { mode: 'full', repos: [{ name: 'demo', path: ROOT }] }
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  checksCalls = []
  closes = []
  getAnswer = undefined
  gets = []
  getFails = false
  watchHeld = undefined
  workflowChanged = undefined
  pushes = true
  version = 0
  pushed = undefined
  focused = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  snapshot = {
    root: ROOT,
    worktrees: [
      { path: ROOT, branch: 'main', gate: { outcome: 'green', source: 'transcript', at: '2026-10-05T10:00:00.000Z' } },
      { path: WT07, branch: 'demo/07', gate: { outcome: 'red', source: 'marker', at: null } },
    ],
    pulls: [{ number: 31, url: 'https://github.com/o/r/pull/31', state: 'OPEN', branch: 'demo/08', ci: 'running', verdict: 'VERIFIED' }],
    gh: { available: true, error: null, intervalMs: 60_000 },
  }
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      if (channel === 'checks.watch' && !pushes) return Promise.resolve({ ok: false, error: `${channel}: not open to Linked machines` })
      if (channel === 'checks.get' || channel === 'checks.watch') {
        checksCalls.push(input)
        const { root, project } = input as { root: string; project?: string }
        const answer = { ok: true, value: (project === undefined ? undefined : snapshotsByProject[project]) ?? snapshotsByRoot[root] ?? snapshot }
        if (channel === 'checks.get') {
          gets.push(input)
          if (getFails) return Promise.resolve({ ok: false, error: 'cannot read' })
          return getAnswer === undefined ? Promise.resolve(answer) : getAnswer.then((value) => ({ ok: true, value }))
        }
        const update = { ok: true, value: { version: (version += 1), result: answer } }
        return watchHeld === undefined ? Promise.resolve(update) : watchHeld.then(() => update)
      }
      if (channel === 'checks.unwatch') closes.push(input)
      const asked = (input as { root?: string } | undefined)?.root ?? ''
      if (channel === 'checks.repos') return Promise.resolve({ ok: true, value: reposByRoot[asked] ?? repos })
      if (channel === 'workflow.open') return Promise.resolve({ ok: true, value: modelsByRoot[asked] ?? model })
      const live = [{ pid: 1, sessionId: S7, cwd: `${WT07}/src`, status: 'busy' }]
      if (channel === 'claudeHome.sessions')
        return Promise.resolve({
          ok: true,
          value: {
            live,
            history: [{ sessionId: SROOT, cwd: ROOT, size: 1, modifiedAt: 1, live: false }],
          },
        })
      if (channel === 'claudeHome.watchLive') return Promise.resolve({ ok: true, value: { version: 1, result: { ok: true, value: { live } } } })
      return Promise.resolve({ ok: true, value: { closed: true } })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      if (channel === 'checks.pushed') pushed = handler
      if (channel === 'workflow.changed') workflowChanged = handler
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function load() {
  const [badges, hook] = await Promise.all([import('../../src/renderer/canvas/badges/ChecksBadges'), import('../../src/renderer/canvas/badges/use-checks')])
  const { UNPUSHED_MS } = await import('../../src/renderer/push')
  return { default: badges.default, FOCUS_CHECK_MS: hook.FOCUS_CHECK_MS, UNPUSHED_MS }
}

const ticketSubject = (num: number) => ({ kind: 'ticket' as const, projectId: 'p', root: ROOT, ticket: tickets.find((each) => each.num === num)! })

describe('ChecksBadges on a Ticket', () => {
  it('shows the gate of the Ticket’s worktree: red on Ticket 07', async () => {
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(7)} />)
    const gate = await screen.findByTestId('checks-gate')
    expect(gate.dataset.value).toBe('red')
    expect(gate.textContent).toBe('gate red')
    expect(gate.querySelector('[data-status]')?.getAttribute('data-status')).toBe('blocked')
    expect(screen.getByTestId('checks-badges').getAttribute('title')).toBe('gate red')
  })

  it('shows «PR #31», CI running and VERIFIED on Ticket 08', async () => {
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #31')
    expect(screen.getByTestId('checks-ci').dataset.value).toBe('running')
    expect(screen.getByTestId('checks-ci').querySelector('[data-status]')?.getAttribute('data-status')).toBe('working')
    expect(screen.getByTestId('checks-verdict').textContent).toBe('VERIFIED')
    expect(screen.queryByTestId('checks-gate')).toBeNull()
    // The row may be cut at the Node's edge; its tooltip lists everything.
    expect(screen.getByTestId('checks-badges').getAttribute('title')).toBe('PR #31 open · CI running · VERIFIED')
    // The verdict is the review mark on the head commit (worfy-pipeline ticket 05), and its tooltip says so.
    expect(screen.getByTestId('checks-verdict').getAttribute('title')).toBe("VERIFIED — the review mark on the PR's head commit")
  })

  it('REJECTED from a failed review mark is a blocked chip; a PR without a verdict (no mark, or pending) has no verdict chip', async () => {
    snapshot = { ...snapshot, pulls: [{ ...snapshot.pulls[0]!, verdict: 'REJECTED' }] }
    const { default: ChecksBadges } = await load()
    const { unmount } = render(<ChecksBadges subject={ticketSubject(8)} />)
    const verdict = await screen.findByTestId('checks-verdict')
    expect(verdict.textContent).toBe('REJECTED')
    expect(verdict.querySelector('[data-status]')?.getAttribute('data-status')).toBe('blocked')
    unmount()

    snapshot = { ...snapshot, pulls: [{ ...snapshot.pulls[0]!, verdict: null }] }
    vi.resetModules()
    const fresh = await load()
    render(<fresh.default subject={ticketSubject(8)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #31')
    expect(screen.queryByTestId('checks-verdict')).toBeNull()
    expect(screen.getByTestId('checks-badges').getAttribute('title')).toBe('PR #31 open · CI running')
  })

  it('asks about the branches of Tickets in work: the claimed branch, else <epic>/<NN>', async () => {
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(9)} />)
    await vi.waitFor(() => expect(checksCalls.at(-1)).toEqual({ root: ROOT, branches: ['demo/07', 'demo/08'], project: ROOT }))
  })

  it('shows «gh unavailable» on Tickets in work, and nothing on an open Ticket without a worktree', async () => {
    snapshot = { ...snapshot, pulls: [], gh: { available: false, error: 'gh not found (gh)', intervalMs: 120_000 } }
    const { default: ChecksBadges } = await load()
    const { container } = render(
      <>
        <div data-testid="t8">
          <ChecksBadges subject={ticketSubject(8)} />
        </div>
        <div data-testid="t9">
          <ChecksBadges subject={ticketSubject(9)} />
        </div>
      </>,
    )
    await vi.waitFor(() => expect(screen.getByTestId('t8').querySelector('[data-testid="checks-gh-unavailable"]')?.getAttribute('title')).toBe('gh not found (gh)'))
    expect(screen.getByTestId('t9').textContent).toBe('')
    expect(container.querySelectorAll('[data-testid="checks-gh-unavailable"]')).toHaveLength(1)
  })

  // worfy-auth-check ticket 07: GitHub refused the sign-in — the chip's card says the reason of the Project's GitHub
  // access row in one line, and "Open Health check" opens Settings on Health.
  it('a refused sign-in is the chip «GitHub sign-in»: its card holds one line of reason and «Open Health check»', async () => {
    const reason = 'GH_TOKEN from the environment does not work (HTTP 401)'
    snapshot = { ...snapshot, pulls: [], gh: { available: false, error: reason, intervalMs: 120_000, signInFailed: true } }
    const { useSettingsWindow } = await import('../../src/renderer/settings/settings-window')
    useSettingsWindow.setState({ open: false, section: null })
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    const chip = await screen.findByTestId('checks-gh-unavailable')
    expect(chip.dataset.value).toBe('sign-in')
    expect(chip.textContent).toBe('GitHub sign-in')
    expect(chip.getAttribute('aria-label')).toBe(`GitHub sign-in failed: ${reason}`)
    expect(screen.getByTestId('checks-badges').getAttribute('title')).toBe('GitHub sign-in failed')
    // The keyboard focus opens the card at once, as the pointer does after its rest.
    act(() => chip.focus())
    const card = await screen.findByTestId('checks-sign-in-card')
    expect(within(card).getByTestId('checks-sign-in-reason').textContent).toBe(reason)
    fireEvent.click(within(card).getByRole('button', { name: 'Open Health check' }))
    expect(useSettingsWindow.getState()).toEqual({ open: true, section: 'HealthSection' })
    await vi.waitFor(() => expect(screen.queryByTestId('checks-sign-in-card')).toBeNull())
  })

  // worfy-polish ticket 321: in a window on a Linked machine the refusal is of that Machine's gh, and Settings → Health is this one's.
  it('in a window on a Linked machine the card names that Machine in place of «Open Health check»', async () => {
    window.history.replaceState(null, '', '/?machine=machine-mini')
    // That Machine answers its `project` channels as this one does, through `linked.invoke`.
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const here = bridge.invoke.bind(bridge)
    let named = () => {}
    const link = new Promise((done) => {
      named = () => done({ ok: true, value: { revision: 1, linked: [{ id: 'machine-mini', name: 'Mini' }] } })
    })
    snapshot = { ...snapshot, pulls: [], gh: { available: false, error: 'no gh login for dev-me', intervalMs: 120_000, signInFailed: true } }
    bridge.invoke = ((channel: string, input: { channel: string; input: unknown }) => {
      if (channel === 'link.state') return link
      return channel === 'linked.invoke' ? here(input.channel, input.input).then((value) => ({ ok: true, value })) : here(channel, input)
    }) as typeof bridge.invoke
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    const chip = await screen.findByTestId('checks-gh-unavailable')
    act(() => chip.focus())
    const card = await screen.findByTestId('checks-sign-in-card')
    expect(within(card).getByTestId('checks-sign-in-reason').textContent).toBe('no gh login for dev-me')
    expect(within(card).queryByRole('button', { name: 'Open Health check' })).toBeNull()
    // Before this Machine's link state names it.
    expect(within(card).getByTestId('health-elsewhere').textContent).toBe('Check the gh sign-in on the Linked machine, in its Health check')
    named()
    await vi.waitFor(() => expect(within(card).getByTestId('health-elsewhere').textContent).toBe('Check the gh sign-in on Mini, in its Health check'))
  })

  it('gh failing for another reason stays «gh unavailable» with its reason as the tooltip, no card', async () => {
    snapshot = { ...snapshot, pulls: [], gh: { available: false, error: 'error connecting to api.github.com', intervalMs: 120_000 } }
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    const chip = await screen.findByTestId('checks-gh-unavailable')
    expect(chip.textContent).toBe('gh unavailable')
    expect(chip.getAttribute('title')).toBe('error connecting to api.github.com')
    expect(screen.queryByTestId('checks-sign-in-card')).toBeNull()
  })
})

describe('ChecksBadges by worktree folder', () => {
  const byFolder = () => {
    snapshot = { ...snapshot, worktrees: [snapshot.worktrees[0]!, { path: WT07, branch: 'feature-x', gate: { outcome: 'red', source: 'marker', at: null } }] }
  }

  it('shows the gate of .claude/worktrees/07 on branch feature-x on Ticket 07', async () => {
    byFolder()
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(7)} />)
    expect((await screen.findByTestId('checks-gate')).dataset.value).toBe('red')
  })

  it('does not, when another Epic of the Project also has a Ticket 07', async () => {
    byFolder()
    model = { ...MODEL, epics: [...MODEL.epics, { epic: 'other', hasSpec: true, hasMap: false, title: 'Other' }], tickets: [...tickets, { ...ticket(7, 'open'), epic: 'other' }] }
    const { default: ChecksBadges } = await load()
    render(
      <>
        <ChecksBadges subject={ticketSubject(7)} />
        <ChecksBadges subject={ticketSubject(8)} />
      </>,
    )
    // Ticket 08's PR shows that the snapshot has arrived.
    await screen.findByTestId('checks-pr')
    expect(screen.queryByTestId('checks-gate')).toBeNull()
  })
})

describe('ChecksBadges in a Project over two repositories (worfy-harness ticket 23)', () => {
  const API = '/Users/test/projects/atalaya/api'
  const WEB = '/Users/test/projects/atalaya/web'
  const inRepo = (num: number, repo: string | null, branch: string | null): Ticket => ({ ...ticket(num, 'work'), epic: 'atalaya', branch, repo })
  const silentTickets = [inRepo(5, 'api', 'fix/x'), inRepo(6, 'web', 'fix/y'), inRepo(7, null, 'fix/z')]
  const pullOn = (number: number, branch: string): ChecksSnapshot['pulls'][number] => ({ number, url: `https://github.com/o/r/pull/${number}`, state: 'OPEN', branch, ci: 'passing', verdict: null })
  const snap = (root: string, pulls: ChecksSnapshot['pulls']): ChecksSnapshot => ({ root, worktrees: [{ path: root, branch: 'main', gate: { outcome: 'green', source: 'marker', at: null } }], pulls, gh: { available: true, error: null, intervalMs: 60_000 } })
  const subject = (num: number) => ({ kind: 'ticket' as const, projectId: 'p', root: ROOT, ticket: silentTickets.find((each) => each.num === num)! })

  beforeEach(() => {
    model = { ...MODEL, epics: [{ epic: 'atalaya', hasSpec: true, hasMap: false, title: 'Atalaya' }], tickets: silentTickets }
    repos = {
      mode: 'silent',
      repos: [
        { name: 'api', path: API },
        { name: 'web', path: WEB },
      ],
    }
    // Both repositories have a PR on each branch: a Ticket must take only its own repository's.
    snapshotsByRoot = { [API]: snap(API, [pullOn(11, 'fix/x'), pullOn(12, 'fix/y')]), [WEB]: snap(WEB, [pullOn(21, 'fix/y'), pullOn(22, 'fix/x')]) }
    snapshot = snap(ROOT, [pullOn(99, 'fix/x'), pullOn(98, 'fix/y'), pullOn(97, 'fix/z')])
  })

  it('takes each Ticket\'s badges from the snapshot of its repository, asked with that repository\'s branches only', async () => {
    const { default: ChecksBadges } = await load()
    render(
      <>
        <div data-testid="t5">
          <ChecksBadges subject={subject(5)} />
        </div>
        <div data-testid="t6">
          <ChecksBadges subject={subject(6)} />
        </div>
      </>,
    )
    await vi.waitFor(() => expect(screen.getByTestId('t5').querySelector('[data-testid="checks-pr"]')?.textContent).toBe('PR #11'))
    await vi.waitFor(() => expect(screen.getByTestId('t6').querySelector('[data-testid="checks-pr"]')?.textContent).toBe('PR #21'))
    const asked = checksCalls as { root: string; branches: string[] }[]
    expect(new Set(asked.map((each) => each.root))).toEqual(new Set([API, WEB]))
    for (const each of asked) expect(each.branches).toEqual(each.root === API ? ['fix/x'] : ['fix/y'])
  })

  it('a Ticket without a repository has no badges, and nothing is asked for it', async () => {
    const { default: ChecksBadges } = await load()
    render(
      <>
        <div data-testid="t7">
          <ChecksBadges subject={subject(7)} />
        </div>
        <div data-testid="t5">
          <ChecksBadges subject={subject(5)} />
        </div>
      </>,
    )
    await vi.waitFor(() => expect(screen.getByTestId('t5').querySelector('[data-testid="checks-pr"]')).not.toBeNull())
    expect(screen.getByTestId('t7').textContent).toBe('')
    expect((checksCalls as { root: string }[]).map((each) => each.root)).not.toContain(ROOT)
  })

  it('with one repository the Project root is asked, as before', async () => {
    repos = { mode: 'silent', repos: [{ name: 'api', path: API }] }
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={subject(7)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #97')
    expect(new Set((checksCalls as { root: string }[]).map((each) => each.root))).toEqual(new Set([ROOT]))
  })
})

describe('ChecksBadges on a Ticket over several repositories (worfy-multi-repo-ticket 06, ADR-0104)', () => {
  const API = '/Users/test/projects/team/api'
  const WEB = '/Users/test/projects/team/web'
  // epic-status gives `repo` as the last Repo: line, `repos` as every one; one Branch: for all of them.
  const both: Ticket = { ...ticket(8, 'work'), epic: 'team', branch: 'fix/both', repo: 'web', repos: ['api', 'web'] }
  const onlyApi: Ticket = { ...ticket(9, 'work'), epic: 'team', branch: 'fix/api', repo: 'api' }
  const pullOn = (number: number, branch: string, ci: 'passing' | 'failing', verdict: 'VERIFIED' | null): ChecksSnapshot['pulls'][number] => ({ number, url: `https://github.com/o/r/pull/${number}`, state: 'OPEN', branch, ci, verdict })
  const snap = (root: string, pulls: ChecksSnapshot['pulls']): ChecksSnapshot => ({ root, worktrees: [{ path: root, branch: 'main', gate: { outcome: 'green', source: 'marker', at: null } }], pulls, gh: { available: true, error: null, intervalMs: 60_000 } })
  const subject = (each: Ticket) => ({ kind: 'ticket' as const, projectId: 'p', root: ROOT, ticket: each })

  beforeEach(() => {
    model = { ...MODEL, epics: [{ epic: 'team', hasSpec: true, hasMap: false, title: 'Team' }], tickets: [both, onlyApi] }
    repos = {
      mode: 'silent',
      repos: [
        { name: 'api', path: API },
        { name: 'web', path: WEB },
      ],
    }
    snapshotsByRoot = {
      [API]: snap(API, [pullOn(41, 'fix/both', 'passing', 'VERIFIED'), pullOn(42, 'fix/api', 'passing', null)]),
      [WEB]: snap(WEB, [pullOn(118, 'fix/both', 'failing', null)]),
    }
  })

  it('asks for the PR of the branch in both repositories and shows a row of each, led by its name', async () => {
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={subject(both)} />)
    await vi.waitFor(() => expect(screen.getAllByTestId('checks-badges')).toHaveLength(2))
    const rows = screen.getAllByTestId('checks-badges')
    expect(rows.map((row) => row.dataset.repo)).toEqual(['api', 'web'])
    expect(rows.map((row) => row.querySelector('[data-testid="checks-repo"]')?.textContent)).toEqual(['api', 'web'])
    expect(rows.map((row) => row.querySelector('[data-testid="checks-pr"]')?.textContent)).toEqual(['PR #41', 'PR #118'])
    // Each row is its own repository's: CI and the verdict are not summed across them.
    expect(rows.map((row) => row.querySelector<HTMLElement>('[data-testid="checks-ci"]')?.dataset.value)).toEqual(['passing', 'failing'])
    expect(rows.map((row) => row.querySelector<HTMLElement>('[data-testid="checks-verdict"]')?.dataset.value ?? null)).toEqual(['VERIFIED', null])
    expect(rows.map((row) => row.title)).toEqual(['api: PR #41 open · CI passing · VERIFIED', 'web: PR #118 open · CI failing'])
    expect(screen.getByTestId('checks-repos').contains(rows[0]!)).toBe(true)
    // The Ticket's branch is asked in each repository its Repo: lines name, though its `repo` is only the last of them.
    const asked = checksCalls as { root: string; branches: string[] }[]
    expect(new Set(asked.map((each) => each.root))).toEqual(new Set([API, WEB]))
    expect(asked.find((each) => each.root === WEB)?.branches).toEqual(['fix/both'])
    expect(asked.find((each) => each.root === API)?.branches).toEqual(['fix/api', 'fix/both'])
  })

  it('a Ticket of one of the repositories has its one row, unnamed, as before', async () => {
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={subject(onlyApi)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #42')
    expect(screen.getAllByTestId('checks-badges')).toHaveLength(1)
    expect(screen.getByTestId('checks-badges').dataset.repo).toBeUndefined()
    expect(screen.getByTestId('checks-badges').title).toBe('PR #42 open · CI passing')
    expect(screen.queryByTestId('checks-repo')).toBeNull()
    expect(screen.queryByTestId('checks-repos')).toBeNull()
  })

  // The repository `api` of the layout is o/r on GitHub, and the PR is of somebody else's fork: only a `PR:` line ties it.
  it('takes the PR: line by the name of the layout, and in a Project of one repository a bare one', async () => {
    const forked = { ...pullOn(50, 'patch-1', 'passing', null), foreignFork: true as const }
    snapshotsByRoot = { [API]: snap(API, [forked]), [WEB]: snap(WEB, []) }
    const named: Ticket = { ...onlyApi, num: 11, branch: 'fix/named', prs: [{ repo: 'api', number: 50 }] }
    const bare: Ticket = { ...onlyApi, num: 12, branch: 'fix/bare', pr: 50 }
    model = { ...model, tickets: [named, bare] }
    const { default: ChecksBadges } = await load()
    const { unmount } = render(<ChecksBadges subject={subject(named)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #50')
    unmount()
    repos = { mode: 'silent', repos: [] }
    snapshotsByRoot = {}
    snapshot = snap(ROOT, [forked])
    vi.resetModules()
    const { default: InOne } = await load()
    render(<InOne subject={subject(bare)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #50')
  })

  it('a PR: line with the name of another repository of the layout names no PR of this one, though GitHub calls this one so (worfy-polish ticket 599)', async () => {
    const forked = { ...pullOn(50, 'patch-1', 'passing', null), foreignFork: true as const }
    repos = { mode: 'silent', repos: [{ name: 'api', path: API }, { name: 'r', path: WEB }] }
    snapshotsByRoot = { [API]: snap(API, [forked, pullOn(41, 'fix/named', 'passing', null)]), [WEB]: snap(WEB, []) }
    const named: Ticket = { ...onlyApi, num: 11, branch: 'fix/named', prs: [{ repo: 'r', number: 50 }] }
    model = { ...model, tickets: [named] }
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={subject(named)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #41')
  })

  it('a repository the Project does not have is left out; one left gives one row as before', async () => {
    const elsewhere: Ticket = { ...both, num: 10, repos: ['api', 'gone'], repo: 'gone' }
    model = { ...model, tickets: [elsewhere] }
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={subject(elsewhere)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #41')
    expect(screen.getAllByTestId('checks-badges')).toHaveLength(1)
    expect(screen.queryByTestId('checks-repo')).toBeNull()
  })
})

describe('ChecksBadges when a repository of a Project is also a Project of its own', () => {
  // Project M over the repositories b and c; b is also added to worfy as Project B.
  const M = '/Users/test/projects/m'
  const B = '/Users/test/projects/b'
  const C = '/Users/test/projects/c'
  const inRepo = (num: number, epic: string, repo: string | null, branch: string): Ticket => ({ ...ticket(num, 'work'), epic, branch, repo })
  const mTicket = inRepo(5, 'm', 'b', 'fix/x')
  const bTicket = inRepo(1, 'own', null, 'own/b')
  const pullOn = (number: number, branch: string): ChecksSnapshot['pulls'][number] => ({ number, url: `https://github.com/o/r/pull/${number}`, state: 'OPEN', branch, ci: 'passing', verdict: null })
  const snap = (pulls: ChecksSnapshot['pulls']): ChecksSnapshot => ({ root: B, worktrees: [{ path: B, branch: 'main', gate: { outcome: 'green', source: 'marker', at: null } }], pulls, gh: { available: true, error: null, intervalMs: 60_000 } })

  beforeEach(() => {
    modelsByRoot = {
      [M]: { root: M, epics: [{ epic: 'm', hasSpec: true, hasMap: false, title: 'M' }], tickets: [mTicket], error: null, branchErrors: [] },
      [B]: { root: B, epics: [{ epic: 'own', hasSpec: true, hasMap: false, title: 'B' }], tickets: [bTicket], error: null, branchErrors: [] },
    }
    reposByRoot = {
      [M]: {
        mode: 'silent',
        repos: [
          { name: 'b', path: B },
          { name: 'c', path: C },
        ],
      },
      [B]: { mode: 'full', repos: [] },
    }
    // main answers each Project with its own Tickets' PRs in the same folder.
    snapshotsByProject = { [M]: snap([pullOn(11, 'fix/x')]), [B]: snap([pullOn(41, 'own/b')]) }
  })

  it('two Canvases ask about the same folder each with its own Project, and keep their own branches and badges', async () => {
    pushes = false
    const { default: ChecksBadges, UNPUSHED_MS } = await load()
    render(
      <>
        <div data-testid="m5">
          <ChecksBadges subject={{ kind: 'ticket', projectId: 'm', root: M, ticket: mTicket }} />
        </div>
        <div data-testid="b1">
          <ChecksBadges subject={{ kind: 'ticket', projectId: 'b', root: B, ticket: bTicket }} />
        </div>
      </>,
    )
    await vi.waitFor(() => expect(screen.getByTestId('m5').querySelector('[data-testid="checks-pr"]')?.textContent).toBe('PR #11'))
    await vi.waitFor(() => expect(screen.getByTestId('b1').querySelector('[data-testid="checks-pr"]')?.textContent).toBe('PR #41'))
    await act(async () => await vi.advanceTimersByTimeAsync(UNPUSHED_MS * 4))
    const asked = checksCalls as { root: string; branches: string[]; project?: string }[]
    expect(asked.every((each) => each.root === B)).toBe(true)
    expect(new Set(asked.map((each) => each.project))).toEqual(new Set([M, B]))
    // Each Canvas's list of branches stays its own on every ask, the timer's included.
    for (const each of asked) expect(each.branches).toEqual(each.project === M ? ['fix/x'] : ['own/b'])
    expect(asked.filter((each) => each.project === M).length).toBeGreaterThanOrEqual(3)
    expect(asked.filter((each) => each.project === B).length).toBeGreaterThanOrEqual(3)
    expect(screen.getByTestId('m5').querySelector('[data-testid="checks-pr"]')?.textContent).toBe('PR #11')
    expect(screen.getByTestId('b1').querySelector('[data-testid="checks-pr"]')?.textContent).toBe('PR #41')
  })

  it('sends the Project root as `project` when it asks about the root itself', async () => {
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    await screen.findByTestId('checks-pr')
    expect(checksCalls.length).toBeGreaterThan(0)
    for (const each of checksCalls as { root: string; project?: string }[]) expect(each).toMatchObject({ root: ROOT, project: ROOT })
  })
})

describe('ChecksBadges on a Session', () => {
  it('shows the gate of the worktree the Session runs in', async () => {
    const { default: ChecksBadges } = await load()
    render(
      <>
        <div data-testid="s7">
          <ChecksBadges subject={{ kind: 'session', projectId: 'p', root: ROOT, sessionId: S7 }} />
        </div>
        <div data-testid="sroot">
          <ChecksBadges subject={{ kind: 'session', projectId: 'p', root: ROOT, sessionId: SROOT }} />
        </div>
      </>,
    )
    await vi.waitFor(() => expect(screen.getByTestId('s7').querySelector('[data-testid="checks-gate"]')?.getAttribute('data-value')).toBe('red'))
    await vi.waitFor(() => expect(screen.getByTestId('sroot').querySelector('[data-testid="checks-gate"]')?.getAttribute('data-value')).toBe('green'))
  })
})

// worfy-windows ticket 61: a worktree inside %TEMP% of Windows carries the sign of the Folder step, with a tooltip.
describe('a worktree inside %TEMP%', () => {
  const inTemp = () => {
    snapshot = { ...snapshot, worktrees: [snapshot.worktrees[0]!, { ...snapshot.worktrees[1]!, insideTemp: true }] }
  }

  it('is marked on its Ticket and its Session, with the reason and the path in the tooltip; the checkout outside is not', async () => {
    inTemp()
    const { default: ChecksBadges } = await load()
    render(
      <>
        <div data-testid="t7">
          <ChecksBadges subject={ticketSubject(7)} />
        </div>
        <div data-testid="s7">
          <ChecksBadges subject={{ kind: 'session', projectId: 'p', root: ROOT, sessionId: S7 }} />
        </div>
        <div data-testid="sroot">
          <ChecksBadges subject={{ kind: 'session', projectId: 'p', root: ROOT, sessionId: SROOT }} />
        </div>
      </>,
    )
    await vi.waitFor(() => expect(screen.getByTestId('sroot').querySelector('[data-testid="checks-gate"]')).not.toBeNull())
    for (const holder of ['t7', 's7']) {
      const sign = screen.getByTestId(holder).querySelector<HTMLElement>('[data-testid="checks-temp"]')
      expect(sign?.textContent).toBe('in %TEMP%')
      expect(sign?.querySelector('[data-status]')?.getAttribute('data-status')).toBe('working')
      expect(sign?.getAttribute('title')).toContain('Storage Sense may delete files from it')
      expect(sign?.getAttribute('title')).toContain(WT07)
    }
    expect(screen.getByTestId('t7').querySelector('[data-testid="checks-badges"]')?.getAttribute('title')).toBe('gate red · in %TEMP%')
    expect(screen.getByTestId('sroot').querySelector('[data-testid="checks-temp"]')).toBeNull()
  })

  it('no worktree marked: no sign anywhere', async () => {
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(7)} />)
    await screen.findByTestId('checks-gate')
    expect(screen.queryByTestId('checks-temp')).toBeNull()
  })
})

describe('when the renderer asks', () => {
  const settle = async () => act(async () => await vi.advanceTimersByTimeAsync(0))
  /** The window gets the focus, or loses it, with its own event. */
  const focus = async (on: boolean) => {
    focused = on
    await act(async () => {
      window.dispatchEvent(new Event(on ? 'focus' : 'blur'))
      await vi.advanceTimersByTimeAsync(0)
    })
  }
  const prOf = (number: number): ChecksSnapshot => ({ ...snapshot, pulls: [{ ...snapshot.pulls[0]!, number }] })
  const push = (input: unknown, value: ChecksSnapshot) => act(() => pushed?.({ ...(input as object), version: (version += 1), result: { ok: true, value } }))

  it('is subscribed only while the window has the focus, asks for nothing meanwhile, and again when it gets it back', async () => {
    const { default: ChecksBadges, FOCUS_CHECK_MS } = await load()
    render(<ChecksBadges subject={ticketSubject(7)} />)
    await screen.findByTestId('checks-gate')
    await settle()
    const start = checksCalls.length
    await act(async () => await vi.advanceTimersByTimeAsync(FOCUS_CHECK_MS * 3))
    expect(checksCalls).toHaveLength(start)
    expect(closes).toHaveLength(start - 1)

    await focus(false)
    expect(closes).toHaveLength(start)
    expect(closes.at(-1)).toEqual(checksCalls.at(-1))
    await act(async () => await vi.advanceTimersByTimeAsync(FOCUS_CHECK_MS * 3))
    expect(checksCalls).toHaveLength(start)

    await focus(true)
    expect(checksCalls).toHaveLength(start + 1)
    expect(closes).toHaveLength(start)
  })

  it('a focus event has the checks read, in a window that is subscribed already and in one that still reports no focus', async () => {
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(7)} />)
    await screen.findByTestId('checks-gate')
    await settle()
    const start = checksCalls.length
    await focus(true)
    expect(checksCalls).toHaveLength(start + 1)
    expect(closes).toHaveLength(start - 1)
    await focus(false)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(checksCalls).toHaveLength(start + 2)
    expect(version).toBe(start + 1)
  })

  it('the focus lost and got back with no event of the window is seen by FOCUS_CHECK_MS', async () => {
    const { default: ChecksBadges, FOCUS_CHECK_MS } = await load()
    render(<ChecksBadges subject={ticketSubject(7)} />)
    await screen.findByTestId('checks-gate')
    await settle()
    const start = checksCalls.length
    focused = false
    await act(async () => await vi.advanceTimersByTimeAsync(FOCUS_CHECK_MS))
    expect(closes).toHaveLength(start)
    focused = true
    await act(async () => await vi.advanceTimersByTimeAsync(FOCUS_CHECK_MS))
    expect(checksCalls).toHaveLength(start + 1)
  })

  it('shows what main pushes; a window with no focus keeps what it shows', async () => {
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #31')
    await settle()
    const input = checksCalls.at(-1)
    push(input, prOf(32))
    expect(screen.getByTestId('checks-pr').textContent).toBe('PR #32')
    await focus(false)
    // One that main had on its way.
    push(input, prOf(33))
    expect(screen.getByTestId('checks-pr').textContent).toBe('PR #32')
  })

  it('a plain answer that comes once the window is subscribed is older than the badges it shows', async () => {
    focused = false
    let release: ((value: ChecksSnapshot) => void) | undefined
    getAnswer = new Promise((resolve) => (release = resolve))
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    await settle()
    expect(checksCalls).toHaveLength(1)
    await focus(true)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #31')
    push(checksCalls.at(-1), prOf(32))
    await act(async () => {
      release!(prOf(30))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByTestId('checks-pr').textContent).toBe('PR #32')
  })

  const held = (): (() => Promise<void>) => {
    let release: () => void = () => undefined
    watchHeld = new Promise((resolve) => (release = resolve))
    return () =>
      act(async () => {
        watchHeld = undefined
        release()
        await vi.advanceTimersByTimeAsync(0)
      })
  }
  const prShown = (): string | null => screen.queryByTestId('checks-pr')?.textContent ?? null
  const ticksPass = (ticks: number, FOCUS_CHECK_MS: number) => act(async () => await vi.advanceTimersByTimeAsync(FOCUS_CHECK_MS * ticks))

  it('the focus lost before the first answer of the subscription: the checks are asked for once, and shown', async () => {
    const { default: ChecksBadges, FOCUS_CHECK_MS } = await load()
    const answered = held()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    await vi.waitFor(() => expect(checksCalls.at(-1)).toEqual({ root: ROOT, branches: ['demo/07', 'demo/08'], project: ROOT }))
    await settle()
    expect([prShown(), gets]).toEqual([null, []])
    await focus(false)
    expect([prShown(), gets.length]).toEqual(['PR #31', 1])
    await answered()
    await ticksPass(30, FOCUS_CHECK_MS)
    expect(prShown()).toBe('PR #31')
    expect(gets).toEqual([{ root: ROOT, branches: ['demo/07', 'demo/08'], project: ROOT }])
    expect(closes).toHaveLength(version)
  })

  it('the focus lost before the answer for changed branches: they are asked for once, and shown', async () => {
    const { default: ChecksBadges, FOCUS_CHECK_MS } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #31')
    await settle()
    const answered = held()
    const branches = ['demo/07', 'demo/08', 'demo/09']
    act(() => workflowChanged?.({ root: ROOT, epics: [], tickets: [ticket(9, 'work')], removedEpics: [], removedTickets: [], error: null, branchErrors: [] }))
    await vi.waitFor(() => expect(checksCalls.at(-1)).toMatchObject({ branches }))
    snapshot = prOf(32)
    await focus(false)
    await answered()
    await ticksPass(30, FOCUS_CHECK_MS)
    expect(prShown()).toBe('PR #32')
    expect(gets).toEqual([{ root: ROOT, branches, project: ROOT }])
  })

  it('checks that are shown already are asked for no more when the focus is lost, before or after the next answer', async () => {
    const { default: ChecksBadges, FOCUS_CHECK_MS } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #31')
    await settle()
    await focus(false)
    const answered = held()
    await focus(true)
    await focus(false)
    await answered()
    await ticksPass(30, FOCUS_CHECK_MS)
    expect(gets).toEqual([])
    expect(prShown()).toBe('PR #31')
  })

  it('a plain answer that failed is not asked for again until the window had the focus and lost it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    focused = false
    getFails = true
    const { default: ChecksBadges, FOCUS_CHECK_MS } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    await vi.waitFor(() => expect(gets.at(-1)).toMatchObject({ branches: ['demo/07', 'demo/08'] }))
    await settle()
    const asked = gets.length
    await ticksPass(30, FOCUS_CHECK_MS)
    expect(gets).toHaveLength(asked)
    expect(logged).toHaveBeenCalled()
    getFails = false
    held()
    await focus(true)
    await focus(false)
    await ticksPass(30, FOCUS_CHECK_MS)
    expect(gets).toHaveLength(asked + 1)
    expect(prShown()).toBe('PR #31')
    // It is shown now: the next time nothing is asked for.
    await focus(true)
    await focus(false)
    expect(gets).toHaveLength(asked + 1)
  })

  it('branches that changed and changed back while the answer for them was on its way are asked for again', async () => {
    focused = false
    const { default: ChecksBadges, FOCUS_CHECK_MS } = await load()
    const branchesOf = (state: Ticket['state']) => act(() => workflowChanged?.({ root: ROOT, epics: [], tickets: [ticket(9, state)], removedEpics: [], removedTickets: [], error: null, branchErrors: [] }))
    render(<ChecksBadges subject={ticketSubject(8)} />)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #31')
    await settle()
    let release: ((value: ChecksSnapshot) => void) | undefined
    getAnswer = new Promise((resolve) => (release = resolve))
    branchesOf('work')
    await vi.waitFor(() => expect(gets.at(-1)).toMatchObject({ branches: ['demo/07', 'demo/08', 'demo/09'] }))
    getAnswer = undefined
    branchesOf('open')
    await act(async () => {
      release!(prOf(30))
      await vi.advanceTimersByTimeAsync(0)
    })
    await ticksPass(30, FOCUS_CHECK_MS)
    expect(gets.at(-1)).toMatchObject({ branches: ['demo/07', 'demo/08'] })
    expect(prShown()).toBe('PR #31')
  })

  it('a plain answer that comes when the window has the focus, and no answer of its subscription, is shown', async () => {
    focused = false
    let release: ((value: ChecksSnapshot) => void) | undefined
    getAnswer = new Promise((resolve) => (release = resolve))
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    await vi.waitFor(() => expect(gets).toHaveLength(1))
    await settle()
    const answered = held()
    await focus(true)
    await act(async () => {
      release!(prOf(30))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(prShown()).toBe('PR #30')
    await answered()
    expect(prShown()).toBe('PR #31')
  })

  it('a plain answer that comes once the focus is lost again is older than what the subscription showed meanwhile', async () => {
    focused = false
    let release: ((value: ChecksSnapshot) => void) | undefined
    getAnswer = new Promise((resolve) => (release = resolve))
    const { default: ChecksBadges } = await load()
    render(<ChecksBadges subject={ticketSubject(8)} />)
    await settle()
    expect(gets).toHaveLength(1)
    await focus(true)
    expect((await screen.findByTestId('checks-pr')).textContent).toBe('PR #31')
    push(checksCalls.at(-1), prOf(32))
    await focus(false)
    await act(async () => {
      release!(prOf(30))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(prShown()).toBe('PR #32')
  })

  it('a window that never had the focus asks once, and subscribes to nothing', async () => {
    focused = false
    const { default: ChecksBadges, FOCUS_CHECK_MS } = await load()
    render(<ChecksBadges subject={ticketSubject(7)} />)
    await screen.findByTestId('checks-gate')
    await act(async () => await vi.advanceTimersByTimeAsync(FOCUS_CHECK_MS * 3))
    // Once for the branches known at first, once for those of the workflow model.
    expect(checksCalls.length).toBeLessThanOrEqual(2)
    expect(closes).toEqual([])
    expect(version).toBe(0)
  })

  it('a Machine that does not push is asked every 10 s, as before, and only while the window has the focus', async () => {
    pushes = false
    const { default: ChecksBadges, UNPUSHED_MS } = await load()
    render(<ChecksBadges subject={ticketSubject(7)} />)
    await screen.findByTestId('checks-gate')
    await settle()
    const start = checksCalls.length
    await act(async () => await vi.advanceTimersByTimeAsync(UNPUSHED_MS))
    expect(checksCalls).toHaveLength(start)
    await act(async () => await vi.advanceTimersByTimeAsync(UNPUSHED_MS))
    expect(checksCalls).toHaveLength(start + 1)
    await focus(false)
    await act(async () => await vi.advanceTimersByTimeAsync(UNPUSHED_MS * 6))
    expect(checksCalls).toHaveLength(start + 1)
    await focus(true)
    expect(checksCalls).toHaveLength(start + 2)
  })

  it('closes the subscription, and leaves no timer, when the last badge of the Project is gone', async () => {
    // A chain of timeouts polls too. Testing Library's own waits would hang on such a clock: the answers are waited for here.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    const { default: ChecksBadges, FOCUS_CHECK_MS } = await load()
    const view = render(<ChecksBadges subject={ticketSubject(7)} />)
    for (let i = 0; i < 20 && screen.queryByTestId('checks-gate') === null; i++) await settle()
    expect(screen.queryByTestId('checks-gate')).not.toBeNull()
    await settle()
    view.unmount()
    await settle()
    const after = checksCalls.length
    expect(closes).toHaveLength(after)
    expect(vi.getTimerCount()).toBe(0)
    await act(async () => await vi.advanceTimersByTimeAsync(FOCUS_CHECK_MS * 2))
    expect(checksCalls).toHaveLength(after)
  })
})

describe('branchesInWork', () => {
  const inEpic = (epic: string, num: number, state: Ticket['state'], fromBranch: string | null = null): Ticket => ({ ...ticket(num, state, fromBranch), epic })

  it('takes Tickets in work and Tickets claimed in a branch, whatever their state', async () => {
    const { branchesInWork } = await import('../../src/renderer/canvas/badges/use-checks')
    const branches = branchesInWork([ticket(7, 'work', 'demo/07'), ticket(8, 'work'), ticket(9, 'open'), ticket(10, 'done'), ticket(11, 'done', 'demo/11-fix'), ticket(12, 'open', 'demo/12')])
    expect(branches).toEqual(['demo/07', 'demo/08', 'demo/11-fix', 'demo/12'])
  })

  it('leaves out branches checks.get would refuse, so one odd Epic name does not cost the Project its badges', async () => {
    const { branchesInWork } = await import('../../src/renderer/canvas/badges/use-checks')
    const { checksGet } = await import('../../src/shared/ipc/checks')
    const branches = branchesInWork([inEpic('аудит', 3, 'work'), inEpic('Q4 work', 5, 'work'), ticket(8, 'work')])
    expect(branches).toEqual(['demo/08'])
    expect(checksGet.input.safeParse({ root: ROOT, branches }).success).toBe(true)
  })

  it('takes the branch a Ticket\'s Branch: line names (Silent mode), but not one checks.get would refuse', async () => {
    const { branchesInWork } = await import('../../src/renderer/canvas/badges/use-checks')
    const { checksGet } = await import('../../src/shared/ipc/checks')
    const named = (num: number, branch: string, state: Ticket['state'] = 'work'): Ticket => ({ ...ticket(num, state), branch })
    const branches = branchesInWork([named(5, 'fix/x'), named(6, 'аудит/ветка'), named(7, 'fix y'), named(8, '-x'), named(9, 'fix/open', 'open'), { ...inEpic('аудит', 3, 'work'), branch: null }])
    expect(branches).toEqual(['fix/x', 'аудит/ветка'])
    expect(checksGet.input.safeParse({ root: ROOT, branches }).success).toBe(true)
  })

  it('reads one list of Tickets once: every card of the Canvas asks for the same list (worfy-polish 152)', async () => {
    // Each card's Open PR asked for the branches of all 682 Tickets of an Auberge-sized Project, 187 ms on the runner.
    const { branchesInWork } = await import('../../src/renderer/canvas/badges/use-checks')
    const list = [ticket(7, 'work', 'demo/07'), ticket(8, 'work')]
    const first = branchesInWork(list)
    expect(branchesInWork(list)).toBe(first)
    // Another list, even with the same Tickets, is read anew.
    expect(branchesInWork([...list])).not.toBe(first)
    expect(branchesInWork([...list])).toEqual(first)
  })
})

describe('the root checks.get and checks.repos take (worfy-windows ticket 03)', () => {
  it('is an absolute path of macOS or of Windows, and nothing relative', async () => {
    const { checksGet, checksRepos } = await import('../../src/shared/ipc/checks')
    for (const root of [ROOT, '/', 'C:\\a', 'C:/a', 'c:\\Users\\someone\\worfy', '\\\\srv\\share\\a']) {
      expect(checksGet.input.safeParse({ root, branches: [] }).success, root).toBe(true)
      expect(checksRepos.input.safeParse({ root }).success, root).toBe(true)
    }
    for (const root of ['a\\b', 'C:a', 'a/b', '\\a', '', '/a\0b', 'C:\\a\0']) {
      expect(checksGet.input.safeParse({ root, branches: [] }).success, root).toBe(false)
      expect(checksRepos.input.safeParse({ root }).success, root).toBe(false)
    }
  })
})
