// What each view shows before main answers, after a refusal and on an empty answer (worfy-polish ticket 622). Main is a
// bridge whose answer to the read of the view the test gives by hand. Not read: outlines, and no word of an empty place.
// Read and empty: the words. Refused: the reason without the name of a channel, still no word of an empty place, and
// Retry, which reads again. The same without the list of the Projects, when an answer itself says that its source was not
// read, and when a later read is refused: the rows stay under the reason.
// VIEWS is the one table of it. Every field is required, so a new view says what it does in each state or why the state
// cannot be; and every file that draws the kit's outlines or its refusal stands in the table or in ELSEWHERE, with the
// tests of its own.
// The last test keeps spinning animations in theme/kit/, whose Spinner stops with reduced motion and in a hidden window.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { summarize } from '../../src/shared/work-track/summary'
import type { Period } from '../../src/shared/work-track/facts'
import { ms } from '../time-scale'

const PROJECT = { id: 'shop-0000000a', name: 'shop', path: '/projects/shop', branch: 'main' }
const PROJECTS = { projects: [PROJECT], activeId: PROJECT.id, revision: 1 }
const REASON = 'the disk is full'

interface Asked {
  channel: string
  input: unknown
  give: (result: IpcResult<unknown>) => void
}

/** The questions main has not answered yet. */
let asked: Asked[]
/** The channels main answers at once. */
let known: Record<string, unknown>
/** What takes away each listener put on the window or the document during the test. */
const listeners: (() => void)[] = []

// The first load of a view transforms most of the renderer: not in the time of the first test.
beforeAll(async () => {
  await import('../../src/renderer/flight-recorder/RunHistoryView')
}, ms(120_000))

beforeEach(() => {
  // The stores of the views live in modules: fresh ones for each test.
  vi.resetModules()
  // What the modules put on the window and the document goes with the test: a listener left there keeps all of its
  // modules, 8 MB a test, and the repeats of CI then run out of memory.
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target) as Window['addEventListener']
    vi.spyOn(target as Window, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      listeners.push(() => target.removeEventListener(type, listener, options))
      add(type, listener, options)
    })
  }
  localStorage.clear()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  asked = []
  known = { 'projects.list': PROJECTS }
  const bridge = {
    invoke: (channel: string, input: unknown) =>
      channel in known ? Promise.resolve({ ok: true, value: known[channel] }) : new Promise((resolve) => asked.push({ channel, input, give: resolve })),
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  vi.restoreAllMocks()
  for (const remove of listeners.splice(0)) remove()
})

const questions = (channel: string): Asked[] => asked.filter((each) => each.channel === channel)

/** Main's answer to every question of `channel` that waits. */
async function answer(channel: string, result: (input: unknown) => IpcResult<unknown>): Promise<void> {
  await waitFor(() => expect(questions(channel).length).toBeGreaterThan(0), { timeout: ms(10_000) })
  const waiting = questions(channel)
  asked = asked.filter((each) => each.channel !== channel)
  await act(async () => {
    for (const each of waiting) each.give(result(each.input))
  })
}

/** Why a view has no such state. */
interface No {
  no: string
}
const has = <T extends object>(state: T | No): state is T => !('no' in state)

interface View {
  name: string
  /** Its file under src/renderer/. */
  file: string
  /** The read the view waits for. */
  channel: string
  draw: () => Promise<ReactElement>
  /** The outlines, by their test id. */
  outlines: string
  /** An answer with nothing in it. */
  empty: (input: unknown) => unknown
  /** What says that there is nothing. */
  words: () => HTMLElement | null
  /** What is said before the reason; null: the place says it in its own way, with no Retry of the kit. */
  refused: string | null
  /** A view that reads the list of the Projects itself: what it says when that list is read and has none. */
  projects: { none: () => HTMLElement | null } | No
  /** An answer that says itself why its source was not read, what stands there then, and what Retry asks main; null: no Retry. */
  inside: { value: () => unknown; says: string; retry: unknown } | No
  /** Rows read before, and the later read that main refuses. */
  later: { value: () => unknown; row: () => HTMLElement | null; again: () => Promise<void> } | No
}

