// The sign-in with OAuth on worfy's screens (worfy-polish tickets 364, 376): a Project's Integrations, Settings →
// Integrations, Add integration and the popover of the chip «MCP n/m» all run it through useSignIns() and show the same
// lines while the person is away in the browser (SignInLines.tsx). Sign in opens the default browser of the Project's Machine; «Use a
// worfy window» is the second way, with cookies of its own.
//
// Main runs one sign-in per Integration and answers when it ends, up to 10 minutes later. The link to a Linked machine
// waits 30 seconds for an answer (src/main/link/connection.ts), so a call it cut short is asked again as
// integrations.signInFollow, which starts nothing and answers how that same sign-in ends. A screen that finds one going
// on in a status (`signingIn`) follows it the same way.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { IntegrationSignIn } from '../../shared/integrations/types'
import { failureReason, handlerFailure, type IpcResult } from '../../shared/ipc/channels'
import type { SignInVia } from '../../shared/ipc/integrations'
import { LINK_LOST_ANSWER, LINK_NO_ANSWER, LINK_UNREACHABLE } from '../../shared/ipc/linked'
import { readableReason, type invoke } from '../ipc'

type Call = typeof invoke

/** How a sign-in ended for the screen; `cancelled` — by this screen's own Cancel or Sign out, which needs no reason. */
export type SignInOutcome = { state: 'signed-in'; signIn: IntegrationSignIn } | { state: 'failed'; reason: string } | { state: 'cancelled' }

/** Why the last sign-in of an Integration failed, and the way it went. */
export interface SignInProblem {
  via: SignInVia
  reason: string
}

/** The reason in `error` of a call of `channel`: main's own words, or that the other Machine, by name, gave no answer. */
export function integrationReason(channel: string, error: string): string {
  const lost = LINK_UNREACHABLE.exec(error)?.[1]
  if (lost !== undefined) return `The connection to ${lost} was lost.`
  return LINK_NO_ANSWER.test(error) ? `${readableReason(error)}.` : failureReason(channel, error)
}

/** The same of a sign-in: one whose answer the link lost may go on there. */
function signInReason(channel: string, error: string): string {
  const reason = integrationReason(channel, error)
  return LINK_LOST_ANSWER.test(error) ? `${reason} The sign-in may still go on there.` : reason
}

interface Entry {
  via: SignInVia
  projectId: string
  /** This screen asked for its end. */
  ending: boolean
  outcome: Promise<SignInOutcome>
}

export interface SignIns {
  /** The way of each sign-in that goes on, by the Integration's id. */
  running: Readonly<Record<string, SignInVia>>
  /** Why the last one of each failed, by the Integration's id, until the next. */
  problems: Readonly<Record<string, SignInProblem>>
  /** Whether this screen knows a sign-in of `id` to go on. */
  goesOn(id: string): boolean
  /** Signs in; the other way than the one that goes on takes its place. Answers when the last of them ended. */
  signIn(projectId: string, id: string, via: SignInVia): Promise<SignInOutcome>
  /** Follows the sign-in that main says goes on (`signingIn`), started elsewhere. */
  follow(projectId: string, id: string, via: SignInVia): Promise<SignInOutcome>
  /** «Use a worfy window» of the sign-in that goes on. */
  useWindow(id: string): void
  openAgain(id: string): Promise<void>
  cancel(id: string): Promise<void>
  /** The sign-in of `id` ends by what this screen does next (Sign out): its end needs no reason. */
  expectEnd(id: string): void
  /** Forgets why sign-ins failed: the screen has read anew where they stand. */
  forgetProblems(): void
}

