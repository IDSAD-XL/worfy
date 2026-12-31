import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react'
import type { AgentEvent } from '../../../shared/agent/events'
import type { ModelOption, SettingsChange } from '../../../shared/agent/settings'
import { namedMode } from '../../../shared/chat/session-log'
import { invoke } from '../../ipc'
import { useReadOnly } from '../../projects/useProjects'
import { Habits } from '../HabitsChip'
import { Popover } from '../../theme/kit/Popover'
import { Select, SelectChevron, type SelectOption } from '../../theme/Select'
import { switchLine, useCacheFacts, useCacheState, useSessionProject } from '../cache-lines'
import { useOrchestratorViews } from '../../canvas/nodes/orchestrator-view'
import { codexDefaultEffort, effortTitle, reportedModel } from '../header-facts'
import { useSessionNodeViews } from '../node-sessions'
import { useSessionControls, useSessionLog, useSessionLogs } from '../store'
import { useCapabilities } from '../useCapabilities'
import type { ComposerItemProps } from './index'

// The model, effort and permission mode of the Session, under its input field (ticket 19). A
// change goes to main (`agent.configure`), which applies it to the live Session without a restart
// and to every later start of it; the pickers then show what main reports (`settings` events).
// The models come from the Session's Vendor (`agent.models`: Claude Code's supportedModels(), Codex's
// `model/list`, or the model of the last system/init). Claude Code does not report the effort it
// applies (ticket 06), so the effort shown is the level worfy asked for.
//
// A button shows the pick, its tooltip what the Session told of itself, which the header showed until worfy-polish ticket
// 559: the whole name of the model it runs on (`claude-opus-5-6`), the level a Codex Session runs at while none is picked,
// and the permission mode the Session reports where it is not the picked one.
//
// What the pickers offer is the Vendor's (`agent.capabilities`, src/shared/vendors/capabilities.ts;
// worfy-multi-vendor ticket 25): the permission presets with the Vendor's labels and descriptions, the
// effort levels in its order. What the Vendor cannot do is shown inactive, its reason in the tooltip:
// a Vendor whose model change does not hold mid-Session (`modelSwitchStable`) has the model picker
// inactive. The interface never names a Vendor: a Session whose capabilities main cannot give is
// taken for Claude Code's, as a Session Node saved without a Vendor is.
//
// A Product Session always runs on the strongest model (worfy-product-session, Q10): its input field shows
// no pickers at all (ticket 19, product-session.ts), and main refuses another model for it.
//
// The model and the permission mode are lists on the shared Select (theme/Select.tsx). The effort
// is a slider in a popover of its button, with the levels of the picked model as its marks.
//
// Each model of the list other than the Session's says, on its right and in its tooltip, what a switch to it re-reads
// (worfy-limits-ledger ticket 11, cache-lines.ts): «Switching to Sonnet re-reads ≈180K tokens of this conversation
// (≈0.7% of the week)». The switch itself asks nothing more.
//
// After Permissions stands the chip «Habits · N» of the Session's Project (../HabitsChip.tsx, worfy-habits ticket 06):
// inside the pickers, so the bar counts it in their 420 px and breaks into lines where it did without it.

export const order = 10

/** The Select value of the default model, which setModel() takes as undefined; `data-value` of the effort button on the model's default too. */
const DEFAULT_VALUE = ''

/** The thumb of the effort slider rests this long before its level is sent. */
const EFFORT_REST_MS = 600

/** A mark of the effort slider: a level, or null for the model's default. */
type EffortMark = string | null
const markName = (mark: EffortMark): string => mark ?? 'default'

/**
 * The marks of the effort slider, left to right: the model's default, then the levels in the
 * Vendor's order (`order`, its `effortLevels`; a level it does not list goes after them) — those the
 * picked model takes, and two more where the model does not list them: the saved level, and the
 * level the thumb was moved to (the list of models may arrive after the thumb moved, and the popover
 * must go on showing the level it will send). No marks at all when there is no level to offer.
 */
