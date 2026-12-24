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
    reports.setChecks(report(machineRow('git', 'ok')))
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
    reports.setChecks(report(machineRow('git', 'ok')))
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
    reports.setChecks(report(machineRow('git', 'ok')))
    await reports.checkNetwork()
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('fail')
    reports.reportOk('github-access', ALPHA)
    expect(rowOf(reports.current(), 'github-access', ALPHA)).toMatchObject({ status: 'ok', actions: [] })
  })

  it('a message over a checked row keeps its title and buttons; it is a row that never opens First run', () => {
    const { reports } = setup()
    reports.setChecks(report({ ...accessRow(ALPHA, 'ok'), actions: [{ id: 'gh-login', label: 'Sign in…' }] }))
    reports.reportFailure('github-access', ALPHA, 'no access to IDSAD-XL/worfy as alice', 'Ask for access')
    expect(rowOf(reports.current(), 'github-access', ALPHA)).toMatchObject({ status: 'fail', title: 'GitHub access', actions: [{ id: 'gh-login', label: 'Sign in…' }], opensFirstRun: false })
  })

  it('the newest word wins: a check that started after the message replaces it, one that started before does not', () => {
    const { reports, tick } = setup()
    const startedBefore = 1_000_000
    tick(1000)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    tick(1000)
    reports.setChecks(report(accessRow(ALPHA, 'ok')), startedBefore)
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('fail')
    tick(1000)
    reports.setChecks(report(accessRow(ALPHA, 'ok')))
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
    reports.setChecks(report(machineRow('git', 'ok')))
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
    reports.setChecks(report(machineRow('git', 'ok')))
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
    reports.setChecks(report(machineRow('jq', 'fail', { severity: 'non-critical' })))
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
    reports.setChecks(report(machineRow('git', 'ok')))
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    expect(rowOf(reports.current(), 'github-access', ALPHA)).toMatchObject({ status: 'fail', detail: 'still no access' })

    reports.setChecks(report(machineRow('git', 'ok')))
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
    reports.setChecks(report(machineRow('git', 'ok')))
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
    const merged = reports.setChecks(report(machineRow('git', 'ok')))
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

// worfy-polish 388: a check answers long after it read the machine, so the end of a check says nothing about how old its
// answer is. The rows here are generic; the Harness row itself is in health-harness-row.test.ts.
describe('of two answers for a row, the one whose check began later stays', () => {
  const harnessRow = (detail: string, status: Check['status'] = 'ok') => machineRow('harness', status, { detail })
  const START = 1_000_000

  it('a check that began after the re-check replaces its row', async () => {
    const { reports, tick } = setup(START)
    reports.setChecks(report(harnessRow('first', 'fail')), START)
    tick(1000)
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('re-checked')))
    expect(rowOf(reports.current(), 'harness')?.detail).toBe('re-checked')
    tick(1)
    reports.setChecks(report(harnessRow('checked later', 'fail')), START + 1001)
    expect(rowOf(reports.current(), 'harness')).toMatchObject({ status: 'fail', detail: 'checked later' })
  })

  it('a re-check that waits for the first check gives way to a check that began after it', async () => {
    const { reports, tick } = setup(START)
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('re-checked')))
    tick(1)
    reports.setChecks(report(harnessRow('checked later', 'fail')), START + 1)
    expect(rowOf(reports.current(), 'harness')?.detail).toBe('checked later')
    // It is gone for good: an older check that ends last does not bring it back.
    reports.setChecks(report(harnessRow('checked first')), START - 1)
    expect(rowOf(reports.current(), 'harness')?.detail).toBe('checked later')
  })

  it.each([true, false])('a re-check still running when the check ends has the last word; the first check: %s', async (first) => {
    const { reports, tick } = setup(START)
    const slow = pendingRecheck()
    if (!first) reports.setChecks(report(harnessRow('first', 'fail')), START)
    tick(1000)
    const startedAt = START + 1000
    tick(1000)
    const recheck = reports.recheckNow('harness', undefined, slow.recheck)
    await settle()
    tick(1000)
    reports.setChecks(report(harnessRow('read before', 'fail')), startedAt)
    expect(reports.current()?.checks.map((check) => check.detail)).toEqual(['read before'])
    slow.answer(harnessRow('re-checked'))
    await recheck
    expect(reports.current()?.checks.map((check) => check.detail)).toEqual(['re-checked'])
  })

  it('a re-check that began before the check and ends after it does not replace its row', async () => {
    const { reports, tick } = setup(START)
    const slow = pendingRecheck()
    reports.setChecks(report(harnessRow('first', 'fail')), START)
    tick(1000)
    const recheck = reports.recheckNow('harness', undefined, slow.recheck)
    await settle()
    tick(1000)
    reports.setChecks(report(harnessRow('checked later')), START + 2000)
    tick(1000)
    slow.answer(harnessRow('re-checked', 'fail'))
    await recheck
    expect(reports.current()?.checks.map((check) => check.detail)).toEqual(['checked later'])
  })

  it('a check that does not say when it began replaces the row, and a re-check running then has the last word', async () => {
    const { reports, tick } = setup(START)
    const slow = pendingRecheck()
    reports.setChecks(report(harnessRow('first', 'fail')), START)
    const recheck = reports.recheckNow('harness', undefined, slow.recheck)
    await settle()
    tick(1000)
    reports.setChecks(report(harnessRow('after an action')))
    expect(rowOf(reports.current(), 'harness')?.detail).toBe('after an action')
    slow.answer(harnessRow('re-checked'))
    await recheck
    expect(rowOf(reports.current(), 'harness')?.detail).toBe('re-checked')
  })

  it('two checks that overlap: the older one, ending last, keeps the rows of the newer; begun in the same millisecond, the last to end wins', () => {
    const { reports, tick } = setup(START)
    tick(5000)
    reports.setChecks(report(harnessRow('newer')), START + 1000)
    reports.setChecks(report(harnessRow('older', 'fail')), START)
    expect(rowOf(reports.current(), 'harness')?.detail).toBe('newer')
    reports.setChecks(report(harnessRow('same time')), START + 1000)
    expect(rowOf(reports.current(), 'harness')?.detail).toBe('same time')
  })

  it('a re-check that finds the row gone during the check: the check does not bring it back, a later one does', async () => {
    const { reports, tick } = setup(START)
    reports.setChecks(report(machineRow('git', 'ok'), harnessRow('first')), START)
    tick(1000)
    await reports.recheckNow('harness', undefined, () => Promise.resolve(null))
    reports.setChecks(report(machineRow('git', 'ok'), harnessRow('read before')), START + 500)
    expect(reports.current()?.checks.map((check) => check.id)).toEqual(['git'])
    tick(1000)
    reports.setChecks(report(machineRow('git', 'ok'), harnessRow('read after')), START + 2000)
    expect(reports.current()?.checks.map((check) => check.detail)).toEqual(['found', 'read after'])
  })

  it('a re-check before the first check of a row that check does not have makes none', async () => {
    const { reports, tick } = setup(START)
    const slow = pendingRecheck()
    const recheck = reports.recheckNow('harness', undefined, slow.recheck)
    await settle()
    tick(1000)
    reports.setChecks(report(machineRow('git', 'ok')), START)
    slow.answer(harnessRow('re-checked'))
    await recheck
    expect(reports.current()?.checks.map((check) => check.id)).toEqual(['git'])
    // After the first check, a row the report does not hold is not checked at all.
    await reports.recheckNow('harness', undefined, slow.recheck)
    expect(slow.calls).toHaveLength(1)
  })

  it('a re-check kept for the first check is used once: a newer re-check of its row counts from then on', async () => {
    const { reports, tick } = setup(START)
    tick(1000)
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('kept', 'fail')))
    reports.setChecks(report(harnessRow('read before', 'fail')), START)
    expect(reports.current()?.checks.map((check) => check.detail)).toEqual(['kept'])
    tick(2000)
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('re-checked')))
    reports.setChecks(report(harnessRow('read between', 'fail')), START + 2000)
    expect(reports.current()?.checks.map((check) => check.detail)).toEqual(['re-checked'])
  })

  it('a re-check kept for the first check leaves the message of its row until that check', async () => {
    const { reports, tick } = setup(START)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    tick(1000)
    await reports.recheckNow('github-access', ALPHA, () => Promise.resolve(accessRow(ALPHA, 'ok', 'fixed')))
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.detail).toBe('no access')
    reports.setChecks(report(accessRow(ALPHA, 'fail', 'read before')), START - 1)
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.detail).toBe('fixed')
  })

  it('two re-checks that wait for a running one both run, in their order', async () => {
    const { reports } = setup(START)
    const slow = pendingRecheck()
    reports.setChecks(report(harnessRow('first', 'fail')), START)
    const running = reports.recheckNow('harness', undefined, slow.recheck)
    await settle()
    const second = reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('second', 'fail')))
    const third = reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('third')))
    slow.answer(harnessRow('running', 'fail'))
    await Promise.all([running, second, third])
    expect(rowOf(reports.current(), 'harness')?.detail).toBe('third')
  })

  it('a message that came after the re-check stays over its row', async () => {
    const { reports, tick } = setup(START)
    reports.setChecks(report(accessRow(ALPHA, 'fail')), START)
    tick(1000)
    await reports.recheckNow('github-access', ALPHA, () => Promise.resolve(accessRow(ALPHA, 'ok')))
    tick(1000)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    tick(1000)
    reports.setChecks(report(accessRow(ALPHA, 'fail')), START + 500)
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.detail).toBe('no access')
    reports.reportOk('github-access', ALPHA)
    expect(rowOf(reports.current(), 'github-access', ALPHA)?.status).toBe('ok')
  })

  it('a clock set back does not hold the rows: "Check again" replaces a row re-checked at a time still to come', async () => {
    const { reports, tick } = setup(START)
    reports.setChecks(report(harnessRow('first', 'fail')), START)
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('re-checked')))
    tick(-500_000)
    reports.setChecks(report(harnessRow('checked later', 'fail')), START - 500_000)
    expect(rowOf(reports.current(), 'harness')?.detail).toBe('checked later')
  })

  it('the last report handed over again (the answer of "Sign in…", which checks nothing) changes no row and no message', async () => {
    const { reports, tick } = setup(START)
    const last = report(harnessRow('first', 'fail'))
    reports.setChecks(last, START)
    tick(1000)
    await reports.recheckNow('harness', undefined, () => Promise.resolve(harnessRow('re-checked')))
    reports.reportFailure('codex-login', undefined, 'Codex is not signed in', 'Sign in to Codex')
    tick(1000)
    expect(reports.setChecks(last).checks.map((check) => check.detail)).toEqual(['re-checked', 'Codex is not signed in'])
    expect(reports.current()?.checks.map((check) => check.detail)).toEqual(['re-checked', 'Codex is not signed in'])
  })
})

