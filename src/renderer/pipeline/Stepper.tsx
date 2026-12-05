// The stepper of a Ticket (ADR-0067; CONTEXT.md, terms Pipeline and Stage): one dot per Stage of
// the Project's Pipeline — passed, current, future, and a Check passed by a `skipped` mark drawn
// apart — then the current Stage's name and who the Ticket waits for. `blocked` is a flag on the
// current step with its reason in the tooltip; `rework` (Implementing again after a failed mark) is
// a flag on Implementing; a Ticket stuck past its Stage's threshold has a frame and its time on the
// Stage in the tooltip. A narrow one shows the current Stage, «N/M» and who it waits for, without
// the dots: when the caller says so, and when the full one does not fit on one line — the dots, the
// Stage's name, its flags and who it waits for measured in the box the stepper has, again whenever
// that box changes width. Once main's reader has read the Ticket's path, the flag is `↺N`, N its returns to an
// earlier Stage, on whatever Stage it stands (worfy-ticket-path ticket 04); until then `↺` as the Stage says. On a
// Card the flag is a button: a click or a key opens the Ticket's path in a popover (TicketPath.tsx, ticket 05); a
// Ticket in Done with no path read has the button «path» in its place.
// Nothing is cut with «…» (worfy-canvas ticket 18): the narrow form wraps
// onto more lines when even it does not fit, and the Card's height (canvas/ticket-card.ts) allows
// for that. The Stage comes from main (`pipeline.get`, usePipeline.ts); the stepper only draws it.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import type { PipelineColumn } from '../../shared/ipc/pipeline'
import type { TicketStage } from '../../shared/workflow/pipeline'
import { useNow } from '../limits/useLimits'
import { stuckLine } from './board'
import { TicketPathPopover, type TicketPathRef } from './TicketPath'
import { returnsText } from './useTicketReturns'
import './stepper.css'

export interface StepperProps {
  /** The Project's Pipeline, in order. */
  pipeline: readonly PipelineColumn[]
  /** The Ticket's Stage in it. */
  stage: TicketStage
  /** The current Stage, «N/M» and who it waits for, without the dots or measuring: the row is known to have no room for the dots. */
  narrow?: boolean
  /** The returns of the Ticket's path (useTicketReturns); undefined until main's reader has read it. */
  returns?: number | undefined
  /** The Ticket whose path the flag `↺N` (or `↺`) opens (TicketPath.tsx); without it the flag is only a mark. */
  path?: TicketPathRef | undefined
}

type StepState = 'passed' | 'skipped' | 'current' | 'future'

function stepState(column: PipelineColumn, at: number, stage: TicketStage): StepState {
  if (at === stage.index) return 'current'
  if (stage.skipped.includes(column.id)) return 'skipped'
  return stage.passed.includes(column.id) ? 'passed' : 'future'
}

/** The whole picture in words: the dots carry no text, and the narrow form drops them. */
function stepperTitle(pipeline: readonly PipelineColumn[], stage: TicketStage, stuck: string | null, returns: number): string {
  const head = [pipeline[stage.index]?.title ?? stage.stage]
  if (stage.rework) head.push('rework')
  if (returns > 0) head.push(returnsText(returns))
  if (stage.sub !== null) head.push(stage.sub)
  if (stage.waits !== null) head.push(`waits for ${stage.waits}`)
  head.push(`Stage ${stage.index + 1} of ${pipeline.length}`)
  const lines = [head.join(' · ')]
  const skipped = pipeline.filter((column) => stage.skipped.includes(column.id)).map((column) => column.title)
  if (skipped.length > 0) lines.push(`skipped: ${skipped.join(', ')}`)
  if (stage.blocked !== null) lines.push(blockedTitle(stage.blocked.reason))
  if (stuck !== null) lines.push(stuck)
  return lines.join('\n')
}

const blockedTitle = (reason: string | null): string => `blocked: ${reason ?? 'no reason given'}`

/**
 * The press on a path button is the popover's, not the Node's: a click must not select or open the Node (`nodrag`
 * keeps it from a drag, `nokey` keeps its keys from React Flow's selection and arrows).
 */
const KEEP_FROM_NODE = {
  onClick: (event: MouseEvent) => event.stopPropagation(),
  onDoubleClick: (event: MouseEvent) => event.stopPropagation(),
}

const px = (value: string): number => parseFloat(value) || 0

