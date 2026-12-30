// The Assistant's section of the rail as main builds it (worfy-assistant ticket 14; spec, implementation decisions, UI;
// stories 1, 2, 16, 21–23, 35 and 38): what waits, with the reason, the source and the duty of each item; the proposals
// with Dismiss, Snooze, Open and Prepare; like and dislike that reach the duty (ticket 07); the journal with the item that
// caused each line; the summary; the conversation; the line of usage.
//
// The attention core and the duties are the real ones over a temporary data folder; the clock is the test's; the
// Assistant, the Session starter and the journal are fakes that record what they get. Nothing runs a model or a Session.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { ActionJournalLine } from '../../src/shared/assistant/actions'
import { ITEM_LINE_MAX, type AttentionEvent } from '../../src/shared/assistant/attention'
import { linkedItemOf, type LinkedMachineWaits, type LinkedWaits } from '../../src/shared/assistant/linked'
import type { AssistantProposal } from '../../src/shared/assistant/proposals'
import { ASSISTANT_NOTE_TITLE, CHAT_DOES_MORE, isUrgentItem, SUMMARY_HOURS, type AssistantView, type ChatQuestion } from '../../src/shared/assistant/window'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { sessionAttention } from '../../src/main/assistant/core/sources'
import { attentionFileStore, attentionPaths } from '../../src/main/assistant/core/store'
import { Duties } from '../../src/main/assistant/duties/duties'
import { assistantMemoryPath, memoryFileStore } from '../../src/main/assistant/duties/memory'
import { ProposalBook } from '../../src/main/assistant/proposals/book'
import type { MessageFollower } from '../../src/main/assistant/session/chat'
import type { StepEvent } from '../../src/main/assistant/session/chat-steps'
import { applySettingsChange } from '../../src/main/assistant/settings/panel'
import { AssistantNotices } from '../../src/main/assistant/window/notices'
import { AssistantReveal, type RevealClient } from '../../src/main/assistant/window/reveal'
import { chatStepsFolder, chatStepsPath, memoryChatSteps } from '../../src/main/assistant/window/steps'
import { memoryWindowState, windowStateFile, windowStatePath, type WindowStateStore } from '../../src/main/assistant/window/store'
import { ASSISTANT_OFF, AssistantWindow, ITEM_GONE, nextWorkHoursAfter, SETTINGS_UNDO_ACTION, START_MADE, type AssistantRunLike, type AssistantWindowDeps } from '../../src/main/assistant/window/view'
import { assistantHandlers } from '../../src/main/ipc/assistant'
import { publicItemId } from '../../src/main/assistant/public-id'
import { removeTree } from '../../src/main/storage/remove'
import { ms } from '../time-scale'
import { BY_HAND, callsOf, leaks, maskedSessions, TABLE, TOKEN, type Calls } from '../masked-sessions'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  Notification: class {},
  dialog: {},
  shell: {},
}))

const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-window-'))
afterAll(() => removeTree(temp))

const HOUR = 60 * 60_000
const MIN = 60_000
/** Tuesday 2026-11-24 10:00 UTC: inside work hours in UTC. */
const T0 = Date.parse('2026-11-24T10:00:00Z')
const WORK = { days: ['mon', 'tue', 'wed', 'thu', 'fri'] as const, windows: [{ from: 9 * 60, to: 18 * 60 }], timeZone: 'UTC' }
const SHOP = 'shop-api-1'
const MOBILE = 'mobile-app-2'
const DEMO = 'demo-project-3'

/** How many messages of the person hold a quit back now: the module counts for the whole app, and some answers here never come. */
const work = vi.hoisted(() => ({ now: 0 }))
vi.mock('../../src/main/assistant/session/chat-work', async (original) => ({
  ...(await original<object>()),
  chatWorkStarted: () => {
    work.now += 1
    return () => void (work.now -= 1)
  },
}))

interface World {
  clock: { now: number }
  core: AttentionCore
  duties: Duties
  book: ProposalBook
  journal: ActionJournalLine[]
  started: { projectId: string; text: string }[]
  assistant: { said: string[]; answer: (text: string, onNew: (start: { lost: boolean; doesMore?: true }) => void, follow: MessageFollower) => Promise<AssistantRunLike> | null; compacting?: boolean } | null
  /** How many new conversations the window asked for, and what it told the user's conversation (worfy-polish 371). */
  newChats: number
  told: { reason: string; text: string }[]
  /** What the Linked machines last answered of what waits there (worfy-assistant ticket 18). */
  linked: LinkedMachineWaits[]
  window: AssistantWindow
}

let n = 0
function world(options: { demo?: boolean } = {}, extra: Partial<AssistantWindowDeps> = {}): World {
  const dir = join(temp, `w${++n}`)
  const clock = { now: T0 }
  const now = () => clock.now
  const projects: { id: string; name: string; path: string; localOnly?: true }[] = [
    { id: SHOP, name: 'shop-api', path: '/shop-api' },
    { id: MOBILE, name: 'mobile-app', path: '/mobile-app' },
    // The Demo project of worfy-onboarding 11: this Machine's only, never seen by a Linked machine.
    ...(options.demo === true ? [{ id: DEMO, name: 'Demo project', path: '/demo', localOnly: true as const }] : []),
  ]
  const duties = new Duties({ now, store: memoryFileStore(assistantMemoryPath(dir)), projects: () => projects.map((each) => each.id), projectRules: () => [] })
  const core = new AttentionCore({
    now,
    store: attentionFileStore(attentionPaths((id) => join(dir, id), dir)),
    projects: () => projects.map((each) => each.id),
    dutyOf: (event) => duties.dutyOf(event),
    settings: () => ({ timeZone: 'UTC' }),
  })
  let id = 0
  const book = new ProposalBook({ now, id: () => `proposal-${++id}` })
  const journal: ActionJournalLine[] = []
  const started: World['started'] = []
  const w: World = { clock, core, duties, book, journal, started, assistant: null, newChats: 0, told: [], linked: [], window: undefined as unknown as AssistantWindow }
  w.window = new AssistantWindow({
    now,
    core: () => core,
    duties,
    projects: () => projects,
    proposals: book,
    journal: () => journal,
    record: (line) => void journal.push(line),
    usage: () => ({ today: 25_800, week: 244_600, shares: [{ window: 'five_hour', share: 0.011 }, { window: 'seven_day', share: 0.002 }] }),
    workHours: () => ({ ...WORK, days: [...WORK.days] }),
    store: memoryWindowState(),
    assistant: () =>
      w.assistant === null
        ? null
        : {
            userMessage: (text, follow) => w.assistant!.answer(text, (start) => follow.onNew?.(start), follow),
            newChat: () => void (w.newChats += 1),
            tell: ({ reason, text }) => void w.told.push({ reason, text }),
            compacting: () => w.assistant?.compacting === true,
          },
    nodeOf: (projectId, sessionId) => (projectId === MOBILE && sessionId === 'sess-04' ? 'node-04' : null),
    start: (projectId, text) => {
      started.push({ projectId, text })
      return { nodeId: 'node-new', sessionId: 'sess-new' }
    },
    newId: () => `m${++id}`,
    linked: () => w.linked,
    ...extra,
  })
  return w
}

const event = (over: Partial<AttentionEvent> & Pick<AttentionEvent, 'source' | 'id' | 'kind' | 'text' | 'subject'>): AttentionEvent => ({ revision: '1', projectId: SHOP, at: T0 - 30 * MIN, ...over })

const question = (): AttentionEvent =>
  event({ source: 'session', id: 'sess-04:question', projectId: MOBILE, subject: { kind: 'session', id: 'sess-04', label: 'checkout 04' }, kind: 'question', text: 'Asks: Use payments SDK v4 now?', at: T0 - 2 * HOUR })
const runStopped = (): AttentionEvent =>
  event({ source: 'autopilot', id: 'run-7:stopped', subject: { kind: 'run', id: 'run-7', label: 'Autopilot · invoice-export' }, kind: 'run-stopped', text: 'The Run of invoice-export stopped on a red gate', at: T0 - 6 * HOUR })
const ciRed = (): AttentionEvent =>
  event({
    source: 'ci',
    id: 'ci:acme/shop@main',
    subject: { kind: 'check', id: 'ci:acme/shop@main', label: 'CI of main · acme/shop' },
    kind: 'red',
    text: 'CI of main is red for 52 min',
    duty: 'main-ci-red',
    pr: { repo: 'acme/shop', number: 212, title: 'Bump date library' },
    at: T0 - 52 * MIN,
  })
const slack = (revision = '1'): AttentionEvent =>
  event({
    source: 'slack',
    id: 'C1/1',
    revision,
    subject: { kind: 'message', id: 'slack:C1/1', label: 'teammate A' },
    kind: 'message',
    text: 'Teammate A asks you to look at the rate-limit change before 15:00',
    message: { source: 'slack', id: 'C1/1', author: 'teammate A', at: '2026-11-24T09:02:00Z', url: 'https://acme.slack.com/archives/C1/p1', concernsUser: true, urgent: false, project: 'shop-api', ticket: null },
    at: T0 - 58 * MIN,
  })

/** A change of a Jira issue: its id stays and its time moves on, where a Slack id holds the time itself. */
const jira = (revision: string): AttentionEvent =>
  event({
    source: 'jira',
    id: 'SHOP-7',
    revision,
    subject: { kind: 'message', id: 'jira:SHOP-7', label: 'teammate A' },
    kind: 'message',
    text: 'SHOP-7 moved to Review',
    message: { source: 'jira', id: 'SHOP-7', author: 'teammate A', at: revision, url: 'https://acme.atlassian.net/browse/SHOP-7', concernsUser: true, urgent: false, project: 'shop-api', ticket: 'SHOP-7' },
    at: T0 - 58 * MIN,
  })

/** The view once the coalesced change listeners ran. */
async function settled(w: World): Promise<AssistantView> {
  await Promise.resolve()
  return w.window.view()
}

const byTitle = (view: AssistantView, text: string) => view.items.find((item) => item.title === text)

describe('what waits', () => {
  let w: World
  beforeEach(() => {
    w = world()
    for (const each of [question(), runStopped(), ciRed(), slack()]) w.core.ingest(each)
  })

  it('lists every item a duty shows, over every Project, with its reason, source, Project and duty', () => {
    const view = w.window.view()
    expect(view.items.map((item) => item.title)).toContain('Asks: Use payments SDK v4 now?')
    const asks = byTitle(view, 'Asks: Use payments SDK v4 now?')!
    expect(asks).toMatchObject({ sourceLabel: 'Session', projectName: 'mobile-app', duty: { id: 'waits-for-user', title: 'Waits for you' }, urgent: false })
    const ci = byTitle(view, 'CI of main is red for 52 min')!
    expect(ci).toMatchObject({ sourceLabel: 'CI of the main branch', projectName: 'shop-api', duty: { id: 'main-ci-red', title: 'CI of the main branch is red' } })
    expect(view.projects).toBe(2)
  })

  it('puts the urgent first: a Run that stopped before the rest, newest after it', () => {
    const view = w.window.view()
    expect(view.items[0]?.title).toBe('The Run of invoice-export stopped on a red gate')
    expect(view.items[0]?.urgent).toBe(true)
    expect(view.items.slice(1).every((item) => !item.urgent)).toBe(true)
    const rest = view.items.slice(1).map((item) => item.lastAt)
    expect(rest).toEqual([...rest].sort((a, b) => b - a))
  })

  it('a Run the user stopped is not urgent, as the decision to wake reads it; another stop is (worfy-assistant ticket 23)', () => {
    w.core.ingest(event({ source: 'autopilot', id: 'run-8:stopped', subject: { kind: 'run', id: 'run-8', label: 'Autopilot · billing' }, kind: 'run-stopped', text: 'billing: stopped by the user (user-stop)', stopReason: 'user-stop', at: T0 - HOUR }))
    const view = w.window.view()
    expect(byTitle(view, 'billing: stopped by the user (user-stop)')?.urgent).toBe(false)
    expect(byTitle(view, 'The Run of invoice-export stopped on a red gate')?.urgent).toBe(true)
    // One rule on both sides: the window's urgency is the planner's for every stop reason.
    for (const stopReason of ['user-stop', 'user-force-stop', 'start-cancelled', 'discarded']) expect(isUrgentItem({ kind: 'run-stopped', stopReason })).toBe(false)
    for (const stopReason of ['main-red', 'turn-hung', 'some-later-reason', undefined]) expect(isUrgentItem({ kind: 'run-stopped', ...(stopReason === undefined ? {} : { stopReason }) })).toBe(true)
    expect(isUrgentItem({ kind: 'run-finished', stopReason: 'tickets-done' })).toBe(false)
  })

  it('marks the text of an outside source as data, with its author and link', () => {
    const item = byTitle(w.window.view(), 'Teammate A asks you to look at the rate-limit change before 15:00')!
    expect(item.outside).toEqual({ author: 'teammate A', at: '2026-11-24T09:02:00Z', url: 'https://acme.slack.com/archives/C1/p1' })
  })

  it('takes the reason and the exact text of Prepare from the Assistant\'s proposal for the item', () => {
    const asks = byTitle(w.window.view(), 'Asks: Use payments SDK v4 now?')!
    w.book.create({ title: 'Answer checkout 04', why: 'Tickets 05 and 06 of its Wave wait for the answer.', item: asks.id, prepare: { projectId: MOBILE, text: 'Decide the SDK version for checkout.' } })
    const after = byTitle(w.window.view(), 'Asks: Use payments SDK v4 now?')!
    expect(after.why).toBe('Tickets 05 and 06 of its Wave wait for the answer.')
    expect(after.prepare).toEqual({ projectId: MOBILE, projectName: 'mobile-app', text: 'Decide the SDK version for checkout.', by: 'assistant' })
    expect(after.proposalId).toBe('proposal-1')
  })

  it('names in Prepare the Project the Session starts in, not the Project of the item (review round 1)', () => {
    const ci = byTitle(w.window.view(), 'CI of main is red for 52 min')!
    w.book.create({ title: 'Fix it from mobile', why: 'The fix lives in the mobile app.', item: ci.id, prepare: { projectId: MOBILE, text: 'Pin the date library.' } })
    const after = byTitle(w.window.view(), 'CI of main is red for 52 min')!
    expect(after.projectName).toBe('shop-api')
    expect(after.prepare).toMatchObject({ projectId: MOBILE, projectName: 'mobile-app' })
  })

  it("offers worfy's own fix Session for a red main branch: the duty's text, in the item's Project", () => {
    const ci = byTitle(w.window.view(), 'CI of main is red for 52 min')!
    expect(ci.prepare?.by).toBe('worfy')
    expect(ci.prepare?.projectId).toBe(SHOP)
    expect(ci.prepare?.text).toContain('acme/shop')
  })

  it('opens each subject where it lives: the Session on its Node, the source page, the PR of the red branch', () => {
    const view = w.window.view()
    expect(byTitle(view, 'Asks: Use payments SDK v4 now?')!.open).toEqual({ kind: 'session', projectId: MOBILE, nodeId: 'node-04' })
    expect(byTitle(view, 'Teammate A asks you to look at the rate-limit change before 15:00')!.open).toEqual({ kind: 'url', url: 'https://acme.slack.com/archives/C1/p1' })
    expect(byTitle(view, 'CI of main is red for 52 min')!.open).toEqual({ kind: 'pr', projectId: SHOP, repo: 'acme/shop', number: 212 })
    expect(byTitle(view, 'The Run of invoice-export stopped on a red gate')!.open).toEqual({ kind: 'pipeline', projectId: SHOP })
  })
})

