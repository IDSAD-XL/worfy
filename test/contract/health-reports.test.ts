// The Health check report with the features' messages (src/main/first-run/health-reports.ts,
// worfy-auth-check ticket 03; spec: the solution, point 4, when to check, Q7, Q8). A clock of the test's
// own; the "network" is a re-check the test answers when it wants, so a test can tell what happened
// before any request answered.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HealthReports, RECHECK_AFTER_FAILURE_MS, RECHECK_ON_FOCUS_MS, type Recheck } from '../../src/main/first-run/health-reports'
import type { Check, CheckProject, FirstRunReport } from '../../src/shared/ipc/first-run'

const ALPHA: CheckProject = { id: 'alpha-0000000a', name: 'alpha' }
const BETA: CheckProject = { id: 'beta-0000000b', name: 'beta' }

const machineRow = (id: Check['id'], status: Check['status'], extra: Partial<Check> = {}): Check => ({
  id,
  group: 'Command-line tools',
  title: id,
  status,
  severity: 'critical',
  detail: status === 'ok' ? 'found' : 'not found',
  hint: '',
  command: null,
  actions: [],
  ...extra,
})
const accessRow = (project: CheckProject, status: Check['status'], detail = status === 'ok' ? 'alice, keyring' : 'no access'): Check => ({
  id: 'github-access',
  group: 'Projects',
  title: 'GitHub access',
  status,
  severity: 'critical',
  project,
  detail,
  hint: '',
  command: null,
  actions: [],
})
const report = (...checks: Check[]): FirstRunReport => ({ checks, checkedAt: new Date(0).toISOString() })
const rowOf = (from: FirstRunReport | null, id: Check['id'], project?: CheckProject): Check | undefined => from?.checks.find((check) => check.id === id && check.project?.id === project?.id)

/** A report with a clock the test moves, and every event it sends. */
function setup(start = 1_000_000) {
  let now = start
  const reports = new HealthReports(() => now)
  const events: FirstRunReport[] = []
  reports.subscribe((each) => events.push(each))
  return {
    reports,
    events,
    tick: (ms: number) => {
      now += ms
    },
  }
}