function effortMarks(order: readonly string[], efforts: readonly string[], saved: string | null, moved: EffortMark): EffortMark[] {
  const wanted = new Set([...efforts, ...(saved === null ? [] : [saved]), ...(moved === null ? [] : [moved])])
  const levels = [...order.filter((level) => wanted.has(level)), ...[...wanted].filter((level) => !order.includes(level))]
  return levels.length === 0 ? [] : [null, ...levels]
}


/**
 * The models main last named for each Session, for the first frame of pickers drawn anew: a window that comes back to a
 * Project (worfy-polish ticket 506) shows the model's name at once, and the pickers beside it do not move. What cannot be
 * read again goes: the Session may be gone, or run under another account. So do the models of Sessions that have closed.
 */
const lastModels = new Map<string, readonly ModelOption[]>()

/** Whether the Session has ended, as far as its events told this window; so has an id the Session has no more (`renamed`). */
function hasClosed(sessionId: string): boolean {
  const log = useSessionLogs.getState().logs[sessionId]
  return log === undefined || log.events.findLast((event) => event.type === 'state')?.state === 'closed'
}

/**
 * The models of a Session; fetched again when the list opens, as it may grow after the first turn, and when `of` changes:
 * the model a Codex Session runs, whose row then names the level the Session took by itself, and the end of its start.
 */
function useModels(sessionId: string | null, of: string | null): { models: readonly ModelOption[]; refresh: () => void } {
  const [found, setFound] = useState<{ sessionId: string; models: readonly ModelOption[] } | null>(null)
  const refresh = useCallback(() => {
    if (sessionId === null) return
    void invoke('agent.models', { sessionId }).then((result) => {
      for (const other of lastModels.keys()) if (hasClosed(other)) lastModels.delete(other)
      if (result.ok) {
        lastModels.set(sessionId, result.value.models)
        setFound({ sessionId, models: result.value.models })
      } else {
        lastModels.delete(sessionId)
        setFound((now) => (now?.sessionId === sessionId ? null : now))
        console.error(`agent.models ${sessionId} failed:`, result.error)
      }
    })
  }, [sessionId])
  useEffect(refresh, [refresh, of])
  if (found !== null && found.sessionId === sessionId) return { models: found.models, refresh }
  return { models: (sessionId === null ? undefined : lastModels.get(sessionId)) ?? [], refresh }
}

/**
 * Which of the captions "Model" and "Permissions" the pickers show, and "Modes" of the button next
 * to them in the Orchestrator's bar (Modes.tsx; session.css hides it by the pickers' state).
 */
interface Captions {
  model: boolean
  permissions: boolean
  modes: boolean
}
const ALL_CAPTIONS: Captions = { model: true, permissions: true, modes: true }
const NO_CAPTIONS: Captions = { model: false, permissions: false, modes: false }
/**
 * From the most captions to none. The Modes caption goes first: the button keeps its icons and its
 * tooltip, and its caption gives the pickers room (a bar without the button gets none from it).
 * A bar too narrow cuts the model's value first (session.css), so its caption is the next to go.
 * Each step only gives the values more room, so as the window narrows a caption goes once and stays
 * gone.
 */
const CAPTION_STEPS: readonly Captions[] = [ALL_CAPTIONS, { model: true, permissions: true, modes: false }, { model: false, permissions: true, modes: false }, NO_CAPTIONS]

/** The `data-probe` of the pickers that lays them out with these captions (session.css); "natural": all of them, at full width. */
const probeOf = (captions: Captions | 'natural'): string =>
  captions === 'natural'
    ? 'natural'
    : [captions.model ? '' : 'model', captions.permissions ? '' : 'permissions', captions.modes ? '' : 'modes'].filter((token) => token !== '').join(' ') || 'all'