const HOUR = 3_600_000
const GIVEN: No = { no: 'it is drawn for a Project the window has' }
const NOTHING_INSIDE: No = { no: 'its answer has no error of its own' }
const PUSHED: No = { no: 'main sends the changes: it is read once, and again by Retry only' }

const inbox = (over: object = {}) => ({ projectId: PROJECT.id, enabled: true, viewer: 'dev-ana', groups: [], readAt: new Date().toISOString(), nextSearchAt: new Date(Date.now() + HOUR).toISOString(), error: null, notice: null, ...over })
/** GitHub refused the first read. */
const unreadInbox = () => inbox({ viewer: null, readAt: null, error: REASON })

const SESSION = { sessionId: 'session-1', title: 'Fix the cart', size: 1, modifiedAt: Date.now(), live: false }
const readSessions = async (): Promise<void> => {
  const { refreshClaudeHome } = await import('../../src/renderer/claude-home/useClaudeHome')
  act(() => refreshClaudeHome(PROJECT.path))
}

const VIEWS: View[] = [
  {
    name: 'Run history',
    file: 'flight-recorder/RunHistoryView.tsx',
    projects: GIVEN,
    inside: NOTHING_INSIDE,
    later: { no: 'the timeline stays under a line that says it: flight-recorder-view.test.tsx' },
    channel: 'runs.list',
    draw: async () => {
      const { RunHistoryView } = await import('../../src/renderer/flight-recorder/RunHistoryView')
      const { openRunHistory } = await import('../../src/renderer/flight-recorder/open')
      act(() => void openRunHistory(PROJECT.id))
      return <RunHistoryView />
    },
    outlines: 'run-history-reading',
    empty: () => ({ runs: [] }),
    words: () => screen.queryByText('This Project has no Autopilot Runs yet.'),
    refused: 'The Run could not be read',
  },
  {
    name: 'Work track',
    file: 'work-track/WorkTrackView.tsx',
    projects: GIVEN,
    inside: NOTHING_INSIDE,
    later: { no: 'the lanes stay under the reason: work-track-view.test.tsx' },
    channel: 'workTrack.watch',
    draw: async () => {
      const { WorkTrackView } = await import('../../src/renderer/work-track/WorkTrackView')
      return <WorkTrackView projectId={PROJECT.id} active switcher={null} />
    },
    outlines: 'work-track-reading',
    empty: (input) => {
      const facts = { period: (input as { period: Period }).period, now: new Date().toISOString(), facts: [], sessions: [], gaps: [] }
      return { view: { projectId: PROJECT.id, ...facts, summary: summarize(facts), loading: [] }, live: false }
    },
    words: () => screen.queryByText('No work in this period'),
    refused: 'The Work track could not be read',
  },
  {
    name: 'Pipeline',
    file: 'pipeline/PipelineBoard.tsx',
    projects: GIVEN,
    inside: { no: 'the columns stand under a line that says it: pipeline-board.test.tsx' },
    later: PUSHED,
    channel: 'pipeline.get',
    draw: async () => {
      const { PipelineBoard } = await import('../../src/renderer/pipeline/PipelineBoard')
      return <PipelineBoard project={PROJECT} />
    },
    outlines: 'pipeline-reading',
    empty: () => ({ root: PROJECT.path, pipeline: DEFAULT_PIPELINE.map((stage) => ({ id: stage.kind, label: stage.kind, kind: stage.kind })), tickets: [], error: null }),
    // A board without Tickets has its columns.
    words: () => screen.queryAllByTestId('pipeline-column')[0] ?? null,
    refused: 'The Pipeline could not be read',
  },
  {
    name: 'Pull requests',
    file: 'pr-inbox/PrInboxView.tsx',
    projects: GIVEN,
    inside: { value: unreadInbox, says: `The last read failed: ${REASON}`, retry: { projectId: PROJECT.id, opened: true, again: true } },
    later: { no: 'the rows stay under the status line that says it: pr-inbox-view.test.tsx' },
    channel: 'prInbox.get',
    draw: async () => {
      const { PullRequestsView } = await import('../../src/renderer/pr-inbox/PrInboxView')
      return <PullRequestsView />
    },
    outlines: 'pr-inbox-loading',
    empty: () => inbox(),
    words: () => screen.queryByTestId('pr-inbox-empty'),
    refused: 'Pull requests could not be read',
  },
  {
    name: 'Jira',
    file: 'jira/JiraView.tsx',
    projects: GIVEN,
    inside: { no: 'its states have words of their own: jira-view.test.tsx' },
    later: { no: 'its epics stay under the words of the refusal: jira-view.test.tsx' },
    channel: 'jira.list',
    draw: async () => {
      const { JiraView } = await import('../../src/renderer/jira/JiraView')
      return <JiraView shown />
    },
    outlines: 'jira-reading',
    empty: () => ({ state: { kind: 'ready' }, inWork: [], newer: 0, epic: null }),
    words: () => screen.queryByText(/^No epic yet/u),
    refused: null,
  },
  {
    name: 'History',
    file: 'session/HistoryPopover.tsx',
    projects: GIVEN,
    inside: NOTHING_INSIDE,
    later: { value: () => ({ live: [], history: [SESSION] }), row: () => screen.queryByTestId('history-session'), again: readSessions },
    channel: 'claudeHome.sessions',
    draw: async () => {
      const { HistoryPopover } = await import('../../src/renderer/session/HistoryPopover')
      return <HistoryPopover project={PROJECT} onClose={() => undefined} />
    },
    outlines: 'history-reading',
    empty: () => ({ live: [], history: [] }),
    words: () => screen.queryByText('No Sessions in this Project yet'),
    refused: 'The history could not be read',
  },
  {
    name: 'Claude memory',
    file: 'claude-memory/ClaudeMemoryPanel.tsx',
    projects: GIVEN,
    inside: NOTHING_INSIDE,
    later: { no: 'Reload reads the whole panel anew' },
    channel: 'claudeMemory.read',
    draw: async () => {
      const { ClaudeMemoryPanel } = await import('../../src/renderer/claude-memory/ClaudeMemoryPanel')
      return <ClaudeMemoryPanel projectId={PROJECT.id} onSessionOpened={() => undefined} />
    },
    outlines: 'claude-memory-reading',
    empty: () => ({ repos: [{ name: 'app', root: '/projects/shop/app', dir: '/home/user/.claude/projects/app/memory', source: 'default', readOnly: null, exists: true, index: { lines: 0, chars: 0, text: '' }, entries: [] }] }),
    words: () => screen.queryByText('No entries.'),
    refused: 'Claude memory was not read',
  },
  {
    name: 'Schedules',
    file: 'schedules/SchedulesView.tsx',
    projects: { none: () => screen.queryByText('No Schedules yet') },
    inside: NOTHING_INSIDE,
    later: { no: 'the cards stay under the reason: schedules-view.test.tsx' },
    channel: 'schedules.list',
    draw: async () => {
      const { SchedulesView } = await import('../../src/renderer/schedules/SchedulesView')
      return <SchedulesView />
    },
    outlines: 'schedules-reading',
    empty: () => ({ schedules: [], timeZone: 'Europe/Berlin' }),
    words: () => screen.queryByText('No Schedules yet'),
    refused: 'The Schedules were not read',
  },
  {
    name: 'the section Projects',
    file: 'shell/sidebar/ProjectsSection.tsx',
    projects: { no: 'it is that list' },
    inside: NOTHING_INSIDE,
    later: PUSHED,
    channel: 'projects.list',
    draw: async () => {
      delete known['projects.list']
      const { default: Section } = await import('../../src/renderer/shell/sidebar/ProjectsSection')
      return <Section />
    },
    outlines: 'section-reading',
    empty: () => ({ projects: [], activeId: null, revision: 1 }),
    words: () => screen.queryByText('No projects yet'),
    refused: 'The Projects could not be read',
  },
  {
    name: 'the section Epics',
    file: 'shell/sidebar/EpicsSection.tsx',
    projects: { none: () => screen.queryByText('Open a Project to see its Epics.') },
    // Main watches the folder and sends the first read that works: there is nothing to press.
    inside: { value: () => ({ root: PROJECT.path, epics: [], tickets: [], error: { code: 'failed', message: REASON }, branchErrors: [] }), says: REASON, retry: null },
    later: PUSHED,
    channel: 'workflow.open',
    draw: async () => {
      const { default: Section } = await import('../../src/renderer/shell/sidebar/EpicsSection')
      return <Section />
    },
    outlines: 'section-reading',
    empty: () => ({ root: PROJECT.path, epics: [], tickets: [], error: null, branchErrors: [] }),
    words: () => screen.queryByText('No epics in .scratch/'),
    refused: 'The epics could not be read',
  },
  {
    name: 'the section Pipeline',
    file: 'shell/sidebar/PipelineSection.tsx',
    projects: { none: () => screen.queryByText('Nothing in work') },
    // Main computes the Stages again by itself, and a press would get the same answer.
    inside: { value: () => ({ root: PROJECT.path, pipeline: [], tickets: [], error: REASON }), says: `Some Stages may be short of facts: ${REASON}`, retry: null },
    later: PUSHED,
    channel: 'pipeline.get',
    draw: async () => {
      const { default: Section } = await import('../../src/renderer/shell/sidebar/PipelineSection')
      return <Section />
    },
    outlines: 'section-reading',
    empty: () => ({ root: PROJECT.path, pipeline: [], tickets: [], error: null }),
    words: () => screen.queryByText('Nothing in work'),
    refused: 'The Pipeline could not be read',
  },
  {
    name: 'the section Pull requests',
    file: 'shell/sidebar/PullRequestsSection.tsx',
    projects: { none: () => screen.queryByTestId('pr-inbox-section-empty') },
    inside: { value: unreadInbox, says: `Pull requests could not be read: ${REASON}`, retry: { projectId: PROJECT.id, opened: true, again: true } },
    later: { no: 'the counts are of the last read; the view says that a later one failed' },
    channel: 'prInbox.get',
    draw: async () => {
      const { default: Section } = await import('../../src/renderer/shell/sidebar/PullRequestsSection')
      return <Section />
    },
    outlines: 'section-reading',
    empty: () => inbox(),
    words: () => screen.queryByTestId('pr-inbox-section-empty'),
    refused: 'Pull requests could not be read',
  },
  {
    name: 'the section ADRs',
    file: 'shell/sidebar/AdrSection.tsx',
    projects: { none: () => screen.queryByText('Open a Project to see its ADRs.') },
    inside: { value: () => ({ projectId: PROJECT.id, handoff: null, adrs: [], readError: REASON }), says: `The ADRs could not be read: ${REASON}`, retry: { projectId: PROJECT.id } },
    later: PUSHED,
    channel: 'docs.open',
    draw: async () => {
      const { default: Section } = await import('../../src/renderer/shell/sidebar/AdrSection')
      return <Section />
    },
    outlines: 'section-reading',
    empty: () => ({ projectId: PROJECT.id, handoff: null, adrs: [] }),
    words: () => screen.queryByText('No ADRs in docs/adr/'),
    refused: 'The ADRs could not be read',
  },
  {
    name: 'the section Sessions',
    file: 'shell/sidebar/SessionsSection.tsx',
    projects: { none: () => screen.queryByText('Open a Project to see its Sessions.') },
    inside: NOTHING_INSIDE,
    later: { value: () => ({ live: [{ pid: 7, sessionId: 'session-2', cwd: PROJECT.path, status: 'busy' }], history: [] }), row: () => screen.queryByTestId('sidebar-session'), again: readSessions },
    channel: 'claudeHome.sessions',
    draw: async () => {
      const { default: Section } = await import('../../src/renderer/shell/sidebar/SessionsSection')
      return <Section />
    },
    outlines: 'section-reading',
    empty: () => ({ live: [], history: [] }),
    words: () => screen.queryByText('0 live'),
    refused: 'The Sessions could not be read',
  },
  {
    name: 'the section Acceptance',
    file: 'shell/sidebar/AcceptanceSection.tsx',
    projects: { no: 'its own Epic changes what Acceptance says' },
    inside: NOTHING_INSIDE,
    later: { no: 'its own Epic changes what Acceptance says' },
    channel: 'acceptance.get',
    draw: async () => {
      const { default: Section } = await import('../../src/renderer/shell/sidebar/AcceptanceSection')
      return <Section />
    },
    outlines: 'section-reading',
    empty: () => ({ groups: [] }),
    words: () => screen.queryByTestId('acceptance-section-empty'),
    refused: null,
  },
]