/** A re-check whose answers the test gives: each call waits until `answer` is called. */
function pendingRecheck() {
  const calls: (CheckProject | undefined)[] = []
  const waiting: ((check: Check | null) => void)[] = []
  const recheck: Recheck = (project) => {
    calls.push(project)
    return new Promise((resolve) => waiting.push(resolve))
  }
  return { recheck, calls, answer: (check: Check | null) => waiting.shift()?.(check) }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('reportFailure and reportOk', () => {
  it('a failure message changes the report and sends the event at once, before any request answers', () => {
    const { reports, events } = setup()
    const network = pendingRecheck()
    reports.registerRecheck('github-access', network.recheck)
    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    events.length = 0

    reports.reportFailure('github-access', ALPHA, 'GitHub answered 401 for IDSAD-XL/worfy as alice', 'Sign in again with gh auth login')

    // The re-check was asked, but nothing answered: the change came from the message alone.
    expect(network.calls).toEqual([ALPHA])
    expect(events).toHaveLength(1)
    expect(rowOf(events[0] ?? null, 'github-access', ALPHA)).toEqual({
      id: 'github-access',
      group: 'Projects',
      title: 'GitHub access',
      status: 'fail',
      severity: 'critical',
      project: ALPHA,
      detail: 'GitHub answered 401 for IDSAD-XL/worfy as alice',
      hint: 'Sign in again with gh auth login',
      command: null,
      actions: [],
      opensFirstRun: false,
    })
    expect(reports.current()).toEqual(events[0])
  })

  it('before any check, a message alone makes a report', () => {
    const { reports, events } = setup()
    expect(reports.current()).toBeNull()
    reports.reportFailure('browser-profile', ALPHA, 'The sign-in of profile "staging" expired', 'Sign in to the Browser of this profile')
    expect(events.map((each) => each.checks.map((check) => [check.id, check.status]))).toEqual([[['browser-profile', 'fail']]])
    expect(rowOf(reports.current(), 'browser-profile', ALPHA)).toMatchObject({ severity: 'non-critical', group: 'Projects', opensFirstRun: false })
  })

  it('reportOk takes a row only a message made away, without a check', () => {
    const { reports, events } = setup()
    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    reports.reportFailure('linked-machine', undefined, 'The certificate of "studio" changed', 'Link it again by its code')
    expect(rowOf(reports.current(), 'linked-machine')?.status).toBe('fail')
    events.length = 0
    reports.reportOk('linked-machine', undefined)
    expect(rowOf(reports.current(), 'linked-machine')).toBeUndefined()
    expect(events).toHaveLength(1)
  })

  it('reportOk takes a checked row that is not ok to ok, without a check', async () => {
    const { reports } = setup()
    reports.registerNetworkRows(() => Promise.resolve([accessRow(ALPHA, 'fail')]))
    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    await reports.checkNetwork()
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('fail')
    reports.reportOk('github-access', ALPHA)
    expect(rowOf(reports.current(), 'github-access', ALPHA)).toMatchObject({ status: 'ok', actions: [] })
  })

  it('a message over a checked row keeps its title and buttons; it is a row that never opens First run', () => {
    const { reports } = setup()
    reports.setChecks(report({ ...accessRow(ALPHA, 'ok'), actions: [{ id: 'gh-login', label: 'Sign in…' }] }), reports.begin())
    reports.reportFailure('github-access', ALPHA, 'no access to IDSAD-XL/worfy as alice', 'Ask for access')
    expect(rowOf(reports.current(), 'github-access', ALPHA)).toMatchObject({ status: 'fail', title: 'GitHub access', actions: [{ id: 'gh-login', label: 'Sign in…' }], opensFirstRun: false })
  })

  it('the newest word wins: a check that started after the message replaces it, one that started before does not', () => {
    const { reports, tick } = setup()
    const startedBefore = reports.begin()
    tick(1000)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    tick(1000)
    reports.setChecks(report(accessRow(ALPHA, 'ok')), startedBefore)
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('fail')
    tick(1000)
    reports.setChecks(report(accessRow(ALPHA, 'ok')), reports.begin())
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('ok')
  })

  it('the same message twice sends one event', () => {
    const { reports, events } = setup()
    reports.reportFailure('codex-login', undefined, 'Codex is not signed in', 'Sign in to Codex')
    reports.reportFailure('codex-login', undefined, 'Codex is not signed in', 'Sign in to Codex')
    expect(events).toHaveLength(1)
  })
})

describe('the re-check after a failure message', () => {
  it('runs at most once a minute per Project', async () => {
    const { reports, tick } = setup()
    const network = pendingRecheck()
    reports.registerRecheck('github-access', network.recheck)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    tick(10_000)
    reports.reportFailure('github-access', ALPHA, 'no access again', 'Ask for access')
    tick(RECHECK_AFTER_FAILURE_MS - 20_000)
    reports.reportFailure('github-access', ALPHA, 'still no access', 'Ask for access')
    expect(network.calls).toEqual([ALPHA])
    // Another Project has its own minute.
    reports.reportFailure('github-access', BETA, 'no access', 'Ask for access')
    expect(network.calls).toEqual([ALPHA, BETA])
    // A minute after the first one, while that re-check still runs, nothing starts a second one.
    tick(10_000)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    expect(network.calls).toEqual([ALPHA, BETA])
    // Once it answered, the next message a minute later checks again.
    network.answer(accessRow(ALPHA, 'fail'))
    network.answer(accessRow(BETA, 'fail'))
    await settle()
    tick(RECHECK_AFTER_FAILURE_MS)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    expect(network.calls).toEqual([ALPHA, BETA, ALPHA])
  })

  it('its answer replaces the message: a row that passes now is ok', async () => {
    const { reports, events } = setup()
    const network = pendingRecheck()
    reports.registerRecheck('github-access', network.recheck)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    events.length = 0
    network.answer(accessRow(ALPHA, 'ok'))
    await settle()
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('ok')
    expect(events).toHaveLength(1)
  })

  it('without a registered re-check a message checks nothing', () => {
    const { reports } = setup()
    const other = pendingRecheck()
    reports.registerRecheck('github-access', other.recheck)
    reports.reportFailure('linked-machine', undefined, 'secrets unreadable', 'Link it again')
    expect(other.calls).toEqual([])
  })
})

describe('the focus of a worfy window (Q8)', () => {
  it('checks again only the rows not in ok whose last check is over 5 minutes old', async () => {
    const { reports, tick } = setup()
    const asked: string[] = []
    reports.registerRecheck('github-access', (project) => {
      asked.push(project?.name ?? 'machine')
      return Promise.resolve(accessRow(project ?? ALPHA, 'ok'))
    })
    reports.registerRecheck('git', () => {
      asked.push('git')
      return Promise.resolve(machineRow('git', 'ok'))
    })
    const gamma: CheckProject = { id: 'gamma-0000000c', name: 'gamma' }
    // alpha fails and beta is ok, both checked now; gamma fails, checked later.
    reports.registerNetworkRows(() => Promise.resolve([accessRow(ALPHA, 'fail'), accessRow(BETA, 'ok')]))
    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    await reports.checkNetwork()
    tick(RECHECK_ON_FOCUS_MS - 60_000)
    reports.reportFailure('github-access', gamma, 'no access', 'Ask for access')
    asked.length = 0

    // Not yet 5 minutes: nothing is checked.
    await reports.focus()
    expect(asked).toEqual([])

    // alpha's last check is over 5 minutes old; beta is ok; gamma's word is a minute old.
    tick(120_000)
    await reports.focus()
    expect(asked).toEqual(['alpha'])
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('ok')

    // Just checked: the next focus asks nothing.
    await reports.focus()
    expect(asked).toEqual(['alpha'])
  })

  it('a row whose re-check still runs is not checked a second time by the next focus', async () => {
    const { reports, tick } = setup()
    const network = pendingRecheck()
    reports.registerRecheck('github-access', network.recheck)
    reports.registerNetworkRows(() => Promise.resolve([accessRow(ALPHA, 'fail')]))
    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    await reports.checkNetwork()
    tick(RECHECK_ON_FOCUS_MS + 1)
    const first = reports.focus()
    void reports.focus()
    expect(network.calls).toEqual([ALPHA])
    network.answer(accessRow(ALPHA, 'fail'))
    await first
    // Answered: the row was just checked, so a later focus waits its 5 minutes again.
    tick(RECHECK_ON_FOCUS_MS + 1)
    void reports.focus()
    expect(network.calls).toEqual([ALPHA, ALPHA])
  })

  it('a row with no re-check of its own is left for "Check again"', async () => {
    const { reports, tick } = setup()
    reports.setChecks(report(machineRow('jq', 'fail', { severity: 'non-critical' })), reports.begin())
    tick(RECHECK_ON_FOCUS_MS * 2)
    await reports.focus()
    expect(rowOf(reports.current(), 'jq')?.status).toBe('fail')
  })
})

describe('rows checked over the network', () => {
  it('"Check again" keeps a row only a re-check made; a source that answers for it now replaces it', async () => {
    const { reports } = setup()
    reports.registerRecheck('github-access', (project) => Promise.resolve(accessRow(project ?? ALPHA, 'fail', 'still no access')))
    let answer: Check[] = []
    reports.registerNetworkRows(() => Promise.resolve(answer))
    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    expect(rowOf(reports.current(), 'github-access', ALPHA)).toMatchObject({ status: 'fail', detail: 'still no access' })

    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    await reports.checkNetwork()
    expect(rowOf(reports.current(), 'github-access', ALPHA)).toMatchObject({ status: 'fail', detail: 'still no access' })

    answer = [accessRow(ALPHA, 'ok')]
    await reports.checkNetwork()
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('ok')
  })

  it('a source row that a re-check refreshed is still the source\'s: the next run without it drops it', async () => {
    const { reports, tick } = setup()
    reports.registerRecheck('github-access', (project) => Promise.resolve(accessRow(project ?? ALPHA, 'fail', 'rechecked')))
    let answer: Check[] = [accessRow(ALPHA, 'fail')]
    reports.registerNetworkRows(() => Promise.resolve(answer))
    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    await reports.checkNetwork()
    tick(RECHECK_ON_FOCUS_MS + 1)
    await reports.focus()
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.detail).toBe('rechecked')
    answer = []
    await reports.checkNetwork()
    expect(rowOf(reports.current(), 'github-access', ALPHA)).toBeUndefined()
  })

  it('come after the local checks, never open First run, and a source that throws adds nothing', async () => {
    const { reports, events } = setup()
    reports.registerNetworkRows(() => Promise.resolve([{ ...accessRow(ALPHA, 'fail') }, machineRow('gh-auth', 'fail')]))
    reports.registerNetworkRows(() => Promise.reject(new Error('no network')))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const merged = reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    expect(merged.checks.map((check) => check.id)).toEqual(['git'])
    await reports.checkNetwork()
    expect(reports.current()?.checks.map((check) => [check.id, check.opensFirstRun])).toEqual([
      ['git', undefined],
      ['github-access', false],
      ['gh-auth', false],
    ])
    expect(events.at(-1)).toEqual(reports.current())
  })
})

