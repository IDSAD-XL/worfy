// What the menu of an open chat does: its model and effort, and Interrupt. One for each time the menu is open. No React Native here.
//
// Interrupt goes by the rule of the window (src/renderer/session/useInterruptQuestion.tsx): what works in the background is asked
// for at each press. Without anything the turn is interrupted at once; else the person says yes to what ends too, and the
// computer gets their number (`endTasks`): it refuses when more works by then, and the person is asked anew.
//
// The agents of a turn of Codex are no background tasks: they stand in the tree that `claudeHome.subagents` answers. When that is
// not known, or whose agent it is, the person is asked too.
import { type BackgroundWork, subagentsAtWork, workOf } from '../../../src/shared/agent/background-work'
import type { ModelOption, SessionSettings } from '../../../src/shared/agent/settings'
import { agentConfigure, agentControls, agentEvent, agentInterrupt, agentModels } from '../../../src/shared/ipc/agent'
import { claudeHomeSubagents } from '../../../src/shared/ipc/claude-home'
import { orchestratorView } from '../../../src/shared/ipc/orchestrator'
import { sessionsViews } from '../../../src/shared/ipc/sessions'
import type { SubagentInfo } from '../../../src/shared/transcript/subagents'
import { UNNAMED_VENDOR } from '../../../src/shared/vendors/vendor'
import { NotConnected } from '../link/computers'
import { ContractError, MaybeDone, type Transport } from '../link/transport'
import type { ChatPlace, Chats } from './chats'

export interface ChatMenu {
  /** null: not read yet. */
  settings: SessionSettings | null
  models: readonly ModelOption[] | null
  /** A turn runs or waits for an answer: what Interrupt stops. null: this worfy does not say. */
  turn: boolean | null
  /** null: this worfy does not say what works in the background. */
  work: BackgroundWork | null
  /** Nobody said which agents of the turn work: `work` does not have them. */
  blind: boolean
  /** Why the chat could not be read. */
  problem: string
  /** A change of the model or the effort is on its way, and why the last one did not count. */
  setting: boolean
  refusal: string
  /** `asks`: the person is asked. `unknown`: no answer came, and nothing is sent again. `over`: it was interrupted, or there was nothing. */
  interrupt: 'no' | 'reading' | 'asks' | 'sending' | 'over' | 'failed' | 'unknown'
  /** What the last press on Interrupt came to, in words. */
  said: string
}
const EMPTY: ChatMenu = { settings: null, models: null, turn: null, work: null, blind: false, problem: '', setting: false, refusal: '', interrupt: 'no', said: '' }
export const MAYBE_INTERRUPTED = 'The connection was lost. Nobody knows whether the turn was interrupted: look at the chat'
/** How long a press waits for the agents of a turn, as the window waits for main; then the person is asked without them. */
const AGENTS_WAIT_MS = 2_000
/** The tree of a Vendor whose agents main follows; Claude Code has none there. */
const subagents = { ...claudeHomeSubagents, output: claudeHomeSubagents.output.pick({ tree: true }) }

const why = (error: unknown): string => (error instanceof NotConnected ? 'Not connected: nothing was sent' : error instanceof Error ? error.message : String(error))

