// The body of a Product Session (src/renderer/session/ProductSessionPanel.tsx, worfy-product-session
// ticket 07): the divider between the Mind map and the chat — 60 / 40 by default, moved by a drag and by
// the keyboard, back to 60 / 40 on a double click, its share written to the app settings — and the
// agents strip with the number of Subagents, which opens the list of the agents by name and state
// (ticket 20) — and the share of accepted advice in the Session's header (ticket 14), asked again on every `product.changed`.
// Against a fake bridge that keeps the app settings as main would; the Subagent tree is given by the test.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { ProductTopicState } from '../../src/shared/ipc/product'
import type { MindMapNode } from '../../src/shared/product/mind-map'
import { adviceShare, type AdviceShare } from '../../src/shared/product/share'
import { defaultAppSettings, PRODUCT_SESSION_SPLIT_MIN, type AppSettings } from '../../src/shared/settings/app-settings'
import type { SubagentInfo } from '../../src/shared/transcript/subagents'
import { MIN_SHARE } from '../../src/renderer/focus/split-tree'
import { draftsOf, ideasSkillRunOf, lastAnswerOf, latestAgent, isCritic, productAgentState, productAgentTime } from '../../src/renderer/session/product-agents'

const subagents = vi.hoisted(() => ({ tree: [] as unknown[], hidden: {} as Record<string, string[]> }))

vi.mock('../../src/renderer/claude-home/subagents', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/claude-home/subagents')>()
  return { ...actual, useSubagentTree: () => subagents.tree, useHiddenSubagents: () => subagents.hidden }
})

const subagent = (id: string, children: SubagentInfo[] = []): SubagentInfo => ({
  id,
  agentId: id,
  toolUseId: null,
  parentAgentId: null,
  name: id,
  subagentType: null,
  model: null,
  description: null,
  status: 'running',
  background: false,
  startedAt: null,
  durationMs: null,
  summary: null,
  verdict: null,
  depth: 1,
  transcript: false,
  children,
})

const asked: { channel: string; input: unknown }[] = []
/** The calls a window on a Linked machine sent through `linked.invoke`, with the Machine they went to. */
const linkedAsked: { machine: string; channel: string; input: unknown }[] = []
let settings: AppSettings
/** Why `product.topic` fails, when the test makes it fail. */
let topicFails: string | undefined
/** What `product.topic` answers for a topic other than TOPIC, by its name; null — no such topic. */
let otherTopics: Record<string, ProductTopicState | null>
/** What `product.share` answers: main counts it from the files each time it is asked. */
let share: () => AdviceShare | { error: string }
/** The events of each Subagent's transcript (`claudeHome.subagentTranscript`), by agent id; none — the read fails. */
let transcripts: Record<string, unknown[]>
/** When set, a read of a transcript answers once this resolves, with the events it held when it was asked. */
let transcriptGate: ((agentId: string) => Promise<void>) | undefined
/** Where the transcripts end, for a main that says so: a read that names it gets no events. */
let transcriptEnd: { size: number; fileId: string } | undefined
const readsOf = (agentId: string) => asked.flatMap(({ channel, input }) => (channel === 'claudeHome.subagentTranscript' && (input as { agentId: string }).agentId === agentId ? [input as object] : []))
/** The handlers the panel subscribed through the bridge, by channel. */
const listeners = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
const emit = (channel: string, payload: unknown) => {
  for (const each of listeners.values()) if (each.channel === channel) each.handler(payload)
}
const TOPIC: ProductTopicState = {
  name: 'demo-roadmap',
  folder: '/demo/docs/product/demo-roadmap',
  title: 'Demo roadmap',
  sections: [],
  tickets: [],
  nodes: [{ id: 'first-idea', kind: 'idea', text: 'Sell to small teams', from: null }],
  errors: [],
}

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  listeners.clear()
  topicFails = undefined
  otherTopics = {}
  share = () => adviceShare({ topics: [], reviews: [] })
  subagents.tree = []
  subagents.hidden = {}
  transcripts = {}
  transcriptGate = undefined
  transcriptEnd = undefined
  settings = defaultAppSettings()
  linkedAsked.length = 0
  const bridge = {
    invoke: (channel: string, input: unknown): Promise<unknown> => {
      if (channel === 'linked.invoke') {
        // A window on a Linked machine (worfy-polish ticket 173): this Machine's main passes the call on and wraps the answer.
        const call = input as { machine: string; channel: string; input: unknown }
        linkedAsked.push(call)
        return bridge.invoke(call.channel, call.input).then((inner) => ({ ok: true, value: inner }))
      }
      asked.push({ channel, input })
      if (channel === 'appSettings.get') return Promise.resolve({ ok: true, value: settings })
      if (channel === 'appSettings.set') {
        const patch = input as Partial<AppSettings>
        settings = { ...settings, ...patch, revision: settings.revision + 1 }
        return Promise.resolve({ ok: true, value: settings })
      }
      if (channel === 'projects.list') {
        return Promise.resolve({ ok: true, value: { projects: [{ id: 'alpha', name: 'demo', path: '/demo', branch: 'main' }], activeId: 'alpha', revision: 1 } })
      }
      if (channel === 'claudeHome.subagentTranscript') {
        const { agentId, known } = input as { agentId: string; known?: { size: number } }
        const unchanged = known !== undefined && known.size === transcriptEnd?.size
        const events = unchanged ? [] : transcripts[agentId]
        const end = transcriptEnd === undefined ? {} : { end: transcriptEnd, ...(unchanged ? { unchanged } : {}) }
        const answer = events === undefined ? { ok: false, error: 'no such transcript' } : { ok: true, value: { found: true, events, cursor: { offset: 1, fileId: null }, reset: false, more: false, earlier: 0, ...end } }
        return transcriptGate === undefined ? Promise.resolve(answer) : transcriptGate(agentId).then(() => answer)
      }
      if (channel === 'docs.open') return Promise.resolve({ ok: true, value: { projectId: 'alpha', handoff: null, adrs: [] } })
      if (channel === 'product.share') {
        const answer = share()
        return Promise.resolve('error' in answer ? { ok: false, error: answer.error } : { ok: true, value: answer })
      }
      if (channel === 'product.topic') {
        const { name } = input as { name: string }
        const topic = Object.hasOwn(otherTopics, name) ? otherTopics[name] : TOPIC
        return Promise.resolve(topicFails === undefined ? { ok: true, value: { projectId: 'alpha', name, topic } } : { ok: false, error: topicFails })
      }
      return Promise.resolve({ ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      const id = listeners.size + 1
      listeners.set(id, { channel, handler })
      return id
    },
    off: (id: number) => {
      listeners.delete(id)
    },
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  // The split is 1000 px wide: a drag of 100 px moves the divider by a tenth.
  const own = Element.prototype.getBoundingClientRect
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.classList.contains('w-product__split') ? new DOMRect(0, 0, 1000, 600) : own.call(this)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  localStorage.clear()
})

async function mount(events?: readonly AgentEvent[], busy = false) {
  const { ProductSessionPanel } = await import('../../src/renderer/session/ProductSessionPanel')
  render(
    <ProductSessionPanel projectId="alpha" nodeId="node-1" sessionId="live-1" events={events} busy={busy}>
      <section aria-label="Session">chat</section>
    </ProductSessionPanel>,
  )
  // The app settings have answered.
  await vi.waitFor(() => expect(asked.some((each) => each.channel === 'appSettings.get')).toBe(true))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const divider = () => screen.getByRole('separator')
const mapShare = () => screen.getByTestId('product-session-map').style.flexBasis
const writes = () => asked.filter((each) => each.channel === 'appSettings.set').map((each) => each.input)

const pointer = (type: string, x: number, pressed = type !== 'pointerup'): Event => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: pressed ? 1 : 0, clientX: x, clientY: 300 })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  return event
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('the divider of a Product Session', () => {
  it('starts at 60 / 40, the Mind map on the left with its empty state, the chat on the right', async () => {
    await mount()
    expect(mapShare()).toBe('60%')
    expect(divider().getAttribute('aria-valuenow')).toBe('60')
    expect(divider().getAttribute('aria-orientation')).toBe('vertical')
    expect(screen.getByTestId('product-session-map-empty').textContent).toBe('The Mind map appears once the advisor adds its first node')
    expect(screen.getByRole('region', { name: 'Session' }).textContent).toBe('chat')
    expect(writes()).toEqual([])
  })

  it('a drag to 70 / 30 follows the pointer off the divider and writes 0.7 to the app settings once, when it ends', async () => {
    await mount()
    act(() => {
      divider().dispatchEvent(pointer('pointerdown', 600))
    })
    const chat = screen.getByRole('region', { name: 'Session' })
    act(() => {
      chat.dispatchEvent(pointer('pointermove', 650))
    })
    expect(mapShare()).toBe('65%')
    act(() => {
      chat.dispatchEvent(pointer('pointermove', 700))
    })
    expect(mapShare()).toBe('70%')
    // Nothing is written while the drag goes on.
    expect(writes()).toEqual([])
    act(() => {
      chat.dispatchEvent(pointer('pointerup', 700))
    })
    await settle()
    expect(writes()).toEqual([{ productSession: { split: 0.7 } }])
    expect(settings.productSession).toEqual({ split: 0.7 })
    expect(mapShare()).toBe('70%')
    // After the drag the pointer moves nothing.
    act(() => {
      chat.dispatchEvent(pointer('pointermove', 900))
    })
    expect(mapShare()).toBe('70%')
  })

  it('keeps MIN_SHARE on either side however far the pointer goes', async () => {
    expect(PRODUCT_SESSION_SPLIT_MIN).toBe(MIN_SHARE)
    await mount()
    act(() => {
      divider().dispatchEvent(pointer('pointerdown', 600))
      document.body.dispatchEvent(pointer('pointermove', 2000))
    })
    expect(mapShare()).toBe('90%')
    act(() => {
      document.body.dispatchEvent(pointer('pointermove', -500))
      document.body.dispatchEvent(pointer('pointerup', -500))
    })
    await settle()
    expect(mapShare()).toBe('10%')
    expect(writes()).toEqual([{ productSession: { split: 0.1 } }])
  })

  it('a cancelled drag goes back to where it started and writes nothing', async () => {
    await mount()
    act(() => {
      divider().dispatchEvent(pointer('pointerdown', 600))
      document.body.dispatchEvent(pointer('pointermove', 800))
    })
    expect(mapShare()).toBe('80%')
    act(() => {
      document.body.dispatchEvent(pointer('pointercancel', 800))
    })
    await settle()
    expect(mapShare()).toBe('60%')
    expect(writes()).toEqual([])
  })

  it('Escape during a drag goes back to where it started and writes nothing, not even when the button is let go (worfy-polish ticket 158)', async () => {
    await mount()
    act(() => {
      divider().dispatchEvent(pointer('pointerdown', 600))
      document.body.dispatchEvent(pointer('pointermove', 800))
    })
    expect(mapShare()).toBe('80%')
    act(() => {
      fireEvent.keyDown(document.body, { key: 'Escape' })
    })
    expect(mapShare()).toBe('60%')
    act(() => {
      document.body.dispatchEvent(pointer('pointerup', 800))
    })
    await settle()
    expect(mapShare()).toBe('60%')
    expect(writes()).toEqual([])
  })

  it('a double click puts it back to 60 / 40 and writes 0.6', async () => {
    settings = { ...settings, productSession: { split: 0.75 } }
    await mount()
    expect(mapShare()).toBe('75%')
    fireEvent.doubleClick(divider())
    await settle()
    expect(mapShare()).toBe('60%')
    expect(writes()).toEqual([{ productSession: { split: 0.6 } }])
  })

  it('the arrow keys move it by a step and write each step; Home and End go to the edges', async () => {
    await mount()
    divider().focus()
    fireEvent.keyDown(divider(), { key: 'ArrowRight' })
    await settle()
    expect(mapShare()).toBe('65%')
    fireEvent.keyDown(divider(), { key: 'ArrowLeft' })
    fireEvent.keyDown(divider(), { key: 'ArrowLeft' })
    await settle()
    expect(mapShare()).toBe('55%')
    fireEvent.keyDown(divider(), { key: 'End' })
    await settle()
    expect(mapShare()).toBe('90%')
    fireEvent.keyDown(divider(), { key: 'Home' })
    await settle()
    expect(mapShare()).toBe('10%')
    // Another key moves nothing.
    fireEvent.keyDown(divider(), { key: 'ArrowUp' })
    await settle()
    expect(writes()).toEqual([0.65, 0.6, 0.55, 0.9, 0.1].map((split) => ({ productSession: { split } })))
  })

  it('shows the share another window wrote', async () => {
    await mount()
    const { acceptAppSettings } = await import('../../src/renderer/settings/useAppSettings')
    act(() => acceptAppSettings({ ...settings, productSession: { split: 0.45 }, revision: settings.revision + 1 }))
    expect(mapShare()).toBe('45%')
  })
})

