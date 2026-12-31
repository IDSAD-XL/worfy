// The work of an agent between two messages as one line of icons (worfy-polish ticket 559): an icon for each step in
// order, `×5` beside one that stands for five of a kind, `+38` for the older ones that do not fit, and at the end how many
// steps and how long. A step that failed shows in the colour of an error and says why in a line of its own under the
// icons. A call and the hooks that ran for it stand in one thin frame (worfy-polish ticket 579). An icon opens its steps
// under the line, the chevron all of them. While the agent works, the line says beside the last icon what goes on now.
//
// It gets the steps and knows nothing of where they come from (src/shared/chat/steps.ts): the Session view passes those of
// its transcript, and draws the ones opened (`draw`).
// What is open belongs to the caller, which may keep it while the line is off the screen, or open a step for find.
import { useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { countText, firstShown, frameName, frameSteps, groupHint, groupName, groupWidth, iconWidth, moreWidth, stepsWord, stripName, workTime, type StepFrame, type StepKind, type WorkStep } from '../../shared/chat/steps'
import { hintProps } from '../theme/kit/hint'
import { StepIcon } from './step-icons'
import './work-strip.css'

/** What is open under the line: nothing, every step, the icon that stands for the step `id`, or that one step of it alone. */
export type OpenSteps = null | 'all' | { id: string; only?: true }

export interface WorkStripProps {
  steps: readonly WorkStep[]
  /** Draws a step opened under the line. `alone`: it is the one step opened, and shows its content at once. */
  draw: (step: WorkStep, alone: boolean) => ReactNode
  /** How long the whole work took, ms; null when it is not known. */
  ms: number | null
  open: OpenSteps
  onOpen: (open: OpenSteps) => void
  /** What the agent does now, on one line; the line is live while it is given. */
  now?: ReactNode
  /** The kind of a step that goes on now and is not among `steps` yet: its icon stands last. */
  coming?: StepKind | undefined
  /** What stands before the number of steps: a mark, an action on the running step. */
  aside?: ReactNode
}

/** Error lines shown at most, the latest; one more line opens the rest. */
const MOST_ERRORS = 3
/** What the words of the step now keep for themselves: up to this share of the line, and px. */
const NOW_SHARE = 0.55
const NOW_ROOM = 260

/** One observer for the lines of every chat: each hears of its own width. */
const widthListeners = new WeakMap<Element, () => void>()
let observer: ResizeObserver | null = null

/**
 * The first icon of `frames` drawn in the width of `ref`'s element: `taken` says how much of it something else takes. Kept as
 * that number, not as the width, so a line whose icons all fit is drawn once.
 */
function useFirstShown(ref: RefObject<HTMLElement | null>, frames: readonly StepFrame[], taken: (width: number) => number): number {
  const [first, setFirst] = useState(0)
  // 0 where nothing is laid out, and until it is; a line that is not shown (its chat stands behind another view) keeps what it had.
  const width = useRef(0)
  const fit = useRef(() => undefined)
  useLayoutEffect(() => {
    fit.current = () => void setFirst(firstShown(frames, width.current === 0 ? null : width.current - taken(width.current)))
    fit.current()
  })
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    const measure = (): void => {
      if (element.clientWidth === 0) return
      width.current = element.clientWidth
      fit.current()
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    observer ??= new ResizeObserver((entries) => {
      for (const { target } of entries) widthListeners.get(target)?.()
    })
    widthListeners.set(element, measure)
    observer.observe(element)
    return () => {
      widthListeners.delete(element)
      observer?.unobserve(element)
    }
  }, [ref])
  return Math.min(first, Math.max(0, frames.reduce((sum, frame) => sum + frame.groups.length, 0) - 1))
}

/** The stop of the chevron and of `+38` for the arrows; an icon's is the id of its group. */
const ALL_STOP = '*all'
const MORE_STOP = '*more'