// worfy-polish 388: a check answers long after it read the machine, so its end says nothing about how old its answer is.
// The clock of setup() stands still unless a test moves it: the order comes from begin(). The Harness row itself is in
// health-harness-row.test.ts.
describe('of two answers for a row, the one whose check began later stays', () => {
  const harnessRow = (detail: string, status: Check['status'] = 'ok', hint = '') => machineRow('harness', status, { detail, hint })
  const details = (reports: HealthReports) => reports.current()?.checks.map((check) => check.detail)

  /**
   * One row whose state is a version that only grows, read by checks that overlap at random: full checks and network runs
   * read it when they begin, re-checks are told it (as after an install). The versions the row showed never go back, and the
   * last one is the newest that any check answered. The clock jumps both ways.
   */
  it.each([
    ['of the full checks', false],
    ['of the network runs', true],
  ])('random orders %s and the re-checks: the row never goes back to an older state', async (_name, network) => {
    let seed = 388
    // mulberry32: the same orders at each run.
    const random = (below: number): number => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) % below
    }
    for (let round = 0; round < 100; round += 1) {
      const { reports, tick } = setup()
      const project = network ? ALPHA : undefined
      const row = (version: number): Check => (network ? accessRow(ALPHA, 'fail', String(version)) : harnessRow(String(version), 'fail'))
      const reading: (() => void)[] = []
      reports.registerNetworkRows(() => {
        const read = version
        return new Promise((resolve) => reading.push(() => resolve([row(read)])))
      })
      let version = 1
      let answered = 0
      let running: { version: number; end: () => void }[] = []
      if (network) {
        reports.setChecks(report(), reports.begin())
        const first = reports.checkNetwork()
        reading.pop()!()
        await first
        answered = 1
      }
      const shown = (): number => Number(rowOf(reports.current(), network ? 'github-access' : 'harness', project)?.detail ?? 0)
      let before = shown()
      for (let step = 0; step < 14 || running.length > 0; step += 1) {
        tick(random(5000) - 2500)
        const what = step < 14 ? random(4) : 3
        const read = version
        if (what === 0) version += 1
        else if (what === 1 && network) {
          void reports.checkNetwork()
          running.push({ version: read, end: reading.pop()! })
        } else if (what === 1) {
          const began = reports.begin()
          running.push({ version: read, end: () => void reports.setChecks(report(row(read)), began) })
        } else if (what === 2) {
          let end: () => void = () => undefined
          const answer = new Promise<Check>((resolve) => (end = () => resolve(row(read))))
          void reports.recheckNow(network ? 'github-access' : 'harness', project, () => answer)
          running.push({ version: read, end })
        } else if (running.length > 0) {
          const ending = running[random(running.length)]!
          running = running.filter((each) => each !== ending)
          ending.end()
          // Not settle(): thousands of timers take a minute on Windows.
          await new Promise((resolve) => setImmediate(resolve))
          answered = Math.max(answered, ending.version)
          expect(shown(), `round ${round}, step ${step}`).toBeGreaterThanOrEqual(before)
          before = shown()
        }
      }
      // Without a full check the answers of re-checks wait for one, and there is no row.
      if (reports.current() !== null) expect(shown(), `round ${round}`).toBe(answered)
    }
  })

  it('two full checks with an install inside both: the first to end keeps the re-check, and so does the second', async () => {
    const { reports } = setup()
    const first = reports.begin()
    const second = reports.begin()
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('installed')))
    reports.setChecks(report(harnessRow('old', 'fail')), first)
    expect(details(reports)).toEqual(['installed'])
    reports.setChecks(report(harnessRow('old', 'fail')), second)
    expect(details(reports)).toEqual(['installed'])
  })

  it('an older full check that ends last changes neither the list of rows nor its time', () => {
    const { reports } = setup()
    const older = reports.begin()
    const newer = { checks: [machineRow('git', 'ok'), machineRow('node', 'ok')], checkedAt: new Date(2000).toISOString() }
    reports.setChecks(newer, reports.begin())
    expect(reports.setChecks({ checks: [machineRow('git', 'fail'), machineRow('jq', 'fail')], checkedAt: new Date(3000).toISOString() }, older)).toEqual(newer)
    expect(reports.current()).toEqual(newer)
  })

  it('a clock set back does not hold the rows: "Check again" replaces a row re-checked at a time still to come', async () => {
    const { reports, tick } = setup()
    reports.setChecks(report(harnessRow('first', 'fail')), reports.begin())
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('re-checked')))
    tick(-2000)
    reports.setChecks(report(harnessRow('checked later', 'fail')), reports.begin())
    expect(details(reports)).toEqual(['checked later'])
  })

  it('a re-check that finds the row gone during the check: the check does not bring it back, a later one does', async () => {
    const { reports } = setup()
    reports.setChecks(report(machineRow('git', 'ok'), harnessRow('first')), reports.begin())
    const began = reports.begin()
    await reports.recheckNow('harness', undefined, () => Promise.resolve(null))
    reports.setChecks(report(machineRow('git', 'ok'), harnessRow('read before')), began)
    expect(details(reports)).toEqual(['found'])
    reports.setChecks(report(machineRow('git', 'ok'), harnessRow('read after')), reports.begin())
    expect(details(reports)).toEqual(['found', 'read after'])
  })

  it('a re-check before the first check of a row that check does not have makes none', async () => {
    const { reports } = setup()
    const slow = pendingRecheck()
    const began = reports.begin()
    const recheck = reports.recheckNow('harness', undefined, slow.recheck)
    await settle()
    reports.setChecks(report(machineRow('git', 'ok')), began)
    slow.answer(harnessRow('re-checked'))
    await recheck
    expect(details(reports)).toEqual(['found'])
    // After the first check, a row the report does not hold is not checked at all.
    await reports.recheckNow('harness', undefined, slow.recheck)
    expect(slow.calls).toHaveLength(1)
  })

  it('a re-check kept for the first check leaves the message of its row until that check', async () => {
    const { reports } = setup()
    const began = reports.begin()
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await reports.recheckNow('github-access', ALPHA, () => Promise.resolve(accessRow(ALPHA, 'ok', 'fixed')))
    expect(details(reports)).toEqual(['no access'])
    reports.setChecks(report(accessRow(ALPHA, 'fail', 'read before')), began)
    expect(details(reports)).toEqual(['fixed'])
  })

  it('two re-checks that wait for a running one both run, in their order; a check that began after them has the last word', async () => {
    const { reports } = setup()
    const slow = pendingRecheck()
    reports.setChecks(report(harnessRow('first', 'fail')), reports.begin())
    const running = reports.recheckNow('harness', undefined, slow.recheck)
    await settle()
    const asked: string[] = []
    const waiting = ['second', 'third'].map((name) =>
      reports.recheckNow('harness', undefined, () => {
        asked.push(name)
        return Promise.resolve(harnessRow(name))
      }),
    )
    reports.setChecks(report(harnessRow('checked later', 'fail')), reports.begin())
    slow.answer(harnessRow('running', 'fail'))
    await Promise.all([running, ...waiting])
    expect(asked).toEqual(['second', 'third'])
    expect(details(reports)).toEqual(['checked later'])
  })

  it('a message that came after the re-check stays over its row', async () => {
    const { reports } = setup()
    reports.setChecks(report(accessRow(ALPHA, 'fail')), reports.begin())
    const began = reports.begin()
    await reports.recheckNow('github-access', ALPHA, () => Promise.resolve(accessRow(ALPHA, 'ok')))
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    reports.setChecks(report(accessRow(ALPHA, 'fail')), began)
    expect(details(reports)).toEqual(['no access'])
  })

  it('a re-check during the check that does not pass keeps the failure of the last action; one that passes drops it', async () => {
    const { reports } = setup()
    const hint = 'The last attempt failed: no network'
    let began = reports.begin()
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('1.1.0 → 1.2.0', 'warn', 'Update it')))
    reports.setChecks(report(harnessRow('read before', 'fail', hint)), began)
    expect(rowOf(reports.current(), 'harness')).toMatchObject({ status: 'fail', detail: '1.1.0 → 1.2.0', hint })
    began = reports.begin()
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('1.2.0')))
    reports.setChecks(report(harnessRow('read before', 'fail', hint)), began)
    expect(rowOf(reports.current(), 'harness')).toMatchObject({ status: 'ok', detail: '1.2.0', hint: '' })
  })
})

