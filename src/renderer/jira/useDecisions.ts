// What the person decides on the Scoping screen (worfy-jira ticket 09): shown at once, kept by main one write after another.
// The rules are the same on both sides (src/shared/jira/plan-state.ts), so what is shown is what main will keep. A write says
// which state the person decided on. When another window changed it meanwhile, main refuses the write: the screen then takes
// the state of now, says what is different and what was not kept, and the person decides again.
import { useEffect, useRef, useState } from 'react'
import { answerText, decided, differences, storyName, type Decisions, type PlanChange } from '../../shared/jira/plan-state'
import type { Research } from '../../shared/jira/scoping'
import type { TriageView } from '../../shared/jira/triage'
import { invoke, readableReason } from '../ipc'
import { showToast } from '../toast/toasts'
import { settleOwnWords } from './own-words'

/** Why a decision was not kept, and which. */
export interface NotKept {
  /** Null: another window was faster; `changes` says what it changed. */
  failure: string | null
  changes: readonly string[]
  lost: readonly string[]
}

interface State {
  research: Research
  decisions: Decisions
}

const lostText = (research: Research, change: PlanChange): string[] =>
  change.do === 'leave'
    ? [change.out ? `Leave ${storyName(research, change.story)} out of the plan.` : `Take ${storyName(research, change.story)} into the plan.`]
    : change.answers.map(({ question, answer }) => `Question ${research.questions.findIndex(({ id }) => id === question) + 1}: ${answerText(answer)}`)

/** The questions `change` answers in the person's own words. */
const inOwnWords = (change: PlanChange): string[] => (change.do === 'answer' ? change.answers.flatMap(({ question, answer }) => (answer.kind === 'other' ? [question] : [])) : [])

/** `epic`: its key, for the words. `state`: what main has. `onView`: main said what holds now. */
export function useDecisions(one: { projectId: string; id: string }, epic: string, state: State, onView: (view: TriageView) => void) {
  // What main has not said yes to yet, the oldest first.
  const [waiting, setWaiting] = useState<readonly PlanChange[]>([])
  const [notKept, setNotKept] = useState<NotKept | null>(null)
  const queue = useRef<readonly PlanChange[]>([])
  const sending = useRef(false)
  /** The state the first of `queue` was decided on: that of the screen, and after an own write what it made. */
  const seen = useRef(state)
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])

  const setQueue = (next: readonly PlanChange[]): void => {
    queue.current = next
    setWaiting(next)
  }
  const drop = (failure: string | null, changes: readonly string[]): void => {
    const lost = queue.current.flatMap((change) => lostText(seen.current.research, change))
    settleOwnWords(one, queue.current.flatMap(inOwnWords), false)
    setQueue([])
    setNotKept({ failure, changes, lost })
    // The screen that says it is not there any more.
    if (gone.current) showToast({ kind: 'error', key: `jira-not-kept ${one.id}`, text: `${epic}: worfy did not keep this. ${lost.map((each) => each.replace(/\.?$/u, '.')).join(' ')} The reason: ${failure ?? 'something changed in another window or by a new Research.'}` })
  }
  const send = async (): Promise<void> => {
    if (sending.current) return
    sending.current = true
    for (let change = queue.current[0]; change !== undefined; change = queue.current[0]) {
      const { research, decisions } = seen.current
      const answer = await invoke('jira.decide', { ...one, seen: { revision: decisions.revision, madeAt: research.madeAt }, change })
      if (!answer.ok) {
        drop(readableReason(answer.error), [])
        break
      }
      const { kept, view } = answer.value
      const { research: nowResearch, decisions: nowDecisions } = view.result ?? {}
      const now = nowResearch === undefined || nowDecisions === undefined ? null : { research: nowResearch, decisions: nowDecisions }
      if (!kept || now === null) drop(null, now === null ? [] : differences(seen.current, now))
      else {
        seen.current = now
        setQueue(queue.current.slice(1))
        settleOwnWords(one, inOwnWords(change), true)
      }
      // The person may be at another epic by now. What they answered here is written all the same.
      if (!gone.current) onView(view)
    }
    sending.current = false
  }

  return {
    decisions: waiting.reduce((now, change) => decided(now, state.research, change) ?? now, state.decisions),
    decide: (change: PlanChange): void => {
      if (queue.current.length === 0) seen.current = state
      const last = queue.current.at(-1)
      // Arrow keys go over the options one by one: of those that still wait behind the write on its way only the last one counts.
      const over = queue.current.length > 1 && last?.do === 'answer' && change.do === 'answer' && last.answers.length === 1 && change.answers.length === 1 && last.answers[0]?.question === change.answers[0]?.question
      setQueue([...(over ? queue.current.slice(0, -1) : queue.current), change])
      setNotKept(null)
      void send()
    },
    notKept,
    forget: () => setNotKept(null),
  }
}