/**
 * The captions the pickers show, and a ref for their element: the first of CAPTION_STEPS with which
 * no value of a button is cut; none when a value is cut even without them. Each step is laid out and
 * read before the page paints, at a width that does not depend on the captions: while a step is
 * laid out, the pickers' full width with every caption is pinned on their element
 * (--w-pickers-width) and their line does not break (session.css), so the line gives them the room
 * it gives them next to the Modes button and the send group, and that room alone picks the step.
 * Read at the width a step makes itself, a caption would go, free the room it needed, come back and
 * go again.
 */
function useCaptions(): { ref: RefObject<HTMLSpanElement | null>; captions: Captions } {
  const ref = useRef<HTMLSpanElement>(null)
  const [captions, setCaptions] = useState<Captions>(ALL_CAPTIONS)
  const measure = useCallback(() => {
    const pickers = ref.current
    if (pickers === null) return
    const values = [...pickers.querySelectorAll('.w-pickers__select .w-select__value')]
    pickers.dataset['probe'] = probeOf('natural')
    const full = pickers.getBoundingClientRect().width
    // Not laid out (a hidden view): nothing to measure; the next resize measures again.
    if (full === 0) {
      delete pickers.dataset['probe']
      return
    }
    // Written only when it changes: a size changed inside a ResizeObserver's callback that the
    // observer then has to report again is the "ResizeObserver loop" error.
    if (pickers.style.getPropertyValue('--w-pickers-width') !== `${full}px`) pickers.style.setProperty('--w-pickers-width', `${full}px`)
    const whole = (step: Captions): boolean => {
      pickers.dataset['probe'] = probeOf(step)
      return values.every((value) => value.scrollWidth <= value.clientWidth)
    }
    const chosen = CAPTION_STEPS.find(whole) ?? NO_CAPTIONS
    delete pickers.dataset['probe']
    setCaptions((now) => (now.model === chosen.model && now.permissions === chosen.permissions && now.modes === chosen.modes ? now : chosen))
  }, [])
  // After every render: a new value changes the widths before the page paints.
  useLayoutEffect(measure)
  useLayoutEffect(() => {
    const pickers = ref.current
    if (pickers === null || typeof ResizeObserver === 'undefined') return
    // The pickers' own width follows the room they are given; a button's follows its value (the
    // effort's level). Their line too: with room to spare the pickers are only as wide as what they
    // show, and a wider line can bring a caption back without changing their width.
    // A measure lays the pickers out for each step: done in the observer's callback, the sizes it
    // changes on the way are left for the observer to report again ("ResizeObserver loop completed
    // with undelivered notifications"). So the callback asks for one measure in the next frame.
    let frame: number | null = null
    const observer = new ResizeObserver(() => {
      frame ??= requestAnimationFrame(() => {
        frame = null
        measure()
      })
    })
    observer.observe(pickers)
    for (const child of pickers.children) observer.observe(child)
    const line = pickers.closest('.w-composer__line')
    if (line !== null) observer.observe(line)
    return () => {
      observer.disconnect()
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [measure])
  return { ref, captions }
}

interface EffortPickerProps {
  /** The level main reports; null: the model's default. */
  effort: string | null
  /** The levels the picked model takes; every level of the Vendor while the list of models is empty. */
  efforts: readonly string[]
  /** The Vendor's effort levels, lowest first: the order of the marks. */
  order: readonly string[]
  disabled: boolean
  /** The button's tooltip (header-facts.ts, effortTitle). */
  title: string
  configure: (change: SettingsChange) => void
}

/**
 * The button "Effort <level>" and its popover with a slider. The button shows the level main
 * reports; the popover shows where the thumb is. ← and →, the mouse and touch move the thumb, and
 * one value goes to `configure`: when the popover closes (Esc, Enter, a press outside, the focus
 * leaving it), or EFFORT_REST_MS after the thumb last moved — never on a single move, and never a
 * level main already has. A picker that goes away with the thumb moved sends its level too.
 *
 * The popover is the kit's (theme/kit/Popover.tsx, worfy-ui-kit ticket 10): it opens with the focus on
 * the slider and gives it back to the button on Esc; a press outside, the focus leaving it, a blur of
 * the window and a switch of the view close it too.
 */
function EffortPicker({ effort, efforts, order, disabled, title, configure }: EffortPickerProps) {
  const [open, setOpen] = useState(false)
  /** Where the user put the thumb since the popover opened; undefined: not moved, the thumb is on `effort`. */
  const [moved, setMoved] = useState<{ mark: EffortMark } | undefined>(undefined)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const sliderRef = useRef<HTMLInputElement | null>(null)
  const rest = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The thumb's mark that was not sent yet. */
  const unsent = useRef<{ mark: EffortMark } | null>(null)
  /** The mark sent last since the popover opened: main may not have reported it yet. */
  const sent = useRef<{ mark: EffortMark } | null>(null)
  /** What the last render got, for the timer and the unmount. */
  const latest = useRef({ effort, configure })
  useEffect(() => {
    latest.current = { effort, configure }
  })

  // The mark the thumb was moved to stays a mark while the thumb stands on it, whatever the model
  // lists by now: the level shown is the level sent.
  const marks = effortMarks(order, efforts, effort, moved !== undefined ? moved.mark : null)
  const inactive = disabled || marks.length === 0
  // A picker that lost its levels (or its Session's settings) under an open popover closes it for
  // good. A thumb moved before the settings went is still sent when its rest is over.
  if (inactive && open) {
    setOpen(false)
    setMoved(undefined)
  }
  const shown = open && !inactive
  const position = moved !== undefined ? moved.mark : effort
  const index = Math.max(0, marks.indexOf(position))
  const name = markName(marks[index] ?? null)

  /** Sends the thumb's mark, unless main has it or it was sent already. */
  const send = useCallback((): void => {
    if (rest.current !== null) clearTimeout(rest.current)
    rest.current = null
    const waiting = unsent.current
    unsent.current = null
    if (waiting === null) return
    const known = sent.current !== null ? sent.current.mark : latest.current.effort
    if (waiting.mark === known) return
    sent.current = waiting
    latest.current.configure({ effort: waiting.mark })
  }, [])
  // The picker goes away (the view closes, the pickers turn to another Session): the level is not lost.
  useEffect(() => send, [send])

  const close = useCallback(
    (refocus: boolean): void => {
      send()
      setOpen(false)
      setMoved(undefined)
      if (refocus) buttonRef.current?.focus({ preventScroll: true })
    },
    [send],
  )

  const moveTo = (to: number): void => {
    const mark = marks[Math.min(Math.max(to, 0), marks.length - 1)]
    if (mark === undefined || mark === position) return
    unsent.current = { mark }
    setMoved({ mark })
    if (rest.current !== null) clearTimeout(rest.current)
    rest.current = setTimeout(send, EFFORT_REST_MS)
  }

  // The keys move the thumb here rather than in the native slider, so that every move takes one path.
  const onSliderKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    const target = ((): number | null => {
      switch (event.key) {
        case 'ArrowRight':
        case 'ArrowUp':
        case 'PageUp':
          return index + 1
        case 'ArrowLeft':
        case 'ArrowDown':
        case 'PageDown':
          return index - 1
        case 'Home':
          return 0
        case 'End':
          return marks.length - 1
        default:
          return null
      }
    })()
    if (target !== null) {
      event.preventDefault()
      moveTo(target)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      close(true)
    }
  }

  const openChange = (next: boolean): void => {
    if (!next) {
      close(false)
      return
    }
    // What an earlier opening sent is main's by now, or was refused: the level main reports counts again.
    sent.current = null
    setOpen(true)
  }

  const last = marks.length - 1
  return (
    <span className="w-effort">
      <Popover
        open={shown}
        onOpenChange={openChange}
        label="Effort"
        testId="effort-popover"
        className="w-effort__popover"
        side="top"
        align="start"
        sideOffset={8}
        // The slider takes the focus on opening: ← and → work at once.
        initialFocus={sliderRef}
        // A press next to the slider keeps the focus on the slider.
        popupProps={{
          onMouseDown: (event) => {
            if (event.target !== sliderRef.current) event.preventDefault()
          },
        }}
        trigger={
          <button
            ref={buttonRef}
            type="button"
            className="w-select w-select--mono w-pickers__select"
            aria-label={inactive ? 'Effort' : `Effort: ${markName(effort)}`}
            title={title}
            data-testid="picker-effort"
            data-value={effort ?? DEFAULT_VALUE}
            disabled={inactive}
          >
            {/* The space is not drawn (the button is a flex box) but keeps "Effort" and the level two words in its text. */}
            <span className="w-select__prefix">Effort</span>{' '}
            <span className="w-select__value">{inactive ? '—' : markName(effort)}</span>
            <SelectChevron />
          </button>
        }
      >
        <div className="w-effort__head">
          <span className="w-effort__caption">Effort</span>
          {/* For the eye: a screen reader hears the mark as the slider's aria-valuetext. */}
          <span className="w-effort__current w-mono" aria-hidden="true" data-testid="effort-current">
            {name}
          </span>
        </div>
        <input
          ref={sliderRef}
          type="range"
          className="w-effort__slider"
          min={0}
          max={last}
          step={1}
          value={index}
          aria-label="Effort"
          aria-valuetext={name}
          data-testid="effort-slider"
          style={{ '--w-effort-fill': `${(index / last) * 100}%` } as CSSProperties}
          onChange={(event) => moveTo(Number(event.target.value))}
          onKeyDown={onSliderKey}
        />
        <div className="w-effort__marks" aria-hidden="true">
          {marks.map((mark, at) => (
            <span key={markName(mark)} className="w-effort__mark" data-testid="effort-mark" data-mark={markName(mark)} data-reached={at <= index ? '' : undefined} style={{ left: `${(at / last) * 100}%` }} />
          ))}
        </div>
        <div className="w-effort__ends w-mono" aria-hidden="true">
          <span>{markName(marks[0] ?? null)}</span>
          <span>{markName(marks[last] ?? null)}</span>
        </div>
      </Popover>
    </span>
  )
}

/** A model id of the form `claude-<family>-<major>[-<minor>][-<date>][[…]]`: its family and version. */
const MODEL_ID = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[^\]]*\])?$/u
/** A family alias of the picker (`opus`, `sonnet[1m]`): its family. */
const ALIAS = /^(opus|sonnet|haiku)(?:\[[^\]]*\])?$/u