/** A critic's review as harness/agents/critic.md has it written, with `count` objections. */
const review = (count: number): string =>
  [
    '# Critic: demo-roadmap — 2026-11-09',
    '',
    'Plan: `docs/product/demo-roadmap/map.md`',
    'Verdict: Reorder — the pricing question comes first',
    '',
    '## Objections',
    '',
    ...(count === 0
      ? ['None.', '']
      : Array.from({ length: count }, (_, index) => [`### ${index + 1}. Objection ${index + 1}`, '', 'Fact: `CONTEXT.md:1` says so', '', 'Judgement: it costs a week', '', 'Owner decision:', '']).flat()),
    '```markdown',
    '### 9. a heading quoted in a code block is no objection',
    '```',
    '',
    '## Alternative',
    '',
    '### 1. a numbered heading outside the objections is no objection',
    '',
  ].join('\n')

/** The result of a tool call: it ended well, or `isError` — refused or failed. */
const result = (toolUseId: string, isError = false): AgentEvent => ({ type: 'tool_result', toolUseId, content: isError ? 'refused' : 'ok', isError, parentToolUseId: null })
/** Each tool call of `events` followed by its result, ended well: the calls changed their files. */
const settled = (events: readonly unknown[]): unknown[] =>
  events.flatMap((event) => ((event as { type: string }).type === 'tool_use' ? [event, result((event as { id: string }).id)] : [event]))

/** The critic's transcript: it read the plan, wrote its review into the critic folder and answered. */
const criticWrote = (text: string): unknown[] =>
  settled([
    { type: 'tool_use', id: 'read-1', name: 'Read', input: { file_path: '/demo/docs/product/demo-roadmap/map.md' }, parentToolUseId: null },
    { type: 'tool_use', id: 'write-1', name: 'Write', input: { file_path: '/demo/docs/product/critic/demo-roadmap-2026-11-09.md', content: text }, parentToolUseId: null },
  ])

const agent = (id: string, type: string | null, more: Partial<SubagentInfo> = {}): SubagentInfo => ({ ...subagent(id), name: null, subagentType: type, transcript: true, ...more })

/** Each agent of the list as one line, its name and then its state line: «Critic — working · 3 objections». */
const agentLines = (root: HTMLElement = document.body): string[] =>
  within(root)
    .getAllByTestId('product-agent')
    .map((row) => `${within(row).getByTestId('product-agent-line').textContent} — ${within(row).getByTestId('product-agent-state').textContent}`)

