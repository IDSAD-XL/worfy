// Stop, Stop now, Start again, Resume and Discard of the Autopilot of a Project, through the channels the window of worfy uses. The
// phone makes no state of a run up: a press waits until the computer answered and its list (data/home.ts) shows the run another
// one, and what did not work is said in words. A call that may have arrived is never sent twice: the words say that nobody
// knows, and the list says how it is once the computer is back.
import { z } from 'zod'
import { STOP_REASON_WORDS } from '../../../src/shared/asks/asks'
import type { HomeProjectShown } from '../../../src/shared/home/read'
import { autopilotDiscard, autopilotForceStop, autopilotResume, autopilotStart, autopilotStop } from '../../../src/shared/ipc/autopilot'
import { NotConnected } from '../link/computers'
import { ContractError, MaybeDone, type Transport } from '../link/transport'
import { type HomeStore, projectOf } from './home'

/** `stop` lets the Tickets in work end; `stopNow` does not. */
export type Act = 'stop' | 'stopNow' | 'start' | 'resume' | 'discard'
type Run = NonNullable<HomeProjectShown['run']>

/** What can be done with a run, the first one on the button of its strip. */
export function actsOf(run: Run): Act[] {
  if (run.cutOff) return ['resume', 'discard']
  // Without an Epic there is nothing to start again.
  if (run.status === 'stopped') return run.epic === null ? [] : ['start']
  return run.stopping ? ['stopNow'] : ['stop']
}

/** Of the answer only what may have gone wrong: how the run is, the list says. */
const answered = z.object({ status: z.string().catch(''), reason: z.string().nullable().catch(null), message: z.string().nullable().catch(null), cutOff: z.unknown().optional() })
const started = z.union([z.object({ runningElsewhere: z.object({ message: z.string().min(1) }) }), answered])
const CHANNELS = {
  stop: { ...autopilotStop, output: answered },
  stopNow: { ...autopilotForceStop, output: answered },
  resume: { ...autopilotResume, output: answered },
  discard: { ...autopilotDiscard, output: answered },
}

/** Why the act did not do what its button says; empty when it did. The words of worfy's window. */
export function answerWords(act: Act, answer: z.output<typeof started>): string {
  if ('runningElsewhere' in answer) return answer.runningElsewhere.message
  const { status, reason, message, cutOff } = answer
  if (act === 'start' && status === 'stopped') return `Autopilot did not start: ${message ?? (STOP_REASON_WORDS as Record<string, string>)[reason ?? ''] ?? 'the computer does not say why'}`
  if (act === 'resume' && cutOff !== undefined && message !== null) return `Autopilot did not resume: ${message}`
  return ''
}

/** Of a call that failed. `name`: the computer. */
export function errorWords(error: unknown, name: string): string {
  if (error instanceof NotConnected) return `Not sent: ${name} is not connected. Nothing was changed`
  if (error instanceof MaybeDone || error instanceof ContractError) return `${name} did not say whether it was done. Once it is connected, this page shows how the run is`
  return error instanceof Error ? error.message : String(error)
}

export interface Doing {
  /** What was pressed and is not answered yet. */
  act: Act | null
  /** What did not work, until the next press, until the run is another one, or until the page is left. */
  problem: string
}
const NOTHING: Doing = { act: null, problem: '' }

export function createAutopilot({ transport, home, settle = 5_000 }: { transport: Transport; home: Pick<HomeStore, 'get' | 'subscribe'>; settle?: number }) {
  const doing = new Map<string, Doing>()
  /** Whether the words of a Project still hold for the run it has now. */
  const holding = new Map<string, (run: Run | null) => boolean>()
  const listeners = new Set<() => void>()
  const keyOf = (computer: string, project: string): string => `${computer} ${project}`
  const tell = (): void => {
    for (const listener of listeners) listener()
  }
  const runOf = (computer: string, project: string): Run | null => projectOf(home.get(), computer, project)?.run ?? null
  const same = (a: Run | null, b: Run | null): boolean => JSON.stringify(a) === JSON.stringify(b)

  home.subscribe(() => {
    let changed = false
    for (const [key, { act }] of doing) {
      const [computer, project] = [key.slice(0, key.indexOf(' ')), key.slice(key.indexOf(' ') + 1)]
      if (act !== null || holding.get(key)?.(runOf(computer, project)) === true) continue
      changed = doing.delete(key)
    }
    if (changed) tell()
  })

  /** Resolves when the list shows the run another one than `before`, or after a while: a run that was as wanted does not change. */
  const shown = (computer: string, project: string, before: Run | null): Promise<void> =>
    new Promise((done) => {
      const look = (): void => {
        if (same(runOf(computer, project), before)) return
        stop()
        clearTimeout(timer)
        done()
      }
      const stop = home.subscribe(look)
      const timer = setTimeout(() => {
        stop()
        done()
      }, settle)
      look()
    })

  return {
    get: (computer: string, project: string): Doing => doing.get(keyOf(computer, project)) ?? NOTHING,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** One press at a time for each Project; `name` is that of the computer. */
    async press(computer: string, name: string, project: string, act: Act): Promise<void> {
      const key = keyOf(computer, project)
      const before = runOf(computer, project)
      if (doing.get(key)?.act != null || (act === 'start' && (before?.epic ?? null) === null)) return
      doing.set(key, { act, problem: '' })
      tell()
      let problem: string
      let holds = (run: Run | null): boolean => same(run, before)
      try {
        const answer = act === 'start' ? await transport.call(computer, { ...autopilotStart, output: started }, { projectId: project, epic: before!.epic! }) : await transport.call(computer, CHANNELS[act], { projectId: project })
        problem = answerWords(act, answer)
        // A run that did not start may still have another reason in the list a moment later.
        if (problem !== '') holds = (run) => run?.status === 'stopped'
        else await shown(computer, project, before)
      } catch (error) {
        problem = errorWords(error, name)
      }
      holding.set(key, holds)
      if (problem === '' || !holds(runOf(computer, project))) doing.delete(key)
      else doing.set(key, { act: null, problem })
      tell()
    },
    /** The page is left: the person has read the words. */
    leave(computer: string, project: string): void {
      if (doing.get(keyOf(computer, project))?.act === null) doing.delete(keyOf(computer, project))
    },
  }
}
export type AutopilotStore = ReturnType<typeof createAutopilot>
