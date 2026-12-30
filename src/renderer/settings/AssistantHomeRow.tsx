// Where the Assistant works (worfy-assistant-home ticket 05; ADR-0129): the top of Settings → Assistant while a machine is
// linked. Without a pair each Linked machine has «Use one for both…»; a pair has where its Assistant runs, the button that
// moves it and «Separate…». Main says why a button does not work now (`assistant.pair`), and the reason stands beside it;
// a click asks first, and main holds it to the same reasons again. A dialog tells of the pair as it was when it opened, so
// it closes once that is another one, and a toast says why. Where a pair that was not made turned the Assistant off, a row
// says so, with a button that turns it on (worfy-polish ticket 591).
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { movingNote, offForNote, pairSeenOf, type PairChange, type PairView } from '../../shared/assistant/pair'
import { turnOnHere } from '../assistant/useAssistant'
import { invoke, readableReason } from '../ipc'
import { MachineDialogFrame } from '../machines/ChangeAddressDialog'
import { dialogStyles } from '../machines/machine-dialogs'
import { Button } from '../theme/Button'
import { showToast } from '../toast/toasts'
import { SettingRow } from './controls'
import { SettingsShownContext, SHOWN_WHOLE, useSettingsShown } from './search'
import { PAIR_ROW } from './useAssistantSettings'

/** What a click asks before it is done. */
interface Question {
  change: PairChange
  title: string
  lines: string[]
  yes: string
}

type Pair = NonNullable<PairView['pair']>

/** The key of what is said of a dialog that is gone. */
const PAIR_TOAST = 'assistant-settings:pair'

/** `on`: whether the Assistant works on this Machine, which is then that of both. */
function joinQuestion({ self, on }: PairView, machine: { id: string; name: string }): Question {
  const other = `${machine.name}'s own turns off, and its rules are put aside`
  return {
    change: { op: 'join', machineId: machine.id },
    title: `Use one Assistant for this ${self} and ${machine.name}?`,
    lines: [on ? `This ${self}'s Assistant takes over. ${other}` : `${other}. This ${self}'s Assistant is off, so none works until you turn it on here`, `Uses the Claude login and connectors of this ${self}`],
    yes: 'Use one for both',
  }
}

function moveQuestion(self: string, pair: Pair): Question {
  const { here, machine: { name } } = pair
  const to = here ? name : `this ${self}`
  return {
    change: { op: 'move', seen: pairSeenOf(pair) },
    title: here ? `Move Assistant to ${name}?` : `Run Assistant on this ${self}?`,
    lines: [`Uses the Claude login and connectors of ${to}`, 'The chat stays on screen; the Assistant remembers its notes, not every word'],
    yes: here ? `Move to ${name}` : 'Run here',
  }
}

function separateQuestion(self: string, pair: Pair): Question {
  const { here, machine: { name } } = pair
  return {
    change: { op: 'separate', seen: pairSeenOf(pair) },
    title: `Separate this ${self} and ${name}?`,
    lines: [here ? `It stays on this ${self}. ${name}'s own Assistant is off until you turn it on` : `It stays on ${name}. This ${self}'s own Assistant is off until you turn it on`],
    yes: 'Separate',
  }
}

/** Why the dialog of `change` tells of what is no longer so; null: it still is. */
function whyStale(change: PairChange, { pair, machines }: PairView): string | null {
  if (change.op === 'join' && pair === null) return machines.some((machine) => machine.id === change.machineId) ? null : 'The question was closed: the machine is not linked any more'
  if (change.op !== 'join' && pair !== null) {
    const [then, now] = [change.seen, pairSeenOf(pair)]
    if (then.machineId === now.machineId && then.here === now.here && then.version === now.version) return null
  }
  return 'The question was closed: where the Assistant works has changed'
}

/** Cancel does nothing; the other button has main do it (`onAsked`), and a refusal (`onRefused`) stays in the window. */
function PairDialog({ question, onClose, onAsked, onRefused }: { question: Question; onClose: () => void; onAsked: () => void; onRefused: () => void }): ReactElement {
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  // Null: main has not said yet what the two machines keep apart.
  const [notes, setNotes] = useState<string[] | null>(question.change.op === 'move' ? null : [])
  const cancel = useRef<HTMLButtonElement>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const moves = question.change.op === 'move'
  useEffect(() => {
    if (!moves) return
    let live = true
    void invoke('assistant.pairNotes').then((result) => {
      if (live) setNotes(result.ok ? result.value.notes : [`What each machine keeps for itself could not be read: ${readableReason(result.error)}`])
    })
    return () => {
      live = false
    }
  }, [moves])

  const go = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    onAsked()
    const result = await invoke('assistant.pairChange', question.change)
    const refused = result.ok ? null : readableReason(result.error)
    if (!open.current) {
      // The pair changed first, and the window closed with it as with the person's own change.
      if (refused !== null) showToast({ kind: 'error', key: PAIR_TOAST, text: refused })
      return
    }
    setBusy(false)
    if (refused === null) return onClose()
    onRefused()
    setError(refused)
  }

  return (
    <MachineDialogFrame title={question.title} testId="assistant-pair-dialog" onClose={onClose} initialFocus={() => cancel.current}>
      <ul className="w-asst-pair__lines">
        {[...question.lines, ...(notes ?? [])].map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {error === undefined ? null : (
        <p role="alert" className="w-asst-pair__error">
          {error}
        </p>
      )}
      <div style={dialogStyles.actions}>
        <span style={{ flex: 1 }} />
        <Button ref={cancel} onClick={onClose}>
          Cancel
        </Button>
        {/* Not before the notes are there: one of them may be why the person says no. */}
        <Button variant="primary" className="w-asst-pair__named" disabled={busy || notes === null} onClick={() => void go()}>
          {question.yes}
        </Button>
      </div>
    </MachineDialogFrame>
  )
}