const outlines = (view: View): HTMLElement | null => screen.queryByTestId(view.outlines)

/** The view on the screen, its first read under way. */
async function open(view: View): Promise<void> {
  render(await view.draw())
  await waitFor(() => expect(questions(view.channel).length).toBeGreaterThan(0), { timeout: ms(10_000) })
  await waitFor(() => expect(outlines(view)).not.toBeNull(), { timeout: ms(10_000) })
}

describe.each(VIEWS)('$name', (view) => {
  it('not read yet: its outlines and no word of an empty place; read and empty: the words', async () => {
    await open(view)
    expect(view.words()).toBeNull()
    await answer(view.channel, (input) => ({ ok: true, value: view.empty(input) }))
    await waitFor(() => expect(view.words()).not.toBeNull(), { timeout: ms(10_000) })
    expect(outlines(view)).toBeNull()
  })

  it('refused: the reason without the name of the channel, no word of an empty place, and Retry reads again: the outlines, then the answer', async () => {
    await open(view)
    // A Linked machine that is away, then a handler that threw.
    for (const [error, reason] of [
      [`${view.channel}: Mini is unreachable`, 'Mini is unreachable'],
      [`${view.channel} failed: ${REASON}`, REASON],
    ] as const) {
      await answer(view.channel, () => ({ ok: false, error }))
      await waitFor(() => expect(outlines(view)).toBeNull(), { timeout: ms(10_000) })
      expect(document.body.textContent).toContain(reason)
      expect(document.body.textContent).not.toContain(view.channel)
      expect(view.words()).toBeNull()
      // No Retry of the kit: one wording is all it can be given.
      if (view.refused === null) return
      const alert = screen.getByRole('alert')
      expect(alert.textContent).toContain(`${view.refused}: ${reason}`)
      fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
      await waitFor(() => expect(questions(view.channel).length).toBeGreaterThan(0), { timeout: ms(10_000) })
      await waitFor(() => expect(outlines(view)).not.toBeNull(), { timeout: ms(10_000) })
      expect(screen.queryByRole('alert')).toBeNull()
    }
    await answer(view.channel, (input) => ({ ok: true, value: view.empty(input) }))
    await waitFor(() => expect(view.words()).not.toBeNull(), { timeout: ms(10_000) })
  })
})

