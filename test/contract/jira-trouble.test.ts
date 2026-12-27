// What goes wrong with Jira, and what the agents may do there (worfy-jira ticket 04; src/main/jira/pace.ts, link.ts,
// limitToReading of src/main/projects/settings.ts): the table of failures in the spec row by row, the line of calls
// of an Integration, the pauses over a restart, the report of an unknown form, and «Read only» for the Sessions, once.
// Jira is the fake of test/fixtures/jira/server.ts behind the app's own proxy; the clock is the test's.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IntegrationProxy } from '../../src/main/integrations/proxy'
import { readIntegrationsOn } from '../../src/main/integrations/session-set'
import { IntegrationStore } from '../../src/main/integrations/store'
import { jiraHandlers } from '../../src/main/ipc/jira'
import { JIRA_CALL_TIMEOUT_MS, JiraClient } from '../../src/main/jira/client'
import { JiraLinks, readOnlyForEarlierLinks } from '../../src/main/jira/link'
import { JIRA_PACE, JiraPace, type JiraPlace } from '../../src/main/jira/pace'
import type { JiraTriages } from '../../src/main/jira/triage'
import { readProjectIntegrations, writeProjectIntegrations } from '../../src/main/projects/settings'
import type { IntegrationTools } from '../../src/shared/integrations/types'
import type { JiraScreen } from '../../src/shared/ipc/jira'
import type { JiraState } from '../../src/shared/jira/state'
import type { StubRefusal } from '../fixtures/integrations/service-stub'
import { issueForm, JIRA_TOKEN, JIRA_TOOLS, SITE, startFakeJira, text, type FakeJira } from '../fixtures/jira/server'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({ app: { on: () => undefined } }))

const URL_1 = `${SITE.url}/browse/ST-1`
const INTEGRATION = '00000000-0000-4000-8000-0000000000e1'
/** The id of an Integration that was removed and added again. */
const REPLACED = '00000000-0000-4000-8000-0000000000e2'
const MINUTE = 60_000
const START = Date.parse('2026-12-27T10:00:00.000Z')
const FAILED_AT = START + 5 * MINUTE

let root: string
let jira: FakeJira
let store: IntegrationStore
let proxy: IntegrationProxy
let now: number
let call: ReturnType<typeof start>
/** The Projects whose windows were told that something changed. */
let changed: string[]
/** What the service answers to `tools/list` in place of the fake. */
let tools: ((id: string) => ReturnType<IntegrationProxy['serviceToolsOf']>) | undefined

const fixture = <T>(name: string): T => JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'jira', `${name}.json`), 'utf8')) as T
const http = (name: string): StubRefusal => fixture<{ status: number; headers: Record<string, string>; body: unknown }>(name)
const dataDir = (id = 'p1'): string => join(root, 'data', id)
const file = (name: string, id = 'p1'): string => join(dataDir(id), 'jira', name)
const read = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
const snapshot = (): string => readFileSync(file('epics/10056/snapshot.json'), 'utf8')
/** `14:32` as the view says a time of the day of the test. */
const clock = (ms: number): string => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const onlyCalls =
  (refusal: StubRefusal) =>
  (method: string): StubRefusal | undefined =>
    method === 'tools/call' ? refusal : undefined

/** The handlers as the app makes them, with nothing kept in memory: calling it again is a restart. */
function start() {
  const module = jiraHandlers(
    new JiraLinks({
      dataDir,
      project: (id) => ({ p1: PROJECTS.p1, p2: PROJECTS.p2 })[id],
      integrations: () => store.list(),
      entries: (dir) => readProjectIntegrations(dir),
      request: (...args) => proxy.request(...args),
      tools: (id) => (tools ?? ((of) => proxy.serviceToolsOf(of)))(id),
      changed: (projectId) => void changed.push(projectId),
      now: () => new Date(now),
    }),
    // Triage has tests of its own (jira-triage.test.ts): here none begins.
    { start: () => undefined, stop: () => undefined } as unknown as JiraTriages,
    () => Promise.resolve(null),
  )
  return async (channel: string, input: Record<string, unknown> = {}): Promise<JiraScreen> => {
    const handler = module.find((entry) => entry.channel.name === channel)
    if (handler === undefined) throw new Error(`no handler for ${channel}`)
    const answer: unknown = await handler.handle(handler.channel.input.parse({ projectId: 'p1', ...input }), { event: {} as never })
    return (handler.channel as unknown as { output: { parse(value: unknown): JiraScreen } }).output.parse(answer)
  }
}
const PROJECTS = { p1: {}, p2: {} }