describe('the speech card closes as a whole (worfy-polish 161)', () => {
  const asks = (i: number, at = T0 - HOUR): AttentionEvent =>
    event({ source: 'session', id: `sess-${i}:question`, projectId: MOBILE, subject: { kind: 'session', id: `sess-${i}`, label: `checkout ${i}` }, kind: 'question', text: `Asks ${i}`, at })
  const told = (view: AssistantView): string[] => view.items.filter((item) => item.cardSeen === true).map((item) => item.title)

  it('until the first Close the view says the card has a backlog; Close of 56 counts all 56 as told and leaves them waiting', async () => {
    const w = world()
    for (let i = 1; i <= 56; i++) w.core.ingest(asks(i))
    const before = w.window.view()
    expect(before.cardBacklog).toBe(true)
    expect(before.items).toHaveLength(56)
    expect(told(before)).toEqual([])
    w.window.cardClosed(before.items)
    const after = await settled(w)
    expect(after.cardBacklog).toBeUndefined()
    expect(told(after)).toHaveLength(56)
    // Close is not Dismiss: every item stays in the list, in its state, and its duty counts nothing.
    expect(after.items.map((item) => item.state)).toEqual(before.items.map(() => 'new'))
    expect(w.duties.look([]).duties.find((duty) => duty.id === 'waits-for-user')?.counters).toMatchObject({ shown: 0, accepted: 0, declined: 0 })
  })

  it('an item that comes after the Close is not told; nor is a told item a new event comes on', () => {
    const w = world()
    for (let i = 1; i <= 3; i++) w.core.ingest(asks(i))
    w.window.cardClosed(w.window.view().items)
    w.core.ingest(asks(4))
    expect(told(w.window.view()).sort()).toEqual(['Asks 1', 'Asks 2', 'Asks 3'])
    w.core.ingest({ ...asks(2), revision: '2', text: 'Asks 2 again' })
    // The item waits on, with its new event, and is not told any more.
    expect(w.window.view().items.map((item) => item.title).sort()).toEqual(['Asks 1', 'Asks 2 again', 'Asks 3', 'Asks 4'])
    expect(told(w.window.view()).sort()).toEqual(['Asks 1', 'Asks 3'])
  })

  it('a told item that turns urgent is not told any more', () => {
    const w = world()
    w.core.ingest(jira('2026-11-24T09:02:00.000Z'))
    const [item] = w.window.view().items
    w.window.cardClosed([item!])
    expect(told(w.window.view())).toHaveLength(1)
    const urgent = jira('2026-11-24T09:12:00.000Z')
    w.core.ingest({ ...urgent, message: { ...urgent.message!, urgent: true } })
    const view = w.window.view()
    expect(view.items[0]?.urgent).toBe(true)
    expect(told(view)).toEqual([])
  })

  it('a Close names only what it closed over: an item it did not name keeps its own mark, or none', () => {
    const w = world()
    for (let i = 1; i <= 3; i++) w.core.ingest(asks(i))
    const [a, b] = w.window.view().items
    w.window.cardClosed([a!])
    w.window.cardClosed([b!])
    expect(told(w.window.view()).sort()).toEqual([a!.title, b!.title].sort())
  })

  it('marks an item with the count of events the card showed: one that came between the render and the Close is not told (review round 2)', () => {
    const w = world()
    w.core.ingest(asks(1))
    const [shown] = w.window.view().items
    expect(shown?.events).toBe(1)
    w.core.ingest({ ...asks(1), revision: '2', text: 'Asks 1 again' })
    w.window.cardClosed([{ id: shown!.id, events: shown!.events }])
    expect(w.window.view().items[0]?.events).toBe(2)
    expect(told(w.window.view())).toEqual([])
  })

  it("what the card told of is in the section's own file: after a restart it stays told, and there is no backlog", () => {
    const file = windowStatePath(join(temp, `restart-${++n}`))
    const w = world({}, { store: windowStateFile(file) })
    for (let i = 1; i <= 56; i++) w.core.ingest(asks(i))
    w.window.cardClosed(w.window.view().items)
    const again = world({}, { store: windowStateFile(file), core: () => w.core })
    const view = again.window.view()
    expect(view.cardBacklog).toBeUndefined()
    expect(told(view)).toHaveLength(56)
  })
})