describe('the agents strip of a Product Session', () => {
  it('shows the number of Subagents, the nested ones too, and opens the list of the agents by name and state', async () => {
    subagents.tree = [
      agent('critic-1', 'worfy:critic', { description: 'Find objections to the roadmap', children: [agent('scout-1', 'worfy:scout', { depth: 2, status: 'error' })] }),
      agent('ideas-1', 'worfy:product-ideas', { status: 'done' }),
    ]
    transcripts = { 'critic-1': criticWrote(review(3)) }
    await mount()
    const toggle = screen.getByTestId('product-agents-toggle')
    expect(screen.getByTestId('product-agents-count').textContent).toBe('3')
    expect(toggle.title).toBe('Agents (3)')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('product-agents-panel')).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const panel = screen.getByTestId('product-agents-panel')
    const lines = () => agentLines(panel)
    await vi.waitFor(() => expect(lines()).toEqual(['Critic — working · 3 objections', 'worfy:scout — error', 'Idea generator — done']))
    expect(within(panel).getByText('Find objections to the roadmap')).toBeTruthy()
    expect(within(panel).getAllByTestId('product-agent').map((row) => row.dataset.status)).toEqual(['running', 'error', 'done'])
    // The critic's own transcript is read, of this Session; no other one.
    const reads = asked.filter((each) => each.channel === 'claudeHome.subagentTranscript').map((each) => each.input as { projectRoot: string; sessionId: string; agentId: string })
    expect(reads.map(({ projectRoot, sessionId, agentId }) => ({ projectRoot, sessionId, agentId }))).toEqual([{ projectRoot: '/demo', sessionId: 'live-1', agentId: 'critic-1' }])
    // No rail block of a plain Session is drawn in the list.
    expect(panel.querySelector('.w-session__rail-block')).toBeNull()

    // Escape and the collapse button close it; so does the strip button.
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(screen.queryByTestId('product-agents-panel')).toBeNull()
    fireEvent.click(toggle)
    fireEvent.click(screen.getByTestId('product-agents-close'))
    expect(screen.queryByTestId('product-agents-panel')).toBeNull()
    fireEvent.click(toggle)
    fireEvent.click(toggle)
    expect(screen.queryByTestId('product-agents-panel')).toBeNull()
  })

  it('a critic whose review is not written yet, or cannot be read, shows no number; one objection and none are worded', async () => {
    subagents.tree = [
      agent('critic-early', 'critic'),
      agent('critic-unread', 'worfy:critic', { status: 'done' }),
      agent('critic-one', 'worfy:critic', { status: 'done' }),
      agent('critic-none', 'worfy:critic', { status: 'interrupted' }),
    ]
    transcripts = {
      'critic-early': criticWrote(review(2)).slice(0, 1),
      'critic-one': criticWrote(review(1)),
      'critic-none': criticWrote(review(0)),
    }
    await mount()
    fireEvent.click(screen.getByTestId('product-agents-toggle'))
    const lines = () => agentLines()
    await vi.waitFor(() => expect(lines()).toEqual(['Critic — working', 'Critic — done', 'Critic — done · 1 objection', 'Critic — interrupted · no objections']))
    expect(asked.filter((each) => each.channel === 'claudeHome.subagentTranscript')).toHaveLength(4)
  })

  // Review of PR #1702: the last Write of the review counts; a Write outside critic/ is no review; a review
  // whose objections the list cannot read shows no number rather than a wrong one.
  it('counts the last review the critic wrote, ignores a Write outside the critic folder, and shows no number for a review it cannot read', async () => {
    const write = (id: string, path: string, content: string) => ({ type: 'tool_use', id, name: 'Write', input: { file_path: path, content }, parentToolUseId: null })
    const reviewFile = '/demo/docs/product/critic/demo-roadmap-2026-11-09.md'
    subagents.tree = [
      agent('critic-rewrote', 'worfy:critic', { status: 'done' }),
      agent('critic-elsewhere', 'worfy:critic', { status: 'done' }),
      agent('critic-heading', 'worfy:critic', { status: 'done' }),
      agent('critic-numbering', 'worfy:critic', { status: 'done' }),
      agent('critic-fenced', 'worfy:critic', { status: 'done' }),
    ]
    transcripts = {
      // It wrote the review with three objections, then wrote it again with one.
      'critic-rewrote': settled([write('w1', reviewFile, review(3)), write('w2', reviewFile, review(1))]),
      // Its review, then a note of its own outside critic/: the note is no review.
      'critic-elsewhere': settled([write('w1', reviewFile, review(2)), write('w2', '/demo/docs/product/demo-roadmap/notes.md', review(3))]),
      // A drift of the format: the section's heading, the objections' numbering.
      'critic-heading': settled([write('w1', reviewFile, review(2).replace('## Objections', '## Objections (2)'))]),
      'critic-numbering': settled([write('w1', reviewFile, review(2).replaceAll(/^### (\d+)\./gmu, '### Objection $1:'))]),
      // The whole review in a code block, as the template of harness/agents/critic.md stands.
      'critic-fenced': settled([write('w1', reviewFile, ['```markdown', review(2), '```'].join('\n'))]),
    }
    await mount()
    fireEvent.click(screen.getByTestId('product-agents-toggle'))
    const lines = () => agentLines()
    await vi.waitFor(() => expect(asked.filter((each) => each.channel === 'claudeHome.subagentTranscript')).toHaveLength(5))
    await vi.waitFor(() => expect(lines()).toEqual(['Critic — done · 1 objection', 'Critic — done · 2 objections', 'Critic — done', 'Critic — done', 'Critic — done']))
  })

  it('a critic that only wrote outside the critic folder has no number', async () => {
    subagents.tree = [agent('critic-1', 'worfy:critic', { status: 'done' })]
    transcripts = { 'critic-1': settled([{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: '/demo/docs/product/demo-roadmap/notes.md', content: review(3) }, parentToolUseId: null }]) }
    await mount()
    fireEvent.click(screen.getByTestId('product-agents-toggle'))
    await vi.waitFor(() => expect(asked.filter((each) => each.channel === 'claudeHome.subagentTranscript')).toHaveLength(1))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(agentLines()[0]).toBe('Critic — done')
  })

  it('a running critic gets its number once it writes its review: its transcript is read again while the list is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      // Known from the Session's live events only: the tree has not read the critic's files yet.
      subagents.tree = [agent('critic-1', 'worfy:critic', { transcript: false })]
      transcripts = { 'critic-1': criticWrote(review(2)).slice(0, 1) }
      await mount()
      fireEvent.click(screen.getByTestId('product-agents-toggle'))
      const line = () => agentLines()[0]
      await vi.waitFor(() => expect(asked.filter((each) => each.channel === 'claudeHome.subagentTranscript')).toHaveLength(1))
      // Its answer is in: a tick that found the read under way would skip this agent.
      await settle()
      expect(line()).toBe('Critic — working')
      transcripts = { 'critic-1': criticWrote(review(2)) }
      await act(async () => {
        vi.advanceTimersByTime(5000)
      })
      expect(readsOf('critic-1')).toHaveLength(2)
      await vi.waitFor(() => expect(line()).toBe('Critic — working · 2 objections'))
      // Closed, the list reads nothing more.
      fireEvent.click(screen.getByTestId('product-agents-close'))
      const reads = asked.filter((each) => each.channel === 'claudeHome.subagentTranscript').length
      await act(async () => {
        vi.advanceTimersByTime(15000)
      })
      expect(asked.filter((each) => each.channel === 'claudeHome.subagentTranscript')).toHaveLength(reads)
    } finally {
      vi.useRealTimers()
    }
  })

  // worfy-product-session ticket 22: as the prototype, the task comes second and the state on its own line
  // with the time — how long a running agent has worked, how long ago a finished one ended.
  it('puts the task second and the state on a line of its own with its time and the critic’s objections', async () => {
    const now = Date.now()
    subagents.tree = [
      agent('critic-1', 'worfy:critic', { description: 'Check the plan against the facts', startedAt: now - 90_000 }),
      agent('ideas-1', 'worfy:product-ideas', { status: 'done', description: 'Six ideas for the owner', startedAt: now - 10 * 60_000, durationMs: 6 * 60_000 }),
    ]
    transcripts = { 'critic-1': criticWrote(review(3)) }
    await mount()
    fireEvent.click(screen.getByTestId('product-agents-toggle'))
    const rows = screen.getAllByTestId('product-agent')
    expect(rows.map((row) => [...row.children].map((part) => part.className))).toEqual([
      ['w-product__agent-line', 'w-product__agent-about', 'w-product__agent-state'],
      ['w-product__agent-line', 'w-product__agent-about', 'w-product__agent-state'],
    ])
    expect(rows.map((row) => within(row).getByTestId('product-agent-line').textContent)).toEqual(['Critic', 'Idea generator'])
    await vi.waitFor(() => expect(screen.getAllByTestId('product-agent-state').map((line) => line.textContent)).toEqual(['working · 1 min · 3 objections', 'done · 4 min ago']))
  })

  // worfy-product-session ticket 24, row 19 of the comparison: the prototype puts the working Critic above the
  // Idea generator that is done. The working agents come first, the later started higher in each group; a
  // nested agent stays under its parent. The Subagent tree itself keeps its start order (other screens use it).
  it('lists the working agents first, the later started higher, each nested agent under its parent', async () => {
    const now = Date.now()
    subagents.tree = [
      agent('ideas-1', 'worfy:product-ideas', { status: 'done', startedAt: now - 10 * 60_000, durationMs: 60_000 }),
      agent('critic-1', 'worfy:critic', { startedAt: now - 5 * 60_000, children: [agent('scout-1', 'worfy:scout', { depth: 2, status: 'done', startedAt: now - 4 * 60_000, durationMs: 1000 }), agent('scout-2', 'worfy:scout', { depth: 2, startedAt: now - 3 * 60_000 })] }),
      agent('old-1', 'worfy:implementer', { status: 'error', startedAt: now - 2 * 60_000, durationMs: 1000 }),
      agent('critic-2', 'worfy:critic', { startedAt: now - 60_000 }),
    ]
    await mount()
    fireEvent.click(screen.getByTestId('product-agents-toggle'))
    expect(screen.getAllByTestId('product-agent').map((row) => `${within(row).getByTestId('product-agent-line').textContent}:${row.dataset.status}`)).toEqual([
      'Critic:running',
      'Critic:running',
      'worfy:scout:running',
      'worfy:scout:done',
      'worfy:implementer:error',
      'Idea generator:done',
    ])
    // The tree the mock gave is left as it was.
    expect((subagents.tree as SubagentInfo[]).map((info) => info.id)).toEqual(['ideas-1', 'critic-1', 'old-1', 'critic-2'])
  })

  it('words the time of an agent in whole minutes, and leaves it out when the tree has none', () => {
    const now = 1_000_000_000
    const at = (status: SubagentInfo['status'], startedAt: number | null, durationMs: number | null = null) => productAgentTime({ status, startedAt, durationMs }, now)
    expect(at('running', now - 30_000)).toBe('under 1 min')
    expect(at('running', now - 59 * 60_000)).toBe('59 min')
    expect(at('running', now - 65 * 60_000)).toBe('1 h 05 min')
    expect(at('done', now - 60_000, 50_000)).toBe('just now')
    expect(at('error', now - 3 * 60 * 60_000, 60_000)).toBe('2 h 59 min ago')
    expect(at('running', null)).toBeUndefined()
    expect(at('done', now - 60_000, null)).toBeUndefined()
    expect(productAgentState('done', 2, '4 min ago')).toBe('done · 4 min ago · 2 objections')
    expect(productAgentState('interrupted')).toBe('interrupted')
  })

  it('leaves the hidden Subagents out of the list, as out of the count', async () => {
    subagents.tree = [agent('critic-1', 'worfy:critic'), agent('old-1', 'worfy:implementer', { status: 'done' })]
    subagents.hidden = { 'live-1': ['old-1'] }
    await mount()
    expect(screen.getByTestId('product-agents-count').textContent).toBe('1')
    fireEvent.click(screen.getByTestId('product-agents-toggle'))
    expect(agentLines()).toEqual(['Critic — working'])
  })

  it('shows 0 while the Session has no Subagents, and says so in the list', async () => {
    await mount()
    expect(screen.getByTestId('product-agents-count').textContent).toBe('0')
    fireEvent.click(screen.getByTestId('product-agents-toggle'))
    expect(screen.getByTestId('product-agents-empty').textContent).toBe('No agents yet')
    expect(asked.some((each) => each.channel === 'claudeHome.subagentTranscript')).toBe(false)
  })
})