/** The file of the Machine, written as it is: the store adds a service of the catalogue at its own address only. */
function integration(over: Partial<{ id: string }> & Record<string, unknown> = {}): void {
  const one = { id: INTEGRATION, service: 'atlassian', label: 'Jira', serverName: 'jira', transport: { kind: 'http', url: jira.url }, auth: 'bearer', headerName: null, signIn: null, onIn: 'all', ...over }
  writeFileSync(join(root, 'integrations', 'integrations.json'), JSON.stringify({ version: 1, integrations: [one] }))
  store = new IntegrationStore(join(root, 'integrations'))
  store.setSecret(one.id, 'access', JIRA_TOKEN)
}

const startWork = (over: Record<string, unknown> = {}): Promise<JiraScreen> => call('jira.startWork', { id: '10056', url: URL_1, ...over })
const open = async (over: Record<string, unknown> = {}): Promise<JiraScreen> => call('jira.open', { ref: 'ST-1', ...over })
const failed = (state: JiraState): Extract<JiraState, { kind: 'failed' }> => {
  if (state.kind !== 'failed') throw new Error(`not failed: ${state.kind}`)
  return state
}

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-jira-trouble-')))
  jira = await startFakeJira()
  now = START
  changed = []
  tools = undefined
  mkdirSync(join(root, 'integrations'))
  for (const id of ['p1', 'p2']) mkdirSync(dataDir(id), { recursive: true })
  integration()
  proxy = new IntegrationProxy({ store })
  call = start()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await proxy.close()
  await jira.close()
  removeTestTree(root)
})