describe('Dismiss, Snooze, Open and Prepare', () => {
  let w: World
  let id: string
  beforeEach(() => {
    w = world()
    w.core.ingest(slack())
    w.core.ingest(question())
    id = byTitle(w.window.view(), 'Teammate A asks you to look at the rate-limit change before 15:00')!.id
  })

  it('Dismiss takes the item off the list, and its duty counts it declined', () => {
    w.assistant = { said: [], answer: () => null }
    w.window.item(id, 'dismiss')
    const view = w.window.view()
    expect(view.items.some((item) => item.id === id)).toBe(false)
    expect(w.duties.look([]).duties.find((duty) => duty.id === 'source:slack')?.counters.declined).toBe(1)
  })

  it('Open marks the item seen, and its duty counts it accepted', () => {
    w.assistant = { said: [], answer: () => null }
    w.window.item(id, 'open')
    expect(byTitle(w.window.view(), 'Teammate A asks you to look at the rate-limit change before 15:00')?.state).toBe('seen')
    expect(w.duties.look([]).duties.find((duty) => duty.id === 'source:slack')?.counters.accepted).toBe(1)
  })

  it('while the Assistant is off, Dismiss and Open count nothing at the duty (review round 2)', () => {
    w.window.item(id, 'open')
    w.window.item(id, 'dismiss')
    expect(w.duties.look([]).duties.find((duty) => duty.id === 'source:slack')?.counters).toMatchObject({ shown: 0, accepted: 0, declined: 0 })
    expect(w.window.view().items.some((item) => item.id === id)).toBe(false)
  })

  it('Snooze for an hour moves the item to Snoozed, and it waits again an hour later', () => {
    const until = w.window.snooze(id, 'hour')
    expect(until).toBe(T0 + HOUR)
    let view = w.window.view()
    expect(view.items.some((item) => item.id === id)).toBe(false)
    expect(view.snoozed.find((item) => item.id === id)?.snoozedUntil).toBe(T0 + HOUR)
    w.clock.now = T0 + HOUR - 1
    w.window.tick()
    expect(w.window.view().snoozed.map((item) => item.id)).toEqual([id])
    w.clock.now = T0 + HOUR
    w.window.tick()
    view = w.window.view()
    expect(view.snoozed).toEqual([])
    expect(view.items.find((item) => item.id === id)?.state).toBe('new')
  })

  it('a Project whose items cannot be read costs the Snoozes of the others nothing, and keeps its own; one line in the log tells of it', () => {
    const log = vi.fn()
    let broken = false
    const w: World = world({}, { log, core: () => ({ items: (scope) => (broken && scope === SHOP ? raise() : w.core.items(scope)), mark: (scope, id, state) => w.core.mark(scope, id, state), subscribe: (listener) => w.core.subscribe(listener) }) })
    const raise = (): never => {
      throw new Error('assistant-items.json: busy')
    }
    const [own, shop] = [w.core.ingest(question())!, w.core.ingest(runStopped())!]
    void w.window.snooze(own.id, 'hour')
    void w.window.snooze(shop.id, 'three-hours')
    const heard = vi.fn()
    const stop = w.window.watch()
    w.core.subscribe(heard)
    broken = true
    w.clock.now += 2 * HOUR
    w.window.tick()
    expect([w.core.items(MOBILE)[0]?.state, w.core.items(SHOP)[0]?.state]).toEqual(['new', 'snoozed'])
    // An event of the core reaches those who listen after the section.
    expect(heard).toHaveBeenCalled()
    expect(log.mock.calls.map(([message]) => message as string)).toEqual([expect.stringContaining(SHOP)])
    // Read again, the item sleeps on until its hour: its Snooze was not taken for one of an item that is gone.
    broken = false
    w.window.tick()
    expect(w.core.items(SHOP)[0]?.state).toBe('snoozed')
    w.clock.now += HOUR
    w.window.tick()
    expect(w.core.items(SHOP)[0]?.state).toBe('new')
    stop()
  })

  it('a Project whose items cannot be read costs the section nothing else, and what is kept of them stays (worfy-polish 519)', () => {
    const log = vi.fn()
    let broken = false
    const file = memoryWindowState()
    const w: World = world({}, { log, store: file, core: () => ({ items: (scope) => (broken && scope === SHOP ? raise() : w.core.items(scope)), mark: (scope, id, state) => w.core.mark(scope, id, state), subscribe: (listener) => w.core.subscribe(listener) }) })
    const raise = (): never => {
      throw new Error('assistant-items.json: EACCES')
    }
    const [own, shop] = [w.core.ingest(question())!, w.core.ingest(runStopped())!]
    w.window.cardClosed([{ id: shop.id }])
    w.window.keepNoticed([shop.id])
    broken = true
    expect(w.window.view().items.map((item) => item.id)).toEqual([own.id])
    expect(w.window.openItems().map((item) => item.id)).toEqual([own.id])
    w.window.cardClosed([{ id: own.id }])
    w.window.keepNoticed([own.id])
    expect(log).toHaveBeenCalledTimes(1)
    broken = false
    expect(w.window.view().items.map((item) => [item.id, item.cardSeen])).toEqual(expect.arrayContaining([[own.id, true], [shop.id, true]]))
    expect(w.window.noticed()).toEqual([shop.id, own.id])
  })

  it('an answer the file of the section does not take ends the wait in the chat all the same (worfy-polish 519)', async () => {
    const file = memoryWindowState()
    let full = false
    const log = vi.fn()
    const w = world({}, { log, store: { read: () => file.read(), write: (state) => (full ? raise() : file.write(state)) } })
    const raise = (): never => {
      throw new Error('no space')
    }
    w.assistant = { said: [], answer: () => Promise.resolve({ outcome: 'answered', text: 'Two wait.' }) }
    w.window.send('What waits?')
    full = true
    // The windows hear of it: they draw the view anew only then.
    const drawn: unknown[] = []
    w.window.subscribe(() => drawn.push(w.window.view().conversation.map(({ text, state }) => [text, state])))
    await vi.waitFor(() => expect(drawn.at(-1)).toEqual([['What waits?', 'done'], ['Two wait.', 'done']]))
    expect(log).toHaveBeenCalledTimes(1)
    // So does the text of a wake: its items count as told.
    w.window.noteWakeRun({ reason: 'morning', outcome: 'answered', text: 'Good morning.' })
    await vi.waitFor(() => expect(drawn.at(-1)).toContainEqual(['Good morning.', 'done']))
    full = false
    w.window.noteWakeRun({ reason: 'urgent', outcome: 'answered', text: 'A Run stopped.' })
    expect(file.read().conversation.map((message) => message.text)).toEqual(['What waits?', 'Two wait.', 'Good morning.', 'A Run stopped.'])
  })

  it('the Chat says that the wakes break: which item, with its words as they are, or that they all do', () => {
    const w = world()
    const item = w.core.ingest({ ...question(), text: 'Fix the `cut` [link](https://example.com)' })!
    for (const itemId of [item.id, 'gone', null]) w.window.noteWakeRun({ reason: 'urgent', outcome: 'failed', text: null, stuck: { itemId, next: 'sooner' } })
    w.window.noteWakeRun({ reason: 'urgent', outcome: 'failed', text: null, stuck: null })
    const texts = w.window.view().conversation.map((message) => message.text)
    expect(texts).toEqual([expect.stringContaining('tell you of `` Fix the `cut` [link](https://example.com) ``.'), expect.stringContaining('tell you of one item.'), expect.stringContaining('several times in a row')])
  })

  it('a disk that refuses the file of the section keeps no item asleep, and nobody else from hearing of the event', () => {
    const file = memoryWindowState()
    let full = false
    const w = world({}, { log: vi.fn(), store: { read: () => file.read(), write: (state) => (full ? raise() : file.write(state)) } })
    const raise = (): never => {
      throw new Error('no space')
    }
    const [due, gone] = [w.core.ingest(question())!, w.core.ingest(runStopped())!]
    void w.window.snooze(due.id, 'hour')
    void w.window.snooze(gone.id, 'three-hours')
    // Its Snooze is over, and has to leave the file.
    w.core.mark(SHOP, gone.id, 'dismissed')
    full = true
    w.clock.now += 2 * HOUR
    expect(() => w.window.tick()).toThrow('no space')
    expect(w.core.items(MOBILE)[0]?.state).toBe('new')
    const stop = w.window.watch()
    const heard = vi.fn()
    w.core.subscribe(heard)
    expect(() => w.core.ingest(ciRed())).not.toThrow()
    expect(heard).toHaveBeenCalled()
    full = false
    w.window.tick()
    expect(file.read().snoozes).toEqual([])
    stop()
  })

  it('Snooze until something changes wakes the item when a new event is glued into it', () => {
    const issue = w.core.ingest(jira('2026-11-24T09:02:00.000Z'))!.id
    expect(w.window.snooze(issue, 'change')).toBeNull()
    w.clock.now = T0 + 3 * HOUR
    w.window.tick()
    expect(w.window.view().snoozed.map((item) => item.id)).toEqual([issue])
    w.core.ingest({ ...jira('2026-11-24T09:12:00.000Z'), text: 'SHOP-7 moved to Done' })
    w.window.tick()
    expect(w.window.view().items.find((item) => item.id === issue)?.state).toBe('new')
  })

  it('Snooze to the next work hours, from inside them, is the start of the next work day', () => {
    expect(w.window.snooze(id, 'next-work-hours')).toBe(Date.parse('2026-11-25T09:00:00Z'))
    expect(nextWorkHoursAfter(Date.parse('2026-11-27T19:00:00Z'), { ...WORK, days: [...WORK.days] })).toBe(Date.parse('2026-11-30T09:00:00Z'))
  })

  it('what waits, as the text of Summary reads it, holds no snoozed item and none a rule hides (worfy-polish 370)', () => {
    w.core.ingest(question())
    w.core.ingest(ciRed())
    expect(w.window.openItems()).toHaveLength(3)
    w.window.snooze(id, 'hour')
    const ci = byTitle(w.window.view(), 'CI of main is red for 52 min')!
    w.window.rate({ kind: 'item', id: ci.id }, 'dislike')
    expect(w.window.view().hidden).toHaveLength(1)
    expect(w.window.openItems().map((item) => item.text)).toEqual(['Asks: Use payments SDK v4 now?'])
  })

  it('Wake now brings a snoozed item back at once', () => {
    w.window.snooze(id, 'three-hours')
    w.window.item(id, 'wake')
    expect(w.window.view().items.find((item) => item.id === id)?.state).toBe('new')
    expect(w.window.view().snoozed).toEqual([])
  })

  it('Start runs a new Session with exactly the text the user read, and only then', () => {
    w.assistant = { said: [], answer: () => null }
    const asks = byTitle(w.window.view(), 'Asks: Use payments SDK v4 now?')!
    w.book.create({ title: 'Answer checkout 04', why: 'It blocks the Wave.', item: asks.id, prepare: { projectId: MOBILE, text: 'Decide the SDK version.' } })
    expect(w.started).toEqual([])
    const result = w.window.start({ projectId: MOBILE, text: 'Decide the SDK version.\nKeep v3 for this release.', itemId: asks.id, proposalId: 'proposal-1' })
    expect(result).toEqual({ projectId: MOBILE, nodeId: 'node-new', sessionId: 'sess-new' })
    expect(w.started).toEqual([{ projectId: MOBILE, text: 'Decide the SDK version.\nKeep v3 for this release.' }])
    expect(w.book.list()).toEqual([])
    expect(w.duties.look([]).duties.find((duty) => duty.id === 'waits-for-user')?.counters.accepted).toBe(1)
  })

  // worfy-polish 573.
  it('a Session that is there is answered as made whatever cannot be written after it; its proposal starts no second one, after a restart too, until the Assistant gave it another text', () => {
    const saved: AssistantProposal[] = []
    const disk = { full: false }
    const book = new ProposalBook({
      now: () => T0,
      id: () => 'p-1',
      store: {
        read: () => structuredClone(saved),
        write: (next) => {
          if (disk.full) throw new Error('no space left')
          saved.splice(0, saved.length, ...structuredClone(next))
        },
      },
    })
    const store = memoryWindowState()
    const { window, started } = world({}, { proposals: book, store })
    book.create({ title: 'Answer checkout 04', why: 'It blocks the Wave.', item: null, prepare: { projectId: MOBILE, text: 'Decide the SDK version.' } })
    const request = { projectId: MOBILE, text: 'My own words.', itemId: null, proposalId: 'p-1' }
    disk.full = true
    expect(window.start(request)).toEqual({ projectId: MOBILE, nodeId: 'node-new', sessionId: 'sess-new' })
    disk.full = false
    expect(book.list()).toHaveLength(1)
    expect(() => window.start(request)).toThrow(START_MADE)

    const again = world({}, { proposals: book, store })
    expect(() => again.window.start(request)).toThrow(START_MADE)
    book.update('p-1', { why: 'It still blocks the Wave.' })
    expect(() => again.window.start(request)).toThrow(START_MADE)
    book.update('p-1', { prepare: { projectId: MOBILE, text: 'Keep v3.' } })
    again.window.start(request)
    expect([started.length, again.started.length, book.list()]).toEqual([1, 1, []])
  })

  it('a note of a started Session that cannot be written holds all the same, and is written with the next change', () => {
    // Of a proposal and an item that are gone: they go with the next note.
    const old = [{ kind: 'proposal', id: 'gone', version: 'x' }, { kind: 'item', id: 'gone', version: '1' }] as const
    const kept = memoryWindowState({ snoozes: [], ratings: [], conversation: [], starts: [...old] })
    const disk = { full: true }
    const store: typeof kept = {
      read: kept.read,
      write: (state) => {
        if (disk.full) throw new Error('no space left')
        kept.write(state)
      },
    }
    const w = world({}, { store })
    w.core.ingest(ciRed())
    const { id, prepare } = w.window.view().items[0]!
    const request = { projectId: SHOP, text: prepare!.text, itemId: id, proposalId: null }
    expect(w.window.start(request)).toMatchObject({ sessionId: 'sess-new' })
    expect(() => w.window.start(request)).toThrow(START_MADE)
    disk.full = false
    w.window.snooze(id, 'hour')
    expect(kept.read().starts).toEqual([{ kind: 'item', id, version: '1', node: { projectId: SHOP, nodeId: 'node-new' } }])
  })

  // The review of round 1.
  it('a Session of the Assistant’s own text for a red run is the one of that run: worfy’s text starts no second, the next run and a new text of the Assistant do', () => {
    const w = world()
    w.core.ingest(ciRed())
    const { id } = w.window.view().items[0]!
    const propose = (text: string): string => w.book.create({ title: 'Fix the date library', why: 'It broke main.', item: id, prepare: { projectId: SHOP, text } }).id
    const first = propose('Pin the date library.')
    w.window.start({ projectId: SHOP, text: 'Pin the date library.', itemId: id, proposalId: first })
    const open = { kind: 'session', projectId: SHOP, nodeId: 'node-new' }
    // The proposal went, and the card has worfy's text again: held, and it says so.
    expect(w.window.view().items[0]).toMatchObject({ proposalId: null, prepare: { by: 'worfy' }, started: { open, again: false } })
    const worfys = { projectId: SHOP, text: w.window.view().items[0]!.prepare!.text, itemId: id, proposalId: null }
    expect(() => w.window.start(worfys)).toThrow(START_MADE)
    // Another text of the Assistant may start its own; the card still names the Session that is there.
    const second = propose('Take the date library out.')
    expect(w.window.view().items[0]).toMatchObject({ prepare: { by: 'assistant' }, started: { open, again: true } })
    w.window.start({ projectId: SHOP, text: 'Take the date library out.', itemId: id, proposalId: second })
    expect(() => w.window.start(worfys)).toThrow(START_MADE)
    w.core.ingest({ ...ciRed(), revision: '2', at: T0 })
    expect(w.window.view().items[0]).not.toHaveProperty('started')
    w.window.start(worfys)
    expect(w.started).toHaveLength(3)
  })

  it('a proposal whose item the window does not show with it holds that item too', () => {
    const w = world()
    w.core.ingest(ciRed())
    const { id, prepare } = w.window.view().items[0]!
    w.book.create({ title: 'Fix', why: 'red', item: id, prepare: { projectId: SHOP, text: 'Pin it.' } })
    w.window.start({ projectId: SHOP, text: 'Pin it.', itemId: null, proposalId: 'proposal-1' })
    expect(() => w.window.start({ projectId: SHOP, text: prepare!.text, itemId: id, proposalId: null })).toThrow(START_MADE)
  })

  it('a suggestion is held while the Node of its Session is there, also after a restart; a deleted one lets it start another', () => {
    const nodes = new Set<string>()
    let made = 0
    const store = memoryWindowState()
    const deps: Partial<AssistantWindowDeps> = { store, hasNode: (projectId, nodeId) => projectId === SHOP && nodes.has(nodeId), start: () => ({ nodeId: [...nodes.add(`node-${++made}`)].at(-1)!, sessionId: 's' }) }
    const first = world({}, deps)
    const again = world({}, deps)
    for (const w of [first, again]) w.core.ingest(ciRed())
    const { id, prepare } = first.window.view().items[0]!
    const request = { projectId: SHOP, text: prepare!.text, itemId: id, proposalId: null }
    expect(first.window.start(request)).toMatchObject({ nodeId: 'node-1' })
    for (const w of [first, again]) {
      expect(w.window.view().items[0]).toMatchObject({ started: { open: { nodeId: 'node-1' }, again: false } })
      expect(() => w.window.start(request)).toThrow(START_MADE)
    }
    nodes.clear()
    expect(again.window.view().items[0]).not.toHaveProperty('started')
    expect(again.window.start(request)).toMatchObject({ nodeId: 'node-2' })
    expect(() => again.window.start(request)).toThrow(START_MADE)
  })

  it('a note without the Node of its Session, of an older file, is read and holds nothing', () => {
    const probe = world()
    probe.core.ingest(ciRed())
    const { id, prepare } = probe.window.view().items[0]!
    const w = world({}, { store: memoryWindowState({ snoozes: [], ratings: [], conversation: [], starts: [{ kind: 'item', id, version: '1' }] }) })
    w.core.ingest(ciRed())
    expect(w.window.view().items[0]).not.toHaveProperty('started')
    expect(w.window.start({ projectId: SHOP, text: prepare!.text, itemId: id, proposalId: null })).toMatchObject({ sessionId: 'sess-new' })
  })

  it('a Session on a Machine whose Projects are not read yet is not taken for gone: Start asks that Machine (worfy-polish 584)', async () => {
    const node = { projectId: '11111111-1111-4111-8111-111111111111/docs-4', nodeId: 'n-1' }
    const { id } = world().core.ingest(ciRed())!
    const w = world({}, { nodeThere: () => Promise.reject(new Error('PC does not say')), store: memoryWindowState({ snoozes: [], ratings: [], conversation: [], starts: [{ kind: 'item', id, version: '1', node }] }) })
    w.core.ingest(ciRed())
    let away = true
    Object.assign(w.core, { away: (project: string) => away && project === node.projectId })
    const request = { projectId: SHOP, text: w.window.view().items[0]!.prepare!.text, itemId: id, proposalId: null }
    await expect(w.window.start(request)).rejects.toThrow('PC does not say')
    expect(w.started).toEqual([])
    // Read, and without that Project.
    away = false
    expect(w.window.start(request)).toMatchObject({ sessionId: 'sess-new' })
  })

  it('a proposal that stands though its Session was made says so on its card', () => {
    const book = new ProposalBook({ now: () => T0, id: () => 'p-1' })
    const { window } = world({}, { proposals: { list: () => book.list(), remove: () => { throw new Error('no space left') }, update: book.update.bind(book), subscribe: book.subscribe.bind(book) } as never })
    book.create({ title: 'Answer checkout 04', why: 'It blocks the Wave.', item: null, prepare: { projectId: MOBILE, text: 'Decide.' } })
    window.start({ projectId: MOBILE, text: 'Decide.', itemId: null, proposalId: 'p-1' })
    expect(window.view().proposals).toMatchObject([{ id: 'p-1', started: { open: { projectId: MOBILE, nodeId: 'node-new' }, again: false } }])
  })

  it('a Session in the Demo project does not go to the other Machine with the card of a shared item', () => {
    const w = world({ demo: true })
    w.core.ingest(ciRed())
    const { id } = w.window.view().items[0]!
    w.window.start({ projectId: DEMO, text: 'Try it.', itemId: id, proposalId: null })
    expect(w.window.view().items[0]).toMatchObject({ started: { open: { projectId: DEMO } } })
    expect(JSON.stringify(w.window.view({ shared: true }))).not.toContain(DEMO)
  })

  it('refuses an item that is not there', () => {
    expect(() => w.window.item('nope', 'open')).toThrow(/no longer/i)
    expect(() => w.window.snooze('nope', 'hour')).toThrow(/no longer/i)
  })
})