describe('the same rule for the rows checked over the network', () => {
  /** Network runs the test answers, each on its own. */
  function network(reports: HealthReports) {
    const waiting: ((checks: Check[]) => void)[] = []
    reports.registerNetworkRows(() => new Promise((resolve) => waiting.push(resolve)))
    reports.setChecks(report(machineRow('git', 'ok')))
    return { run: () => ({ ended: reports.checkNetwork(), answer: waiting.at(-1)! }) }
  }
  const details = (reports: HealthReports) => reports.current()?.checks.slice(1).map((check) => check.detail)

  it.each([1000, 0])('a row re-checked while the run was under way (%d ms after its start) keeps the re-check', async (later) => {
    const { reports, tick } = setup()
    const net = network(reports)
    reports.registerRecheck('github-access', () => Promise.resolve(accessRow(ALPHA, 'ok', 'fixed')))
    const run = net.run()
    tick(later)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    tick(1000)
    run.answer([accessRow(ALPHA, 'fail', 'read before'), accessRow(BETA, 'ok', 'beta')])
    await run.ended
    expect(details(reports)).toEqual(['fixed', 'beta'])
    // The source answers for the row, so it is the source's: a later run without it drops it.
    tick(1000)
    const next = net.run()
    next.answer([accessRow(BETA, 'ok', 'beta')])
    await next.ended
    expect(details(reports)).toEqual(['beta'])
  })

  it('a row found gone while the run was under way (its Project was removed) does not come back', async () => {
    const { reports, tick } = setup()
    const net = network(reports)
    const run = net.run()
    tick(1000)
    reports.registerRecheck('github-access', () => Promise.resolve(null))
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    run.answer([accessRow(ALPHA, 'fail', 'read before')])
    await run.ended
    expect(details(reports)).toEqual([])
    const next = net.run()
    next.answer([accessRow(ALPHA, 'ok', 'read after')])
    await next.ended
    expect(details(reports)).toEqual(['read after'])
  })

  it('a row found gone and then found again while the run was under way keeps the last re-check', async () => {
    const { reports, tick } = setup()
    const net = network(reports)
    const run = net.run()
    let found: Check | null = null
    reports.registerRecheck('github-access', () => Promise.resolve(found))
    tick(1000)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    found = accessRow(ALPHA, 'ok', 'found again')
    tick(RECHECK_AFTER_FAILURE_MS)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    await settle()
    run.answer([accessRow(ALPHA, 'fail', 'read before')])
    await run.ended
    expect(details(reports)).toEqual(['found again'])
    // The source answered for it too, so a later run without it drops it.
    const next = net.run()
    next.answer([])
    await next.ended
    expect(details(reports)).toEqual([])
  })

  it('a re-check that began before the run and ends after it does not replace its row', async () => {
    const { reports, tick } = setup()
    const net = network(reports)
    const slow = pendingRecheck()
    reports.registerRecheck('github-access', slow.recheck)
    reports.reportFailure('github-access', ALPHA, 'no access', 'Ask for access')
    tick(1000)
    const run = net.run()
    run.answer([accessRow(ALPHA, 'ok', 'read later')])
    await run.ended
    slow.answer(accessRow(ALPHA, 'fail', 'read before'))
    await settle()
    expect(details(reports)).toEqual(['read later'])
  })

  it('two runs that overlap ("Use <login>" during the run of the start): the older one, ending last, changes nothing', async () => {
    const { reports, tick } = setup()
    const net = network(reports)
    const older = net.run()
    tick(1000)
    const newer = net.run()
    newer.answer([accessRow(ALPHA, 'ok', 'after the fix'), accessRow(BETA, 'ok', 'added since')])
    await newer.ended
    older.answer([accessRow(ALPHA, 'fail', 'before the fix')])
    await older.ended
    expect(details(reports)).toEqual(['after the fix', 'added since'])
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
    reports.setChecks(report(machineRow('git', 'ok')))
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
    reports.setChecks(report(machineRow('git', 'ok'), machineRow('harness-claude-terminal', 'ok', { detail: 'checked' })))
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