export function createChatMenu({ transport, chats }: { transport: Transport; chats: Pick<Chats, 'live' | 'root'> }, at: ChatPlace) {
  const { computer, project, node } = at
  let view = EMPTY
  let vendor: string | null = null
  const listeners = new Set<() => void>()
  function set(next: Partial<ChatMenu>): void {
    view = { ...view, ...next }
    for (const listener of listeners) listener()
  }
  /** The id of the Session may change while the menu is open. */
  function live(): string {
    const id = chats.live(at)
    if (id === null) throw new Error('This chat is closed')
    return id
  }

  /** The agents of the running turn. Those of Claude Code are background tasks; null: nobody knows them. */
  async function readAgents(): Promise<readonly SubagentInfo[] | null> {
    if (vendor === UNNAMED_VENDOR) return []
    const root = chats.root(at)
    if (vendor === null || root === null) return null
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), AGENTS_WAIT_MS)))
    const answer = await Promise.race([transport.call(computer, subagents, { projectRoot: root, sessionId: live() }).catch(() => null), late])
    clearTimeout(timer)
    return answer?.tree === undefined ? null : subagentsAtWork(answer.tree)
  }
  async function readControls(): Promise<void> {
    const [{ settings, backgroundTasks, turn }, agents] = await Promise.all([transport.call(computer, agentControls, { sessionId: live() }), readAgents()])
    set({ settings, turn: turn ?? null, work: backgroundTasks === undefined ? null : workOf(backgroundTasks, agents ?? [], vendor), blind: agents === null })
  }
  /** Whose agent it is: it decides who tells of its agents, and only of Claude Code it is known that an Interrupt ends them. */
  async function readVendor(): Promise<void> {
    const { views } = await transport.call(computer, sessionsViews, { projectId: project })
    const mine = views.find(({ nodeId }) => nodeId === node) ?? (node === null ? null : (await transport.call(computer, orchestratorView, { nodeId: node })).view)
    if (mine !== null) vendor = mine.vendor ?? UNNAMED_VENDOR
  }

  async function send(endTasks: number | undefined): Promise<void> {
    set({ interrupt: 'sending', said: '' })
    try {
      const { interrupted } = await transport.call(computer, agentInterrupt, { sessionId: live(), ...(endTasks === undefined ? {} : { endTasks }) })
      set({ interrupt: 'over', said: interrupted ? '' : 'Nothing worked any more: there was nothing left to interrupt' })
    } catch (error) {
      // An answer nobody understands is an answer.
      if (error instanceof ContractError) return set({ interrupt: 'over' })
      if (error instanceof MaybeDone) return set({ interrupt: 'unknown', said: MAYBE_INTERRUPTED })
      await readControls().catch(() => undefined)
      // More works than the person said yes to.
      const more = endTasks !== undefined && view.work !== null && view.work.tasks > endTasks
      set({ interrupt: more ? 'asks' : 'failed', said: more ? '' : why(error) })
    }
  }

  return {
    get: (): ChatMenu => view,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** Reads what the menu shows. Once for each connection. */
    async read(): Promise<void> {
      try {
        // Without it the question says "may stop".
        await readVendor().catch(() => undefined)
        await readControls()
        const { models } = await transport.call(computer, agentModels, { sessionId: live() })
        set({ models, problem: '' })
      } catch (error) {
        set({ problem: why(error) })
      }
    },
    /** Hears what changes meanwhile; returns what ends it. */
    follow(): () => void {
      return transport.on(computer, agentEvent, ({ sessionId, event }) => {
        if (sessionId !== chats.live(at)) return
        if (event.type === 'settings') set({ settings: event.settings })
        else if (event.type === 'background_tasks' || event.type === 'state') void readControls().catch(() => undefined)
      })
    },
    async configure(change: { model?: string | null; effort?: string | null }): Promise<void> {
      if (view.setting) return
      set({ setting: true, refusal: '' })
      try {
        set({ settings: await transport.call(computer, agentConfigure, { sessionId: live(), change }) })
      } catch (error) {
        set({ refusal: error instanceof MaybeDone ? 'The connection was lost. What is marked here is what the computer said last' : why(error) })
        // What is marked is what the computer has, whatever became of the press.
        await readControls().catch(() => undefined)
      }
      set({ setting: false })
    },
    async interrupt(): Promise<void> {
      if (view.interrupt !== 'no' && view.interrupt !== 'failed') return
      set({ interrupt: 'reading', said: '' })
      try {
        if (vendor === null) await readVendor().catch(() => undefined)
        await readControls()
      } catch (error) {
        return set({ interrupt: 'failed', said: why(error) })
      }
      if (view.work !== null && !view.blind && view.work.items.length === 0) return send(0)
      set({ interrupt: 'asks' })
    },
    /** The person agreed to end what works: that much, and no more. */
    async agree(): Promise<void> {
      if (view.interrupt === 'asks') await send(view.work?.tasks)
    },
  }
}
export type ChatMenuStore = ReturnType<typeof createChatMenu>