describe('like and dislike', () => {
  let w: World
  let id: string
  beforeEach(() => {
    w = world()
    w.core.ingest(slack())
    id = w.window.view().items[0]!.id
  })

  const status = (duty: string) => w.duties.look([]).duties.find((each) => each.id === duty)!
  const counters = (duty: string) => status(duty).counters

  it('a like of an item reaches its duty once, and shows on the item', () => {
    w.window.rate({ kind: 'item', id }, 'like')
    w.window.rate({ kind: 'item', id }, 'like')
    expect(counters('source:slack').liked).toBe(1)
    expect(w.window.view().items[0]?.rating).toBe('like')
  })

  it('a dislike writes a rule of the duty: the item leaves the list and shows under hidden, with the rule', () => {
    const rule = w.window.rate({ kind: 'item', id }, 'dislike')
    expect(rule?.text).toMatch(/Slack/)
    expect(w.duties.rules().map((each) => each.id)).toEqual([rule!.id])
    expect(counters('source:slack').disliked).toBe(1)
    const view = w.window.view()
    expect(view.items).toEqual([])
    expect(view.hidden.map((each) => [each.item.id, each.rule.id])).toEqual([[id, rule!.id]])
  })

  it('a dislike rule of one Project hides nothing of another: the same Slack message of another Project still waits, not under hidden (mutation-2026-12-13-r12 ticket 10)', () => {
    w.core.ingest({
      ...slack(),
      id: 'C1/2',
      projectId: MOBILE,
      subject: { kind: 'message', id: 'slack:C1/2', label: 'teammate A' },
      text: 'Teammate A asks you to look at the release notes before 15:00',
    })
    const mobile = byTitle(w.window.view(), 'Teammate A asks you to look at the release notes before 15:00')!.id
    const rule = w.window.rate({ kind: 'item', id }, 'dislike')!
    const view = w.window.view()
    expect(view.hidden.map((each) => [each.item.id, each.rule.id])).toEqual([[id, rule.id]])
    expect(view.items.map((item) => item.id)).toEqual([mobile])
  })

  it('taking a dislike back deletes its rule, and the item waits again', () => {
    w.window.rate({ kind: 'item', id }, 'dislike')
    expect(w.window.rate({ kind: 'item', id }, null)).toBeNull()
    expect(w.duties.rules()).toEqual([])
    expect(w.window.view().items.map((item) => [item.id, item.rating])).toEqual([[id, null]])
  })

  it('five rounds of dislike and Undo leave the duty as it was: no dislike counted, no run of dislikes, no pause (review round 1)', () => {
    for (let round = 0; round < 5; round++) {
      w.window.rate({ kind: 'item', id }, 'dislike')
      w.window.rate({ kind: 'item', id }, null)
    }
    expect(counters('source:slack').disliked).toBe(0)
    expect(status('source:slack').paused).toBeNull()
    expect(w.window.view().items.map((item) => item.id)).toEqual([id])
  })

  it('Undo of the dislike that paused its duty ends that pause', () => {
    w.duties.setPauseAfter(1)
    w.window.rate({ kind: 'item', id }, 'dislike')
    expect(status('source:slack').paused?.by).toBe('disliked')
    w.window.rate({ kind: 'item', id }, null)
    expect(status('source:slack').paused).toBeNull()
  })

  it('like, none, like counts one like; a like turned into a dislike counts the dislike alone', () => {
    w.window.rate({ kind: 'item', id }, 'like')
    w.window.rate({ kind: 'item', id }, null)
    w.window.rate({ kind: 'item', id }, 'like')
    expect(counters('source:slack').liked).toBe(1)
    w.window.rate({ kind: 'item', id }, 'dislike')
    expect(counters('source:slack')).toMatchObject({ liked: 0, disliked: 1 })
  })

  it('a change the user accepted on a card of the chat reads in main’s words, with the reason when it was refused (worfy-polish ticket 557)', () => {
    const line = { at: T0 - MIN, action: 'layout.archive', by: 'user', item: 'card-1', duty: null, projectId: SHOP, itemKind: null, itemText: 'archive the old ones', mode: null, sessionId: null } as const
    w.journal.push({ ...line, outcome: 'done', change: 'Archived 2 Sessions' }, { ...line, at: T0, outcome: 'refused', change: 'Not done: archive 1 Session', detail: 'it is pinned' })
    const texts = w.window.view().journal.map(({ text }) => text)
    expect(texts).toEqual(expect.arrayContaining(['Archived 2 Sessions', 'Not done: archive 1 Session: it is pinned']))
  })

  it('Undo of one dislike keeps the rule another dislike still holds: the item and a journal row of it (review round 2)', () => {
    w.journal.push({ at: T0 - 10 * MIN, action: 'continue-session', by: 'assistant', item: id, duty: 'source:slack', projectId: SHOP, itemKind: 'message', itemText: 'x', mode: 'self', sessionId: 'sess-01', outcome: 'done' })
    const row = w.window.view().journal[0]!.id
    const rule = w.window.rate({ kind: 'item', id }, 'dislike')!
    expect(w.window.rate({ kind: 'journal', id: row }, 'dislike')?.id).toBe(rule.id)
    w.window.rate({ kind: 'journal', id: row }, null)
    expect(w.duties.rules().map((each) => each.id)).toEqual([rule.id])
    expect(w.window.view().items).toEqual([])
    w.window.rate({ kind: 'item', id }, null)
    expect(w.duties.rules()).toEqual([])
  })

  it('Undo of a dislike from an earlier run leaves the current run and its pause alone (review round 2)', () => {
    const other = (n: number, kind: string): string => {
      w.core.ingest({ ...slack(), id: `C1/${n}`, kind, subject: { kind: 'message', id: `slack:C1/${n}`, label: 'teammate B' }, text: `Message ${n}` })
      return w.window.view().items.find((item) => item.title === `Message ${n}`)!.id
    }
    const b = other(2, 'mention')
    const c = other(3, 'thread')
    w.duties.setPauseAfter(2)
    w.window.rate({ kind: 'item', id }, 'dislike')
    w.duties.resume('source:slack')
    w.window.rate({ kind: 'item', id: b }, 'dislike')
    w.window.rate({ kind: 'item', id: c }, 'dislike')
    expect(status('source:slack').paused?.by).toBe('disliked')
    w.window.rate({ kind: 'item', id }, null)
    expect(status('source:slack').paused?.by).toBe('disliked')
    expect(counters('source:slack').disliked).toBe(2)
  })

  it('Show again deletes the rule by its id', () => {
    const rule = w.window.rate({ kind: 'item', id }, 'dislike')!
    w.window.forgetRule(rule.id)
    expect(w.window.view().items.map((item) => item.id)).toEqual([id])
  })

  it('a rating of a journal line reaches the duty of the item that caused it', () => {
    w.journal.push({ at: T0, action: 'continue-session', by: 'main', item: id, duty: 'source:slack', projectId: SHOP, itemKind: 'message', itemText: 'x', mode: 'self', sessionId: 's', outcome: 'done' })
    const line = w.window.view().journal[0]!
    w.window.rate({ kind: 'journal', id: line.id }, 'like')
    expect(counters('source:slack').liked).toBe(1)
    expect(w.window.view().journal[0]?.rating).toBe('like')
  })

  it('a rating of a message, a proposal or the text of Summary is kept and shown', () => {
    let text = 'text-1'
    const w = world({}, { summaryText: () => ({ shown: { id: text, at: T0, text: 'A Session asks which SDK to use.' }, writing: false, problem: null }) })
    w.window.noteAssistantMessage('batch', 'Two things wait for you in shop-api.')
    const message = w.window.view().conversation[0]!
    w.window.rate({ kind: 'message', id: message.id }, 'dislike')
    w.window.rate({ kind: 'summary', id: 'text-1' }, 'like')
    const proposal = w.book.create({ title: 'Look at PR #87', why: 'Teammate B asked.', item: null, prepare: null })
    w.window.rate({ kind: 'proposal', id: proposal.id }, 'like')
    const view = w.window.view()
    expect(view.conversation[0]?.rating).toBe('dislike')
    expect(view.summary.text.rating).toBe('like')
    expect(view.proposals[0]?.rating).toBe('like')
    // The rating is of the text it was given to: the next text has none, and the one gone takes no more.
    text = 'text-2'
    expect(w.window.view().summary.text.rating).toBeNull()
    expect(() => w.window.rate({ kind: 'summary', id: 'text-1' }, 'dislike')).toThrow('This text is no longer shown')
  })

  it('refuses a rating of a message that is not there', () => {
    expect(() => w.window.rate({ kind: 'journal', id: 'nope' }, 'like')).toThrow(/no longer/i)
  })
})

describe('what counts as shown (review round 1)', () => {
  let w: World
  let id: string
  beforeEach(() => {
    w = world()
    w.core.ingest(slack())
    id = w.window.view().items[0]!.id
  })

  const status = (duty: string) => w.duties.look([]).duties.find((each) => each.id === duty)!

  it('the view counts nothing: a day of looks by the background loop leaves the duty with nothing shown, ignored or paused', () => {
    w.window.view()
    w.clock.now += 25 * HOUR
    w.window.tick()
    w.window.view()
    expect(status('source:slack').counters).toMatchObject({ shown: 0, ignored: 0 })
    expect(status('source:slack').paused).toBeNull()
  })

  it('an item the window reports shown counts once, and only while the Assistant is on', () => {
    w.window.shown([id])
    expect(status('source:slack').counters.shown).toBe(0)
    w.assistant = { said: [], answer: () => null }
    w.window.shown([id])
    w.window.shown([id])
    expect(status('source:slack').counters.shown).toBe(1)
  })

  it('an item shown and left alone for a day counts as ignored on a later look', () => {
    w.assistant = { said: [], answer: () => null }
    w.window.shown([id])
    w.clock.now += 25 * HOUR
    w.window.view()
    expect(status('source:slack').counters).toMatchObject({ shown: 1, ignored: 1 })
  })
})

describe('the journal', () => {
  it('names who did each action and the item that caused it, newest first', () => {
    const w = world()
    w.core.ingest(question())
    const item = w.window.view().items[0]!
    const line = (at: number, by: ActionJournalLine['by'], outcome: ActionJournalLine['outcome'], action = 'continue-session'): ActionJournalLine => ({
      at,
      action,
      by,
      item: item.id,
      duty: 'waits-for-user',
      projectId: MOBILE,
      itemKind: 'question',
      itemText: 'Asks: Use payments SDK v4 now?',
      mode: 'self',
      sessionId: 'sess-04',
      outcome,
      ...(outcome === 'refused' ? { reason: 'busy' as const } : {}),
    })
    w.journal.push(line(T0 - 2 * HOUR, 'main', 'done', 'wake-orchestrator'), line(T0 - HOUR, 'assistant', 'refused'), line(T0 - 30 * MIN, 'main', 'escalated'))
    const rows = w.window.view().journal
    expect(rows.map((row) => row.by)).toEqual(['worfy', 'assistant', 'worfy'])
    expect(rows[2]?.text).toMatch(/Woke the Orchestrator/)
    expect(rows[1]?.text).toMatch(/busy/i)
    expect(rows[0]?.text).toMatch(/Assistant/)
    expect(rows.every((row) => row.cause.itemId === item.id && row.cause.text === 'Asks: Use payments SDK v4 now?' && row.cause.open)).toBe(true)
    w.window.item(item.id, 'dismiss')
    expect(w.window.view().journal[0]?.cause.open).toBe(false)
  })
})

describe('a refused action in the journal', () => {
  it("gives main's words when the refusal has no reason of the closed list (worfy-polish 350)", () => {
    const w = world()
    const line: ActionJournalLine = { at: T0, action: 'autopilot-start', by: 'assistant', item: 'x', duty: null, projectId: SHOP, itemKind: null, itemText: null, mode: 'self', sessionId: null, outcome: 'refused', detail: 'A Run of Epic billing waits' }
    w.journal.push(line, { ...line, at: T0 + 1, action: 'continue-session', reason: 'busy' })
    expect(w.window.view().journal.map((row) => row.text)).toEqual(['Did not continue the Session: the Session is busy', 'Did not do «autopilot-start»: A Run of Epic billing waits'])
  })
})

describe('the summary and the usage', () => {
  it('counts the night over every Project without the model, and names what to take first', () => {
    const w = world()
    for (const each of [question(), runStopped(), ciRed(), slack()]) w.core.ingest(each)
    w.journal.push({ at: T0 - HOUR, action: 'continue-session', by: 'main', item: 'x', duty: null, projectId: SHOP, itemKind: null, itemText: null, mode: 'self', sessionId: 's', outcome: 'done' })
    const summary = w.window.view().summary
    expect(summary.since).toBe(T0 - SUMMARY_HOURS * HOUR)
    expect(summary).toMatchObject({ came: 4, done: 1, stopped: 1, waiting: 4 })
    expect(summary.projects.map((each) => [each.name, each.came, each.urgent])).toEqual([
      ['shop-api', 3, 1],
      ['mobile-app', 1, 0],
    ])
    expect(summary.first[0]).toBe(w.window.view().items[0]?.id)
    expect(summary.first).toHaveLength(3)
    expect(summary.text).toEqual({ shown: null, writing: false, problem: null, rating: null })
  })

  it('counts what asks nothing of the person as come, not as waiting, and never names it to take first (worfy-polish 589)', () => {
    const w = world()
    w.core.ingest(question())
    w.core.ingest(event({ source: 'workflow', id: 'pay/05', subject: { kind: 'ticket', id: 'pay/05', label: 'pay 05' }, kind: 'blocked', text: 'Declined by the owner' }))
    w.core.ingest({ ...runStopped(), stopReason: 'user-stop' })
    // The Limits reset by themselves (worfy-polish 605).
    w.core.ingest(event({ source: 'limits', id: 'five_hour', projectId: null, subject: { kind: 'limit', id: 'five_hour', label: 'five_hour' }, kind: 'limit-warning', text: 'Limits: five_hour close to its end' }))
    const { summary, items } = w.window.view()
    // Waits lists them still.
    expect(items).toHaveLength(4)
    expect(summary).toMatchObject({ came: 4, waiting: 1, first: [items.find((item) => item.kind === 'question')!.id] })
    expect(summary.projects.reduce((sum, each) => sum + each.waiting, 0)).toBe(1)
  })

  it("shows the Assistant's tokens and its share of the Limits as an estimate", () => {
    const usage = world().window.view().usage
    expect(usage).toEqual({ today: 25_800, week: 244_600, fiveHour: 1.1, sevenDay: 0.2, sevenDayMethod: null, estimate: true })
  })

  it("names how the week's share was found: by the Limits ledger once it has an estimate (worfy-limits-ledger ticket 10, Q8 (a))", () => {
    const w = world({}, { usage: () => ({ today: 1, week: 2, shares: [{ window: 'seven_day', share: 0.004, method: 'ledger' as const }] }) })
    expect(w.window.view().usage).toMatchObject({ sevenDay: 0.4, sevenDayMethod: 'ledger' })
  })
})

describe('the conversation', () => {
  it('is refused while the Assistant is off', () => {
    const w = world()
    expect(w.window.view().on).toBe(false)
    expect(() => w.window.send('hello')).toThrow(ASSISTANT_OFF)
    expect(w.window.view().conversation).toEqual([])
  })

  it('keeps the user message, waits for the answer, and shows it', async () => {
    const w = world()
    let answer: (run: AssistantRunLike) => void = () => undefined
    w.assistant = { said: [], answer: (text) => (w.assistant!.said.push(text), new Promise((done) => (answer = done))) }
    expect(w.window.view().on).toBe(true)
    w.window.send('Why did the Orchestrator stop?')
    expect(w.assistant.said).toEqual(['Why did the Orchestrator stop?'])
    expect(w.window.view().conversation.map((message) => [message.who, message.state])).toEqual([
      ['you', 'done'],
      ['assistant', 'pending'],
    ])
    answer({ outcome: 'answered', text: 'The Limits stopped its Subagents at 00:41.' })
    await new Promise((done) => setTimeout(done, 0))
    expect(w.window.view().conversation[1]).toMatchObject({ who: 'assistant', state: 'done', text: 'The Limits stopped its Subagents at 00:41.', reason: 'user' })
  })

  it('says so when the Assistant did not answer', async () => {
    const w = world()
    w.assistant = { said: [], answer: () => Promise.resolve({ outcome: 'failed', text: null }) }
    w.window.send('hello')
    await new Promise((done) => setTimeout(done, 0))
    expect(w.window.view().conversation[1]).toMatchObject({ state: 'failed' })
  })

  it('closes an answer left waiting by an earlier run of worfy: no run of this process can still answer it (audit-code-2026-12-13 ticket 03)', () => {
    // worfy quit while the Assistant was answering: window.json kept the answer as pending. A new process starts over it.
    const left = memoryWindowState({
      snoozes: [],
      ratings: [],
      conversation: [
        { id: 'old-1', at: T0 - HOUR, who: 'you', text: 'Why did the Orchestrator stop?', state: 'done', reason: 'user', rating: null },
        { id: 'old-2', at: T0 - HOUR, who: 'assistant', text: '', state: 'pending', reason: 'user', rating: null },
      ],
    })
    const w = world({}, { store: left })
    expect(w.window.view().conversation.map((message) => [message.id, message.state, message.text])).toEqual([
      ['old-1', 'done', 'Why did the Orchestrator stop?'],
      ['old-2', 'failed', 'I was turned off before I answered. What I did until then stays.'],
    ])
    // An answer of this process stays pending while its run goes on; the closed one is saved with the next change.
    w.assistant = { said: [], answer: () => new Promise(() => undefined) }
    w.window.send('hello')
    expect(w.window.view().conversation.map((message) => message.state)).toEqual(['done', 'failed', 'done', 'pending'])
    expect(left.read().conversation.map((message) => message.state)).toEqual(['done', 'failed', 'done', 'pending'])
  })
})

