import { useCallback, useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react'
import { failureReason } from '../../shared/ipc/channels'
import { HABIT_TEXT_MAX, MAX_ENABLED, type Habit, type HabitScope, type HabitSource } from '../../shared/habits'
import { invoke, subscribe, windowMachine } from '../ipc'
import { Button } from '../theme/Button'
import { Popover } from '../theme/kit/Popover'
import { SegmentedControl, type SegmentOption } from '../theme/primitives'
import { SelectChevron } from '../theme/Select'
import { chipShown, useHabitAsks } from './habits-asks'
import './habits-chip.css'

// The chip «Habits · N» at the end of the pickers of the input field (worfy-habits ticket 06; the epic's spec, «What we do», 4,
// and the owner's decision 3: Habits are made at the input field, not in the Project's settings). N counts the enabled
// Habits the Session's Project sees: its own and those of every Project. A press opens a popover of the kit
// (theme/kit/Popover.tsx) with every Habit — its switch, its text edited in one line (Enter saves it), its scope (this
// Project or every Project) and Remove — and a field for a new one that takes at most HABIT_TEXT_MAX characters. A
// refusal of the store (a bad text, an eleventh enabled Habit) is shown as its text in the popover.
//
// Every write goes through the `habits.*` channels (src/shared/ipc/habits.ts) to the store of main; the chip keeps no
// Habit of its own and reads the list again after each write, on each opening, and when main says a write went through
// elsewhere (`habits.changed`: this Project's file, or every Project's). The channels are `local`: a window
// of a Linked machine shows no chip, as a Session there would not get this Machine's Habits. A Session without a
// Project (none runs yet, or it is not on a Session Node or an Orchestrator) shows no chip either.
//
// «Add habit…» of the Command palette (palette/commands.ts) opens the same popover with the focus in the new Habit's
// field, through openAddHabit() (habits-asks.ts). «Don't ask this again» on a question of the agent (DontAskAgain.tsx,
// ticket 07) opens it too, through openHabitDraft(), with the draft in that field: a Habit of this Project, from a
// question. The draft is saved only by the owner's Enter, as anything typed there; a draft longer than HABIT_TEXT_MAX (the
// question itself, when no phrase was drafted) takes edits that shorten it, and the store says why it is refused.
//
// The chip stands inside the pickers (composer/Pickers.tsx), after Permissions, not as an item of the bar of its own: the
// bar counts the pickers as 420 px wherever it breaks into lines (session.css, `.w-composer__item[data-item='Pickers']`),
// so the chip takes no room the line had for Modes and Send, and a narrow line cuts the model's value first. Its
// caption «Habits ·» goes with the permission mode's, the last of the pickers' captions (habits-chip.css): the number,
// the tooltip and the name of the button stay. As an item
// of its own it put Send on a line of its own in the 1280 px window on Windows (test/e2e/session-controls.spec.ts).
// A Product Session's field shows no pickers, and so no chip either.

/** Characters as the store counts them: Unicode code points, so most emoji count as one. */
const length = (text: string): number => Array.from(text).length
/**
 * A change that would make a field longer than HABIT_TEXT_MAX is refused, not cut: the field keeps what it had. One that
 * shortens a field already past it (a draft made of a long question) is taken.
 */
const fits = (text: string, was = ''): boolean => length(text) <= HABIT_TEXT_MAX || length(text) < length(was)

const SCOPES: readonly SegmentOption<HabitScope>[] = [
  { value: 'project', label: 'This Project', testId: 'habit-scope-project' },
  { value: 'all', label: 'All Projects', testId: 'habit-scope-all' },
]

interface RowProps {
  habit: Habit
  /** Enabled, but past the first MAX_ENABLED enabled ones: the store leaves it out of the message (store.ts, enabledFor). */
  over: string | null
  /** Resolves to whether the store did it; false too when another write was still on its way and this one was not sent. */
  write: (channel: 'habits.update' | 'habits.remove', change: { text?: string; enabled?: boolean; scope?: HabitScope }) => Promise<boolean>
}

/** One Habit: its switch, its text (saved with Enter, back to the saved one when the field loses the focus), its scope, Remove. */
function HabitRow({ habit, over, write }: RowProps) {
  // An edit holds while the saved text is the one it was made over and until the store took it: a refused one stays for
  // another try.
  const [edit, setEdit] = useState<{ over: string; text: string } | null>(null)
  const draft = edit !== null && edit.over === habit.text ? edit.text : habit.text
  const onKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    // The store saves the text trimmed: spaces at the ends alone are no change.
    if (draft.trim() === habit.text) {
      setEdit(null)
      return
    }
    void write('habits.update', { text: draft }).then((done) => {
      if (done) setEdit(null)
    })
  }
  return (
    <li className="w-habits__row" data-testid="habit-row" data-id={habit.id} data-enabled={habit.enabled ? 'true' : 'false'} data-over={over === null ? undefined : 'true'} title={over ?? undefined}>
      <input type="checkbox" className="w-habits__switch" checked={habit.enabled} aria-label={habit.enabled ? 'Turn off' : 'Turn on'} data-testid="habit-enabled" onChange={(event) => void write('habits.update', { enabled: event.target.checked })} />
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
          if (scope !== habit.scope) void write('habits.update', { scope })
        }}
      />
      <Button variant="icon" className="w-habits__remove" aria-label="Remove habit" title="Remove" data-testid="habit-remove" icon="×" onClick={() => void write('habits.remove', {})} />
      {over !== null ? (
        <span className="w-habits__over" data-testid="habit-over">
          {over}
        </span>
      ) : null}
    </li>
  )
}