/**
 * The label of the picked alias's row by the model the Session reports it runs on (worfy-polish ticket 263): Claude
 * Code may label `opus` «Opus 5.5» while it runs claude-opus-5-6. The name comes from the id by one rule
 * (claude-opus-5-6 → «Opus 5.6») and replaces the family, with its version when the label has one, in the SDK's label,
 * keeping the rest of it («Opus (1M context)» → «Opus 5.6 (1M context)»). The SDK's label stays while the Session has
 * named no model, for a model of another family and for an id of another form.
 */
function runningLabel(row: ModelOption, running: string | null): string {
  const alias = row.value === null ? null : ALIAS.exec(row.value)
  const id = running === null ? null : MODEL_ID.exec(running)
  if (alias === null || id === null || alias[1] !== id[1]) return row.displayName
  const family = (id[1] ?? '').replace(/^./u, (first) => first.toUpperCase())
  const name = `${family} ${id[2] ?? ''}${id[3] === undefined ? '' : `.${id[3]}`}`
  const named = new RegExp(`\\b${family}(?: \\d+(?:\\.\\d+)?)?\\b`, 'iu')
  return named.test(row.displayName) ? row.displayName.replace(named, name) : name
}

/** The model the Session's last system/init named and the permission mode it or a later system/status did; null before one. */
function lastReported(events: readonly AgentEvent[]): { model: string | null; permissionMode: string | null } {
  let permissionMode: string | null = null
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event === undefined) continue
    permissionMode ??= namedMode(event)
    if (event.type === 'init') return { model: event.model, permissionMode }
  }
  return { model: null, permissionMode }
}