describe('"it works again" during a check', () => {
  it('with no re-check running, a row the first network run is still reading comes with its answer', async () => {
    const { reports } = setup()
    let answer: (checks: Check[]) => void = () => undefined
    reports.registerNetworkRows(() => new Promise((resolve) => (answer = resolve)))
    const run = reports.checkNetwork()
    reports.reportOk('github-access', ALPHA)
    answer([accessRow(ALPHA, 'ok', 'alice')])
    await run
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.detail).toBe('alice')
  })

  it.each([
    ['a row not in ok', 'fail'],
    ['a row in ok under the message', 'ok'],
    ['a row only the message made', null],
  ] as const)('the fail of a re-check that began before it does not come back: %s', async (_name, status) => {
    const { reports } = setup()
    const slow = pendingRecheck()
    reports.registerRecheck('github-access', slow.recheck)
    reports.setChecks(report(...(status === null ? [] : [accessRow(ALPHA, status)])), reports.begin())
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    reports.reportOk('github-access', ALPHA)
    slow.answer(accessRow(ALPHA, 'fail', 'read before'))
    await settle()
    expect(reports.current()?.checks.map((check) => check.status)).toEqual(status === null ? [] : ['ok'])
  })

  it('a row that was ok all along takes the fail of a check under way: that is news', () => {
    const { reports } = setup()
    reports.setChecks(report(accessRow(ALPHA, 'ok')), reports.begin())
    const began = reports.begin()
    reports.reportOk('github-access', ALPHA)
    reports.setChecks(report(accessRow(ALPHA, 'fail')), began)
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('fail')
  })
})