/**
 * Whether `needs` pixels on screen run past an element's content box, in fractional pixels:
 * `scrollWidth` and `clientWidth` round to whole pixels and miss a cut under 1 px («Queued» needs
 * 42.66 px, gets 42, both read 50). The box is the element's rectangle less padding and border, on
 * screen like `needs`, where React Flow's zoom scales both alike.
 */
function runsPast(element: HTMLElement, needs: number): boolean {
  const box = element.getBoundingClientRect().width
  const style = getComputedStyle(element)
  const frame = px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth)
  // The used content width in CSS pixels (box-sizing: content-box), against the box on screen: the zoom.
  const width = parseFloat(style.width)
  const scale = Number.isFinite(width) && width + frame > 0 ? box / (width + frame) : 1
  // Layout positions are multiples of 1/64 px: a smaller difference is rounding, not a cut.
  return needs > box - frame * scale + 0.01
}

/** Whether the text of the Stage's name is cut: a Range's rectangle keeps the whole width of text cut with «…». */
function labelCut(label: HTMLElement): boolean {
  const range = document.createRange()
  // No layout to measure (jsdom): nothing is cut.
  if (typeof range.getBoundingClientRect !== 'function') return false
  range.selectNodeContents(label)
  return runsPast(label, range.getBoundingClientRect().width)
}

/**
 * Whether the dots, the name, the flags and who it waits for run past the stepper's edge: from its
 * first part's left to its last part's right. The parts' own boxes, not their text.
 */
function partsRunPast(stepper: HTMLElement): boolean {
  const parts = Array.from(stepper.children, (part) => part.getBoundingClientRect())
  if (parts.length === 0) return false
  return runsPast(stepper, Math.max(...parts.map((part) => part.right)) - Math.min(...parts.map((part) => part.left)))
}

/**
 * Whether the parts take more than one line (the stepper wraps, stepper.css): a part starts below
 * the bottom of another. Parts of one line are centred on it and overlap in height.
 */
function partsWrap(stepper: HTMLElement): boolean {
  const parts = Array.from(stepper.children, (part) => part.getBoundingClientRect()).filter((part) => part.height > 0)
  return parts.some((part) => parts.some((other) => other !== part && part.top >= other.bottom - 0.5))
}

/** Whether the full stepper does not fit its box on one line: the Stage's name is cut, the parts run past the edge or wrap. */
function overflows(stepper: HTMLElement): boolean {
  const label = stepper.querySelector<HTMLElement>('.w-stepper__label')
  return partsRunPast(stepper) || partsWrap(stepper) || (label !== null && labelCut(label))
}

/** Everything the full stepper's width depends on, besides its box. */
const shapeOf = (pipeline: readonly PipelineColumn[], stage: TicketStage, returns: number): string =>
  JSON.stringify([pipeline.map((column) => column.title), stage.index, stage.rework, returns, stage.blocked !== null, stage.waits])