describe('the lines of the conversation (worfy-polish ticket 371)', () => {
  const lines = (w: World) => w.window.view().conversation.map((message) => message.line ?? `${message.who}:${message.text}`)
  const answering = (text = 'Yes.', lost?: boolean): NonNullable<World['assistant']> => ({
    said: [],
    answer: (_, onNew) => {
      if (lost !== undefined) onNew({ lost })
      return Promise.resolve({ outcome: 'answered', text })
    },
  })
  const say = async (w: World, text: string) => {
    w.window.send(text)
    await new Promise((done) => setTimeout(done, 0))
  }

  it('New chat keeps the messages above one line and begins a new conversation; a second click, or another window, adds no line', async () => {
    const w = world()
    w.assistant = answering()
    await say(w, 'First')
    w.window.newChat()
    w.window.newChat()
    expect(w.newChats).toBe(2)
    expect(lines(w)).toEqual(['you:First', 'assistant:Yes.', 'new-chat'])
    w.assistant = answering('Hello.', false)
    await say(w, 'Second')
    expect(lines(w)).toEqual(['you:First', 'assistant:Yes.', 'new-chat', 'you:Second', 'assistant:Hello.'])
    w.window.newChat()
    expect(lines(w).filter((line) => line === 'new-chat')).toHaveLength(2)
  })

  it('New chat is refused while the Assistant is off, and draws no line where the user wrote nothing', () => {
    const w = world()
    expect(() => w.window.newChat()).toThrow(ASSISTANT_OFF)
    w.assistant = answering()
    w.window.noteWakeRun({ reason: 'batch', outcome: 'answered', text: 'Two things wait.' })
    w.window.newChat()
    expect(w.newChats).toBe(1)
    expect(lines(w)).toEqual(['assistant:Two things wait.'])
  })

  it('an answer under way at New chat comes above the line, where it was asked for', async () => {
    const w = world()
    let answer: (run: AssistantRunLike) => void = () => undefined
    w.assistant = { said: [], answer: () => new Promise((done) => (answer = done)) }
    w.window.send('First')
    w.window.newChat()
    answer({ outcome: 'answered', text: 'Late.' })
    await new Promise((done) => setTimeout(done, 0))
    expect(lines(w)).toEqual(['you:First', 'assistant:Late.', 'new-chat'])
  })

  // Every reason and its words: test/unit/assistant-no-answer.test.ts.
  it('an answer that did not come shows the reason, with the time of this section, or New chat as the way out', async () => {
    const w = world()
    const run = (run: AssistantRunLike): NonNullable<World['assistant']> => ({ said: [], answer: () => Promise.resolve(run) })
    w.assistant = run({ outcome: 'no-answer', text: null, trouble: { kind: 'limits', until: T0 + HOUR } })
    await say(w, 'First')
    const time = new Date(T0 + HOUR)
    const reset = `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`
    // The moment goes with the words: a window on a Linked machine writes it by its own clock (worfy-polish ticket 610).
    expect(w.window.view().conversation.at(-1)).toMatchObject({ state: 'failed', text: expect.stringContaining(`They reset at ${reset}:`) as unknown, time: { at: T0 + HOUR, words: reset } })
    w.assistant = run({ outcome: 'answered', text: ' ' })
    await say(w, 'Second')
    expect(w.window.view().conversation.at(-1)).toMatchObject({ state: 'failed', text: expect.stringMatching(/New chat above starts another conversation\.$/u) as unknown })
    expect(w.window.view().conversation.at(-1)).not.toHaveProperty('time')
  })

  it('a conversation that could not go on: one line, above the message the new Session took', async () => {
    const w = world()
    w.assistant = answering()
    await say(w, 'First')
    w.assistant = answering('Hello.', true)
    await say(w, 'Second')
    await say(w, 'Third')
    expect(lines(w).filter((line) => line === 'not-continued')).toHaveLength(2)
    const again = world()
    again.assistant = answering('Hello.', true)
    await say(again, 'Second')
    again.assistant = answering('Hello.')
    await say(again, 'Third')
    expect(lines(again)).toEqual(['not-continued', 'you:Second', 'assistant:Hello.', 'you:Third', 'assistant:Hello.'])
  })

  it('the first conversation has no line; one after answers of a worfy that started a Session for each message has', async () => {
    const w = world()
    w.assistant = answering('Hello.', false)
    await say(w, 'First')
    expect(lines(w)).toEqual(['you:First', 'assistant:Hello.'])
    // chat.json knows no Session, while the window shows an answered message.
    await say(w, 'Second')
    expect(lines(w)).toEqual(['you:First', 'assistant:Hello.', 'not-continued', 'you:Second', 'assistant:Hello.'])
  })

  it('neither what the Assistant wrote by itself nor an answer that did not come is a conversation that ended', async () => {
    const w = world()
    w.window.noteAssistantMessage('intro', 'Hi, I’m Assistant.')
    w.assistant = { said: [], answer: () => Promise.resolve({ outcome: 'failed', text: null }) }
    await say(w, 'First')
    w.assistant = answering('Hello.', false)
    await say(w, 'Second')
    expect(w.window.view().conversation.filter((message) => message.line !== undefined)).toEqual([])
  })

  // worfy-polish ticket 556.
  it('a conversation from before the chat could do everything gets one note of worfy above the message, and no line', async () => {
    const file = windowStatePath(mkdtempSync(join(temp, 'note-')))
    const w = world({}, { store: windowStateFile(file) })
    w.assistant = answering()
    await say(w, 'First')
    w.assistant = {
      said: [],
      answer: (_text, onNew) => {
        onNew({ lost: false, doesMore: true })
        return Promise.resolve({ outcome: 'answered', text: 'Yes.' })
      },
    }
    await say(w, 'Second')
    const { conversation } = w.window.view()
    expect(conversation.map((message) => (message.note === true ? 'note' : message.text))).toEqual(['First', 'Yes.', 'note', 'Second', 'Yes.'])
    expect(conversation[2]).toMatchObject({ text: CHAT_DOES_MORE, who: 'assistant', state: 'done' })
    expect(conversation.some((message) => message.line !== undefined)).toBe(false)
    // Kept, and a worfy that does not know the note reads the rest of the file: every other key is a message's.
    const [, , note] = windowStateFile(file).read().conversation
    expect(Object.keys(note!).sort()).toEqual(['at', 'id', 'note', 'rating', 'reason', 'state', 'text', 'who'])
  })

  it('the view has what Claude Code asks in the chat while it is open, and the answer goes to it (worfy-polish 556)', () => {
    const asked: ChatQuestion[] = [
      { type: 'permission_request', requestId: 'r-1', toolUseId: 'toolu_1', suggestions: [], toolName: 'Bash', subject: 'rm -rf *', title: 'Claude wants to run rm -rf *', description: null, input: { command: 'rm -rf *' }, options: [{ id: 'o-1', kind: 'deny', label: 'Deny' }], blockedPath: null },
    ]
    const answer = vi.fn((requestId: string) => requestId === 'r-1')
    const w = world({}, { questions: { open: () => asked, answer } })
    expect(w.window.view().questions).toEqual(asked)
    expect(w.window.answerQuestion('r-1', 'o-1')).toBe(true)
    expect(answer).toHaveBeenCalledWith('r-1', 'o-1')
    asked.splice(0)
    expect(w.window.view()).not.toHaveProperty('questions')
    expect(world().window.answerQuestion('r-1', 'o-1')).toBe(false)
  })

  it('an older worfy reads the line as a message, and this one reads a file with no lines', () => {
    const file = windowStatePath(mkdtempSync(join(temp, 'lines-')))
    const w = world({}, { store: windowStateFile(file) })
    w.assistant = { said: [], answer: () => null }
    w.window.send('First')
    w.window.newChat()
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { conversation: Record<string, unknown>[] }
    const line = kept.conversation.at(-1)!
    expect(line).toMatchObject({ line: 'new-chat', text: 'New chat', who: 'assistant', state: 'done', reason: 'user' })
    // Every key but the new one is what a message had before, with the values an older schema takes.
    expect(Object.keys(line).sort()).toEqual(['at', 'id', 'line', 'rating', 'reason', 'state', 'text', 'who'])
    for (const message of kept.conversation) delete message.line
    writeFileSync(file, JSON.stringify(kept))
    expect(windowStateFile(file).read().conversation).toHaveLength(3)
  })

  it('the view says the conversation is being compacted; the introduction is told to the conversation, a wake is not told twice', () => {
    const w = world()
    w.assistant = { said: [], answer: () => null, compacting: true }
    expect(w.window.view().compacting).toBe(true)
    w.assistant.compacting = false
    expect(w.window.view().compacting).toBeUndefined()
    w.window.noteAssistantMessage('intro', 'Hi, I’m Assistant.')
    w.window.noteWakeRun({ reason: 'batch', outcome: 'answered', text: 'Two things wait.' })
    expect(w.told).toEqual([{ reason: 'intro', text: 'Hi, I’m Assistant.' }])
  })
})

describe('an answer while it goes on (worfy-polish ticket 558)', () => {
  /** An Assistant whose answers the test begins, tells the steps of and ends, by the text they answer. */
  function slow(w: World) {
    const runs = new Map<string, { follow: MessageFollower; end: (run: AssistantRunLike) => void }>()
    w.assistant = { said: [], answer: (text, _onNew, follow) => (w.assistant!.said.push(text), new Promise((end) => runs.set(text, { follow, end }))) }
    return {
      runs,
      begin: (text: string) => runs.get(text)!.follow.onStart?.(),
      end: async (text: string, run: AssistantRunLike = { outcome: 'answered', text: `Answer to ${text}` }) => {
        runs.get(text)!.end(run)
        await new Promise((done) => setTimeout(done, 0))
      },
    }
  }
  const call = (id: string, command = 'git status'): StepEvent => ({ type: 'tool_use', id, name: 'Bash', input: { command }, parentToolUseId: null, at: T0 })
  const result = (id: string, content = 'clean'): StepEvent => ({ type: 'tool_result', toolUseId: id, content, isError: false, parentToolUseId: null, at: T0 + 1000 })
  const rows = (w: World) => w.window.view().conversation.map((message) => `${message.who}:${message.text}:${message.waiting === true ? 'waiting' : message.state}`)

  it('its steps are in the view as they come, and stay above the answer, over a restart of worfy too', async () => {
    const dir = mkdtempSync(join(temp, 'steps-'))
    const parts = () => ({ store: windowStateFile(windowStatePath(dir)), steps: chatStepsFolder(chatStepsPath(dir)) })
    const w = world({}, parts())
    const chat = slow(w)
    w.window.send('Look')
    chat.begin('Look')
    expect(w.window.view()).not.toHaveProperty('work')
    const { onSteps } = chat.runs.get('Look')!.follow
    onSteps!([call('t-1')])
    const answer = w.window.view().conversation[1]!
    expect(w.window.view().work).toEqual({ messageId: answer.id, first: 0, events: [call('t-1')] })
    onSteps!([result('t-1'), call('t-2')])
    expect(w.window.view().work?.events).toHaveLength(3)
    expect(answer).toMatchObject({ state: 'pending', steps: true })
    await chat.end('Look')
    expect(w.window.view()).not.toHaveProperty('work')
    const strip = { messageId: answer.id, first: 0, events: [call('t-1'), result('t-1'), call('t-2')] }
    expect(await w.window.stepsOf([answer.id])).toEqual([strip])

    const again = world({}, parts())
    expect(again.window.view().conversation[1]).toMatchObject({ id: answer.id, state: 'done', steps: true })
    expect(await again.window.stepsOf([answer.id, 'nothing', again.window.view().conversation[0]!.id])).toEqual([strip])
    // One of them, whole: the call with its result.
    expect(await again.window.stepsOf([answer.id], 0)).toEqual([{ messageId: answer.id, first: 0, events: [call('t-1'), result('t-1')] }])
    expect(await again.window.stepsOf([answer.id], 7)).toEqual([])
  })

  it('an answer worfy broke off with keeps its steps', async () => {
    const dir = mkdtempSync(join(temp, 'steps-'))
    const parts = () => ({ store: windowStateFile(windowStatePath(dir)), steps: chatStepsFolder(chatStepsPath(dir)) })
    const w = world({}, parts())
    const chat = slow(w)
    w.window.send('Look')
    chat.runs.get('Look')!.follow.onSteps!([call('t-1')])
    const again = world({}, parts())
    const [, answer] = again.window.view().conversation
    expect(answer).toMatchObject({ state: 'failed', steps: true, text: 'I was turned off before I answered. What I did until then stays.' })
    expect((await again.window.stepsOf([answer!.id]))[0]?.events).toEqual([call('t-1')])
  })

  it('Stop ends the answer under way, and only it: the message after it goes on', async () => {
    const w = world()
    const chat = slow(w)
    w.window.send('First')
    chat.begin('First')
    const first = w.window.view().conversation[1]!.id
    w.window.send('Second')
    expect(w.window.stopAnswer(first)).toBe(true)
    expect([chat.runs.get('First')!.follow.signal!.aborted, chat.runs.get('Second')!.follow.signal!.aborted]).toEqual([true, false])
    await chat.end('First', { outcome: 'interrupted', text: null, acted: true })
    chat.begin('Second')
    expect(rows(w)).toEqual(['you:First:done', expect.stringMatching(/^assistant:You stopped me before I answered\..*:failed$/u), 'you:Second:done', 'assistant::pending'])
    // A click that came late stops nothing.
    expect(w.window.stopAnswer(first)).toBe(false)
    expect(chat.runs.get('Second')!.follow.signal!.aborted).toBe(false)
    await chat.end('Second')
    expect(rows(w).at(-1)).toBe('assistant:Answer to Second:done')
  })

  it('a message written meanwhile waits below, gets its answer under it in its turn, and can be taken back until then', async () => {
    const w = world()
    const chat = slow(w)
    w.window.send('First')
    for (const text of ['Second', 'Third']) w.window.send(text)
    expect(rows(w)).toEqual(['you:First:done', 'assistant::pending', 'you:Second:waiting', 'you:Third:waiting'])
    const [, , second, third] = w.window.view().conversation.map((message) => message.id)
    expect(w.window.unsend(third!)).toBe(true)
    expect(chat.runs.get('Third')!.follow.signal!.aborted).toBe(true)
    await chat.end('Third', { outcome: 'interrupted', text: null })
    expect(rows(w)).toEqual(['you:First:done', 'assistant::pending', 'you:Second:waiting'])
    w.window.noteWakeRun({ reason: 'batch', outcome: 'answered', text: 'Two things wait.' })
    await chat.end('First')
    chat.begin('Second')
    expect(rows(w)).toEqual(['you:First:done', 'assistant:Answer to First:done', 'you:Second:done', 'assistant::pending', 'assistant:Two things wait.:done'])
    // Its turn came: it is no longer taken back.
    expect(w.window.unsend(second!)).toBe(false)
    expect(chat.runs.get('Second')!.follow.signal!.aborted).toBe(false)
  })

  it('a message that waited while the Assistant went off says so, now and after a restart', async () => {
    const store = memoryWindowState()
    const w = world({}, { store })
    const chat = slow(w)
    w.window.send('First')
    w.window.send('Second')
    const again = world({}, { store: memoryWindowState(structuredClone(store.read())) })
    expect(rows(again).slice(2)).toEqual(['you:Second:done', 'assistant:I was turned off before I answered.:failed'])
    await chat.end('First', { outcome: 'stopped', text: null })
    await chat.end('Second', { outcome: 'stopped', text: null })
    expect(rows(w).slice(2)).toEqual(['you:Second:done', 'assistant:I was turned off before I answered.:failed'])
  })

  it('the steps of answers that left the chat are removed', () => {
    const files = new Map<string, StepEvent[]>([['gone', [call('t-1')]]])
    const w = world({}, { steps: memoryChatSteps(files) })
    const chat = slow(w)
    w.window.send('Look')
    expect([...files.keys()]).toEqual([])
    chat.runs.get('Look')!.follow.onSteps!([call('t-1')])
    w.window.send('More')
    expect([...files.keys()]).toEqual([w.window.view().conversation[1]!.id])
  })
})