// worfy-product-session ticket 27 (Q2 of the owner's decisions of 2026-11-09): beside Agents, the prototype's
// Critic, Idea generator and Drafts buttons, each opening its own panel in the same column, one at a time.
describe('the Critic, Idea generator and Drafts buttons of the strip', () => {
  const write = (id: string, path: string, content: string, name = 'Write'): AgentEvent =>
    ({ type: 'tool_use', id, name, input: name === 'Write' ? { file_path: path, content } : { file_path: path, old_string: 'a', new_string: 'b' }, parentToolUseId: null }) as AgentEvent
  const text = (messageId: string, body: string): AgentEvent => ({ type: 'text', text: body, messageId, parentToolUseId: null, synthetic: false })
  const DRAFT = '/demo/docs/product/demo-roadmap/drafts/pricing.md'
  const OTHER_DRAFT = '/demo/docs/product/demo-roadmap/drafts/onboarding.md'
  const strip = () => screen.getByTestId('product-agents')
  const buttons = () => within(strip()).getAllByRole('button').filter((button) => button.classList.contains('w-product__agents-button'))
  const openPanels = () => Array.from(strip().querySelectorAll('[role="region"]')).map((panel) => (panel as HTMLElement).dataset.panel)

  it('has four buttons in the prototype’s order, the Agents number on a violet badge', async () => {
    await mount()
    // A button that shows a number says it in its name too: "Agents: 2".
    const names = buttons().map((button) => button.getAttribute('aria-label'))
    expect(names[0]).toBe(`Agents: ${screen.getByTestId('product-agents-count').textContent}`)
    expect(names.slice(1)).toEqual(['Critic', 'Idea generator', 'Drafts'])
    expect(buttons().every((button) => button.querySelector('svg') !== null)).toBe(true)
    expect(screen.getByTestId('product-agents-count').classList.contains('w-product__agents-count')).toBe(true)
    // No drafts: the Drafts button has no number.
    expect(screen.queryByTestId('product-rail-drafts-count')).toBeNull()
  })

  it('Critic opens the review the Session’s last critic wrote, its file and objections; no critic — a plain line', async () => {
    await mount()
    fireEvent.click(screen.getByTestId('product-rail-critic'))
    expect(within(screen.getByTestId('product-rail-critic-panel')).getByTestId('product-critic-empty').textContent).toBe('No critic in this Session yet')
    cleanup()
    subagents.tree = [
      agent('critic-old', 'worfy:critic', { status: 'done', startedAt: 1_000, durationMs: 10 }),
      agent('critic-new', 'worfy:critic', { status: 'done', startedAt: 5_000, durationMs: 10, description: 'Objections to the pricing plan' }),
    ]
    transcripts = { 'critic-old': criticWrote(review(3)), 'critic-new': criticWrote(review(2)) }
    await mount()
    fireEvent.click(screen.getByTestId('product-rail-critic'))
    const panel = screen.getByTestId('product-rail-critic-panel')
    await vi.waitFor(() => expect(within(panel).getByTestId('product-critic-file').textContent).toBe('demo-roadmap-2026-11-09.md'))
    expect(within(panel).getByTestId('product-rail-state').textContent).toContain('done')
    expect(within(panel).getByTestId('product-rail-state').textContent).toContain('2 objections')
    expect(within(panel).getByText('Objections to the pricing plan')).toBeTruthy()
    expect(within(panel).getByTestId('product-critic-review').textContent).toContain('Objection 2')
    // Only the last critic's transcript is read.
    expect(asked.filter((each) => each.channel === 'claudeHome.subagentTranscript').map((each) => (each.input as { agentId: string }).agentId)).toEqual(['critic-new'])
  })

  it('Critic says so while its critic has written no review, and when its transcript cannot be read', async () => {
    subagents.tree = [agent('critic-1', 'worfy:critic')]
    transcripts = { 'critic-1': criticWrote(review(1)).slice(0, 1) }
    await mount()
    fireEvent.click(screen.getByTestId('product-rail-critic'))
    await vi.waitFor(() => expect(screen.getByTestId('product-critic-no-review').textContent).toBe('No review written yet'))
    cleanup()
    transcripts = {}
    await mount()
    fireEvent.click(screen.getByTestId('product-rail-critic'))
    await vi.waitFor(() => expect(screen.getByTestId('product-critic-error').textContent).toBe('Could not read the critic’s transcript: no such transcript'))
  })

  it('Idea generator opens the last answer of the Session’s idea generator and its state; none — a plain line', async () => {
    await mount()
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    expect(screen.getByTestId('product-ideas-empty').textContent).toBe('No idea generator in this Session yet')
    cleanup()
    subagents.tree = [agent('ideas-1', 'worfy:product-ideas', { status: 'done', description: 'Ideas for small teams' }), agent('critic-1', 'worfy:critic')]
    transcripts = { 'ideas-1': settled([text('m1', 'Thinking…'), write('w', '/demo/x.md', 'x'), text('m2', '1. **Team plan** for small teams'), text('m2', '2. A free tier')]) }
    await mount()
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    const panel = screen.getByTestId('product-rail-ideas-panel')
    await vi.waitFor(() => expect(within(panel).getByTestId('product-ideas-answer').textContent).toContain('Team plan'))
    expect(within(panel).getByTestId('product-ideas-answer').textContent).toContain('A free tier')
    expect(within(panel).getByTestId('product-ideas-answer').textContent).not.toContain('Thinking')
    expect(within(panel).getByTestId('product-rail-state').textContent).toContain('done')
    expect(within(panel).getByText('Ideas for small teams')).toBeTruthy()
  })

  it('Idea generator says so while its agent has written no answer', async () => {
    subagents.tree = [agent('ideas-1', 'worfy:product-ideas')]
    transcripts = { 'ideas-1': [] }
    await mount()
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    await vi.waitFor(() => expect(screen.getByTestId('product-ideas-no-answer').textContent).toBe('No ideas written yet'))
  })

  it('Drafts lists the advisor’s drafts the chat wrote, the last written first, and shows one on a click; none — a plain line', async () => {
    await mount(settled([write('w0', '/demo/docs/product/demo-roadmap/map.md', '# map')]) as AgentEvent[])
    fireEvent.click(screen.getByTestId('product-rail-drafts'))
    expect(screen.getByTestId('product-drafts-empty').textContent).toBe('No drafts in this chat yet')
    cleanup()
    await mount(settled([write('w1', DRAFT, '# Pricing\n\nfirst'), write('w2', OTHER_DRAFT, '# Onboarding'), write('w3', DRAFT, '# Pricing\n\nsecond')]) as AgentEvent[])
    expect(screen.getByTestId('product-rail-drafts-count').textContent).toBe('2')
    fireEvent.click(screen.getByTestId('product-rail-drafts'))
    const panel = screen.getByTestId('product-rail-drafts-panel')
    const rows = within(panel).getAllByTestId('product-draft')
    expect(rows.map((row) => row.querySelector('.w-product__agent-name')?.textContent)).toEqual(['pricing.md', 'onboarding.md'])
    expect(rows[0]!.textContent).toContain('demo-roadmap · written 2 times')
    expect(within(panel).queryByTestId('product-draft-text')).toBeNull()
    fireEvent.click(within(rows[0]!).getByRole('button'))
    expect(within(panel).getByTestId('product-draft-text').textContent).toContain('second')
    fireEvent.click(within(rows[0]!).getByRole('button'))
    expect(within(panel).queryByTestId('product-draft-text')).toBeNull()
  })

  it('opens one panel at a time: another button switches, the same one, «›» and Escape close', async () => {
    await mount()
    fireEvent.click(screen.getByTestId('product-agents-toggle'))
    expect(openPanels()).toEqual(['agents'])
    for (const kind of ['critic', 'ideas', 'drafts']) {
      fireEvent.click(screen.getByTestId(`product-rail-${kind}`))
      expect(openPanels()).toEqual([kind])
      expect(buttons().filter((button) => button.getAttribute('aria-expanded') === 'true').map((button) => button.getAttribute('aria-label'))).toHaveLength(1)
      expect(strip().dataset.open).toBe('true')
    }
    fireEvent.click(screen.getByTestId('product-rail-drafts'))
    expect(openPanels()).toEqual([])
    expect(strip().dataset.open).toBeUndefined()
    fireEvent.click(screen.getByTestId('product-rail-critic'))
    fireEvent.click(screen.getByTestId('product-agents-close'))
    expect(openPanels()).toEqual([])
    expect(document.activeElement).toBe(screen.getByTestId('product-rail-critic'))
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    fireEvent.keyDown(screen.getByTestId('product-rail-ideas-panel'), { key: 'Escape' })
    expect(openPanels()).toEqual([])
  })

  // Ticket 36 (rework of 27, item 9): the strip button keeps the focus after a click, so Escape comes from the strip,
  // not from inside the panel — as after «›» and a click on Agents again.
  it('Escape closes the open panel from the strip button that opened it; with none open it passes on', async () => {
    await mount()
    const toggle = screen.getByTestId('product-agents-toggle')
    const outside = vi.fn()
    document.addEventListener('keydown', outside)
    try {
      fireEvent.click(toggle)
      fireEvent.click(screen.getByTestId('product-agents-close'))
      expect(document.activeElement).toBe(toggle)
      fireEvent.click(toggle)
      expect(openPanels()).toEqual(['agents'])
      fireEvent.keyDown(toggle, { key: 'Escape' })
      expect(openPanels()).toEqual([])
      expect(document.activeElement).toBe(toggle)
      expect(outside).not.toHaveBeenCalled()
      fireEvent.click(screen.getByTestId('product-rail-critic'))
      fireEvent.keyDown(screen.getByTestId('product-rail-critic'), { key: 'Escape' })
      expect(openPanels()).toEqual([])
      // Nothing open: Escape is not the strip's to take.
      fireEvent.keyDown(toggle, { key: 'Escape' })
      expect(outside).toHaveBeenCalledTimes(1)
    } finally {
      document.removeEventListener('keydown', outside)
    }
  })

  // Ticket 36: the advisor runs the skill `worfy:product-ideas` in its own turn (harness/hooks/rules/product.md), not
  // as a Subagent: the panel shows that run from the chat — its task, its state and the advisor's answer of that turn.
  const IDEAS_PROMPT: AgentEvent = { type: 'prompt', text: 'What should we build next?', at: 1_000 }
  const skillCall = (id: string, input: Record<string, unknown>, at: number): AgentEvent => ({ type: 'tool_use', id, name: 'Skill', input, parentToolUseId: null, at })
  const turnEnd = (at: number, isError = false): AgentEvent =>
    ({ type: 'result', subtype: isError ? 'error_during_execution' : 'success', isError, error: isError ? 'stopped' : null, text: null, costUsd: 0, durationMs: 1, numTurns: 1, usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, at }) as unknown as AgentEvent
  const ideasTurn = (input: Record<string, unknown> = { skill: 'worfy:product-ideas' }): AgentEvent[] => [
    IDEAS_PROMPT,
    skillCall('skill-1', input, 2_000),
    result('skill-1'),
    text('m1', 'Reading the roadmap first.'),
    { type: 'text', text: 'A Subagent’s own words', messageId: 'sub-1', parentToolUseId: 'agent-1', synthetic: false },
    text('m3', '1. **Team plan** for small teams'),
    text('m3', '2. A free tier'),
  ]
  const ideasPanel = () => screen.getByTestId('product-rail-ideas-panel')

  it('Idea generator shows the skill run of the advisor’s own turn: the asked task, its state and the turn’s answer', async () => {
    await mount([...ideasTurn(), turnEnd(62_000)])
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    const panel = ideasPanel()
    expect(within(panel).queryByTestId('product-ideas-empty')).toBeNull()
    expect(within(panel).getByTestId('product-ideas-answer').textContent).toContain('Team plan')
    expect(within(panel).getByTestId('product-ideas-answer').textContent).toContain('A free tier')
    expect(within(panel).getByTestId('product-ideas-answer').textContent).not.toContain('Reading the roadmap')
    expect(within(panel).getByTestId('product-ideas-answer').textContent).not.toContain('Subagent’s own words')
    expect(within(panel).getByTestId('product-rail-state').textContent).toMatch(/^\s*done ·/u)
    // No args: the task is what the owner asked in that turn.
    expect(within(panel).getByText('What should we build next?')).toBeTruthy()
    // No Subagent transcript is read for it.
    expect(asked.some((each) => each.channel === 'claudeHome.subagentTranscript')).toBe(false)
    cleanup()
    await mount([...ideasTurn({ skill: 'product-ideas', args: 'Ideas for small teams' }), turnEnd(62_000)])
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    expect(within(ideasPanel()).getByText('Ideas for small teams')).toBeTruthy()
  })

  it('Idea generator: a skill run still in its turn is working; the next turn or a turn that failed ends it', async () => {
    await mount(ideasTurn().slice(0, 3), true)
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    expect(within(ideasPanel()).getByTestId('product-rail-state').textContent).toMatch(/^\s*working ·/u)
    expect(within(ideasPanel()).getByTestId('product-ideas-no-answer').textContent).toBe('No ideas written yet')
    cleanup()
    // Read back from the transcript file: no turn result, but the owner wrote again.
    await mount([...ideasTurn(), { type: 'notice', kind: 'user', text: 'Thanks', at: 90_000 } as AgentEvent, text('m4', 'You are welcome.')], true)
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    // The turn's own events carry no time here, so the state line has none: the owner's next message is no end of it.
    expect(within(ideasPanel()).getByTestId('product-rail-state').textContent?.trim()).toBe('done')
    expect(within(ideasPanel()).getByTestId('product-ideas-answer').textContent).toContain('A free tier')
    cleanup()
    await mount([...ideasTurn(), turnEnd(62_000, true)])
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    expect(within(ideasPanel()).getByTestId('product-rail-state').textContent).toMatch(/^\s*error ·/u)
  })

  it('Idea generator: the owner’s own /worfy:product-ideas counts; a refused Skill call and another skill do not', async () => {
    await mount([{ type: 'command', name: '/worfy:product-ideas', args: 'for small teams', at: 1_000 } as AgentEvent, text('m1', '1. A team plan'), turnEnd(5_000)])
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    expect(within(ideasPanel()).getByText('for small teams')).toBeTruthy()
    expect(within(ideasPanel()).getByTestId('product-ideas-answer').textContent).toContain('A team plan')
    cleanup()
    await mount([IDEAS_PROMPT, skillCall('s1', { skill: 'worfy:product-ideas' }, 2_000), result('s1', true), skillCall('s2', { skill: 'worfy:ship-ticket' }, 3_000), result('s2'), text('m1', 'No ideas'), turnEnd(5_000)])
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    expect(screen.getByTestId('product-ideas-empty').textContent).toBe('No idea generator in this Session yet')
  })

  it('ideasSkillRunOf times a run from its Skill call to its turn’s end; a running one has no duration', () => {
    expect(ideasSkillRunOf([...ideasTurn(), turnEnd(62_000)], false)).toMatchObject({ status: 'done', startedAt: 2_000, durationMs: 60_000, description: 'What should we build next?' })
    expect(ideasSkillRunOf(ideasTurn(), true)).toMatchObject({ status: 'running', startedAt: 2_000, durationMs: null })
    // Not busy and no result: the turn is over (a transcript read back), it lasted to its last event.
    expect(ideasSkillRunOf(ideasTurn(), false)).toMatchObject({ status: 'done', durationMs: null })
    const interrupted = { ...(turnEnd(9_000, true) as object), interrupted: true } as AgentEvent
    expect(ideasSkillRunOf([...ideasTurn(), interrupted], false)?.status).toBe('interrupted')
    expect(ideasSkillRunOf([IDEAS_PROMPT, text('m1', 'no skill')], false)).toBeUndefined()
  })

  // Review round 1 of PR #2185.
  it('ideasSkillRunOf: a turn the owner stopped is interrupted, its answer whole; a process that died mid-turn is an error', () => {
    // Read back from the transcript: no result, the interrupt notice and then the owner's next message.
    const stopped = ideasSkillRunOf(
      [
        ...ideasTurn(),
        { type: 'notice', kind: 'user', text: '[Request interrupted by user]', at: 30_000 } as AgentEvent,
        { type: 'notice', kind: 'user', text: 'Go on later', at: 90_000 } as AgentEvent,
        text('m9', 'Fine.'),
      ],
      false,
    )
    expect(stopped).toMatchObject({ status: 'interrupted', durationMs: 28_000 })
    expect(stopped?.answer).toContain('A free tier')
    // The live Session's process died: a state event with the error, no result.
    const died = ideasSkillRunOf([...ideasTurn(), { type: 'state', state: 'error', error: 'exited with code 1', at: 40_000 } as AgentEvent], false)
    expect(died).toMatchObject({ status: 'error', durationMs: 38_000 })
  })

  it('ideasSkillRunOf ends a run with no result at the last event of its turn, not at the owner’s next message', () => {
    const turn = ideasTurn().map((event, index) => ({ ...event, at: event.at ?? 2_000 + index * 1_000 }) as AgentEvent)
    const run = ideasSkillRunOf([...turn, { type: 'notice', kind: 'user', text: 'Later', at: 5 * 60 * 60_000 } as AgentEvent], false)
    // The Skill call at 2 s, the turn's last event at 8 s; the owner wrote again five hours later.
    expect(run).toMatchObject({ status: 'done', startedAt: 2_000, durationMs: 6_000 })
  })

  it('ideasSkillRunOf leaves out a Skill call of a Subagent of the advisor', () => {
    const nested: AgentEvent = { type: 'tool_use', id: 'skill-sub', name: 'Skill', input: { skill: 'worfy:product-ideas' }, parentToolUseId: 'agent-1', at: 2_000 }
    expect(ideasSkillRunOf([IDEAS_PROMPT, nested, result('skill-sub'), text('m1', 'The Subagent is on it.'), turnEnd(5_000)], false)).toBeUndefined()
  })

  it('Idea generator shows the later of a skill run and an idea generator Subagent', async () => {
    subagents.tree = [agent('ideas-old', 'worfy:product-ideas', { status: 'done', startedAt: 500, durationMs: 10, description: 'Older ideas' })]
    transcripts = { 'ideas-old': settled([text('o1', 'Old answer')]) }
    await mount([...ideasTurn(), turnEnd(62_000)])
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    expect(within(ideasPanel()).getByTestId('product-ideas-answer').textContent).toContain('Team plan')
    cleanup()
    subagents.tree = [agent('ideas-new', 'worfy:product-ideas', { status: 'done', startedAt: 100_000, durationMs: 10, description: 'Newer ideas' })]
    transcripts = { 'ideas-new': settled([text('n1', 'New answer')]) }
    await mount([...ideasTurn(), turnEnd(62_000)])
    fireEvent.click(screen.getByTestId('product-rail-ideas'))
    await vi.waitFor(() => expect(within(ideasPanel()).getByTestId('product-ideas-answer').textContent).toContain('New answer'))
    expect(within(ideasPanel()).getByText('Newer ideas')).toBeTruthy()
  })

  it('draftsOf keeps one entry per draft, its last whole text and whether an Edit came after it; other files are no drafts', () => {
    const drafts = draftsOf(
      settled([
        write('w1', DRAFT, 'one'),
        write('e1', DRAFT, '', 'Edit'),
        write('w2', '/demo/docs/product/critic/x.md', 'review'),
        write('w3', '/demo/docs/product/demo-roadmap/drafts/notes.txt', 'not markdown'),
        write('w4', '/demo/docs/product/demo-roadmap/issues/01-x.md', 'an issue of the map'),
        write('w5', '/demo/docs/product/demo-roadmap/map.md', 'the map'),
        write('w6', '/demo/docs/product/../drafts/x.md', 'outside every topic'),
        write('w7', '/demo/docs/product/critic/drafts/x.md', 'critic is no topic'),
        write('w8', '/demo/docs/product/.hidden/drafts/x.md', 'no topic name'),
        write('e2', 'C:\\demo\\docs\\product\\win-topic\\drafts\\edited.md', '', 'Edit'),
      ]) as AgentEvent[],
    )
    expect(drafts.map(({ topic, file, text, editedSince, writes }) => ({ topic, file, text, editedSince, writes }))).toEqual([
      { topic: 'win-topic', file: 'edited.md', text: null, editedSince: false, writes: 1 },
      { topic: 'demo-roadmap', file: 'pricing.md', text: 'one', editedSince: true, writes: 2 },
    ])
  })

  // Review round 1 of PR #1726: only a call that ended well changed its file.
  it('draftsOf leaves out a refused Write, a failed Edit and a call with no result yet', () => {
    const drafts = draftsOf([
      write('w1', DRAFT, 'on the disk'),
      result('w1'),
      // The owner refused it in the permission card: the text never reached the disk.
      write('w2', DRAFT, 'refused'),
      result('w2', true),
      // Its old text is not in the file: nothing changed.
      write('e1', DRAFT, '', 'Edit'),
      result('e1', true),
      // A Write of another draft still waits for the permission card.
      write('w3', OTHER_DRAFT, 'waiting'),
      // Claude Code refused it: the file was not read first.
      write('w4', '/demo/docs/product/demo-roadmap/drafts/never.md', 'refused too'),
      result('w4', true),
    ])
    expect(drafts.map(({ file, text, editedSince, writes }) => ({ file, text, editedSince, writes }))).toEqual([{ file: 'pricing.md', text: 'on the disk', editedSince: false, writes: 1 }])
  })

  it('draftsOf takes one file written by its absolute path, relative to the Project and with \\ for one draft, by the path in the Project', () => {
    const drafts = draftsOf(
      settled([
        write('w1', '/demo/docs/product/demo-roadmap/drafts/pricing.md', 'first'),
        write('w2', 'docs/product/demo-roadmap/drafts/pricing.md', 'second'),
        write('w3', '/demo/docs/./product/demo-roadmap/issues/../drafts//pricing.md', 'third'),
        write('w4', 'C:\\Work\\demo\\docs\\product\\demo-roadmap\\drafts\\pricing.md', 'on Windows'),
        write('w5', 'c:/work/demo/docs/product/demo-roadmap/drafts/PRICING.md', 'its case'),
      ]) as AgentEvent[],
      '/demo',
    )
    expect(drafts.map(({ path, text, writes }) => ({ path, text, writes }))).toEqual([
      { path: 'c:/work/demo/docs/product/demo-roadmap/drafts/PRICING.md', text: 'its case', writes: 2 },
      { path: 'docs/product/demo-roadmap/drafts/pricing.md', text: 'third', writes: 3 },
    ])
    expect(draftsOf(settled([write('w1', 'C:\\Work\\demo\\docs\\product\\t\\drafts\\a.md', 'x')]) as AgentEvent[], 'c:\\work\\demo').map((draft) => draft.path)).toEqual(['docs/product/t/drafts/a.md'])
  })

  it('the Critic panel shows no review the critic’s Write was refused for', async () => {
    const reviewFile = '/demo/docs/product/critic/demo-roadmap-2026-11-09.md'
    const call = (id: string, content: string) => ({ type: 'tool_use', id, name: 'Write', input: { file_path: reviewFile, content }, parentToolUseId: null })
    subagents.tree = [agent('critic-1', 'worfy:critic', { status: 'done' })]
    transcripts = { 'critic-1': [call('w1', review(3)), result('w1'), call('w2', review(1)), result('w2', true)] }
    await mount()
    fireEvent.click(screen.getByTestId('product-rail-critic'))
    await vi.waitFor(() => expect(screen.getByTestId('product-rail-state').textContent).toContain('3 objections'))
    expect(screen.getByTestId('product-critic-review').textContent).toContain('Objection 3')
    cleanup()
    transcripts = { 'critic-1': [call('w1', review(2)), result('w1', true), call('w2', review(1))] }
    await mount()
    fireEvent.click(screen.getByTestId('product-rail-critic'))
    await vi.waitFor(() => expect(screen.getByTestId('product-critic-no-review').textContent).toBe('No review written yet'))
  })

  it('a running agent’s transcript has one read under way, however late it answers; the next one brings what came since', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      subagents.tree = [agent('ideas-1', 'worfy:product-ideas')]
      transcripts = { 'ideas-1': [text('m1', 'The first ideas')] }
      let release: (() => void) | undefined
      transcriptGate = () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
      await mount()
      fireEvent.click(screen.getByTestId('product-rail-ideas'))
      await vi.waitFor(() => expect(release).toBeDefined())
      transcriptGate = undefined
      transcripts = { 'ideas-1': [text('m1', 'The first ideas'), text('m2', 'The newer ideas')] }
      await act(async () => {
        vi.advanceTimersByTime(15_000)
      })
      await settle()
      expect(readsOf('ideas-1')).toHaveLength(1)
      // The first read answers, with what the transcript held when it was asked.
      await act(async () => {
        release!()
        await Promise.resolve()
      })
      await vi.waitFor(() => expect(screen.getByTestId('product-ideas-answer').textContent).toContain('The first ideas'))
      await act(async () => {
        vi.advanceTimersByTime(5000)
      })
      await vi.waitFor(() => expect(screen.getByTestId('product-ideas-answer').textContent).toContain('The newer ideas'))
      expect(readsOf('ideas-1')).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a transcript that has not grown keeps what is shown: the next read names where the last one ended, and main answers it unchanged', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      subagents.tree = [agent('ideas-1', 'worfy:product-ideas')]
      transcripts = { 'ideas-1': [text('m1', 'The first ideas')] }
      transcriptEnd = { size: 100, fileId: 'f1' }
      await mount()
      fireEvent.click(screen.getByTestId('product-rail-ideas'))
      await vi.waitFor(() => expect(screen.getByTestId('product-ideas-answer').textContent).toContain('The first ideas'))
      expect(readsOf('ideas-1')[0]).not.toHaveProperty('known')
      await act(async () => {
        vi.advanceTimersByTime(5000)
      })
      await vi.waitFor(() => expect(readsOf('ideas-1')).toHaveLength(2))
      expect(readsOf('ideas-1')[1]).toMatchObject({ known: { size: 100, fileId: 'f1' } })
      await settle()
      expect(screen.getByTestId('product-ideas-answer').textContent).toContain('The first ideas')

      transcripts = { 'ideas-1': [text('m1', 'The first ideas'), text('m2', 'The newer ideas')] }
      transcriptEnd = { size: 200, fileId: 'f1' }
      await act(async () => {
        vi.advanceTimersByTime(5000)
      })
      await vi.waitFor(() => expect(screen.getByTestId('product-ideas-answer').textContent).toContain('The newer ideas'))
      expect(readsOf('ideas-1')[2]).toMatchObject({ known: { size: 100, fileId: 'f1' } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('a panel closed while its transcript is read cancels the read, and reads no more', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      subagents.tree = [agent('ideas-1', 'worfy:product-ideas')]
      transcripts = { 'ideas-1': [text('m1', 'The first ideas')] }
      transcriptGate = () => new Promise<void>(() => undefined)
      await mount()
      fireEvent.click(screen.getByTestId('product-rail-ideas'))
      await vi.waitFor(() => expect(readsOf('ideas-1')).toHaveLength(1))
      const { read } = readsOf('ideas-1')[0] as { read?: string }
      expect(read).toEqual(expect.any(String))
      cleanup()
      await vi.waitFor(() => expect(asked.filter(({ channel }) => channel === 'claudeHome.cancelTranscript').map(({ input }) => input)).toEqual([{ read }]))
      await act(async () => {
        vi.advanceTimersByTime(20_000)
      })
      expect(readsOf('ideas-1')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lastAnswerOf joins the parts of the last message; latestAgent takes the one started last', () => {
    expect(lastAnswerOf([])).toBeUndefined()
    expect(lastAnswerOf([text('a', 'old'), text('b', 'new 1'), text('b', 'new 2')])).toBe('new 1\n\nnew 2')
    const tree = [agent('c1', 'worfy:critic', { startedAt: 2 }), agent('c2', 'critic', { startedAt: 9 }), agent('s', 'worfy:scout', { startedAt: 20 })]
    expect(latestAgent(tree, isCritic)?.id).toBe('c2')
    expect(latestAgent(tree, (info) => info.subagentType === 'none')).toBeUndefined()
  })
})

describe('the Mind map pane of a Product Session', () => {
  let hadObserver = false
  beforeEach(() => {
    const globals = globalThis as { ResizeObserver?: unknown }
    hadObserver = 'ResizeObserver' in globals
    globals.ResizeObserver ??= class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  })
  afterEach(() => {
    if (!hadObserver) delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
  })

  // worfy-polish ticket 173: the map shows the topic of the Session's own last `mind_map_*` call, from its events;
  // a change of the Project's topics (`product.changed`) by another Session or a first read does not switch it.
  const PRICING: ProductTopicState = { ...TOPIC, name: 'pricing', folder: '/demo/docs/product/pricing', title: 'Pricing', nodes: [{ id: 'per-seat', kind: 'idea', text: 'Charge per seat', from: null }] }
  const MIND = 'mcp__worfy-mind-map__'
  /** A `mind_map_*` call of the Session with its answer; `parent` — a call of its Subagent. */
  const mindCall = (id: string, topic: string, { tool = 'mind_map_add', isError = false, parent = null }: { tool?: string; isError?: boolean; parent?: string | null } = {}): AgentEvent[] => [
    { type: 'tool_use', id, name: MIND + tool, input: { topic, kind: 'idea', text: 'Sell to small teams', from: null }, parentToolUseId: parent },
    { type: 'tool_result', toolUseId: id, content: isError ? 'refused' : JSON.stringify(TOPIC.nodes[0]), isError, parentToolUseId: parent },
  ]
  const topicAsks = () => asked.filter((each) => each.channel === 'product.topic').map((each) => each.input)
  const mapText = async (text: string) => expect(within(await screen.findByTestId('mind-map')).getAllByText(text)).not.toHaveLength(0)

  /** The header's topic and the pane of Node `nodeId`, as SessionView draws them; the returned function draws another Node in the same tree, as SessionView does without a key. */
  async function mountSession(nodeId: string, events: readonly AgentEvent[]) {
    const { ProductSessionPanel, ProductTopicName } = await import('../../src/renderer/session/ProductSessionPanel')
    const tree = (node: string, list: readonly AgentEvent[]) => (
      <>
        <h1>
          Product Session
          <ProductTopicName projectId="alpha" nodeId={node} fallback="demo" events={list} />
        </h1>
        <ProductSessionPanel projectId="alpha" nodeId={node} sessionId={`live-${node}`} events={list}>
          <section aria-label="Session">chat</section>
        </ProductSessionPanel>
      </>
    )
    const view = render(tree(nodeId, events))
    await vi.waitFor(() => expect(asked.some((each) => each.channel === 'appSettings.get')).toBe(true))
    await settle()
    return async (node: string, list: readonly AgentEvent[]) => {
      view.rerender(tree(node, list))
      await settle()
    }
  }
  const heading = () => screen.getByRole('heading', { level: 1 }).textContent

  it('draws the Mind map of the topic of the Session’s own last call, and shows that topic again when the Session is opened once more', async () => {
    await mount()
    expect(screen.getByTestId('product-session-map-empty')).toBeTruthy()
    // A change of the Project's topics, by another Session or a first read of a topic, switches nothing.
    act(() => {
      emit('product.changed', { projectId: 'alpha', name: 'demo-roadmap', topic: TOPIC })
    })
    expect(screen.getByTestId('product-session-map-empty')).toBeTruthy()
    expect(topicAsks()).toEqual([])
    cleanup()

    // A refused call and a call of the Session's Subagent name no topic of the Session; its own call does.
    await mount([...mindCall('refused', 'gone', { isError: true }), ...mindCall('own', 'demo-roadmap'), ...mindCall('agent', 'pricing', { parent: 'task-1' })])
    await mapText('Sell to small teams')
    expect(topicAsks()).toEqual([{ projectId: 'alpha', name: 'demo-roadmap' }])
    expect(screen.queryByTestId('product-session-map-empty')).toBeNull()

    cleanup()
    await mount()
    await mapText('Sell to small teams')
  })

  it('a Session opened for the first time draws its map at once, with no product.changed and no chip: product.topic is asked once', async () => {
    await mount(mindCall('own', 'demo-roadmap'))
    await mapText('Sell to small teams')
    expect(topicAsks()).toEqual([{ projectId: 'alpha', name: 'demo-roadmap' }])
  })

  it('switching to another Session switches the map and the header to its topic; another Session’s write to its own topic leaves it', async () => {
    otherTopics = { pricing: PRICING }
    const show = await mountSession('n1', mindCall('n1-add', 'demo-roadmap'))
    await mapText('Sell to small teams')
    await vi.waitFor(() => expect(heading()).toBe('Product Session · Demo roadmap'))
    await show('n2', mindCall('n2-add', 'pricing'))
    await mapText('Charge per seat')
    await vi.waitFor(() => expect(heading()).toBe('Product Session · Pricing'))
    // The advisor of n1 writes its topic again.
    act(() => {
      emit('product.changed', { projectId: 'alpha', name: 'demo-roadmap', topic: TOPIC })
    })
    await settle()
    await mapText('Charge per seat')
    expect(heading()).toBe('Product Session · Pricing')
    // Back to n1: its own topic again.
    await show('n1', mindCall('n1-add', 'demo-roadmap'))
    await mapText('Sell to small teams')
    await vi.waitFor(() => expect(heading()).toBe('Product Session · Demo roadmap'))
  })

  // The same in a window on Linked machine `studio`: the transcript the events come from is read from there, the
  // topic goes through `linked.invoke`, its changes come back as `linked.event`. No real connection.
  describe('in a window on a Linked machine', () => {
    const MACHINE = 'studio'
    beforeEach(() => window.history.replaceState(null, '', `/?machine=${MACHINE}`))
    afterEach(() => window.history.replaceState(null, '', '/'))
    const linkedTopicAsks = () => linkedAsked.filter((each) => each.channel === 'product.topic')

    it('a Session started on the other Machine draws its map at first opening here, with no click', async () => {
      await mount(mindCall('own', 'demo-roadmap'))
      await mapText('Sell to small teams')
      expect(linkedTopicAsks()).toEqual([{ machine: MACHINE, channel: 'product.topic', input: { projectId: 'alpha', name: 'demo-roadmap' } }])
    })

    it('switching Sessions switches the map; another Session’s write that comes as linked.event leaves it', async () => {
      otherTopics = { pricing: PRICING }
      const show = await mountSession('n1', mindCall('n1-add', 'demo-roadmap'))
      await mapText('Sell to small teams')
      await show('n2', mindCall('n2-add', 'pricing'))
      await mapText('Charge per seat')
      await vi.waitFor(() => expect(heading()).toBe('Product Session · Pricing'))
      act(() => {
        emit('linked.event', { machine: MACHINE, channel: 'product.changed', payload: { projectId: 'alpha', name: 'demo-roadmap', topic: TOPIC } })
      })
      await settle()
      await mapText('Charge per seat')
      expect(heading()).toBe('Product Session · Pricing')
      expect(linkedTopicAsks().map((each) => (each.input as { name: string }).name)).toEqual(['demo-roadmap', 'pricing'])
    })
  })

  it('with no topic call in the loaded transcript it shows the topic this window kept for the Node; product.changed of another topic does not change it', async () => {
    otherTopics = { pricing: PRICING }
    localStorage.setItem('worfy.productSession.topic:alpha:node-1', 'demo-roadmap')
    await mount([{ type: 'tool_use', id: 'read-1', name: 'Read', input: { file_path: '/demo/docs/product/pricing/map.md' }, parentToolUseId: null }, result('read-1')])
    await mapText('Sell to small teams')
    act(() => {
      emit('product.changed', { projectId: 'alpha', name: 'pricing', topic: PRICING })
    })
    await settle()
    await mapText('Sell to small teams')
    expect(localStorage.getItem('worfy.productSession.topic:alpha:node-1')).toBe('demo-roadmap')
  })

  it('says why when the topic cannot be read, instead of the empty state', async () => {
    topicFails = 'EACCES: permission denied'
    await mount(mindCall('own', 'demo-roadmap'))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Could not read the Mind map: EACCES: permission denied')
    expect(screen.queryByTestId('product-session-map-empty')).toBeNull()
    expect(screen.queryByTestId('mind-map')).toBeNull()
  })

  // worfy-polish ticket 147 (audit finding 63): a chip of the chat names a node of another topic than the one
  // the map shows. Its click switches the map to that topic and selects the node; a topic that is gone says so.
  it('a chip of a node of another topic switches the map to that topic, and the node is selected', async () => {
    otherTopics = { pricing: PRICING }
    await mount(mindCall('own', 'demo-roadmap'))
    await mapText('Sell to small teams')
    const { pickNode } = await import('../../src/renderer/product/node-chips')
    // What a chip's click does (NodeChips.tsx).
    act(() => pickNode({ projectId: 'alpha', topic: 'pricing', id: 'per-seat' }))
    const node = () => document.querySelector('[data-testid="mind-node"][data-id="per-seat"]')
    await vi.waitFor(() => expect(node()?.className).toContain('w-mind__node--selected'))
    expect(within(screen.getByRole('region', { name: 'Node' })).getByText('Charge per seat')).toBeTruthy()
    expect(within(screen.getByTestId('mind-map')).queryByText('Sell to small teams')).toBeNull()
  })

  it('after a chip of another topic, the Session’s next topic call takes the map back to its topic', async () => {
    otherTopics = { pricing: PRICING }
    const first = mindCall('own-1', 'demo-roadmap')
    const show = await mountSession('n1', first)
    await mapText('Sell to small teams')
    const { pickNode } = await import('../../src/renderer/product/node-chips')
    act(() => pickNode({ projectId: 'alpha', topic: 'pricing', id: 'per-seat' }))
    await mapText('Charge per seat')
    await vi.waitFor(() => expect(heading()).toBe('Product Session · Pricing'))
    // The same events again (a new array, as a live event of another kind makes) keep the chip's choice.
    await show('n1', [...first, { type: 'notice', kind: 'user', text: 'and the price?' }])
    await mapText('Charge per seat')
    await show('n1', [...first, { type: 'notice', kind: 'user', text: 'and the price?' }, ...mindCall('own-2', 'demo-roadmap', { tool: 'mind_map_update' })])
    await mapText('Sell to small teams')
    await vi.waitFor(() => expect(heading()).toBe('Product Session · Demo roadmap'))
  })

  it('a chip chosen while the loaded transcript held no topic call keeps the map when «Load earlier» brings an older call; a newer one takes it back', async () => {
    otherTopics = { pricing: PRICING }
    localStorage.setItem('worfy.productSession.topic:alpha:n1', 'demo-roadmap')
    const shown: AgentEvent[] = [{ type: 'tool_use', id: 'read-1', name: 'Read', input: { file_path: '/demo/docs/product/pricing/map.md' }, parentToolUseId: null }, result('read-1')]
    const show = await mountSession('n1', shown)
    await mapText('Sell to small teams')
    const { pickNode } = await import('../../src/renderer/product/node-chips')
    act(() => pickNode({ projectId: 'alpha', topic: 'pricing', id: 'per-seat' }))
    await mapText('Charge per seat')
    // «Load earlier» puts the older part of the transcript in front: its call is no call the Session made since.
    const older = mindCall('old-add', 'demo-roadmap')
    await show('n1', [...older, ...shown])
    await mapText('Charge per seat')
    expect(heading()).toBe('Product Session · Pricing')
    await show('n1', [...older, ...shown, ...mindCall('new-add', 'demo-roadmap', { tool: 'mind_map_update' })])
    await mapText('Sell to small teams')
    await vi.waitFor(() => expect(heading()).toBe('Product Session · Demo roadmap'))
  })

  it('a chip of a topic that is gone keeps the map and says so in a toast with the topic’s name', async () => {
    otherTopics = { archived: null }
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await mount(mindCall('own', 'demo-roadmap'))
    await mapText('Sell to small teams')
    const { pickNode } = await import('../../src/renderer/product/node-chips')
    act(() => pickNode({ projectId: 'alpha', topic: 'archived', id: 'old-node' }))
    await vi.waitFor(() => expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual([expect.stringContaining('archived')]))
    await mapText('Sell to small teams')
  })
})

describe('the share of accepted advice in the header of a Product Session', () => {
  const advice = (id: string, decided?: 'accepted' | 'rejected'): MindMapNode =>
    decided === undefined ? { id, kind: 'idea', text: id, from: null, advice: true } : { id, kind: 'decision', text: id, from: null, advice: true, status: decided, reason: 'the owner said so' }
  const REVIEW = 'Owner decision: accepted — fair\n\nOwner decision:\n'

  async function mountHeader() {
    const { AcceptedAdvice } = await import('../../src/renderer/session/ProductSessionPanel')
    render(<AcceptedAdvice projectId="alpha" />)
    await settle()
  }
  const header = () => screen.getByTestId('product-session-accepted')

  it('reads «Advice accepted 3 of 5 · 60%», both sources together; the tooltip names what waits and where, and that it is no measure of quality', async () => {
    share = () =>
      adviceShare({
        topics: [{ name: 'demo-roadmap', nodes: [advice('a', 'accepted'), advice('b', 'accepted'), advice('c', 'rejected'), advice('d', 'rejected'), advice('e'), advice('f')], errors: [] }],
        reviews: [{ file: 'demo-2026-11-08.md', text: REVIEW }],
      })
    await mountHeader()
    expect(header().textContent).toBe('Advice accepted 3 of 5 · 60%')
    expect(asked.filter((each) => each.channel === 'product.share').map((each) => each.input)).toEqual([{ projectId: 'alpha' }])
    const title = header().getAttribute('title') ?? ''
    expect(title).toContain('3 accepted, 2 rejected')
    expect(title).toContain('Waiting for a decision: 3 (2 in the Mind map, 1 in the critic’s reviews)')
    expect(title).toContain('not a measure of how good the advice is')
    expect(title).toContain('A decision written in a critic’s review shows after the next change of a topic.')
    expect(header().textContent).not.toMatch(/score|quality|rate/iu)
  })

  it('with no advice decided yet it says so, without a percentage', async () => {
    share = () => adviceShare({ topics: [{ name: 'demo-roadmap', nodes: [advice('a')], errors: [] }], reviews: [] })
    await mountHeader()
    expect(header().textContent).toBe('No advice decided yet')
    expect(header().textContent).not.toContain('%')
    expect(header().getAttribute('title')).toContain('Waiting for a decision: 1 (1 in the Mind map, 0 in the critic’s reviews)')
  })

  it('names the files it could not count, and says why when the share cannot be read', async () => {
    share = () =>
      adviceShare({
        topics: [
          { name: 'demo-roadmap', nodes: [advice('a')], errors: [] },
          { name: 'broken', nodes: [], errors: [{ file: 'mind-map.json', message: 'not valid JSON' }] },
        ],
        reviews: [],
      })
    await mountHeader()
    expect(header().getAttribute('title')).toContain('Not counted: broken/mind-map.json (not valid JSON)')
    cleanup()
    share = () => ({ error: 'EACCES: permission denied' })
    await mountHeader()
    expect(header().textContent).toBe('Advice accepted —')
    expect(header().getAttribute('title')).toBe('Could not count the advice: EACCES: permission denied')
  })

  // Owner, 2026-11-09, Q3 (ticket 27): the share shows only once there is advice, decided or not.
  it('is not shown while main has not answered, nor while the Project has no advice; one piece of advice, waiting, shows it', async () => {
    let nodes: MindMapNode[] = []
    share = () => adviceShare({ topics: [{ name: 'demo-roadmap', nodes, errors: [] }], reviews: [] })
    const { AcceptedAdvice } = await import('../../src/renderer/session/ProductSessionPanel')
    const view = render(
      <header>
        <AcceptedAdvice projectId="alpha" />
      </header>,
    )
    expect(screen.queryByTestId('product-session-accepted')).toBeNull()
    await settle()
    // No advice in any topic, no review: nothing in the header, not even its divider.
    expect(screen.queryByTestId('product-session-accepted')).toBeNull()
    expect(view.container.querySelector('.w-session__divider')).toBeNull()
    // The advisor adds its first piece of advice: the next product.changed asks again and the share appears.
    nodes = [advice('first')]
    act(() => {
      emit('product.changed', { projectId: 'alpha', name: 'demo-roadmap', topic: { ...TOPIC, nodes } })
    })
    await vi.waitFor(() => expect(screen.getByTestId('product-session-accepted').textContent).toBe('No advice decided yet'))
    expect(view.container.querySelector('.w-session__divider')).not.toBeNull()
  })

  it('a critic’s review waiting for a decision is advice too', async () => {
    share = () => adviceShare({ topics: [], reviews: [{ file: 'demo-2026-11-09.md', text: 'Owner decision:\n' }] })
    await mountHeader()
    expect(header().textContent).toBe('No advice decided yet')
  })

  it('mind_map_decide on a piece of advice changes the header without a reload: the next product.changed asks main again', async () => {
    let nodes = [advice('a', 'accepted'), advice('b')]
    share = () => adviceShare({ topics: [{ name: 'demo-roadmap', nodes, errors: [] }], reviews: [] })
    await mountHeader()
    expect(header().textContent).toBe('Advice accepted 1 of 1 · 100%')
    // The advisor called mind_map_decide: the watcher reads the topic again and sends it.
    nodes = [advice('a', 'accepted'), advice('b', 'rejected')]
    act(() => {
      emit('product.changed', { projectId: 'beta', name: 'demo-roadmap', topic: { ...TOPIC, nodes } })
    })
    await settle()
    expect(header().textContent).toBe('Advice accepted 1 of 1 · 100%')
    act(() => {
      emit('product.changed', { projectId: 'alpha', name: 'demo-roadmap', topic: { ...TOPIC, nodes } })
    })
    await vi.waitFor(() => expect(header().textContent).toBe('Advice accepted 1 of 2 · 50%'))
    expect(asked.filter((each) => each.channel === 'product.share')).toHaveLength(2)
  })
})