describe.each(VIEWS.filter((view) => has(view.projects)))('$name without the list of the Projects', (view) => {
  const none = () => (view.projects as { none: () => HTMLElement | null }).none()

  it('outlines while it is read; refused: the reason and Retry; read and empty: the words', async () => {
    delete known['projects.list']
    known[view.channel] = view.empty(undefined)
    render(await view.draw())
    await waitFor(() => expect(outlines(view)).not.toBeNull(), { timeout: ms(10_000) })
    expect(none()).toBeNull()
    await answer('projects.list', () => ({ ok: false, error: `projects.list failed: ${REASON}` }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(`The Projects could not be read: ${REASON}`)
    expect([outlines(view), none()]).toEqual([null, null])
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(outlines(view)).not.toBeNull(), { timeout: ms(10_000) })
    expect(screen.queryByRole('alert')).toBeNull()
    await answer('projects.list', () => ({ ok: true, value: { projects: [], activeId: null, revision: 1 } }))
    await waitFor(() => expect(none()).not.toBeNull(), { timeout: ms(10_000) })
    expect(outlines(view)).toBeNull()
  })
})

describe.each(VIEWS.filter((view) => has(view.inside)))('$name whose answer says that its source was not read', (view) => {
  const inside = view.inside as Exclude<View['inside'], No>

  it('gives the reason and no word of an empty place; Retry reads the source again', async () => {
    await open(view)
    await answer(view.channel, () => ({ ok: true, value: inside.value() }))
    await waitFor(() => expect(document.body.textContent).toContain(inside.says), { timeout: ms(10_000) })
    expect([outlines(view), view.words()]).toEqual([null, null])
    if (inside.retry === null) {
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
      return
    }
    // What else the view asked meanwhile is not the press.
    asked = asked.filter((each) => each.channel !== view.channel)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(questions(view.channel).map(({ input }) => input)).toEqual([inside.retry]), { timeout: ms(10_000) })
    await waitFor(() => expect(outlines(view)).not.toBeNull(), { timeout: ms(10_000) })
    expect(document.body.textContent).not.toContain(REASON)
    // Refused once more: the reason again, not outlines for ever.
    await answer(view.channel, () => ({ ok: true, value: inside.value() }))
    await waitFor(() => expect(document.body.textContent).toContain(inside.says), { timeout: ms(10_000) })
    expect(outlines(view)).toBeNull()
  })
})