describe('the tasks and the questions of an answer (worfy-live-blocks ticket 08)', () => {
  const block = (...ids: string[]): string => `Take the red one first.\n\n\`\`\`worfy-ui\nroot = Blocks([t])\nt = Tasks(${JSON.stringify(ids)})\n\`\`\``
  const answers = (w: World, text: string, steps: StepEvent[] = []): Promise<void> => {
    w.assistant = { said: [], answer: (_text, _onNew, follow) => (steps.length === 0 ? undefined : follow.onSteps?.(steps), Promise.resolve({ outcome: 'answered', text })) }
    w.window.send('What waits today?')
    return vi.waitFor(() => expect(w.window.view().conversation.at(-1)).toMatchObject({ text, state: 'done' }))
  }
  const refOf = (w: World, title: string): string => publicItemId(w.core.items(null).concat(w.core.items(SHOP), w.core.items(MOBILE)).find((item) => item.text === title)!.id)

  it('an item carries the id the Assistant names it by, waiting or snoozed', () => {
    const w = world()
    w.core.ingest(question())
    w.core.ingest(ciRed())
    w.window.snooze(byTitle(w.window.view(), ciRed().text)!.id, 'hour')
    const { items, snoozed } = w.window.view()
    expect(items.map((item) => item.ref)).toEqual([refOf(w, question().text)])
    expect(snoozed.map((item) => item.ref)).toEqual([refOf(w, ciRed().text)])
  })

  it('a listed task that no longer waits is told of with its title; one that waits, or that nothing knows, is not', async () => {
    const w = world()
    w.core.ingest(question())
    w.core.ingest(ciRed())
    w.core.ingest(runStopped())
    expect(w.window.view()).not.toHaveProperty('past')
    await answers(w, block(refOf(w, question().text), refOf(w, ciRed().text), 'item-0000000000000000'))
    expect(w.window.view()).not.toHaveProperty('past')
    w.window.snooze(byTitle(w.window.view(), ciRed().text)!.id, 'hour')
    expect(w.window.view()).not.toHaveProperty('past')
    const gone = refOf(w, question().text)
    await w.window.item(byTitle(w.window.view(), question().text)!.id, 'dismiss')
    // Not listed in the chat: nobody has to be told of it.
    await w.window.item(byTitle(w.window.view(), runStopped().text)!.id, 'dismiss')
    expect(w.window.view().past).toEqual([{ ref: gone, title: question().text }])
  })

  it('names nothing for a list the Assistant wrote by itself', async () => {
    const w = world()
    w.core.ingest(question())
    w.window.noteWakeRun({ reason: 'morning', outcome: 'answered', text: block(refOf(w, question().text)) })
    await w.window.item(byTitle(w.window.view(), question().text)!.id, 'dismiss')
    expect(w.window.view()).not.toHaveProperty('past')
  })

  const round = '❓ **Q1** - **Store**: Which store: (a) SQLite, (b) files?\n\n➡️ (a) SQLite.\n\n---\n\n❓ **Q2** - **Deadline**: By when?\n\n➡️ Friday.'
  /** The text of a message as items_list hands it over. */
  const readOf = (content: string): StepEvent[] => [
    { type: 'tool_use', id: 't-1', name: 'mcp__worfy-app__items_list', input: {}, parentToolUseId: null, at: T0 },
    { type: 'tool_result', toolUseId: 't-1', content: JSON.stringify([{ id: 'item-1', text: { from: 'slack', text: content } }]), isError: false, parentToolUseId: null, at: T0 },
  ]

  const quoted = round.replace('**Store**', '**The "main" store**').replace('**Deadline**', '**The "last" day**')
  const broken = (by: string): string => round.replace(/\*\*(Q\d)\*\* - \*\*(\w+)\*\*: /g, `**$1 - $2**${by}`)
  it.each<[string, string, StepEvent[]]>([
    ['the report of a background agent', round, [{ type: 'notice', kind: 'synthetic', text: `It found:\n${round}`, at: T0 }]],
    ['the summary of an agent', round, [{ type: 'subagent', phase: 'finished', taskId: 'a-1', toolUseId: 't-1', description: null, subagentType: null, status: 'completed', summary: `It found:\n${round}`, at: T0 }]],
    ['a text in JSON, with quotation marks in each title', quoted, readOf(quoted)],
    ['a text in JSON, with a line break after each title', broken(' '), readOf(broken('\n'))],
  ])('a round that came in %s is somebody else’s', async (_, said, steps) => {
    const w = world()
    await answers(w, said, steps)
    expect(w.window.view().conversation.at(-1)).toMatchObject({ copied: true })
  })

  it('its own round, which the summary of a compaction repeats, is its own', async () => {
    const w = world()
    await answers(w, round, [{ type: 'notice', kind: 'synthetic', text: `This session is being continued from a previous conversation.\n${round}`, at: T0 }])
    expect(w.window.view().conversation.at(-1)).not.toHaveProperty('copied')
  })

  it('until the round is compared the answer does not show, and the chat works: a quit asks first', async () => {
    let compared = (): void => undefined
    const reading = new Promise<void>((done) => (compared = done))
    const steps = memoryChatSteps()
    const before = work.now
    const w = world({}, { steps: { ...steps, read: (id) => reading.then(() => steps.read(id)) } })
    await answers(w, 'Read.', readOf(round))
    await vi.waitFor(() => expect(work.now).toBe(before), { timeout: ms(10_000) })
    w.assistant = { said: [], answer: () => Promise.resolve({ outcome: 'answered', text: round }) }
    w.window.send('Show it')
    await new Promise((done) => setImmediate(done))
    expect(w.window.view().conversation.at(-1)).toMatchObject({ state: 'pending', text: '' })
    expect(work.now).toBe(before + 1)
    compared()
    await vi.waitFor(() => expect(work.now).toBe(before), { timeout: ms(10_000) })
    expect(w.window.view().conversation.at(-1)).toMatchObject({ state: 'done', copied: true })
  })

  it('a round the Assistant read is marked as somebody else’s, now and when it shows it later; its own is not', async () => {
    const own = world()
    await answers(own, round, readOf('Which store do we take?'))
    expect(own.window.view().conversation.at(-1)).not.toHaveProperty('copied')

    const w = world()
    await answers(w, round, readOf(round))
    expect(w.window.view().conversation.at(-1)).toMatchObject({ copied: true })
    await answers(w, `Again:\n\n${round}`)
    expect(w.window.view().conversation.at(-1)).toMatchObject({ copied: true })
    // What was read above a line is of another conversation.
    w.window.newChat()
    await answers(w, `Anew:\n\n${round}`)
    expect(w.window.view().conversation.at(-1)).not.toHaveProperty('copied')
  })
})

describe("the texts of the Assistant's wakes (worfy-assistant ticket 14)", () => {
  it('the text of a morning or a batch wake joins the conversation, and none is the text of Summary (worfy-polish 370)', () => {
    const w = world()
    w.window.noteWakeRun({ reason: 'morning', outcome: 'answered', text: 'Good morning. One Run stopped overnight.' })
    w.window.noteWakeRun({ reason: 'batch', outcome: 'answered', text: 'Two things wait in shop-api.' })
    const view = w.window.view()
    expect(view.conversation.map((message) => [message.reason, message.text])).toEqual([
      ['morning', 'Good morning. One Run stopped overnight.'],
      ['batch', 'Two things wait in shop-api.'],
    ])
    expect(view.summary.text.shown).toBeNull()
  })

  it('a run that did not answer posts no message, nor one with no text', () => {
    const w = world()
    w.window.noteWakeRun({ reason: 'urgent', outcome: 'failed', text: null })
    w.window.noteWakeRun({ reason: 'batch', outcome: 'timed-out', text: 'half a thought' })
    w.window.noteWakeRun({ reason: 'batch', outcome: 'answered', text: '  ' })
    expect(w.window.view().conversation).toEqual([])
  })

  it("the run of the user's message is not posted again: the conversation shows its answer already", () => {
    const w = world()
    w.window.noteWakeRun({ reason: 'user', outcome: 'answered', text: 'Two Sessions wait for you.' })
    expect(w.window.view().conversation).toEqual([])
  })
})

describe('the introduction in the section (worfy-assistant ticket 16)', () => {
  it('the messages of the introduction join the conversation; the last one hands over the card of the first setup', () => {
    const w = world()
    const setup = w.book.create({ title: 'Set up Assistant', why: 'The first setup.', item: null, prepare: null, change: { workHours: { ...WORK, days: [...WORK.days] } } })
    w.window.noteAssistantMessage('intro', 'Hi, I’m Assistant.')
    w.window.noteAssistantMessage('intro', 'A setup to start with:', setup.id)
    const view = w.window.view()
    expect(view.conversation.map((message) => [message.who, message.reason, message.text, message.proposalId ?? null])).toEqual([
      ['assistant', 'intro', 'Hi, I’m Assistant.', null],
      ['assistant', 'intro', 'A setup to start with:', setup.id],
    ])
    expect(view.proposals.map((proposal) => proposal.id)).toContain(setup.id)
  })

  it('the view says the offer as the introduction answers it; none without one', () => {
    expect(world().window.view().offer).toEqual({ owed: false, notice: false })
    expect(world({}, { offer: () => ({ owed: true, notice: true }) }).window.view().offer).toEqual({ owed: true, notice: true })
  })
})

describe('changes', () => {
  it('tells its listeners once after each change of its own, of the core and of the proposals', async () => {
    const w = world()
    let told = 0
    const stop = w.window.watch()
    w.window.subscribe(() => (told += 1))
    w.core.ingest(slack())
    await settled(w)
    expect(told).toBe(1)
    const proposal = w.book.create({ title: 'x', why: 'y', item: null, prepare: null })
    w.window.rate({ kind: 'proposal', id: proposal.id }, 'like')
    await settled(w)
    expect(told).toBe(2)
    stop()
  })
})

