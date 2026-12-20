import { useCallback, useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react'
import { failureReason } from '../../../shared/ipc/channels'
import { HABIT_TEXT_MAX, MAX_ENABLED, type Habit, type HabitScope } from '../../../shared/habits'
import { invoke, windowMachine } from '../../ipc'
import { Button } from '../../theme/Button'
import { Popover } from '../../theme/kit/Popover'
import { SegmentedControl, type SegmentOption } from '../../theme/primitives'
import { SelectChevron } from '../../theme/Select'
import { useSessionProject } from '../cache-lines'
import { useHabitAsks } from './habits-asks'
import type { ComposerItemProps } from './index'
import './habits.css'

// The chip «Habits · N» next to the pickers of the input field (worfy-habits ticket 06; the epic's spec, «What we do», 4,
// and the owner's decision 3: Habits are made at the input field, not in the Project's settings). N counts the enabled
// Habits the Session's Project sees: its own and those of every Project. A press opens a popover of the kit
// (theme/kit/Popover.tsx) with every Habit — its switch, its text edited in one line (Enter saves it), its scope (this
// Project or every Project) and Remove — and a field for a new one that takes at most HABIT_TEXT_MAX characters. A
// refusal of the store (a bad text, an eleventh enabled Habit) is shown as its text in the popover.
//
// Every write goes through the `habits.*` channels (src/shared/ipc/habits.ts) to the store of main; the chip keeps no
// Habit of its own and reads the list again after each write and on each opening. The channels are `local`: a window
// of a Linked machine shows no chip, as a Session there would not get this Machine's Habits. A Session without a
// Project (none runs yet, or it is not on a Session Node or an Orchestrator) shows no chip either.
//
// «Add habit…» of the Command palette (palette/commands.ts) opens the same popover with the focus in the new Habit's
// field, through openAddHabit() (habits-asks.ts).

/** Right after the pickers (order 10) and before the Modes button (15), on the controls line. */
export const order = 11

/** Characters as the store counts them: code points, so an emoji is one. */
const length = (text: string): number => Array.from(text).length
/** A change that would make a field longer than HABIT_TEXT_MAX is refused, not cut: the field keeps what it had. */
const fits = (text: string): boolean => length(text) <= HABIT_TEXT_MAX

const SCOPES: readonly SegmentOption<HabitScope>[] = [
  { value: 'project', label: 'This Project', testId: 'habit-scope-project' },
  { value: 'all', label: 'All Projects', testId: 'habit-scope-all' },
]

interface RowProps {
  habit: Habit
  write: (channel: 'habits.update' | 'habits.remove', change: { text?: string; enabled?: boolean; scope?: HabitScope }) => void
}

/** One Habit: its switch, its text (saved with Enter, back to the saved one when the field loses the focus), its scope, Remove. */
function HabitRow({ habit, write }: RowProps) {
  // An edit holds while the saved text is the one it was made over: a saved edit gives way to the text main reports, a
  // refused one stays for another try.
  const [edit, setEdit] = useState<{ over: string; text: string } | null>(null)
  const draft = edit !== null && edit.over === habit.text ? edit.text : habit.text
  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (draft !== habit.text) write('habits.update', { text: draft })
  }
  return (
    <li className="w-habits__row" data-testid="habit-row" data-id={habit.id} data-enabled={habit.enabled ? 'true' : 'false'}>
      <input type="checkbox" className="w-habits__switch" checked={habit.enabled} aria-label={habit.enabled ? 'Turn off' : 'Turn on'} data-testid="habit-enabled" onChange={(event) => write('habits.update', { enabled: event.target.checked })} />
      <input
        type="text"
        className="w-habits__input"
        value={draft}
        aria-label="Habit"
        title={habit.text}
        data-testid="habit-text"
        onChange={(event) => {
          if (fits(event.target.value)) setEdit({ over: habit.text, text: event.target.value })
        }}
        onKeyDown={onKey}
        onBlur={() => setEdit(null)}
      />
      <SegmentedControl label="Scope" options={SCOPES} value={habit.scope} onChange={(scope) => {
          if (scope !== habit.scope) write('habits.update', { scope })
        }}
      />
      <Button variant="icon" className="w-habits__remove" aria-label="Remove habit" title="Remove" data-testid="habit-remove" icon="×" onClick={() => write('habits.remove', {})} />
    </li>
  )
}