describe('the same rule for the rows checked over the network', () => {
  /** Network runs of one source the test answers, each on its own; `null` — the run fails. */
  function network(reports: HealthReports) {
    const waiting: ((checks: Check[] | null) => void)[] = []
    reports.registerNetworkRows(() => new Promise((resolve, reject) => waiting.push((checks) => (checks === null ? reject(new Error('offline')) : resolve(checks)))))
    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    return () => {
      const ended = reports.checkNetwork()
      const answer = waiting.at(-1)!
      return async (...checks: Check[] | [null]) => {
        answer(checks[0] === null ? null : (checks as Check[]))
        await ended
      }
    }
  }
  const details = (reports: HealthReports) => reports.current()?.checks.slice(1).map((check) => check.detail)

  it('a row re-checked while the run was under way keeps the re-check, and stays the source\'s when the source answers for it', async () => {
    const { reports } = setup()
    const run = network(reports)
    reports.registerRecheck('github-access', () => Promise.resolve(accessRow(ALPHA, 'ok', 'fixed')))
    const answer = run()
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    await answer(accessRow(ALPHA, 'fail', 'read before'), accessRow(BETA, 'ok', 'beta'))
    expect(details(reports)).toEqual(['fixed', 'beta'])
    // A later run without it drops it; one that began before the row was checked again does not.
    const without = run()
    await reports.recheckNow('github-access', ALPHA)
    await without(accessRow(BETA, 'ok', 'beta'))
    expect(details(reports)).toEqual(['beta', 'fixed'])
    await run()(accessRow(BETA, 'ok', 'beta'))
    expect(details(reports)).toEqual(['beta'])
  })

  it('a row found gone while the run was under way (its Project was removed) does not come back', async () => {
    const { reports } = setup()
    const run = network(reports)
    const answer = run()
    reports.registerRecheck('github-access', () => Promise.resolve(null))
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    await answer(accessRow(ALPHA, 'fail', 'read before'))
    expect(details(reports)).toEqual([])
    await run()(accessRow(ALPHA, 'ok', 'read after'))
    expect(details(reports)).toEqual(['read after'])
  })

  it('a row found gone and then found again while the run was under way keeps the last re-check', async () => {
    const { reports, tick } = setup()
    const answer = network(reports)()
    let found: Check | null = null
    reports.registerRecheck('github-access', () => Promise.resolve(found))
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    found = accessRow(ALPHA, 'ok', 'found again')
    tick(RECHECK_AFTER_FAILURE_MS)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    await answer(accessRow(ALPHA, 'fail', 'read before'), accessRow(BETA, 'ok', 'beta'))
    expect(details(reports)).toEqual(['found again', 'beta'])
  })

  it('two runs that overlap ("Use <login>" during the run of the start): the older one, ending last, changes nothing', async () => {
    const { reports } = setup()
    const run = network(reports)
    const older = run()
    await run()(accessRow(BETA, 'ok', 'after the fix'))
    await older(accessRow(BETA, 'fail', 'before the fix'), accessRow(ALPHA, 'ok', 'a Project removed since'))
    expect(details(reports)).toEqual(['after the fix'])
  })

  it('a run that failed is not the last: the older one that answers after it keeps its rows; ending last, it takes none from a newer one', async () => {
    const { reports } = setup()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const run = network(reports)
    const older = run()
    await run()(null)
    await older(accessRow(ALPHA, 'fail', 'no access'))
    expect(details(reports)).toEqual(['no access'])
    const failing = run()
    await run()(accessRow(ALPHA, 'ok', 'newer'))
    await failing(null)
    expect(details(reports)).toEqual(['newer'])
  })

  it('a source that failed leaves the rows of the others', async () => {
    const { reports } = setup()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    reports.registerNetworkRows(() => Promise.resolve([machineRow('gh-auth', 'ok', { detail: 'other source' })]))
    const run = network(reports)
    const older = run()
    await run()(null)
    expect(details(reports)).toEqual(['other source'])
    await older(accessRow(ALPHA, 'ok', 'late'))
    expect(details(reports)).toEqual(['other source', 'late'])
  })
})