describe('the system notifications of the Assistant', () => {
  const view = (over: Partial<AssistantView['items'][number]>[], on = true, workHours = true): AssistantView => {
    const w = world()
    const base = w.window.view()
    return {
      ...base,
      on,
      workHours,
      items: over.map((each, index) => ({
        id: `i${index}`,
        title: `Item ${index}`,
        why: null,
        source: 'autopilot',
        sourceLabel: 'Autopilot',
        subject: { kind: 'run', id: `r${index}`, label: 'Run' },
        kind: 'run-stopped',
        projectId: SHOP,
        projectName: 'shop-api',
        duty: { id: 'work-stalled', title: 'Work stands' },
        urgent: true,
        state: 'new',
        startedAt: T0,
        lastAt: T0,
        outside: null,
        proposalId: null,
        prepare: null,
        open: null,
        rating: null,
        ...each,
      })),
    }
  }

  const notices = (focused: boolean) => {
    const shown: { title: string; body: string }[] = []
    const opened: string[] = []
    const notes = new AssistantNotices({ focused: () => focused, show: (note, onClick) => (shown.push(note), onClick()), reveal: () => opened.push('assistant') })
    return { shown, opened, notes }
  }

  it('tells of an urgent item once, titled worfy Assistant, while worfy is not in front; a click opens the section', () => {
    const { shown, opened, notes } = notices(false)
    notes.look(view([{}, { urgent: false, id: 'calm' }]))
    notes.look(view([{}]))
    expect(shown).toEqual([{ title: ASSISTANT_NOTE_TITLE, body: 'shop-api: Item 0' }])
    expect(opened).toEqual(['assistant'])
  })

  it('turned off in Settings → Assistant, none shows, urgent or not; an item that came while off is not told of once on again (ticket 25)', () => {
    let allowed = false
    const shown: unknown[] = []
    const notes = new AssistantNotices({ focused: () => false, show: (note) => void shown.push(note), reveal: () => undefined, allowed: () => allowed })
    notes.look(view([{}]))
    expect(shown).toEqual([])
    allowed = true
    notes.look(view([{}]))
    expect(shown).toEqual([])
    notes.look(view([{ id: 'later' }]))
    expect(shown).toEqual([{ title: ASSISTANT_NOTE_TITLE, body: 'shop-api: Item 0' }])
  })

  describe('after a restart of worfy (worfy-polish 446)', () => {
    /** One run of worfy over `store`: its section and the notifications it showed. */
    const run = (store: WindowStateStore, over: { focused?: boolean | Promise<boolean>; allowed?: boolean } = {}, core?: AttentionCore) => {
      const w = world({}, { store, ...(core === undefined ? {} : { core: () => core }) })
      w.assistant = { said: [], answer: () => null }
      const shown: string[] = []
      const notes = new AssistantNotices({
        focused: () => over.focused ?? false,
        show: (note) => void shown.push(note.body),
        reveal: () => undefined,
        allowed: () => over.allowed ?? true,
        told: { read: () => w.window.noticed(), write: (ids) => w.window.keepNoticed(ids) },
      })
      return { w, shown, look: () => notes.look(w.window.view()) }
    }

    it.each([
      ['told of', {}, 1],
      ['seen while worfy was in front', { focused: true }, 0],
      ['that came while they were turned off', { allowed: false }, 0],
    ])('an urgent item %s is not told of again; one that comes later is', (_, over, first) => {
      const store = memoryWindowState()
      const before = run(store, over)
      before.w.core.ingest(runStopped())
      before.look()
      expect(before.shown).toHaveLength(first)
      const after = run(store, {}, before.w.core)
      after.look()
      expect(after.shown).toEqual([])
      before.w.core.ingest({ ...runStopped(), id: 'run-8:stopped', subject: { kind: 'run', id: 'run-8', label: 'Autopilot · invoice-export' } })
      after.look()
      after.look()
      expect(after.shown).toEqual(['shop-api: The Run of invoice-export stopped on a red gate'])
    })

    it('worfy ended while Windows was asked which window is in front: the item is told of after the start (worfy-polish 599)', () => {
      const store = memoryWindowState()
      const before = run(store, { focused: new Promise<boolean>(() => undefined) })
      before.w.core.ingest(runStopped())
      before.look()
      const after = run(store, {}, before.w.core)
      after.look()
      expect([before.shown, after.shown]).toEqual([[], ['shop-api: The Run of invoice-export stopped on a red gate']])
    })

    it('what it keeps leaves with the items: no more ids than items the core has', () => {
      const store = memoryWindowState()
      const before = run(store)
      before.w.core.ingest(runStopped())
      before.look()
      expect(store.read().notices?.told).toEqual(before.w.core.items(SHOP).map((item) => item.id))
      const after = run(store)
      after.w.core.ingest({ ...runStopped(), id: 'run-8:stopped', subject: { kind: 'run', id: 'run-8', label: 'Autopilot · invoice-export' } })
      after.look()
      expect(store.read().notices?.told).toEqual(after.w.core.items(SHOP).map((item) => item.id))
    })

    it('keeps only what it told of: an item that is not urgent is none', () => {
      const store = memoryWindowState()
      const { w, look } = run(store)
      w.core.ingest(ciRed())
      w.core.ingest(runStopped())
      look()
      expect(w.core.items(SHOP)).toHaveLength(2)
      expect(store.read().notices?.told).toEqual(w.core.items(SHOP).flatMap((item) => (item.source === 'autopilot' ? [item.id] : [])))
    })

    it('a file that cannot be written costs the memory of a restart, not the notification, which still comes once', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const kept = memoryWindowState()
      const { w, shown, look } = run({ read: () => kept.read(), write: () => { throw new Error('ENOSPC') } })
      w.core.ingest(runStopped())
      look()
      look()
      expect(shown).toHaveLength(1)
      expect(warn).toHaveBeenCalledTimes(1)
      warn.mockRestore()
    })
  })

  it('stays silent while worfy is in front, outside work hours, and while the Assistant is off', () => {
    for (const [focused, on, hours] of [
      [true, true, true],
      [false, true, false],
      [false, false, true],
    ] as const) {
      const { shown, notes } = notices(focused)
      notes.look(view([{}], on, hours))
      expect(shown).toEqual([])
    }
  })

  it('tells of an urgent item that came at night once the work hours begin', () => {
    const { shown, notes } = notices(false)
    notes.look(view([{}], true, false))
    notes.look(view([{}], true, true))
    expect(shown).toHaveLength(1)
  })
})

describe('the proposals of no item', () => {
  it('lists a proposal the user asked for, with Prepare, and Dismiss removes it', () => {
    const w = world()
    const made: AssistantProposal = w.book.create({ title: 'Prepare a check of #87', why: 'You asked in the conversation.', item: null, prepare: { projectId: MOBILE, text: '/worfy:code-review mobile-app#87' } })
    expect(w.window.view().proposals).toEqual([{ id: made.id, title: 'Prepare a check of #87', why: 'You asked in the conversation.', prepare: { projectId: MOBILE, projectName: 'mobile-app', text: '/worfy:code-review mobile-app#87', by: 'assistant' }, change: null, createdAt: T0, rating: null }])
    w.window.dismissProposal(made.id)
    expect(w.window.view().proposals).toEqual([])
  })
})

describe('the reveal of a clicked notification (review round 1)', () => {
  const client = (): RevealClient & { got: number; gone: boolean } => {
    const each = { got: 0, gone: false, isDestroyed: () => each.gone }
    return each
  }

  it('goes to the windows that follow the section, and nothing waits for a later window', () => {
    const reveal = new AssistantReveal()
    const a = client()
    reveal.follow(a)
    reveal.request((target) => (target as typeof a).got++)
    expect(a.got).toBe(1)
    expect(reveal.take()).toBe(false)
  })

  it('waits for the first window that opens the section when none follows it, and only for that one', () => {
    const reveal = new AssistantReveal()
    const gone = client()
    reveal.follow(gone)
    gone.gone = true
    reveal.request(() => {
      throw new Error('no window follows the section')
    })
    expect(reveal.take()).toBe(true)
    expect(reveal.take()).toBe(false)
  })

  it('a window that stopped following gets nothing', () => {
    const reveal = new AssistantReveal()
    const a = client()
    const stop = reveal.follow(a)
    stop()
    reveal.request((target) => (target as typeof a).got++)
    expect(a.got).toBe(0)
    expect(reveal.take()).toBe(true)
  })
})

// worfy-assistant ticket 18 (spec, two machines; boundary 5): the Assistant of each Machine keeps the items of its own
// Projects; what waits on the Linked machine is shown beside them, read-only.
describe('two machines (worfy-assistant ticket 18)', () => {
  let w: World
  beforeEach(() => {
    w = world()
    for (const each of [question(), runStopped(), slack()]) w.core.ingest(each)
  })

  const pcItem = {
    id: 'pc-core-id-1',
    title: 'Asks: Deploy the docs now?',
    source: 'session',
    sourceLabel: 'Session',
    subject: { kind: 'session', label: 'docs 02' },
    kind: 'question',
    projectId: 'docs-site-9',
    projectName: 'docs-site',
    duty: 'Waits for you',
    urgent: false,
    startedAt: T0 - HOUR,
    lastAt: T0 - HOUR,
    outside: null,
  }

  it('answers a Linked machine with this Machine\'s Projects and what waits in them, without anything to act with', () => {
    const answer = w.window.waiting()
    expect(answer.projects).toEqual([
      { id: SHOP, name: 'shop-api' },
      { id: MOBILE, name: 'mobile-app' },
    ])
    const titles = w.window.view().items.map((item) => item.title)
    expect(answer.items.map((item) => item.title)).toEqual(titles)
    const asks = answer.items.find((item) => item.title === 'Asks: Use payments SDK v4 now?')!
    expect(asks).toEqual({
      id: expect.any(String),
      title: 'Asks: Use payments SDK v4 now?',
      source: 'session',
      sourceLabel: 'Session',
      subject: { kind: 'session', label: 'checkout 04' },
      kind: 'question',
      projectId: MOBILE,
      projectName: 'mobile-app',
      duty: 'Waits for you',
      urgent: false,
      startedAt: T0 - 2 * HOUR,
      lastAt: T0 - 2 * HOUR,
      outside: null,
    })
    // No prepared text, no proposal, no target to open and no rating: the Linked machine only reads.
    for (const each of answer.items) for (const key of ['prepare', 'proposalId', 'open', 'rating', 'why']) expect(each, key).not.toHaveProperty(key)
    expect(answer.items.find((item) => item.source === 'slack')!.outside).toMatchObject({ author: 'teammate A' })
  })

  describe('the texts of the items (worfy-polish ticket 290)', () => {
    /** The channel as main registers it, over the section and the core's own source of a Session's events. */
    const reads = async () => {
      const stand = maskedSessions(join(temp, `masked${++n}`))
      stand.add('sess-04', '/mobile-app')
      const calls = await callsOf(assistantHandlers(() => w.window, undefined, undefined, undefined, () => stand.sessions))
      const tell = sessionAttention(w.core, () => MOBILE, () => T0 - 2 * HOUR)
      tell('sess-04', { type: 'init', cwd: '/mobile-app' } as AgentEvent)
      const asks = (question: string, requestId: string): void => tell('sess-04', { type: 'question_request', requestId, toolUseId: null, questions: [{ question, header: '', multiSelect: false, options: [] }] } as unknown as AgentEvent)
      const titleOf = async (read: Calls['here']): Promise<string> => ((await read('assistant.waiting', undefined)) as LinkedWaits).items.find((item) => item.subject.kind === 'session' && item.projectId === MOBILE)!.title
      return { stand, calls, tell, asks, there: () => titleOf(calls.there), here: () => titleOf(calls.here) }
    }

    it('a question and an error of a Session go masked by its table, a table after «Asks: » too; the section shows them as they are', async () => {
      const { calls, asks, tell, there, here } = await reads()
      asks(`Send ${TOKEN} to ${BY_HAND}?`, 'q1')
      expect(await there()).toBe('Asks: Send ‹API_KEY_1› to ‹SECRET_1›?')
      expect(await here()).toBe('Asks: Send [redacted] to Nightjar?')
      expect(w.window.view().items.map((item) => item.title)).toContain(`Asks: Send ${TOKEN} to ${BY_HAND}?`)
      asks(TABLE, 'q2')
      expect(await there()).toBe('Asks: password,id\n‹PASSWORD_1›,1')
      tell('sess-04', { type: 'state', state: 'error', error: `${BY_HAND} refused` } as AgentEvent)
      expect(await there()).toBe('‹SECRET_1› refused')
      expect(leaks(await calls.there('assistant.waiting', undefined))).toEqual([])
    })

    it('a line cut for the section is masked whole and cut again: no piece of a value goes', async () => {
      const { asks, there } = await reads()
      const before = 'x'.repeat(ITEM_LINE_MAX - 15)
      asks(`${before} ${BY_HAND} and more words after it`, 'q1')
      expect(w.window.view().items.map((item) => item.title)).toContain(`Asks: ${before} ${BY_HAND}`.slice(0, ITEM_LINE_MAX - 1) + '…')
      expect(await there()).toBe(`Asks: ${before} …`)
      // The next event of the Session has a short line: nothing of the longer one is left.
      asks('Go on?', 'q2')
      expect(await there()).toBe('Asks: Go on?')
      expect(w.core.items(MOBILE).some((item) => item.whole !== undefined)).toBe(false)
    })

    it('a line cut as its item is made is masked whole too', async () => {
      const { stand, calls } = await reads()
      stand.byCwd.set('/shop-api', { level: 'secrets', ownWords: ['kestrel'] })
      const text = `${'x'.repeat(ITEM_LINE_MAX - 5)} Kestrel`
      w.core.ingest(event({ source: 'workflow', id: 'pay/05', subject: { kind: 'ticket', id: 'pay/05', label: 'pay 05' }, kind: 'blocked', text: `${text.slice(0, ITEM_LINE_MAX - 1)}…`, whole: text }))
      const { items } = (await calls.there('assistant.waiting', undefined)) as LinkedWaits
      expect(items.find((item) => item.subject.label === 'pay 05')!.title).toBe(`${'x'.repeat(ITEM_LINE_MAX - 5)} …`)
    })

    it('an item of no Session is masked by its Project’s settings: its title, its subject and who wrote it', async () => {
      const { stand, calls } = await reads()
      stand.byCwd.set('/shop-api', { level: 'secrets', ownWords: ['kestrel'] })
      w.core.ingest(event({ source: 'workflow', id: 'pay/04', subject: { kind: 'ticket', id: 'pay/04', label: 'pay 04 Kestrel' }, kind: 'blocked', text: `Needs Kestrel and ${TOKEN}` }))
      w.core.ingest({ ...slack('kestrel'), id: 'C1/2', message: { ...slack().message!, author: 'Kestrel', url: 'https://chat.example.com/kestrel' } })
      const { items } = (await calls.there('assistant.waiting', undefined)) as LinkedWaits
      const ticket = items.find((item) => item.subject.kind === 'ticket')!
      expect([ticket.title, ticket.subject.label]).toEqual(['Needs ‹WORD_1› and ‹API_KEY_1›', 'pay 04 ‹WORD_1›'])
      expect(items.map((item) => item.outside?.author)).toContain('‹WORD_1›')
      expect(JSON.stringify(items)).not.toMatch(/kestrel/iu)
      // A rule of the Project is the person's own words (worfy-polish ticket 523).
      const shown = w.window.view().items.find((item) => item.subject.kind === 'ticket')!
      const mask = (text: string): string => text.replace(/kestrel/giu, '‹WORD_1›')
      expect(linkedItemOf({ ...shown, duty: { ...shown.duty, id: 'rule', title: 'Tell me of Kestrel' } } as typeof shown, mask).duty).toBe('Tell me of ‹WORD_1›')
      // The name of a Jira site is the person's company (worfy-polish ticket 564).
      expect(linkedItemOf({ ...shown, sourceLabel: 'Jira · kestrel.atlassian.net' } as typeof shown, mask).sourceLabel).toBe('Jira · ‹WORD_1›.atlassian.net')
    })
  })

  it('never hands the Linked machine what it read from another one', () => {
    w.linked = [{ id: 'pc', name: 'PC', online: true, projects: [{ id: 'docs-site-9', name: 'docs-site' }], items: [pcItem], problem: null }]
    expect(w.window.waiting().items.map((item) => item.id)).not.toContain('pc-core-id-1')
  })

  it('shows what waits on the Linked machine beside its own items, read-only, and counts only its own', () => {
    w.linked = [
      { id: 'pc', name: 'PC', online: true, projects: [{ id: 'docs-site-9', name: 'docs-site' }], items: [pcItem], problem: null },
      { id: 'mini', name: 'Mac mini', online: false, projects: [], items: [], problem: 'Mac mini is offline' },
    ]
    const view = w.window.view()
    expect(view.linked).toEqual(w.linked)
    // The own list, the summary and the count are this Machine's alone.
    expect(view.items.map((item) => item.title)).not.toContain(pcItem.title)
    expect(view.summary.waiting).toBe(view.items.length)
    expect(view.projects).toBe(2)
  })

  it('refuses Dismiss, Snooze, like and Start on an item of the Linked machine: only its own Assistant keeps it', () => {
    w.linked = [{ id: 'pc', name: 'PC', online: true, projects: [{ id: 'docs-site-9', name: 'docs-site' }], items: [pcItem], problem: null }]
    expect(() => w.window.item(pcItem.id, 'dismiss')).toThrow(ITEM_GONE)
    expect(() => w.window.snooze(pcItem.id, 'hour')).toThrow(ITEM_GONE)
    expect(() => w.window.start({ projectId: 'docs-site-9', text: 'Deploy the docs', itemId: null, proposalId: null })).toThrow()
    expect(w.started).toEqual([])
  })

  it('never hands the Linked machine a Project local to this Machine, its items, or an item of no Project (review round 1)', () => {
    const d = world({ demo: true })
    for (const each of [question(), slack()]) d.core.ingest(each)
    d.core.ingest(event({ source: 'session', id: 'demo-1:question', projectId: DEMO, subject: { kind: 'session', id: 'demo-1', label: 'demo 01' }, kind: 'question', text: 'Asks: Try the Demo?' }))
    d.core.ingest(event({ source: 'limits', id: 'limits:five_hour', projectId: null, subject: { kind: 'limit', id: 'five_hour', label: '5-hour window' }, kind: 'high', text: 'The 5-hour window is 85% used' }))
    // This Machine's own section shows both.
    const own = d.window.view().items.map((item) => item.projectId)
    expect(own).toContain(DEMO)
    expect(own).toContain(null)
    const answer = d.window.waiting()
    expect(answer.projects.map((project) => project.id)).toEqual([SHOP, MOBILE])
    expect(answer.items.map((item) => item.projectId).sort()).toEqual([MOBILE, SHOP])
  })

  it('an urgent item of the Linked machine is not urgent here: no notification, nothing urgent in the summary (rebase on ticket 23)', () => {
    const quiet = world()
    quiet.linked = [{ id: 'pc', name: 'PC', online: true, projects: [{ id: 'docs-site-9', name: 'docs-site' }], items: [{ ...pcItem, urgent: true, kind: 'run-stopped' }], problem: null }]
    const view = quiet.window.view()
    expect(view.items).toEqual([])
    expect(view.summary.projects.reduce((sum, each) => sum + each.urgent, 0)).toBe(0)
    const shown: unknown[] = []
    const notes = new AssistantNotices({ focused: () => false, show: (note) => void shown.push(note), reveal: () => undefined })
    notes.look(view)
    expect(shown).toEqual([])
  })

  it('without Linked machines the list of them is empty', () => {
    expect(w.window.view().linked).toEqual([])
  })
})