describe('each trouble has its own words, and what was read stays', () => {
  const cases: [string, () => void, () => Record<string, unknown>][] = [
    ['the connection is cut', () => (jira.refuse = () => 'drop'), () => ({ cause: 'unreachable', message: `Jira is not reachable. Showing what was read at ${clock(START)}.` })],
    ['the server fails', () => (jira.refuse = onlyCalls({ status: 503 })), () => ({ cause: 'unreachable', message: `Jira is not reachable. Showing what was read at ${clock(START)}.` })],
    ['the sign-in ended', () => jira.revoke(JIRA_TOKEN), () => ({ cause: 'sign-in', message: expect.stringContaining('Sign in to Jira') as string })],
    ['the sign-in ended, inside an answer', () => (jira.answer = () => text({ error: true, message: 'Unauthorized', statusCode: 401 }, true)), () => ({ cause: 'sign-in' })],
    ['the server fails, inside an answer', () => (jira.answer = () => text({ error: true, message: 'Bad gateway', statusCode: 502 }, true)), () => ({ cause: 'unreachable' })],
    ['Jira is closed, HTTP 403', () => (jira.refuse = onlyCalls(http('http--403'))), () => ({ cause: 'closed', message: 'Jira does not let worfy use the tool getAccessibleAtlassianResources. An administrator of your Atlassian organization can open it.' })],
    [
      'one tool is closed, inside its answer',
      () => (jira.answer = (tool) => (tool === 'searchJiraIssuesUsingJql' ? text({ error: true, message: 'Forbidden', statusCode: 403 }, true) : undefined)),
      () => ({ cause: 'closed', message: expect.stringContaining('the tool searchJiraIssuesUsingJql') as string }),
    ],
    ['a limit with a time', () => (jira.refuse = onlyCalls(http('http--429-retry-after'))), () => ({ cause: 'limit', message: `Jira asks to wait until ${clock(FAILED_AT + 32 * MINUTE)}.`, until: new Date(FAILED_AT + 32 * MINUTE).toISOString() })],
    ['a limit without one', () => (jira.refuse = onlyCalls(http('http--429'))), () => ({ cause: 'limit', message: `Jira asks to wait until ${clock(FAILED_AT + 15 * MINUTE)}.` })],
    ['a limit inside an answer', () => (jira.answer = () => text({ error: true, message: 'Too many requests', statusCode: 429 }, true)), () => ({ cause: 'limit', message: `Jira asks to wait until ${clock(FAILED_AT + 15 * MINUTE)}.` })],
    [
      'an unknown form',
      () => (jira.answer = (tool) => (tool === 'getJiraIssue' ? text(fixture<{ answer: Record<string, unknown> }>('getJiraIssue--unknown-form').answer) : undefined)),
      () => ({ cause: 'unknown-form', message: expect.stringContaining('Jira answered in a form worfy does not know') as string }),
    ],
    [
      'the issue is gone',
      () => (jira.answer = (tool) => (tool === 'getJiraIssue' ? text(fixture<{ answer: Record<string, unknown> }>('getJiraIssue--not-found').answer, true) : undefined)),
      () => ({ cause: 'not-found', message: expect.stringContaining('Deleted, or hidden from you') as string }),
    ],
  ]
  it.each(cases)('%s', async (_name, breakJira, expected) => {
    await startWork()
    const kept = snapshot()
    // The wait is counted from the failure, the time of the snapshot is its own.
    now = FAILED_AT
    breakJira()
    const screen = await open()
    expect(screen.state).toMatchObject({ kind: 'failed', ...expected() })
    expect(screen).toMatchObject({ inWork: [{ key: 'ST-1' }], epic: { key: 'ST-1', stories: [{}, {}, {}] } })
    expect(snapshot()).toBe(kept)
  })

  it.each([
    ['an error of the protocol', () => (jira.refuse = (method: string, tool?: string) => (method === 'tools/call' && tool === 'searchJiraIssuesUsingJql' ? { error: { code: -32602, message: 'Tool not found' } } : undefined))],
    ['a text that is no JSON', () => (jira.answer = (tool: string) => (tool === 'searchJiraIssuesUsingJql' ? { content: [{ type: 'text', text: 'MCP error -32602: not enabled' }], isError: true } : undefined))],
  ])('a closed tool told by %s: it counts as closed when the service lists it no more', async (_name, breakJira) => {
    await startWork()
    breakJira()
    // Still listed: a refusal in Jira's words, and no pause.
    expect(await open()).toMatchObject({ state: { kind: 'failed', message: expect.stringMatching(/^Jira refused: /u) as string } })
    expect(existsSync(file('watch.json'))).toBe(false)

    const { answer, refuse } = jira
    await proxy.close()
    await jira.close()
    jira = await startFakeJira(JIRA_TOOLS.filter((tool) => tool.name !== 'searchJiraIssuesUsingJql'))
    Object.assign(jira, { answer, refuse })
    integration()
    proxy = new IntegrationProxy({ store })
    expect(await open()).toMatchObject({ state: { cause: 'closed', message: expect.stringContaining('the tool searchJiraIssuesUsingJql') as string } })
    expect(read(file('watch.json'))).toMatchObject({ pause: { cause: 'closed', tool: 'searchJiraIssuesUsingJql', until: null } })
  })

  it('a list of tools that hangs: the refusal stays a refusal after a short wait, and another Project reads meanwhile', async () => {
    await startWork()
    await startWork({ projectId: 'p2' })
    tools = () => new Promise(() => undefined)
    let refusals = 0
    jira.answer = (tool) => {
      if (tool !== 'searchJiraIssuesUsingJql' || refusals > 0) return undefined
      refusals += 1
      return { content: [{ type: 'text', text: 'not enabled' }], isError: true }
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let answered: JiraScreen | undefined
      const asking = open().then((screen) => (answered = screen))
      // In line behind the call that is refused, not behind the question it left.
      expect((await open({ projectId: 'p2' })).state).toMatchObject({ kind: 'ready' })
      expect([refusals, answered]).toEqual([1, undefined])
      await vi.advanceTimersByTimeAsync(JIRA_PACE.toolsMs)
      await asking
      expect(answered?.state).toMatchObject({ kind: 'failed', message: 'Jira refused: not enabled' })
      expect(JIRA_PACE.toolsMs).toBeLessThanOrEqual(JIRA_CALL_TIMEOUT_MS)
      expect(existsSync(file('watch.json'))).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['another issue than the one asked for', 'getJiraIssue', 'id', () => text({ data: issueForm({ id: '10099', key: 'ST-1', summary: 'Another issue' }) })],
    ['«there is more» without a token of the next page', 'searchJiraIssuesUsingJql', 'nextPageToken', () => text({ data: { issues: [], isLast: false } })],
  ])('main keeps every unknown form, so its line stays until it is repaired: %s', async (_name, broken, field, answer) => {
    jira.answer = (tool) => (tool === broken ? answer() : undefined)
    const screen = await startWork()
    expect(failed(screen.state)).toMatchObject({ cause: 'unknown-form', report: `worfy could not read an answer of Jira.\nTool: ${broken}\nFields: ${field}` })
    expect(screen.inWork).toEqual([])
    // What the view asks when the person comes back to the window.
    expect((await call('jira.list')).state).toMatchObject({ kind: 'failed', cause: 'unknown-form', kept: true })
    jira.answer = undefined
    await startWork()
    expect((await call('jira.list')).state.kind).toBe('ready')
  })

  it('the report of an unknown form names the tool and the fields, and no value of the answer', async () => {
    const answer = fixture<{ answer: Record<string, unknown> }>('getJiraIssue--unknown-form').answer
    jira.answer = (tool) => (tool === 'getJiraIssue' ? text(answer) : undefined)
    expect(failed((await open()).state).report).toBe('worfy could not read an answer of Jira.\nTool: getJiraIssue\nFields: fields.status.statusCategory.key')
    const everything = JSON.stringify([(await call('jira.list')).state, read(file('watch.json')), vi.mocked(console.warn).mock.calls])
    for (const secret of ['Export of reports', 'Words of the team', 'customfield_10099', 'Reporter One', 'To Do', 'ST-1', 'example.atlassian.net']) expect(everything).not.toContain(secret)
  })
})

describe('the line and the pauses', () => {
  it('one call at a time for an Integration, whichever epic or Project asks', async () => {
    let running = 0
    let most = 0
    jira.answer = async () => {
      running += 1
      most = Math.max(most, running)
      await new Promise((resolve) => setImmediate(resolve))
      running -= 1
      return undefined
    }
    jira.issues.push({ id: '20000', key: 'ST-9', summary: 'Another epic', comments: ['One.'] })
    const screens = await Promise.all([startWork(), startWork({ id: '20000', url: `${SITE.url}/browse/ST-9` }), startWork({ projectId: 'p2' }), open({ projectId: 'p2' })])
    expect(screens.map((screen) => screen.state.kind)).toEqual(['ready', 'ready', 'ready', 'ready'])
    expect(most).toBe(1)
  })

  it.each([
    ['http--429-retry-after', 32],
    ['http--429', 15],
  ])('%s: no call before the time, of no Project, and over a restart', async (name, minutes) => {
    let asked = 0
    jira.refuse = (method) => {
      if (method !== 'tools/call') return undefined
      asked += 1
      return http(name)
    }
    // Two at once: the second is in line behind the one that is refused.
    await Promise.all([open(), open({ projectId: 'p2' })])
    expect(asked).toBe(1)
    now = START + minutes * MINUTE - 1
    const until = `Jira asks to wait until ${clock(START + minutes * MINUTE)}.`
    expect((await open()).state).toMatchObject({ message: until })
    call = start()
    for (const projectId of ['p1', 'p2']) {
      expect((await call('jira.list', { projectId })).state).toMatchObject({ message: until, kept: true })
      expect((await open({ projectId })).state).toMatchObject({ message: until })
    }
    expect(asked).toBe(1)

    now = START + minutes * MINUTE
    jira.refuse = undefined
    expect((await call('jira.list')).state).toEqual({ kind: 'ready' })
    expect((await open()).state).toEqual({ kind: 'ready' })
    expect(read(file('watch.json'))).toEqual({ version: 1 })
  })

  it.each([
    ['99999999', 24 * 60],
    ['0', 1],
    ['5', 1],
    ['90', 1.5],
  ])('Retry-After: %s is a pause of %d minutes: never less than one, nor more than a day', async (header, minutes) => {
    jira.refuse = onlyCalls({ status: 429, headers: { 'retry-after': header } })
    expect(failed((await open()).state).until).toBe(new Date(START + minutes * MINUTE).toISOString())
  })

  it.each(['the same run', 'a restart'])('a clock set back ends a pause that begins later than now: %s', async (run) => {
    jira.refuse = onlyCalls(http('http--429'))
    await open()
    if (run === 'a restart') call = start()
    now = START - 1
    expect((await call('jira.list')).state).toEqual({ kind: 'ready' })
    jira.refuse = undefined
    expect((await open()).state).toEqual({ kind: 'ready' })
  })

  it('a pause is of its Integration: one added in place of it is asked at once', async () => {
    jira.revoke(JIRA_TOKEN)
    await open()
    expect((await call('jira.list')).state).toMatchObject({ cause: 'sign-in' })
    integration({ id: REPLACED })
    expect((await call('jira.list')).state).toEqual({ kind: 'ready' })
  })

  it.each<[string, () => void, string, string]>([
    ['unreachable', () => (jira.refuse = () => 'drop'), 'Jira is not reachable. Check the network, then open an epic by its key.', `Jira is not reachable. Showing what was read at ${clock(START)}. To ask Jira again, open the epic by its key.`],
    ['closed', () => (jira.refuse = onlyCalls(http('http--403'))), 'can open it. After that, open an epic by its key.', 'can open it. After that, open the epic by its key.'],
    [
      'unknown-form',
      () => (jira.answer = () => text({ data: {} })),
      'what was read before stays. To ask Jira again, open an epic by its key.',
      'what was read before stays. To ask Jira again, open the epic by its key.',
    ],
  ])('a pause from the disk has no «Try again», so its words say what asks Jira again: %s', async (cause, breakJira, alone, withEpic) => {
    await startWork()
    breakJira()
    // The failure itself has the button.
    expect(failed((await open()).state).message).not.toContain('by its key')
    expect((await call('jira.list')).state).toMatchObject({ cause, kept: true, message: expect.stringContaining(alone) as string })
    expect((await call('jira.show', { id: '10056' })).state).toMatchObject({ cause, kept: true, message: expect.stringContaining(withEpic) as string })
  })

  it('a pause outlives a restart, holds no text of the team, and a good answer ends it', async () => {
    await startWork()
    jira.revoke(JIRA_TOKEN)
    await open()
    const watch = readFileSync(file('watch.json'), 'utf8')
    expect(JSON.parse(watch)).toEqual({
      version: 1,
      pause: { cause: 'sign-in', integrationId: INTEGRATION, since: new Date(START).toISOString(), until: null, tries: 1, tool: 'getAccessibleAtlassianResources', fields: [], signIn: null },
    })
    for (const words of ['Export', 'Reporter', 'ST-', 'example']) expect(watch).not.toContain(words)

    call = start()
    expect((await call('jira.list')).state).toMatchObject({ cause: 'sign-in', kept: true })
    expect(await call('jira.show', { id: '10056' })).toMatchObject({ state: { cause: 'sign-in', kept: true }, epic: { key: 'ST-1' } })
    // Signed in again in Integrations: the line goes with no call to Jira.
    integration({ signIn: { account: null, site: null, at: '2026-12-27T10:01:00.000Z' } })
    expect((await call('jira.list')).state.kind).toBe('ready')
  })

  it.each([
    ['closed', () => (jira.refuse = onlyCalls(http('http--403'))), 'ready'],
    // A new sign-in changes nothing in the form of an answer.
    ['unknown-form', () => (jira.answer = () => text({ data: {} })), 'failed'],
  ])('a new sign-in, maybe of another account, and the pause %s', async (_cause, breakJira, kind) => {
    breakJira()
    await open()
    expect((await call('jira.list')).state.kind).toBe('failed')
    integration({ signIn: { account: null, site: null, at: '2026-12-27T10:01:00.000Z' } })
    expect((await call('jira.list')).state.kind).toBe(kind)
  })

  it('Unlink says nothing of a pause: it was done', async () => {
    await startWork()
    jira.refuse = () => 'drop'
    await open()
    expect(await call('jira.unlink', { id: '10056' })).toMatchObject({ state: { kind: 'ready' }, inWork: [], epic: null })
  })

  it('nothing is written for a Project that left the list meanwhile, nor over a file of a newer worfy', async () => {
    const place = { ...placeOf(), listed: () => false }
    const pace = new JiraPace(() => new Date(now))
    jira.refuse = () => 'drop'
    await expect(clientOf(pace, place).sites()).rejects.toThrow('not reachable')
    expect(existsSync(file('watch.json'))).toBe(false)

    mkdirSync(join(dataDir(), 'jira'))
    writeFileSync(file('watch.json'), '{"version":2}\n')
    expect((await open()).state).toMatchObject({ cause: 'unreachable' })
    expect(readFileSync(file('watch.json'), 'utf8')).toBe('{"version":2}\n')
  })

  // ── the scheduled reads of ticket 06, over the same pace ──
  const placeOf = (): JiraPlace => ({ dataDir: dataDir(), integration: store.list()[0]!, listed: () => true })
  let asked = 0
  const clientOf = (pace: JiraPace, place: JiraPlace, by: 'person' | 'schedule' = 'schedule'): JiraClient =>
    new JiraClient(
      (tool, args) => {
        asked += 1
        return proxy.request(INTEGRATION, tool, args, JIRA_CALL_TIMEOUT_MS)
      },
      (tool, run) => pace.turn(place, tool, run, by),
    )

  it('a server that does not answer is asked again after 10, 20, 40 and then 60 minutes; a good answer brings the usual pace back', async () => {
    const pace = new JiraPace(() => new Date(now))
    const place = placeOf()
    jira.refuse = () => 'drop'
    const waits: number[] = []
    for (let n = 0; n < 6; n++) {
      asked = 0
      await expect(clientOf(pace, place).sites()).rejects.toThrow('not reachable')
      expect(asked).toBe(1)
      const due = pace.due(place, new Date(START))!.getTime()
      waits.push((due - now) / MINUTE)
      // A minute before its time nothing goes out, and a person who presses the button does not move it.
      now = due - MINUTE
      await expect(clientOf(pace, place).sites()).rejects.toThrow()
      expect(asked).toBe(1)
      await expect(clientOf(pace, place, 'person').sites()).rejects.toThrow()
      expect(asked).toBe(2)
      expect(pace.due(place, new Date(START))!.getTime()).toBe(due)
      now = due
    }
    expect(waits).toEqual([10, 20, 40, 60, 60, 60])
    jira.refuse = undefined
    await clientOf(pace, place).sites()
    expect(pace.due(place, new Date(now))).toEqual(new Date(now + 10 * MINUTE))
    jira.refuse = () => 'drop'
    await expect(clientOf(pace, place).sites()).rejects.toThrow()
    expect(pace.due(place, new Date(now))).toEqual(new Date(now + 10 * MINUTE))
  })

  it.each<[string, () => void]>([
    ['closed', () => (jira.refuse = (method, tool) => (method === 'tools/call' && tool === 'getJiraIssue' ? http('http--403') : undefined))],
    ['that answers in an unknown form', () => (jira.answer = (tool) => (tool === 'getJiraIssue' ? text({ data: {} }) : undefined))],
  ])('a tool %s is not asked for again on its own; its own answer to a person ends the pause, another tool`s does not', async (_name, breakJira) => {
    const pace = new JiraPace(() => new Date(now))
    const place = placeOf()
    const site = { id: SITE.cloudId, url: SITE.url }
    breakJira()
    await expect(clientOf(pace, place).issue(site, 'ST-1')).rejects.toThrow()
    asked = 0
    now += 7 * 24 * 60 * MINUTE
    expect(pace.due(place, new Date(now))).toBeNull()
    await expect(clientOf(pace, place).issue(site, 'ST-1')).rejects.toThrow()
    expect(asked).toBe(0)
    await clientOf(pace, place, 'person').sites()
    expect(pace.due(place, new Date(now))).toBeNull()
    jira.refuse = undefined
    jira.answer = undefined
    await clientOf(pace, place, 'person').issue(site, 'ST-1')
    expect(pace.due(place, new Date(now))).toEqual(new Date(now + 10 * MINUTE))
  })
})

describe('«Read only» for the Sessions of the Project', () => {
  const entry = (tools: IntegrationTools, id = INTEGRATION) => ({ id, enabled: true, tools, autopilot: true })
  const setTools = (tools: IntegrationTools): void => void writeProjectIntegrations(dataDir(), [entry(tools)])
  const access = async (): Promise<unknown> => (await call('jira.list')).state.access
  /** The tools a Session that starts now is given. */
  const sessionTools = async (): Promise<string[]> => {
    const [on] = readIntegrationsOn({ dataDir: dataDir(), machine: store, vendor: 'claude' })
    const server = proxy.sessionServer({ id: INTEGRATION, name: 'jira', tools: on!.tools })
    return (await server.listTools!()).map((tool) => tool.name)
  }
  const WRITES = ['createJiraIssue', 'editJiraIssue']

  it('the first Start work turns All to Read only, and a Session sees no tool that writes', async () => {
    setTools('all')
    expect(await sessionTools()).toEqual(expect.arrayContaining(WRITES))
    // Opening an epic changes nothing.
    expect((await open()).state).toEqual({ kind: 'ready' })
    expect(readProjectIntegrations(dataDir())).toEqual([entry('all')])
    expect((await startWork()).state).toEqual({ kind: 'ready', access: [{ label: 'Jira', tools: 'read-only' }] })
    // The other settings of the entry are the person's.
    expect(readProjectIntegrations(dataDir())).toEqual([entry('read-only')])
    const seen = await sessionTools()
    expect(seen).toContain('getJiraIssue')
    expect(seen.filter((name) => WRITES.includes(name))).toEqual([])
  })

  it('All set again by hand stays, whatever comes after, and the view says that an agent can write', async () => {
    setTools('all')
    await startWork()
    setTools('all')
    await startWork()
    await open()
    call = start()
    readOnlyForEarlierLinks([dataDir()], () => store.list())
    expect(await access()).toEqual([{ label: 'Jira', tools: 'all' }])
    expect(readProjectIntegrations(dataDir())).toEqual([entry('all')])
    expect(await sessionTools()).toEqual(expect.arrayContaining(WRITES))
  })

  it('an Integration on in all Projects, with no entry of this one, gets an entry', async () => {
    expect(readProjectIntegrations(dataDir())).toEqual([])
    await startWork()
    expect(readProjectIntegrations(dataDir())).toEqual([{ id: INTEGRATION, enabled: true, tools: 'read-only', autopilot: false }])
    expect(readProjectIntegrations(dataDir('p2'))).toEqual([])
  })

  it.each<[string[], string]>([
    [['getJiraIssue', 'editJiraIssue'], 'own-writes'],
    [['getJiraIssue', 'atlassianUserInfo'], 'own-reads'],
    [['getJiraIssue'], 'own-reads'],
  ])('a list of names of the person`s own, %s, stays as it is: %s', async (names, tools) => {
    setTools(names)
    await startWork()
    await vi.waitFor(async () => expect(await access()).toEqual([{ label: 'Jira', tools }]))
    expect(readProjectIntegrations(dataDir())).toEqual([entry(names)])
    // All chosen afterwards is a choice by hand too.
    setTools('all')
    await startWork()
    expect(readProjectIntegrations(dataDir())).toEqual([entry('all')])
  })

  it('an Integration added in place of another gets Read only once too, and the All set by hand on each stays', async () => {
    await startWork()
    setTools('all')
    // Removed and added again: a new id, All by default, and nobody chose it.
    integration({ id: REPLACED })
    proxy = new IntegrationProxy({ store })
    expect((await startWork()).state).toMatchObject({ access: [{ tools: 'read-only' }] })
    expect(readProjectIntegrations(dataDir())).toEqual([entry('all'), { ...entry('read-only', REPLACED), autopilot: false }])
    writeProjectIntegrations(dataDir(), [entry('all'), entry('all', REPLACED)])
    await startWork()
    integration()
    proxy = new IntegrationProxy({ store })
    expect((await startWork()).state).toMatchObject({ kind: 'ready' })
    expect(readProjectIntegrations(dataDir())).toEqual([entry('all'), entry('all', REPLACED)])
  })

  it.each([
    ['Start work', () => startWork()],
    ['Open', () => open()],
  ])('%s does not wait for the service to list its tools: the view does not claim to know, and is told when the list is there', async (_name, press) => {
    setTools(['getJiraIssue', 'editJiraIssue'])
    tools = () => Promise.reject(new Error('not now'))
    await startWork()
    call = start()
    let list: (value: Awaited<ReturnType<IntegrationProxy['serviceToolsOf']>>) => void = () => undefined
    tools = () => new Promise((resolve) => (list = resolve))
    expect((await press()).state).toEqual({ kind: 'ready', access: [{ label: 'Jira', tools: 'own-unknown' }] })
    // Nor does another Project of the Integration.
    expect((await open({ projectId: 'p2' })).state.kind).toBe('ready')
    changed = []
    list(await proxy.serviceToolsOf(INTEGRATION))
    await vi.waitFor(() => expect(changed).toEqual(['p1']))
    expect(await access()).toEqual([{ label: 'Jira', tools: 'own-writes' }])
  })

  /** A link as a worfy from before this ticket left it. */
  const earlierLink = async (): Promise<void> => {
    await startWork()
    writeFileSync(file('settings.json'), JSON.stringify({ ...read(file('settings.json')), readOnlyFor: undefined }))
    setTools('all')
  }

  it('a link from before gets Read only at the first start of the app, once: the second start leaves the person`s All', async () => {
    await earlierLink()
    const asked = jira.calls.length
    const appStart = (): void => readOnlyForEarlierLinks([dataDir(), dataDir('p2')], () => store.list())
    appStart()
    expect(readProjectIntegrations(dataDir())).toEqual([entry('read-only')])
    expect(read(file('settings.json'))).toMatchObject({ integrationId: INTEGRATION, readOnlyFor: [INTEGRATION] })
    // A Project with no Jira link is not touched.
    expect(existsSync(join(dataDir('p2'), 'settings.json'))).toBe(false)
    setTools('all')
    appStart()
    expect(readProjectIntegrations(dataDir())).toEqual([entry('all')])
    expect(jira.calls).toHaveLength(asked)
  })

  it('at the start an unreadable Project does not stop the next one, and an Integration that is away is done when it is back', async () => {
    await earlierLink()
    mkdirSync(join(dataDir('p2'), 'jira', 'epics', '777'), { recursive: true })
    writeFileSync(file('epics/777/link.json', 'p2'), readFileSync(file('epics/10056/link.json'), 'utf8').replace('10056', '777'))
    writeFileSync(file('settings.json', 'p2'), '{"version":2}')
    readOnlyForEarlierLinks([dataDir('p2'), dataDir()], () => [])
    expect(readProjectIntegrations(dataDir())).toEqual([entry('all')])
    expect(read(file('settings.json')).readOnlyFor).toBeUndefined()
    readOnlyForEarlierLinks([dataDir('p2'), dataDir()], () => store.list())
    expect(readProjectIntegrations(dataDir())).toEqual([entry('read-only')])
    expect(readFileSync(file('settings.json', 'p2'), 'utf8')).toBe('{"version":2}')
  })

  it('an Integration the Project does not have leaves it undecided, and turned on there again it gets Read only', async () => {
    integration({ onIn: 'projects' })
    setTools('all')
    await earlierLink()
    writeProjectIntegrations(dataDir(), [])
    readOnlyForEarlierLinks([dataDir()], () => store.list())
    expect(readProjectIntegrations(dataDir())).toEqual([])
    expect(read(file('settings.json')).readOnlyFor).toBeUndefined()
    setTools('all')
    readOnlyForEarlierLinks([dataDir()], () => store.list())
    expect(readProjectIntegrations(dataDir())).toEqual([entry('read-only')])
  })

  it('the view does the same for one the start missed', async () => {
    await earlierLink()
    expect(await access()).toEqual([{ label: 'Jira', tools: 'read-only' }])
    expect(readProjectIntegrations(dataDir())).toEqual([entry('read-only')])
  })
})