export function AssistantHomeRow({ view }: { view: PairView | null }): ReactElement | null {
  const [question, setQuestion] = useState<Question | null>(null)
  const found = useSettingsShown().shows(PAIR_ROW)
  /** Why the last dialog closed by itself. */
  const [stale, setStale] = useState<{ why: string } | null>(null)
  const row = useRef<HTMLDivElement>(null)
  /** The person said «yes», and main has not refused it. */
  const own = useRef(false)
  const gone = question === null || view === null ? null : whyStale(question.change, view)
  if (gone !== null) {
    setQuestion(null)
    setStale({ why: gone })
  }
  useEffect(() => {
    // By the person's own change it closes too, and that one shows in the row.
    if (stale !== null && !own.current) showToast({ kind: 'info', key: PAIR_TOAST, text: stale.why })
  }, [stale])
  const asks = question !== null
  useEffect(() => {
    if (asks || !own.current) return
    own.current = false
    // The button of the click goes with the change, and the focus would fall to the page.
    row.current?.focus({ preventScroll: true })
  }, [asks])
  const offFor = view?.offFor
  /** The person turned the Assistant on here: that row goes with its button. */
  const turned = useRef(false)
  useEffect(() => {
    if (offFor !== undefined || !turned.current) return
    turned.current = false
    row.current?.focus({ preventScroll: true })
  }, [offFor])
  if (view === null || (view.pair === null && view.machines.length === 0 && offFor === undefined)) return null
  const { self, pair, machines } = view
  const why =
    pair === null
      ? ''
      : pair.moving !== null
        ? movingNote({ name: pair.machine.name, online: pair.online, problem: pair.problem })
        : [...new Set([pair.move, pair.separate].filter((reason) => reason !== null))].join('. ')
  return (
    <div ref={row} tabIndex={-1} role="group" aria-label={PAIR_ROW.label} className="w-asst-pair" data-setting={PAIR_ROW.label} data-testid="settings-assistant-pair" hidden={!found}>
      {/* Its rows are named by the machines, so the search finds the block as a whole. */}
      <SettingsShownContext value={SHOWN_WHOLE}>
        {offFor === undefined ? null : (
          <SettingRow label={`Assistant is off on this ${self}`} description={offForNote(offFor)} testId="settings-assistant-pair-off">
            <Button
              onClick={() => {
                turned.current = true
                void turnOnHere().then((done) => {
                  if (!done) turned.current = false
                })
              }}
            >
              Turn on
            </Button>
          </SettingRow>
        )}
        {pair === null ? null : (
          <SettingRow
            // A screen reader says it too: that a move has begun, and where the Assistant is at its end.
            label={
              <span role="status">
                {pair.moving === null
                  ? `Assistant runs on ${pair.here ? `this ${self}` : pair.machine.name}, for this ${self} and ${pair.machine.name}`
                  : `Moving to ${pair.moving === 'there' ? pair.machine.name : `this ${self}`}`}
              </span>
            }
            // There also while it is empty: a screen reader says only what changes in a region it knows.
            description={<span role="status">{why}</span>}
            testId="settings-assistant-pair-home"
          >
            {pair.moving !== null ? null : (
              <span className="w-asst-pair__buttons">
                <Button className="w-asst-pair__named" disabled={pair.move !== null} onClick={() => setQuestion(moveQuestion(self, pair))}>
                  {pair.here ? `Move to ${pair.machine.name}` : 'Run here'}
                </Button>
                <Button disabled={pair.separate !== null} onClick={() => setQuestion(separateQuestion(self, pair))}>
                  Separate…
                </Button>
              </span>
            )}
          </SettingRow>
        )}
        {machines.map((machine) => (
          <SettingRow key={machine.id} label={`${machine.name} has its own Assistant`} description={machine.join ?? undefined} testId="settings-assistant-pair-machine">
            {pair !== null ? null : (
              <Button disabled={machine.join !== null} onClick={() => setQuestion(joinQuestion(view, machine))}>
                Use one for both…
              </Button>
            )}
          </SettingRow>
        ))}
      </SettingsShownContext>
      {question === null ? null : <PairDialog question={question} onClose={() => setQuestion(null)} onAsked={() => void (own.current = true)} onRefused={() => void (own.current = false)} />}
    </div>
  )
}