export function WorkStrip({ steps, draw, ms, open, onOpen, now, coming, aside }: WorkStripProps) {
  const frames = useMemo(() => frameSteps(steps), [steps])
  const groups = frames.flatMap((frame) => frame.groups)
  const middle = useRef<HTMLDivElement>(null)
  const live = now !== undefined
  const first = useFirstShown(middle, frames, (width) => (live ? Math.min(NOW_ROOM, width * NOW_SHARE) : 0) + (coming === undefined ? 0 : groupWidth(1)))
  const hidden = groups.slice(0, first).reduce((sum, group) => sum + group.steps.length, 0)
  const shown = groups.slice(first)

  // One Tab stop for the line; the arrows go along it.
  const [stop, setStop] = useState(ALL_STOP)
  // The icon that holds the step it was on: a hook that comes may join the icons anew.
  const held = shown.find((group) => group.steps.some((step) => step.id === stop))
  const tabbed = held?.id ?? (stop === MORE_STOP && hidden > 0 ? stop : ALL_STOP)
  const toolbar = useRef<HTMLDivElement>(null)
  /** The stop with the focus, till the person takes it elsewhere: React tells of no blur when it removes the element itself. */
  const focused = useRef<HTMLElement | null>(null)
  const stopProps = (id: string) => ({
    'data-strip-stop': id,
    tabIndex: id === tabbed ? 0 : -1,
    onFocus: () => setStop(id),
  })
  const onFocus = (event: FocusEvent<HTMLElement>): void => {
    focused.current = event.target.closest<HTMLElement>('[data-strip-stop]')
  }
  const onBlur = (): void => {
    focused.current = null
  }
  useLayoutEffect(() => {
    if (focused.current === null || focused.current.isConnected) return
    focused.current = null
    const stops = Array.from(toolbar.current?.querySelectorAll<HTMLElement>('[data-strip-stop]') ?? [])
    const next = held?.id ?? (hidden > 0 ? MORE_STOP : ALL_STOP)
    stops.find((each) => each.dataset['stripStop'] === next)?.focus()
  })
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-strip-stop]'))
    const at = stops.indexOf(document.activeElement as HTMLElement)
    if (at < 0) return
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: stops.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    stops[next]?.focus()
  }

  const openedId = open !== null && open !== 'all' ? open.id : null
  const openGroup = openedId === null ? undefined : groups.find((group) => group.steps.some((step) => step.id === openedId))
  const alone = open !== null && open !== 'all' && open.only === true
  const opened = open === 'all' ? steps : (openGroup?.steps.filter((step) => !alone || step.id === openedId) ?? [])
  const errors = open === 'all' ? [] : steps.filter((step) => step.state === 'error' && !opened.includes(step))
  const lastErrors = errors.slice(-MOST_ERRORS)
  const detailsId = useId()
  const time = live ? null : workTime(ms)

  return (
    <div className="w-work" data-testid="work-strip" data-live={live || undefined}>
      <div className="w-work__line">
        <div className="w-work__toolbar" ref={toolbar} role="toolbar" aria-label={stripName(steps)} onKeyDown={onKeyDown} onFocus={onFocus} onBlur={onBlur}>
          <button
            type="button"
            className="w-work__all"
            aria-label={open === 'all' ? 'Hide the steps' : 'Show every step'}
            aria-expanded={open === 'all'}
            aria-controls={open === 'all' ? detailsId : undefined}
            onClick={() => onOpen(open === 'all' ? null : 'all')}
            {...hintProps(open === 'all' ? 'Hide the steps' : 'Show every step')}
            {...stopProps(ALL_STOP)}
          >
            <svg className="w-work__chevron" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 3.5L10.5 8 6 12.5" />
            </svg>
          </button>
          <div className="w-work__icons" ref={middle}>
            {hidden > 0 ? (
              <button type="button" className="w-work__more w-mono" style={{ width: moreWidth(hidden) }} aria-label={`${stepsWord(hidden)} before`} onClick={() => onOpen('all')} data-testid="work-more" {...hintProps(`${stepsWord(hidden)} before these. Click to show every step`)} {...stopProps(MORE_STOP)}>
                +{hidden}
              </button>
            ) : null}
            {frames.map((frame) => {
              const icons = frame.groups.filter((group) => shown.includes(group))
              if (icons.length === 0) return null
              return (
                <span key={frame.id} className="w-work__frame" data-framed={frame.framed || undefined} data-testid={frame.framed ? 'work-frame' : undefined} {...(frame.framed ? { role: 'group', 'aria-label': frameName(frame) } : {})}>
                  {icons.map((group) => {
                    const expanded = group === openGroup
                    return (
                      <button
                        key={group.id}
                        type="button"
                        className="w-work__step"
                        style={{ width: iconWidth(group, frame) }}
                        data-testid="work-step"
                        data-kind={group.kind}
                        data-failed={group.failed || undefined}
                        data-running={group.steps.some((step) => step.state === 'running') || undefined}
                        aria-label={groupName(group)}
                        aria-expanded={expanded}
                        aria-controls={expanded ? detailsId : undefined}
                        onClick={() => onOpen(expanded ? null : { id: group.id })}
                        {...hintProps(groupHint(group))}
                        {...stopProps(group.id)}
                      >
                        <StepIcon kind={group.kind} />
                        {group.steps.length === 1 ? null : <span className="w-work__count w-mono">{countText(group.steps.length)}</span>}
                      </button>
                    )
                  })}
                </span>
              )
            })}
            {coming === undefined ? null : (
              <span className="w-work__step" style={{ width: groupWidth(1) }} data-testid="work-coming" data-kind={coming} data-running="" aria-hidden="true">
                <StepIcon kind={coming} />
              </span>
            )}
            {live ? (
              <span className="w-work__now" role="status" data-testid="work-now">
                {now}
              </span>
            ) : null}
          </div>
        </div>
        {aside}
        <span className="w-work__meta" data-testid="work-meta">
          {stepsWord(steps.length)}
          {time === null ? null : <span className="w-work__time"> · {time}</span>}
        </span>
      </div>
      {opened.length > 0 ? (
        <div className="w-work__steps" id={detailsId} data-testid="work-steps">
          {opened.map((step) => (
            <div key={step.id} className="w-work__opened" data-step={step.id}>
              {draw(step, opened.length === 1)}
            </div>
          ))}
        </div>
      ) : null}
      {lastErrors.length > 0 ? (
        <div className="w-work__errors">
          {errors.length > lastErrors.length ? (
            <button type="button" className="w-work__error" onClick={() => onOpen('all')} data-testid="work-more-errors">
              {errors.length - lastErrors.length} more failed
            </button>
          ) : null}
          {lastErrors.map((step) => (
            <button key={step.id} type="button" className="w-work__error" onClick={() => onOpen({ id: step.id })} data-testid="work-error" {...hintProps(step.detail === '' ? 'Show the step' : step.detail)}>
              <span className="w-work__error-name">{step.name}</span>
              <span className="w-work__error-text w-mono">{step.error === undefined || step.error === '' ? 'failed' : step.error}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
