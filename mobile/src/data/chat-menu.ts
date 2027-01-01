// What the menu of an open chat does: its model and effort, and Interrupt. One for each time the menu is open. No React Native here.
//
// Interrupt goes by the rule of the window (src/renderer/session/useInterruptQuestion.tsx): what works in the background is asked
// for at each press. Without anything the turn is interrupted at once; else the person says yes to what ends too, and the
// computer gets their number (`endTasks`): it refuses when more works by then, and the person is asked anew.
import { type BackgroundWork, workOf } from '../../../src/shared/agent/background-work'
import type { ModelOption, SessionSettings } from '../../../src/shared/agent/settings'
import { agentConfigure, agentControls, agentEvent, agentInterrupt, agentModels } from '../../../src/shared/ipc/agent'
import { orchestratorView } from '../../../src/shared/ipc/orchestrator'
import { sessionsViews } from '../../../src/shared/ipc/sessions'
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
const EMPTY: ChatMenu = { settings: null, models: null, turn: null, work: null, problem: '', setting: false, refusal: '', interrupt: 'no', said: '' }
export const MAYBE_INTERRUPTED = 'The connection was lost. Nobody knows whether the turn was interrupted: look at the chat'

const why = (error: unknown): string => (error instanceof NotConnected ? 'Not connected: nothing was sent' : error instanceof Error ? error.message : String(error))

export function createChatMenu({ transport, chats }: { transport: Transport; chats: Pick<Chats, 'live'> }, at: ChatPlace) {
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

  async function readControls(): Promise<void> {
    const { settings, backgroundTasks, turn } = await transport.call(computer, agentControls, { sessionId: live() })
    set({ settings, turn: turn ?? null, work: backgroundTasks === undefined ? null : workOf(backgroundTasks, [], vendor) })
  }
  /** Whose agent it is: only of Claude Code it is known that an Interrupt ends its background work. */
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
        await readControls()
      } catch (error) {
        return set({ interrupt: 'failed', said: why(error) })
      }
      if (view.work !== null && view.work.items.length === 0) return send(0)
      set({ interrupt: 'asks' })
    },
    /** The person agreed to end what works: that much, and no more. */
    async agree(): Promise<void> {
      if (view.interrupt === 'asks') await send(view.work?.tasks)
    },
  }
}
export type ChatMenuStore = ReturnType<typeof createChatMenu>