describe('a card «before → after» with Apply (worfy-assistant ticket 15; story 26)', () => {
  /** The settings as a test keeps them: the work hours, the checks and the daily limit; Apply writes them here. */
  function settingsWorld() {
    let settings: { assistantSchedule?: { checks?: { slack?: { intervalMinutes?: number } } }; assistant?: { dailyWakeLimit?: number } } = {}
    const applied: unknown[] = []
    const w = world({}, {
      settings: {
        now: () => ({ settings, duties: w.duties.look([], { countShown: false }).duties }),
        apply: (change) => {
          applied.push(change)
          if (change.checks?.slack?.intervalMinutes !== undefined) settings = { ...settings, assistantSchedule: { checks: { slack: { intervalMinutes: change.checks.slack.intervalMinutes } } } }
          if (change.dailyWakeLimit !== undefined) settings = { ...settings, assistant: { dailyWakeLimit: change.dailyWakeLimit } }
        },
      },
    })
    return { w, applied, settings: () => settings }
  }

  it('a proposal with a change shows its rows, the setting as it is and as it would be; nothing changes without Apply', () => {
    const { w, applied, settings } = settingsWorld()
    w.book.create({ title: 'Check Slack less often', why: 'You asked for it in the conversation', item: null, prepare: null, change: { checks: { slack: { intervalMinutes: 20 } }, dailyWakeLimit: 10 } })
    const [card] = w.window.view().proposals
    expect(card?.change).toEqual({
      rows: [
        { label: 'Slack interval', before: 'Every 10 min', after: 'Every 20 min' },
        { label: 'Daily limit of automatic wakes', before: '20', after: '10' },
      ],
      applied: null,
    })
    w.clock.now += HOUR
    w.window.tick()
    w.window.view()
    expect(applied).toEqual([])
    expect(settings()).toEqual({})
  })

  it('Apply changes the settings once, and the card then says when, with the rows as they were', () => {
    const { w, applied, settings } = settingsWorld()
    const proposal = w.book.create({ title: 'Check Slack less often', why: 'You asked', item: null, prepare: null, change: { checks: { slack: { intervalMinutes: 20 } } } })
    w.clock.now += MIN
    w.window.apply(proposal.id)
    expect(applied).toEqual([{ checks: { slack: { intervalMinutes: 20 } } }])
    expect(settings()).toEqual({ assistantSchedule: { checks: { slack: { intervalMinutes: 20 } } } })
    expect(w.window.view().proposals[0]?.change).toEqual({ rows: [{ label: 'Slack interval', before: 'Every 10 min', after: 'Every 20 min' }], applied: T0 + MIN, undoable: true })
    expect(() => w.window.apply(proposal.id)).toThrow('This change is applied already')
    expect(applied).toHaveLength(1)
  })

  it('Apply is refused for a proposal that is gone or changes nothing, and when this window cannot change the settings', () => {
    const { w } = settingsWorld()
    const plain = w.book.create({ title: 'Look at PR 12', why: 'Its CI is red', item: null, prepare: null })
    expect(() => w.window.apply('proposal-404')).toThrow('This proposal is no longer there')
    expect(() => w.window.apply(plain.id)).toThrow('This proposal changes no setting')
    const bare = world()
    const change = bare.book.create({ title: 'Check Slack less often', why: 'You asked', item: null, prepare: null, change: { dailyWakeLimit: 5 } })
    expect(() => bare.window.apply(change.id)).toThrow('Settings cannot be changed here')
  })

  it('Undo puts each setting back as it was before Apply, writes a line of the journal, and the card shows Apply again (ticket 25)', () => {
    const { w, applied, settings } = settingsWorld()
    const proposal = w.book.create({ title: 'Check Slack less often', why: 'You asked', item: null, prepare: null, change: { checks: { slack: { intervalMinutes: 20 } }, dailyWakeLimit: 10 } })
    w.window.apply(proposal.id)
    w.clock.now += MIN
    w.window.undo(proposal.id)
    // The same path as Apply, with the values in force before it: the default 10 min and the default limit of 20.
    expect(applied).toEqual([{ checks: { slack: { intervalMinutes: 20 } }, dailyWakeLimit: 10 }, { checks: { slack: { intervalMinutes: 10 } }, dailyWakeLimit: 20 }])
    expect(settings()).toEqual({ assistantSchedule: { checks: { slack: { intervalMinutes: 10 } } }, assistant: { dailyWakeLimit: 20 } })
    expect(w.window.view().proposals[0]?.change?.applied).toBeNull()
    expect(w.journal).toEqual([
      expect.objectContaining({ at: T0 + MIN, action: SETTINGS_UNDO_ACTION, by: 'user', outcome: 'done', itemText: 'Before → after card: Check Slack less often', detail: 'Slack interval: Every 20 min → Every 10 min; Daily limit of automatic wakes: 10 → 20' }),
    ])
    expect(w.window.view().journal[0]).toMatchObject({ by: 'you', text: 'Undid the settings change', cause: { text: 'Before → after card: Check Slack less often', open: false } })
    expect(() => w.window.undo(proposal.id)).toThrow('This change is not applied')
    w.window.apply(proposal.id)
    expect(settings()).toEqual({ assistantSchedule: { checks: { slack: { intervalMinutes: 20 } } }, assistant: { dailyWakeLimit: 10 } })
  })

  it('Undo is refused whole, naming it, when a setting of the card changed since Apply: a later choice is never overwritten (ticket 25)', () => {
    const { w, applied, settings } = settingsWorld()
    const first = w.book.create({ title: 'Check Slack less often', why: 'You asked', item: null, prepare: null, change: { checks: { slack: { intervalMinutes: 20 } }, dailyWakeLimit: 10 } })
    const second = w.book.create({ title: 'Check Slack even less often', why: 'You asked again', item: null, prepare: null, change: { checks: { slack: { intervalMinutes: 30 } } } })
    w.window.apply(first.id)
    w.window.apply(second.id)
    expect(() => w.window.undo(first.id)).toThrow('Changed since Apply, so Undo would overwrite it: Slack interval. Change it in Settings → Assistant')
    expect(applied).toHaveLength(2)
    expect(settings()).toEqual({ assistantSchedule: { checks: { slack: { intervalMinutes: 30 } } }, assistant: { dailyWakeLimit: 10 } })
    expect(w.journal).toEqual([])
    expect(w.window.view().proposals.find((each) => each.id === first.id)?.change?.applied).toBe(T0)
    // The later card's Undo goes back to what the first one gave; then the first one's Undo may go.
    w.window.undo(second.id)
    w.window.undo(first.id)
    expect(settings()).toEqual({ assistantSchedule: { checks: { slack: { intervalMinutes: 10 } } }, assistant: { dailyWakeLimit: 20 } })
  })

  it('Undo of a duty: on, the modes and a threshold back to none, through Duties.configure as Apply (ticket 25)', () => {
    const w: World = world({}, {
      settings: {
        now: () => ({ settings: {}, duties: w.duties.look([], { countShown: false }).duties }),
        apply: (change) => applySettingsChange(change, { duties: w.duties, setSettings: () => undefined }),
      },
    })
    const duty = (id: string) => w.duties.look([], { countShown: false }).duties.find((each) => each.id === id)!
    const proposal = w.book.create({
      title: 'Quieter',
      why: 'You asked',
      item: null,
      prepare: null,
      change: { duties: { 'waits-for-user': { enabled: false, modes: { open: 'ask' } }, 'source:slack': { thresholdMinutes: 45 } } },
    })
    w.window.apply(proposal.id)
    expect(duty('waits-for-user')).toMatchObject({ enabled: false, modes: { open: 'ask', 'pr-follow': 'ask' } })
    expect(duty('source:slack').thresholdMinutes).toBe(45)
    w.window.undo(proposal.id)
    expect(duty('waits-for-user')).toMatchObject({ enabled: true, modes: { open: 'hand-over', 'pr-follow': 'ask' } })
    expect(duty('source:slack').thresholdMinutes).toBeNull()
  })

  it('Undo of a rule of a Project local to this Machine: neither its card nor its line goes to the other Machine of a pair (worfy-polish 573)', () => {
    const w: World = world({ demo: true }, { settings: { now: () => ({ settings: {}, duties: [DEMO, SHOP].map((projectId) => ({ id: `rule:${projectId}/release`, title: 'Release', projectId, modes: {}, thresholdMinutes: null, enabled: true })) }), apply: () => undefined } })
    // Nothing changed since the Apply: the settings here say the same always.
    for (const projectId of [DEMO, SHOP]) {
      const { id } = w.book.create({ title: `Release of ${projectId}`, why: 'You asked', item: null, prepare: null, change: { duties: { [`rule:${projectId}/release`]: { enabled: true } } } })
      w.window.apply(id)
      w.window.undo(id)
    }
    expect(w.journal.map((line) => line.projectId)).toEqual([DEMO, null])
    const shared = w.window.sources({ shared: true })
    expect([shared.proposals.map((each) => each.title), shared.lines.map((line) => line.itemText)]).toEqual([[`Release of ${SHOP}`], [`Before → after card: Release of ${SHOP}`]])
    expect([w.window.sources().proposals.length, w.window.sources().lines.length]).toEqual([2, 2])
  })

  it('a card applied before Undo existed keeps no Undo: it is refused, and the card says to change it in Settings', () => {
    const { w } = settingsWorld()
    const proposal = w.book.create({ title: 'Check Slack less often', why: 'You asked', item: null, prepare: null, change: { dailyWakeLimit: 10 } })
    w.book.update(proposal.id, { applied: { at: T0, rows: [{ label: 'Daily limit of automatic wakes', before: '20', after: '10' }] } })
    expect(w.window.view().proposals[0]?.change).toMatchObject({ applied: T0, undoable: false })
    expect(() => w.window.undo(proposal.id)).toThrow('applied before Undo existed')
  })

  it('a change the settings refuse leaves the card as it was, to Apply again or dismiss', () => {
    const w = world({}, { settings: { now: () => ({ settings: {}, duties: [] }), apply: () => { throw new Error('The change cannot apply: there is no duty x') } } })
    const proposal = w.book.create({ title: 'Turn a duty off', why: 'You asked', item: null, prepare: null, change: { duties: { x: { enabled: false } } } })
    expect(() => w.window.apply(proposal.id)).toThrow('there is no duty x')
    expect(w.window.view().proposals[0]?.change?.applied).toBeNull()
  })
})