export default function Stepper({ pipeline, stage, narrow = false, returns: read, path }: StepperProps) {
  const title = pipeline[stage.index]?.title ?? stage.stage
  const returns = read ?? 0
  // Stuck past the threshold of the Stage (worfy-pipeline ticket 06): a frame, which takes no room
  // from the dots, and the time in the tooltip; found again on every new Stage and every minute.
  const now = useNow()
  const stuck = stuckLine(pipeline[stage.index], stage, now)
  const ref = useRef<HTMLSpanElement>(null)
  // What the full form was last measured for, and whether it overflowed. A stale measure draws the
  // full form, which the layout effect measures before the browser paints it.
  const shape = shapeOf(pipeline, stage, returns)
  const [fit, setFit] = useState<{ shape: string; tight: boolean } | null>(null)
  const compact = narrow || (fit !== null && fit.shape === shape && fit.tight)
  useLayoutEffect(() => {
    if (narrow || ref.current === null || (fit !== null && fit.shape === shape)) return
    setFit({ shape, tight: overflows(ref.current) })
  }, [narrow, fit, shape])
  // The box changed width (the Card was resized, a chip beside it came or went): measure again.
  // The stepper takes the row's free space (`flex: 1 1 0`), so its width does not depend on the
  // form drawn in it.
  useEffect(() => {
    const element = ref.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    // Fractional, like the measure: a box narrower by less than a pixel can cut the name.
    const widthOf = () => element.getBoundingClientRect().width
    let width = widthOf()
    const observer = new ResizeObserver(() => {
      if (widthOf() === width) return
      width = widthOf()
      setFit(null)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return (
    <span
      ref={ref}
      className="w-stepper"
      data-testid="ticket-stepper"
      data-stage={stage.stage}
      data-kind={stage.kind}
      data-blocked={stage.blocked !== null ? 'true' : undefined}
      data-narrow={compact ? 'true' : undefined}
      data-stuck={stuck === null ? undefined : 'true'}
      title={stepperTitle(pipeline, stage, stuck, returns)}
    >
      {compact ? null : (
        <span className="w-stepper__dots" aria-hidden="true">
          {pipeline.map((column, at) => {
            const state = stepState(column, at, stage)
            const current = state === 'current'
            return (
              <span
                key={column.id}
                className={`w-stepper__dot w-stepper__dot--${state}`}
                data-step={column.id}
                data-state={state}
                data-blocked={current && stage.blocked !== null ? 'true' : undefined}
                data-rework={current && stage.rework ? 'true' : undefined}
              />
            )
          })}
        </span>
      )}
      <span className="w-stepper__label" data-testid="stepper-label">
        {stage.kind === 'done' ? (
          // The check of the shared done chip (theme/primitives.tsx): F-SPEC pairs done with it.
          <svg className="w-stepper__check" width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        ) : null}
        {title}
      </span>
      {path !== undefined && (returns > 0 || stage.rework) ? (
        // A press on the flag — a click or a key — opens the Ticket's path (worfy-ticket-path ticket 05).
        <TicketPathPopover
          pathOf={path}
          flag={
            <button
              type="button"
              className="w-stepper__flag w-stepper__flag--rework w-stepper__flag--button nodrag nokey"
              data-testid="stepper-rework"
              data-returns={returns > 0 ? returns : undefined}
              aria-label={`${returns > 0 ? `${returnsText(returns)} to an earlier Stage` : 'rework'}: show the path`}
              title={`${returns > 0 ? `${returnsText(returns)} to an earlier Stage` : 'rework: Implementing again after a failed mark'}. Show the path`}
              {...KEEP_FROM_NODE}
            >
              ↺{returns > 0 ? returns : ''}
            </button>
          }
        />
      ) : path !== undefined && stage.kind === 'done' ? (
        // A Ticket in Done whose path main has not read (after a restart only Tickets in work are polled): a button
        // that opens it, and the popover reads it: `↺` in the colours of done, not of rework — whether it went back is
        // not known yet. As wide as `↺`, which the Card's height counts (canvas/ticket-card.ts).
        <TicketPathPopover
          pathOf={path}
          flag={
            <button
              type="button"
              className="w-stepper__flag w-stepper__flag--path w-stepper__flag--button nodrag nokey"
              data-testid="stepper-path"
              aria-label="Show the path"
              title="Show the path: the Stages of the Ticket, where it went back and why"
              {...KEEP_FROM_NODE}
            >
              ↺
            </button>
          }
        />
      ) : returns > 0 ? (
        // The count of the path's returns, its words for a screen reader and in the tooltip.
        <span className="w-stepper__flag w-stepper__flag--rework" data-testid="stepper-rework" data-returns={returns} role="img" aria-label={`${returnsText(returns)} to an earlier Stage`} title={`${returnsText(returns)} to an earlier Stage`}>
          ↺{returns}
        </span>
      ) : stage.rework ? (
        // A mark like blocked's, so the Stage's name keeps the room; the tooltip says the word.
        <span className="w-stepper__flag w-stepper__flag--rework" data-testid="stepper-rework" role="img" aria-label="rework" title="rework: Implementing again after a failed mark">
          ↺
        </span>
      ) : null}
      {stage.blocked !== null ? (
        // A mark, not a word: the Card's own row below already reads «blocked» with the reason.
        <span className="w-stepper__flag w-stepper__flag--blocked" data-testid="stepper-blocked" role="img" aria-label="blocked" title={blockedTitle(stage.blocked.reason)}>
          !
        </span>
      ) : null}
      {compact ? (
        <span className="w-stepper__count w-mono" data-testid="stepper-count">
          {stage.index + 1}/{pipeline.length}
        </span>
      ) : null}
      {stage.waits !== null ? (
        <span className="w-stepper__waits" data-testid="stepper-waits">
          {stage.waits}
        </span>
      ) : null}
    </span>
  )
}