describe.each(VIEWS.filter((view) => has(view.later)))('$name when a later read is refused', (view) => {
  const later = view.later as Exclude<View['later'], No>

  it('keeps the rows, with the reason and Retry above them', async () => {
    await open(view)
    await answer(view.channel, () => ({ ok: true, value: later.value() }))
    await waitFor(() => expect(later.row()).not.toBeNull(), { timeout: ms(10_000) })
    await later.again()
    await answer(view.channel, () => ({ ok: false, error: `${view.channel} failed: ${REASON}` }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(`${view.refused}: ${REASON}`)
    expect(alert.compareDocumentPosition(later.row()!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    // The rows need no outlines.
    expect([screen.queryByRole('alert'), outlines(view)]).toEqual([null, null])
    expect(later.row()).not.toBeNull()
    await answer(view.channel, () => ({ ok: true, value: later.value() }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('the table', () => {
  const RENDERER = join(import.meta.dirname, '../../src/renderer')
  /** The files that draw the kit's outlines or refusal and are not in VIEWS: a part of one there, or with tests of their own. */
  const ELSEWHERE: Record<string, string> = {
    'acceptance/CheckPlace.tsx': 'acceptance-sitting.test.tsx',
    'agent-turn/SequenceView.tsx': 'sequence-view.test.tsx',
    'browser/BrowserProfiles.tsx': 'browser-profiles-window.test.tsx',
    'changes/DiffLoading.tsx': 'changes-view.test.tsx',
    'epic-overview/EpicOverview.tsx': 'epic-overview-view.test.tsx',
    'epic-overview/MaterialsTab.tsx': 'epic-overview-materials.test.tsx',
    'jira/OpenEpics.tsx': 'jira-open-epics-view.test.tsx',
    'pr-inbox/PanesLoading.tsx': 'pr-inbox-view.test.tsx',
    'project-panel/ResultPicture.tsx': 'project-panel-results.test.tsx',
    'project-panel/Results.tsx': 'project-panel-results.test.tsx',
    'results/Library.tsx': 'library-view.test.tsx',
    'schedules/ScheduleHistory.tsx': 'schedules-view.test.tsx',
    'session/ChatRead.tsx': 'chat-loading.test.tsx',
    'session/ExternalSessionPanel.tsx': 'chat-loading.test.tsx',
    'session/SessionView.tsx': 'chat-loading.test.tsx',
    'session/Transcript.tsx': 'chat-loading.test.tsx',
    'shell/sidebar/AssistantSection.tsx': 'chat-loading.test.tsx',
    'shell/sidebar/SectionLoading.tsx': 'views-loading.test.tsx',
  }

  it('has every file that draws the outlines or the refusal of the kit', () => {
    const draws = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.startsWith(join('theme', 'kit') + sep))
      .filter((file) => /<(?:Skeleton\w*|LoadFailed|SectionLoading|SectionFailed)\b/u.test(readFileSync(join(RENDERER, file), 'utf8')))
      .map((file) => file.split(sep).join('/'))
    expect(draws.sort()).toEqual([...VIEWS.map((view) => view.file), ...Object.keys(ELSEWHERE)].sort())
    const tests = readdirSync(import.meta.dirname)
    expect(Object.values(ELSEWHERE).filter((test) => !tests.includes(test))).toEqual([])
  })
})

// Main sends the live Sessions by themselves: that list says nothing of the history.
describe('History when the live Sessions come first', () => {
  const NONE = 'No Sessions in this Project yet'
  const LIVE = { version: 1, result: { ok: true, value: { live: [] } } }
  const open = async (): Promise<() => unknown> => {
    const { HistoryPopover } = await import('../../src/renderer/session/HistoryPopover')
    const { claudeHomeNow } = await import('../../src/renderer/claude-home/useClaudeHome')
    render(<HistoryPopover project={PROJECT} onClose={() => undefined} />)
    return () => claudeHomeNow(PROJECT.path).live
  }

  it('keeps the outlines until the history is read', async () => {
    const live = await open()
    await answer('claudeHome.watchLive', () => ({ ok: true, value: LIVE }))
    await waitFor(() => expect(live()).toEqual([]), { timeout: ms(10_000) })
    expect(screen.queryByTestId('history-reading')).not.toBeNull()
    expect(screen.queryByText(NONE)).toBeNull()
    await answer('claudeHome.sessions', () => ({ ok: true, value: { live: [], history: [] } }))
    expect(screen.queryByTestId('history-reading')).toBeNull()
    expect(screen.queryByText(NONE)).not.toBeNull()
  })

  it('keeps the reason of a refused history, and the outlines after Retry', async () => {
    const live = await open()
    await answer('claudeHome.sessions', () => ({ ok: false, error: REASON }))
    await answer('claudeHome.watchLive', () => ({ ok: true, value: LIVE }))
    await waitFor(() => expect(live()).toEqual([]), { timeout: ms(10_000) })
    expect(screen.queryByText(NONE)).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain(REASON)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByTestId('history-reading')).not.toBeNull()
    await answer('claudeHome.sessions', () => ({ ok: false, error: REASON }))
    expect(screen.getByRole('alert').textContent).toContain(REASON)
  })
})

describe('the Command palette', () => {
  it('says that nothing matches only when the Project is read', async () => {
    const { CommandPalette } = await import('../../src/renderer/palette/CommandPalette')
    // jsdom lays nothing out.
    Element.prototype.scrollIntoView = () => undefined
    try {
      render(<CommandPalette />)
      await waitFor(() => expect(questions('projects.list')).toHaveLength(0), { timeout: ms(10_000) })
      fireEvent.click(screen.getByTestId('palette-trigger'))
      const field = await screen.findByTestId('palette-input')
      // Two letters: too few to search the transcripts for, and in no command.
      fireEvent.change(field, { target: { value: '~~' } })
      const palette = screen.getByTestId('command-palette')
      await waitFor(() => expect(palette.textContent).toContain('Reading the Project'), { timeout: ms(10_000) })
      expect(palette.textContent).not.toContain('Nothing matches')
      await answer('workflow.open', () => ({ ok: true, value: { root: PROJECT.path, epics: [], tickets: [], error: null, branchErrors: [] } }))
      expect(palette.textContent).toContain('Reading the Project')
      await answer('docs.open', () => ({ ok: true, value: { projectId: PROJECT.id, handoff: null, adrs: [] } }))
      expect(palette.textContent).toContain('Nothing matches')
      expect(palette.textContent).not.toContain('Reading the Project')
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })
})

describe('the ring', () => {
  const RENDERER = join(import.meta.dirname, '../../src/renderer')

  /** The animations of a stylesheet that turn something round. */
  const spins = (css: string): string[] =>
    [...css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)/gu)].filter(([, , body]) => /\brotate[zZ]?\(|\brotate\s*:/u.test(body!)).map(([, name]) => name!)

  it('turns only by the kit: a new spinning animation outside theme/kit/ takes Spinner instead', () => {
    // The check itself sees one, in both spellings.
    expect(spins('@keyframes a-turn { to { transform: rotate(1turn); } }\n@keyframes b-turn { from { rotate: 0deg; } to { rotate: 1turn; } }\n@keyframes c-in { from { opacity: 0; } }')).toEqual(['a-turn', 'b-turn'])
    const found = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.(?:css|tsx?)$/u.test(file) && !file.startsWith(join('theme', 'kit') + sep))
      .flatMap((file) => spins(readFileSync(join(RENDERER, file), 'utf8')).map((name) => `${relative('.', file).split(sep).join('/')}: ${name}`))
    expect(found).toEqual([])
  })
})
