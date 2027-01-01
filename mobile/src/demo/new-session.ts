// How a made-up computer (home.ts) begins a chat, what its chats run on, and how it interrupts one. The chat «The list of returns»
// works with two things in the background.
import type { z } from 'zod'
import type { BackgroundTask } from '../../../src/shared/agent/background-tasks'
import type { ModelOption, SessionSettings } from '../../../src/shared/agent/settings'
import type { agentConfigure, agentControls, agentInterrupt, agentModels } from '../../../src/shared/ipc/agent'
import type { HomeChat } from '../../../src/shared/ipc/home'
import type { SessionNodeView, sessionsModels } from '../../../src/shared/ipc/sessions'
import type { Around } from './chats'

/**
 * `stumbles`: the first chat is refused, and then the first setting of its model. `maybe`: the connection ends before the answer to
 * the first one, which was made. `plain`: a worfy that does not say what a new chat can run on.
 */
export type Starts = 'stumbles' | 'maybe' | 'plain'
type Answer<C extends { output: z.ZodType }> = z.input<C['output']>
type Input = Record<string, unknown>

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
const MODELS: ModelOption[] = [
  { value: null, displayName: 'Default (recommended)', efforts: LEVELS },
  { value: 'opus', displayName: 'Opus', efforts: LEVELS },
  { value: 'sonnet', displayName: 'Sonnet', efforts: ['low', 'medium', 'high'] },
]
const TASKS: BackgroundTask[] = [
  { taskId: 't1', taskType: 'local_agent', description: 'Look for other places that read the list' },
  { taskId: 't2', taskType: 'local_bash', description: 'npm test -- --watch returns' },
]

export function madeStarts(starts: Starts | undefined, chats: Record<string, (input: Input) => unknown>, { push, drop, list }: Pick<Around, 'push' | 'drop' | 'list'>) {
  const settings = new Map<string, SessionSettings>()
  const settingsOf = (session: unknown): SessionSettings => settings.get(String(session)) ?? { model: null, effort: null, permissionMode: 'default' }
  const interrupted = new Set<string>()
  const tasksOf = (session: unknown): BackgroundTask[] => (session === 'live-list' && !interrupted.has('live-list') ? TASKS : [])
  const tell = (sessionId: string, event: object): void => push('agent.event', { sessionId, event: { ...event, at: Date.now() } })
  const change = (projectId: string, nodeId: string, next: Partial<HomeChat>): void => list(projectId, (project) => ({ ...project, live: project.live.map((one) => (one.nodeId === nodeId ? { ...one, ...next } : one)) }))

  const made = new Map<string, SessionNodeView>()
  function make(projectId: string): SessionNodeView {
    const name = `new-${made.size + 1}`
    const view: SessionNodeView = { projectId, nodeId: name, vendor: 'claude', sessionId: `live-${name}`, sdkSessionId: null, state: 'starting', error: null, cwd: '/Users/user/work', model: null, version: 1 }
    made.set(name, view)
    const chat: HomeChat = { nodeId: name, sessionId: view.sessionId, sdkSessionId: `00000000-${name}`, kind: 'session', title: 'A new chat', state: 'idle', at: Date.now(), now: null, tasks: 0 }
    // The list hears of it later than who made it.
    setTimeout(() => list(projectId, (project) => ({ ...project, live: [chat, ...project.live] })), 2_500)
    return view
  }

  let [news, sets] = [0, 0]
  const channels: Record<string, (input: Input) => unknown> = {
    'sessions.new': ({ projectId }): SessionNodeView => {
      news += 1
      if (starts === 'stumbles' && news === 1) throw new Error('Claude Code is not signed in')
      const view = make(String(projectId))
      if (starts === 'maybe') drop()
      return view
    },
    'agent.controls': (input): Answer<typeof agentControls> => {
      const said = chats['agent.controls']!(input) as Answer<typeof agentControls>
      return { ...said, settings: settingsOf(input.sessionId), backgroundTasks: tasksOf(input.sessionId), ...(interrupted.has(String(input.sessionId)) ? { turn: false } : {}) }
    },
    'agent.models': (): Answer<typeof agentModels> => ({ models: MODELS }),
    'agent.configure': ({ sessionId, change: next }): Answer<typeof agentConfigure> => {
      sets += 1
      if (starts === 'stumbles' && sets === 1) throw new Error('This model is not in your plan')
      const now = { ...settingsOf(sessionId), ...(next as Partial<SessionSettings>) }
      settings.set(String(sessionId), now)
      return now
    },
    'agent.interrupt': ({ sessionId, endTasks }): Answer<typeof agentInterrupt> => {
      const session = String(sessionId)
      const tasks = tasksOf(session)
      if (typeof endTasks === 'number' && tasks.length > endTasks) throw new Error(`${tasks.length} background tasks work`)
      interrupted.add(session)
      setTimeout(() => {
        tell(session, { type: 'background_tasks', tasks: [] })
        tell(session, { type: 'state', state: 'idle', error: null })
        change('returns-shop', session.replace('live-', ''), { state: 'idle', now: 'You interrupted the turn.', tasks: 0 })
      }, 100)
      return { interrupted: true }
    },
  }
  if (starts !== 'plain') {
    channels['sessions.models'] = (): Answer<typeof sessionsModels> => ({
      defaultVendor: 'claude',
      vendors: [
        { vendor: 'claude', refusal: null, models: MODELS, efforts: LEVELS },
        { vendor: 'codex', refusal: 'Codex is not signed in', models: [], efforts: [] },
      ],
    })
  }
  return { channels, again: (nodeId: unknown): SessionNodeView | undefined => made.get(String(nodeId)) }
}
