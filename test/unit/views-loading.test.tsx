// What each view shows before main answers, after a refusal and on an empty answer (worfy-polish ticket 622). Main is a
// bridge whose answer to the read of the view the test gives by hand. Not read: outlines, and no word of an empty place.
// Read and empty: the words. Refused: the reason, still no word of an empty place, and Retry, which reads again.
// The views with tests of their own for this: Epics (epics-section-reading), Schedules (schedules-view), Changes
// (changes-view), Review mode (review-mode), the Epic overview (epic-overview-view), Jira's open epics
// (jira-open-epics-view), Sequence (sequence-view), the search of the Canvas (canvas-find-transcripts).
// The last test keeps spinning animations in theme/kit/, whose Spinner stops with reduced motion and in a hidden window.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

beforeEach(() => {
  // The stores of the views live in modules: fresh ones for each test.
  vi.resetModules()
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

interface View {
  name: string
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
}

const HOUR = 3_600_000

const VIEWS: View[] = [
  {
    name: 'Run history',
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
    channel: 'prInbox.get',
    draw: async () => {
      const { PullRequestsView } = await import('../../src/renderer/pr-inbox/PrInboxView')
      return <PullRequestsView />
    },
    outlines: 'pr-inbox-loading',
    empty: () => ({ projectId: PROJECT.id, enabled: true, viewer: 'dev-ana', groups: [], readAt: new Date().toISOString(), nextSearchAt: new Date(Date.now() + HOUR).toISOString(), error: null, notice: null }),
    words: () => screen.queryByTestId('pr-inbox-empty'),
    refused: 'Pull requests could not be read',
  },
  {
    name: 'Jira',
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
    name: 'the section Projects',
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
    name: 'the section Pipeline',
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
    channel: 'prInbox.get',
    draw: async () => {
      const { default: Section } = await import('../../src/renderer/shell/sidebar/PullRequestsSection')
      return <Section />
    },
    outlines: 'section-reading',
    empty: () => ({ projectId: PROJECT.id, enabled: true, viewer: 'dev-ana', groups: [], readAt: new Date().toISOString(), nextSearchAt: null, error: null, notice: null }),
    words: () => screen.queryByTestId('pr-inbox-section-empty'),
    refused: 'Pull requests could not be read',
  },
  {
    name: 'the section ADRs',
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

  it('refused: the reason and no word of an empty place', async () => {
    await open(view)
    await answer(view.channel, () => ({ ok: false, error: REASON }))
    await waitFor(() => expect(outlines(view)).toBeNull(), { timeout: ms(10_000) })
    expect(document.body.textContent).toContain(REASON)
    expect(view.words()).toBeNull()
  })
})

describe.each(VIEWS.filter((view) => view.refused !== null))('$name', (view) => {
  it('Retry reads again: the outlines, then the answer', async () => {
    await open(view)
    await answer(view.channel, () => ({ ok: false, error: REASON }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(`${view.refused}: `)
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(questions(view.channel).length).toBeGreaterThan(0), { timeout: ms(10_000) })
    await waitFor(() => expect(outlines(view)).not.toBeNull(), { timeout: ms(10_000) })
    expect(screen.queryByRole('alert')).toBeNull()
    await answer(view.channel, (input) => ({ ok: true, value: view.empty(input) }))
    await waitFor(() => expect(view.words()).not.toBeNull(), { timeout: ms(10_000) })
  })
})

describe.each(['PipelineSection', 'PullRequestsSection'])('%s without the list of Projects', (name) => {
  it('the list refused: the reason and Retry, not outlines for ever', async () => {
    delete known['projects.list']
    const { default: Section } = (await import(`../../src/renderer/shell/sidebar/${name}.tsx`)) as { default: () => ReactElement }
    render(<Section />)
    await screen.findByTestId('section-reading')
    await answer('projects.list', () => ({ ok: false, error: REASON }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(`The Projects could not be read: ${REASON}`)
    expect(screen.queryByTestId('section-reading')).toBeNull()
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    await screen.findByTestId('section-reading')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(questions('projects.list')).toHaveLength(1)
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