/** The chip and its popover over the Habits Project `projectId` sees. */
function HabitsChip({ projectId }: { projectId: string }) {
  const [habits, setHabits] = useState<readonly Habit[] | null>(null)
  const [maxEnabled, setMaxEnabled] = useState(MAX_ENABLED)
  const [open, setOpen] = useState(false)
  const [fresh, setFresh] = useState('')
  /** Where the text of the new Habit's field came from: typed, or a draft from a question until the field is emptied. */
  const source = useRef<HabitSource>('typed')
  const [error, setError] = useState<string | null>(null)
  const freshRef = useRef<HTMLInputElement | null>(null)
  /** A write is on its way: another press (a second Enter, a second click of a switch) sends nothing until it is answered. */
  const writing = useRef(false)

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
  // A write made elsewhere (worfy-polish 254): another chip of this Project, «Don't ask this again», or a Habit of every
  // Project changed in a chip of another Project. main says which file changed; the list is read again, nothing written.
  useEffect(() => {
    return subscribe('habits.changed', (change) => {
      if (change.scope === 'all' || change.projectId === projectId) void reload()
    })
  }, [projectId, reload])

  // The palette finds the chip by this count; an ask made before this chip was drawn is not one for it.
  useEffect(() => {
    return chipShown(projectId)
  }, [projectId])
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

  // A draft from a question of the agent (ticket 07) for this chip's Project: into the new Habit's field, not saved.
  const draft = useHabitAsks((state) => state.draft)
  const seenDraft = useRef(draft?.seq ?? 0)
  const openDraft = useEffectEvent((text: string) => {
    setFresh(text)
    source.current = 'question'
    openChange(true)
  })
  useEffect(() => {
    if (draft === null || draft.seq === seenDraft.current) return
    seenDraft.current = draft.seq
    if (draft.projectId !== projectId) return
    const frame = requestAnimationFrame(() => openDraft(draft.text))
    return () => cancelAnimationFrame(frame)
  }, [draft, projectId])

  /**
   * One write of the store, unless another one is on its way; a refusal is shown, and the list is read again either way.
   * Resolves to whether the store did it.
   */
  const write = async (call: () => Promise<{ ok: true } | { ok: false; error: string }>, channel: string): Promise<boolean> => {
    if (writing.current) return false
    writing.current = true
    try {
      setError(null)
      const result = await call()
      if (!result.ok) setError(failureReason(channel, result.error))
      await reload()
      return result.ok
    } finally {
      writing.current = false
    }
  }

  const add = async (): Promise<void> => {
    const text = fresh
    if (text.trim() === '') return
    const done = await write(() => invoke('habits.add', { projectId, text, scope: 'project', source: source.current }), 'habits.add')
    if (!done) return
    // What was typed while the write was on its way stays, and so does where it came from.
    if (freshRef.current === null || freshRef.current.value === text) source.current = 'typed'
    setFresh((now) => (now === text ? '' : now))
  }

  const rowWrite =
    (habit: Habit): RowProps['write'] =>
    (channel, change) =>
      write(() => (channel === 'habits.remove' ? invoke('habits.remove', { projectId, id: habit.id }) : invoke('habits.update', { projectId, id: habit.id, ...change })), channel)

  // The store gives a message the first maxEnabled enabled Habits in the order of the list (store.ts, enabledFor); a
  // Project added back may have more enabled, and those past the limit are marked.
  const sent = new Set((habits ?? []).filter((habit) => habit.enabled).slice(0, maxEnabled).map((habit) => habit.id))
  const enabled = sent.size
  const overNote = `not sent: over ${maxEnabled}`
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
            <span className="w-select__prefix w-habits__caption">Habits ·</span> <span className="w-select__value">{habits === null ? '—' : enabled}</span>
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
              <HabitRow key={habit.id} habit={habit} over={habit.enabled && !sent.has(habit.id) ? overNote : null} write={rowWrite(habit)} />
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
              const text = event.target.value
              if (!fits(text, fresh)) return
              setFresh(text)
              if (text === '') source.current = 'typed'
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

/** The chip of Project `projectId`; nothing without a Project, or in a window of a Linked machine. */
export function Habits({ projectId }: { projectId: string | null }) {
  if (projectId === null || windowMachine() !== null) return null
  return <HabitsChip key={projectId} projectId={projectId} />
}