describe('a token never reaches the report or the log', () => {
  it('a message carrying a known token in its reason and step: the token is in no event, report or log line', async () => {
    // Built here, so the source holds no token-shaped text for the personal-data check.
    const TOKEN = ['ghp', '0123456789abcdefABCDEF0123456789abcd'].join('_')
    const PAT = ['github', 'pat', '11ABCDEFG0123456789', 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUV'].join('_')
    const { reports, events } = setup()
    const output: unknown[] = []
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void output.push(...args))
    reports.registerRecheck('github-access', () => Promise.reject(new Error(`gh failed with GH_TOKEN=${TOKEN}`)))
    reports.setChecks(report(machineRow('git', 'ok')), reports.begin())
    reports.reportFailure('github-access', ALPHA, `GitHub refused the token ${TOKEN} (reasonmarker)`, `Unset GH_TOKEN=${PAT} or authorize it (stepmarker)`)
    await settle()

    const logged = JSON.stringify(output.map((each) => (each instanceof Error ? `${each.name} ${each.message}` : String(each))))
    const everything = JSON.stringify({ events, current: reports.current(), logged })
    expect(everything).not.toContain(TOKEN)
    expect(everything).not.toContain(PAT)
    // The module logs neither the reason nor the step, redacted or not: a secret of a shape
    // redactSecrets does not know would go out with them.
    expect(output.length).toBeGreaterThan(0)
    expect(logged).not.toContain('reasonmarker')
    expect(logged).not.toContain('stepmarker')
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.detail).toContain('reasonmarker')
    // The reason still reads: the variable's name stays, its value goes.
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.hint).toContain('GH_TOKEN')
  })
})