/** `of` of a Session that starts: its agent lists no models and no levels yet. */
const STARTING = 'starting'

/**
 * What the Session told of itself: whether it is still starting, its Vendor, its permission mode and the model it runs on — the last init's in the
 * window's log, else its view's, after a reload of the window or once the init left the log.
 */
function useReported(sessionId: string | null): { starting: boolean; vendor: string | undefined; model: string | null; permissionMode: string | null } {
  const { events } = useSessionLog(sessionId)
  const orchestrators = useOrchestratorViews()
  const nodes = useSessionNodeViews()
  const { model, permissionMode } = useMemo(() => lastReported(events), [events])
  if (sessionId === null) return { starting: false, vendor: undefined, model: null, permissionMode: null }
  const view = [...Object.values(orchestrators), ...Object.values(nodes)].find((each) => each.sessionId === sessionId)
  return { starting: view?.state === 'starting', vendor: view?.vendor, model: reportedModel(model, view?.model ?? null), permissionMode }
}

/** A tooltip of what is known, a line each, none twice; why the picker is inactive comes first. */
const lines = (...parts: readonly (string | null | undefined)[]): string => [...new Set(parts.filter((part) => typeof part === 'string' && part !== ''))].join('\n')

export default function Pickers({ sessionId }: ComposerItemProps) {
  const { settings, modelPick, modeGiven } = useSessionControls(sessionId)
  const reported = useReported(sessionId)
  // Until a system/init confirms a pick (session-log.ts, `modelPick`) the Session runs the model before it.
  const running = modelPick === null ? reported.model : null
  // A new Session shows its chat while its agent starts (worfy-polish ticket 553): what was asked then is asked again.
  const of = reported.starting ? STARTING : reported.vendor === 'codex' ? reported.model : null
  const { models, refresh: refreshModels } = useModels(sessionId, of)
  const { capabilities, refresh: refreshCapabilities } = useCapabilities(sessionId, reported.starting ? STARTING : null)
  const refresh = () => {
    refreshModels()
    refreshCapabilities()
  }
  const [error, setError] = useState<string | null>(null)
  // On a read-only screen (worfy-link ticket 25) the pickers show the settings and change nothing.
  const readOnly = useReadOnly()
  const disabled = sessionId === null || settings === null || capabilities === undefined || readOnly !== null
  const { ref, captions } = useCaptions()
  const { projectId } = useSessionProject(sessionId)
  const facts = useCacheFacts(projectId, sessionId)
  const cache = useCacheState(sessionId, facts)
  // A capability the Vendor lacks: the picker is inactive, and its tooltip says why. A Product Session's
  // field shows no pickers (worfy-product-session ticket 19), and main refuses another model for it.
  const modelReason = capabilities?.modelSwitchStable === false ? capabilities.unsupported.modelSwitchStable : undefined
  const presets = capabilities?.permissionPresets ?? []
  const pickedMode = settings?.permissionMode ?? presets[0]?.id ?? ''
  // The mode in force: Claude Code may leave the picked one by itself, as at the start and the end of a plan. A pick
  // stands until the Session names its mode again.
  const permissionMode = settings === null || modeGiven ? pickedMode : (reported.permissionMode ?? pickedMode)
  const modeLabel = (mode: string): string => presets.find((each) => each.id === mode)?.label ?? mode
  const presetOptions: SelectOption[] = presets.map((preset) => ({ value: preset.id, label: preset.label, title: preset.description }))
  // A mode worfy does not offer stands under its own name while the Session runs in it.
  if (permissionMode !== pickedMode && !presets.some((each) => each.id === permissionMode)) presetOptions.push({ value: permissionMode, label: permissionMode })
  const effortOrder = capabilities?.effortLevels ?? []

  const configure = (change: SettingsChange) => {
    if (sessionId === null || readOnly !== null) return
    setError(null)
    void invoke('agent.configure', { sessionId, change }).then((result) => {
      if (!result.ok) setError(result.error)
    })
  }

  const model = settings?.model ?? null
  // A saved model Claude Code no longer lists still shows as picked.
  const listed = model !== null && !models.some((row) => row.value === model) ? [...models, { value: model, displayName: model, efforts: [] }] : models
  // The picked alias's row names the model the Session runs on, once the Session told it.
  const rows = listed.map((row) => (row.value !== null && row.value === model ? { ...row, displayName: runningLabel(row, running) } : row))
  // Under each model the Session does not run on: what a switch to it re-reads (worfy-limits-ledger ticket 11). Not
  // under the default, whose model the window does not know, nor under the model the Session runs (switchLine compares
  // with it, so the default setting puts no line there), nor in a Session of another Vendor.
  const switchTo = (row: ModelOption): Pick<SelectOption, 'detail' | 'title'> => {
    const line = row.value === null || row.value === model ? null : switchLine(cache, facts, { label: row.displayName, model: row.value })
    return line === null ? {} : { detail: line.detail, title: line.title }
  }
  const modelOptions: SelectOption[] = [
    ...(rows.some((row) => row.value === null) ? [] : [{ value: DEFAULT_VALUE, label: 'Default model' }]),
    ...rows.map((row) => ({ value: row.value ?? DEFAULT_VALUE, label: row.displayName, ...switchTo(row) })),
  ]
  const modelLabel = modelOptions.find((option) => option.value === (model ?? DEFAULT_VALUE))?.label
  // While the list of models is empty (it has not arrived, or main could not get it) every level of the Vendor is on offer.
  const efforts = models.length === 0 ? effortOrder : (rows.find((row) => row.value === model)?.efforts ?? [])
  const effort = settings?.effort ?? null
  /** A model change; an effort level the new model does not list goes back to the model's default with it. */
  const modelChange = (next: string | null): SettingsChange => {
    const target = models.find((row) => row.value === next)
    return target !== undefined && effort !== null && !target.efforts.includes(effort) ? { model: next, effort: null } : { model: next }
  }

  return (
    <span ref={ref} className="w-pickers" data-testid="pickers" data-modes-caption={captions.modes ? undefined : 'off'}>
      {/* A caption goes where a value would be cut with it; a value still cut is in its button's title in full. */}
      <Select
        className={`w-pickers__select w-pickers__select--model${captions.model ? '' : ' w-pickers__select--bare'}`}
        aria-label="Model"
        data-testid="picker-model"
        prefix="Model"
        title={lines(readOnly ?? modelReason, modelLabel, modelPick === null ? running : 'Picked for the next turn: the Session will name the model then')}
        mono
        disabled={disabled || modelReason !== undefined}
        value={model ?? DEFAULT_VALUE}
        options={modelOptions}
        onOpen={refresh}
        onChange={(next) => configure(modelChange(next === DEFAULT_VALUE ? null : next))}
      />
      {/* A thumb moved in one Session never goes to another: the picker starts anew with the Session. */}
      <EffortPicker key={sessionId ?? ''} effort={effort} efforts={efforts} order={effortOrder} disabled={disabled} title={effortTitle(effort, reported.vendor, codexDefaultEffort(models, modelPick, running))} configure={configure} />
      <Select
        className={`w-pickers__select w-pickers__select--permissions${captions.permissions ? '' : ' w-pickers__select--bare'}`}
        aria-label="Permission mode"
        data-testid="picker-permissions"
        prefix="Permissions"
        title={lines(readOnly, modeLabel(permissionMode), permissionMode === pickedMode ? null : `The Session reports this mode; you picked ${modeLabel(pickedMode)}`)}
        disabled={disabled}
        value={permissionMode}
        options={presetOptions}
        onChange={(mode) => configure({ permissionMode: mode })}
      />
      <Habits projectId={projectId} />
      {error !== null ? (
        <span className="w-pickers__error" role="alert" title={error} data-testid="pickers-error">
          not applied
        </span>
      ) : null}
    </span>
  )
}
