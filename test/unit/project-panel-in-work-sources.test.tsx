// The facts the section In work of the Project panel reads (worfy-project-panel ticket 05, in-work-sources.ts): the
// Subagents of the Orchestrator bound to a Ticket (a Wave), the Project's other live Sessions with their Ticket and
// whether their turn goes, and the Epic a Run of Autopilot drives. The shared stores are stood in for here; the
// Bindings are resolved for real (src/shared/binding/agents.ts) from `ticket claim` signals.
import { act, cleanup, render } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionBindingSignals } from '../../src/shared/ipc/bindings'
import type { LiveSession } from '../../src/shared/ipc/claude-home'
import type { SubagentInfo } from '../../src/shared/transcript/subagents'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import type { InWorkInput } from '../../src/renderer/project-panel/in-work'

const facts = vi.hoisted(() => ({
  live: [] as LiveSession[],
  history: [] as { sessionId: string; title?: string }[],
  nodes: [] as { id: string; kind: string; data: Record<string, unknown> }[],
  tree: [] as SubagentInfo[],
  signals: new Map<string, SessionBindingSignals>(),
  autopilot: { projectId: 'alpha', revision: 1, epic: 'worfy-memory', status: 'running' } as { projectId: string; revision: number; epic: string | null; status: string },
  treeAskedFor: [] as (string | null | undefined)[],
}))

const MODEL = {
  root: '/repos/alpha',
  epics: [{ epic: 'worfy-memory', hasSpec: true, hasMap: false, title: null }],
  tickets: [5, 6].map((num) => ({ epic: 'worfy-memory', num, slug: `t${num}`, title: `Ticket ${num}`, statusRaw: null, state: 'work', blockedRaw: null, blockedNums: [], blockedParsed: true })),
  error: null,
  branchErrors: [],
} as unknown as WorkflowModel

vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ projects: [{ id: 'alpha', name: 'alpha', path: '/repos/alpha' }], activeId: 'alpha' }),
}))
vi.mock('../../src/renderer/workflow/useWorkflow', () => ({ useWorkflow: () => ({ model: MODEL, error: undefined }) }))
vi.mock('../../src/renderer/pipeline/usePipeline', () => ({ usePipeline: () => ({ snapshot: undefined, error: undefined }) }))
vi.mock('../../src/renderer/claude-home/useClaudeHome', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/claude-home/useClaudeHome')>()),
  useClaudeHome: () => ({ live: facts.live, history: facts.history, error: undefined }),
}))
vi.mock('../../src/renderer/canvas/useLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/canvas/useLayout')>()),
  useLayout: () => ({ state: { layout: { nodes: facts.nodes } } }),
}))
vi.mock('../../src/renderer/claude-home/subagents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/claude-home/subagents')>()),
  useSubagentTree: (_root: string | undefined, sessionId: string | null | undefined) => {
    facts.treeAskedFor.push(sessionId)
    return facts.tree
  },
}))
vi.mock('../../src/renderer/binding/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/binding/store')>()),
  useSessionSignals: (_root: string | undefined, ids: readonly string[]) => new Map(ids.flatMap((id) => (facts.signals.has(id) ? [[id, facts.signals.get(id)!] as const] : []))),
  useManualBindings: () => [],
}))
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  invoke: (channel: string) => Promise.resolve(channel === 'autopilot.state' ? { ok: true, value: facts.autopilot } : { ok: false, error: `no ${channel}` }),
  subscribe: () => () => undefined,
}))

const { useInWorkInput } = await import('../../src/renderer/project-panel/in-work-sources')

const NO_SIGNALS = { claim: null, cwd: null, gitBranch: null, skill: null, task: null }
const claimed = (num: number) => ({ ...NO_SIGNALS, claim: { epic: 'worfy-memory', num, command: `ticket claim worfy-memory ${num}` } })

const live = (sessionId: string, status: LiveSession['status']): LiveSession => ({ pid: 100 + facts.live.length, sessionId, cwd: '/repos/alpha', status })

function subagent(agentId: string, name: string, status: SubagentInfo['status']): SubagentInfo {
  return { id: `call-${agentId}`, agentId, toolUseId: null, parentAgentId: null, name, subagentType: null, model: null, description: null, status, background: true, startedAt: 1, durationMs: null, summary: null, verdict: null, depth: 1, transcript: true, children: [] }
}

let latest: InWorkInput | undefined
const keep = (input: InWorkInput): void => {
  latest = input
}
function Probe({ onInput = keep }: { onInput?: (input: InWorkInput) => void }) {
  const input = useInWorkInput({ projectId: 'alpha', sessionId: 'orch-live', claudeSessionId: null })
  useEffect(() => onInput(input))
  return null
}

afterEach(() => {
  cleanup()
  latest = undefined
  facts.treeAskedFor.length = 0
})

describe('the facts of In work', () => {
  it('a Subagent of the Orchestrator that claimed a Ticket is that Ticket\'s worker; one bound to nothing is left out', async () => {
    facts.live = [live('orch-live', 'busy')]
    facts.tree = [subagent('a-05', 'pp-05', 'running'), subagent('a-free', 'scout', 'done')]
    facts.signals = new Map([['orch-live', { found: true, session: NO_SIGNALS, subagents: [{ agentId: 'a-05', signals: claimed(5) }] }]])
    render(<Probe />)
    await act(async () => undefined)
    // The Subagents the tab Session shows: of the same Session.
    expect(facts.treeAskedFor.at(-1)).toBe('orch-live')
    expect(latest!.subagents).toEqual([{ agentId: 'a-05', name: 'pp-05', ticket: { epic: 'worfy-memory', num: 5 }, running: true }])
    // The Orchestrator is the conversation beside the panel, not a Session of In work.
    expect(latest!.sessions).toEqual([])
  })

  it('the other live Sessions, but the Orchestrator by any id it goes by: their Ticket, their title, whether their turn goes', async () => {
    facts.nodes = [{ id: 'orch', kind: 'orchestrator', data: { sessionId: 'orch-saved' } }]
    facts.live = [live('orch-live', 'busy'), live('orch-saved', 'busy'), live('own-6', 'idle'), live('free', 'busy')]
    facts.history = [
      { sessionId: 'own-6', title: 'Ticket 6 by hand' },
      { sessionId: 'free', title: 'Look at the logs' },
    ]
    facts.tree = []
    facts.signals = new Map([['own-6', { found: true, session: claimed(6), subagents: [] }]])
    render(<Probe />)
    await act(async () => undefined)
    expect(latest!.sessions).toEqual([
      { sessionId: 'own-6', title: 'Ticket 6 by hand', busy: false, ticket: { epic: 'worfy-memory', num: 6 } },
      { sessionId: 'free', title: 'Look at the logs', busy: true, ticket: null },
    ])
  })

  it('the Epic a Run of Autopilot drives; none once the Run stopped', async () => {
    facts.live = []
    facts.autopilot = { projectId: 'alpha', revision: 1, epic: 'worfy-memory', status: 'running' }
    const first = render(<Probe />)
    await act(async () => undefined)
    expect(latest!.autopilotEpic).toBe('worfy-memory')
    first.unmount()
    facts.autopilot = { projectId: 'alpha', revision: 2, epic: 'worfy-memory', status: 'stopped' }
    render(<Probe />)
    await act(async () => undefined)
    expect(latest!.autopilotEpic).toBeNull()
  })
})