// worfy-harness-guarantees ticket 09: the rows "Harness on Claude Code" run for seconds; Health reads them as they
// stand and waits for none.
describe('live rows', () => {
  it('are read at each merge and never open First run; a checked row of the same key comes first; a source that throws has none; the notify sends the report', () => {
    const { reports, events } = setup()
    let live: Check[] = [machineRow('harness-claude', 'unknown', { detail: 'running' })]
    const notify = reports.registerLiveRows(() => live)
    reports.registerLiveRows(() => {
      throw new Error('broken')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    reports.setChecks(report(machineRow('git', 'ok'), machineRow('harness-claude-terminal', 'ok', { detail: 'checked' })), reports.begin())
    live = [...live, machineRow('harness-claude-terminal', 'fail', { detail: 'live' })]
    expect(reports.current()?.checks.map((check) => [check.id, check.detail, check.opensFirstRun])).toEqual([
      ['git', 'found', undefined],
      ['harness-claude-terminal', 'checked', undefined],
      ['harness-claude', 'running', false],
    ])
    const before = events.length
    live = [machineRow('harness-claude', 'ok', { detail: 'done' })]
    notify()
    expect(events.length).toBe(before + 1)
    expect(rowOf(events.at(-1) ?? null, 'harness-claude')).toMatchObject({ status: 'ok', detail: 'done' })
    notify()
    expect(events.length).toBe(before + 1)
  })
})