/** The sign-ins of one screen, its channels called through `call` (a stable function: the Machine it goes to is fixed). */
export function useSignIns(call: Call): SignIns {
  const entries = useRef(new Map<string, Entry>())
  const alive = useRef(true)
  const [running, setRunning] = useState<Readonly<Record<string, SignInVia>>>({})
  const [problems, setProblems] = useState<Readonly<Record<string, SignInProblem>>>({})
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const setProblem = useCallback((id: string, problem: SignInProblem | null): void => {
    setProblems((was) => ({ ...Object.fromEntries(Object.entries(was).filter(([key]) => key !== id)), ...(problem === null ? {} : { [id]: problem }) }))
  }, [])

  const begin = useCallback(
    (projectId: string, id: string, via: SignInVia, channel: 'integrations.signIn' | 'integrations.signInFollow'): Promise<SignInOutcome> => {
      const input = { projectId, id }
      const ask = async (entry: Entry): Promise<SignInOutcome> => {
        let asked: string = channel
        let result: IpcResult<{ signIn: IntegrationSignIn }> = channel === 'integrations.signIn' ? await call(channel, { ...input, via }) : await call(channel, input)
        // The link stopped waiting and the sign-in goes on there: the same one again, as long as the screen shows it.
        while (!result.ok && LINK_NO_ANSWER.test(result.error) && alive.current && entries.current.get(id) === entry) {
          const again = await call('integrations.signInFollow', input)
          // A build before ticket 376 has no such channel: what the link said stays the answer.
          if (!again.ok && !LINK_LOST_ANSWER.test(again.error) && !again.error.startsWith(handlerFailure('integrations.signInFollow', ''))) break
          asked = 'integrations.signInFollow'
          result = again
        }
        // Another way took its place: that one's end is the answer.
        const now = entries.current.get(id)
        if (now !== undefined && now !== entry) return now.outcome
        entries.current.delete(id)
        setRunning((was) => Object.fromEntries(Object.entries(was).filter(([key]) => key !== id)))
        const reason = result.ok || entry.ending ? null : signInReason(asked, result.error)
        setProblem(id, reason === null ? null : { via, reason })
        if (result.ok) return { state: 'signed-in', signIn: result.value.signIn }
        if (reason === null) return { state: 'cancelled' }
        return { state: 'failed', reason }
      }
      const entry: Entry = { via, projectId, ending: false, outcome: Promise.resolve({ state: 'cancelled' }) }
      entries.current.set(id, entry)
      setRunning((was) => ({ ...was, [id]: via }))
      setProblem(id, null)
      entry.outcome = ask(entry)
      return entry.outcome
    },
    [call, setProblem],
  )

  // The same functions as long as the screen stands: its effects depend on them.
  const actions = useMemo<Omit<SignIns, 'running' | 'problems'>>(() => {
    /** A button of the sign-in that goes on whose call failed says why beside it; the sign-in goes on. */
    const press = async (id: string, channel: 'integrations.signInOpenAgain' | 'integrations.signInCancel'): Promise<boolean> => {
      const entry = entries.current.get(id)
      if (entry === undefined) return false
      const result = await call(channel, { projectId: entry.projectId, id })
      if (entries.current.get(id) === entry) setProblem(id, result.ok ? null : { via: entry.via, reason: integrationReason(channel, result.error) })
      return result.ok
    }
    return {
      goesOn: (id) => entries.current.has(id),
      signIn: (projectId, id, via) => begin(projectId, id, via, 'integrations.signIn'),
      follow: (projectId, id, via) => begin(projectId, id, via, 'integrations.signInFollow'),
      useWindow: (id) => {
        const entry = entries.current.get(id)
        if (entry !== undefined) void begin(entry.projectId, id, 'window', 'integrations.signIn')
      },
      openAgain: async (id) => void (await press(id, 'integrations.signInOpenAgain')),
      cancel: async (id) => {
        const entry = entries.current.get(id)
        if (entry === undefined) return
        entry.ending = true
        // Refused or lost: the sign-in goes on, and an end of it later has its reason.
        if (!(await press(id, 'integrations.signInCancel'))) entry.ending = false
      },
      expectEnd: (id) => {
        const entry = entries.current.get(id)
        if (entry !== undefined) entry.ending = true
      },
      forgetProblems: () => setProblems({}),
    }
  }, [begin, call, setProblem])
  return { running, problems, ...actions }
}