/** The chip and its popover over the Habits Project `projectId` sees. */
function HabitsChip({ projectId }: { projectId: string }) {
  const [habits, setHabits] = useState<readonly Habit[] | null>(null)
  const [maxEnabled, setMaxEnabled] = useState(MAX_ENABLED)
  const [open, setOpen] = useState(false)
  const [fresh, setFresh] = useState('')
  const [error, setError] = useState<string | null>(null)
  const freshRef = useRef<HTMLInputElement | null>(null)

  const reload = useCallback(
    (): Promise<void> =>
      invoke('habits.list', { projectId }).then((result) => {
        if (result.ok) {
          setHabits(result.value.habits)
          setMaxEnabled(result.value.maxEnabled)
        } else setError(failureReason('habits.list', result.error))
      }),
    [projectId],
  )
  useEffect(() => {
    void reload()
  }, [reload])

  // The palette finds the chip by this count; an ask made before this chip was drawn is not one for it.
  useEffect(() => {
    useHabitAsks.setState((state) => ({ chips: state.chips + 1 }))
    return () => useHabitAsks.setState((state) => ({ chips: state.chips - 1 }))
  }, [])
  const openChange = (next: boolean): void => {
    setOpen(next)
    if (!next) return
    setError(null)
    void reload()
  }

  const asks = useHabitAsks((state) => state.asks)
  const seen = useRef(asks)
  const openAsked = useEffectEvent(() => openChange(true))
  useEffect(() => {
    if (asks === seen.current) return
    seen.current = asks
    // A frame later: the palette closes in the same press and gives the focus back first; the popover takes it after.
    const frame = requestAnimationFrame(() => openAsked())
    return () => cancelAnimationFrame(frame)
  }, [asks])

  /** One write of the store; a refusal is shown, and the list is read again either way. Resolves to whether it was done. */
  const write = async (call: Promise<{ ok: true } | { ok: false; error: string }>, channel: string): Promise<boolean> => {
    setError(null)
    const result = await call
    if (!result.ok) setError(failureReason(channel, result.error))
    await reload()
    return result.ok
  }

  const add = async (): Promise<void> => {
    if (fresh.trim() === '') return
    if (await write(invoke('habits.add', { projectId, text: fresh, scope: 'project', source: 'typed' }), 'habits.add')) setFresh('')
  }

  const rowWrite =
    (habit: Habit): RowProps['write'] =>
    (channel, change) => {
      void write(channel === 'habits.remove' ? invoke('habits.remove', { projectId, id: habit.id }) : invoke('habits.update', { projectId, id: habit.id, ...change }), channel)
    }

  const enabled = habits?.filter((habit) => habit.enabled).length ?? 0
  return (
    <span className="w-habits">
      <Popover
        open={open}
        onOpenChange={openChange}
        label="Habits"
        testId="habits-popover"
        className="w-habits__popover"
        side="top"
        align="start"
        sideOffset={8}
        initialFocus={freshRef}
        trigger={
          <button
            type="button"
            className="w-select w-select--mono"
            aria-label={`Habits: ${enabled} enabled`}
            title="Short phrases worfy adds to each of your messages in this Project"
            data-testid="habits-chip"
            data-count={enabled}
          >
            <span className="w-select__prefix">Habits ·</span> <span className="w-select__value">{habits === null ? '—' : enabled}</span>
            <SelectChevron />
          </button>
        }
      >
        <div className="w-habits__head">
          <span className="w-habits__caption">Habits</span>
          <span className="w-habits__summary w-mono" data-testid="habits-summary">
            {enabled}/{maxEnabled} on
          </span>
        </div>
        {habits !== null && habits.length > 0 ? (
          <ul className="w-habits__list">
            {habits.map((habit) => (
              <HabitRow key={habit.id} habit={habit} write={rowWrite(habit)} />
            ))}
          </ul>
        ) : null}
        <div className="w-habits__new">
          <input
            ref={freshRef}
            type="text"
            className="w-habits__input"
            value={fresh}
            placeholder="+ New habit"
            aria-label="New habit"
            data-testid="habit-new"
            onChange={(event) => {
              if (fits(event.target.value)) setFresh(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              void add()
            }}
          />
          <span className="w-habits__count w-mono" aria-live="polite" data-testid="habit-new-count">
            {length(fresh)}/{HABIT_TEXT_MAX}
          </span>
        </div>
        {error !== null ? (
          <p className="w-habits__error" role="alert" data-testid="habits-error">
            {error}
          </p>
        ) : null}
      </Popover>
    </span>
  )
}

export default function Habits({ sessionId }: ComposerItemProps) {
  const { projectId } = useSessionProject(sessionId)
  if (projectId === null || windowMachine() !== null) return null
  return <HabitsChip key={projectId} projectId={projectId} />
}
