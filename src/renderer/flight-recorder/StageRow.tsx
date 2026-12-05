// The row of Stages with arcs of a Ticket (worfy-ticket-path ticket 02; point 5 of the spec's solution; variant A of
// docs/product/affectui/prototype-ticket-path.html): its Stages in a row, each with its time and attempts; one arc
// under the row per pair «from → to» with its count of returns; the reasons in a line per arc under the arcs.
//
// - Run history draws it in the Overview of a selected Ticket (DetailPanel.tsx) and in the tab Rounds
//   (LimitsBlock.tsx), from the Stage spans of the Ticket's row the screen already has (stageRowOfTicket,
//   src/shared/flight-recorder/ticket-path.ts): nothing is read for it.
// - The Stages are coloured like the dots of the Stepper (pipeline/stepper.css): a Stage passed has the ready dot,
//   the one the Ticket stands on last the working dot and colours, and the word «now» (a live Run) or «last» beside
//   it, so neither is told by colour alone. The arcs have the rework colours of the Stepper's ↺.
// - The arcs and their counts are a picture (aria-hidden): the Stages, their attempts and every reason are text.
// - The popover «path» of a Card (pipeline/TicketPath.tsx, ticket 05) draws it from a Ticket's whole path, where CI
//   counts its runs and red ones: a Stage with them says so under its attempts. A Run's spans count none.
import type { PathArc, PathStage, StageRow } from '../../shared/flight-recorder/ticket-path'
import { formatDuration } from './store'
import './stage-row.css'

/** The width of a Stage's box and the room between two, in pixels: the arcs are drawn from them. */
const BOX = 104
const GAP = 12
const STEP = BOX + GAP

/** «Gate REJECTED ×2, review»: the reasons of an arc, the most frequent first. */
const reasonsText = (arc: PathArc): string => arc.reasons.map((reason) => (reason.count > 1 ? `${reason.label} ×${reason.count}` : reason.label)).join(', ')

const attemptsWords = (count: number): string => (count === 1 ? '1 attempt' : `${count} attempts`)

function StageBox({ stage, current, live }: { stage: PathStage; current: boolean; live: boolean }) {
  return (
    <li className="w-stage-row__stage" data-testid="stage-row-stage" data-stage={stage.id} data-state={current ? 'current' : 'passed'} style={{ width: BOX }}>
      <span className="w-stage-row__name">
        <span className="w-stage-row__dot" aria-hidden="true" />
        {stage.label}
      </span>
      <span className="w-stage-row__time w-mono" data-testid="stage-row-time">
        {stage.approx ? '≈ ' : ''}
        {formatDuration(stage.time)}
      </span>
      <span className="w-stage-row__tries">
        <span aria-hidden="true">×{stage.attempts}</span>
        <span className="w-stage-row__sr">{attemptsWords(stage.attempts)}</span>
        {current ? <span className="w-stage-row__here"> · {live ? 'now' : 'last'}</span> : null}
      </span>
      {stage.ci !== null ? (
        // CI's runs and red ones (the popover «path», worfy-ticket-path ticket 05): red CI is no return, it stays in CI.
        <span className="w-stage-row__ci" data-testid="stage-row-ci">
          {stage.ci.runs === 1 ? '1 run' : `${stage.ci.runs} runs`}, {stage.ci.red} red
        </span>
      ) : null}
    </li>
  )
}

/** The arcs under the row: from the middle of the Stage left to the one gone back to, the count near its landing. */
function Arcs({ row }: { row: StageRow }) {
  const index = new Map(row.stages.map((stage, at) => [stage.id, at]))
  const middle = (id: string): number => (index.get(id) ?? 0) * STEP + BOX / 2
  const depth = (k: number): number => 18 + k * 14
  const spread = row.arcs.length - 1
  return (
    <svg className="w-stage-row__arcs" data-testid="stage-row-arcs" width={row.stages.length * STEP - GAP} height={depth(spread) + 10} aria-hidden="true">
      {row.arcs.map((arc, k) => {
        const from = middle(arc.from)
        // Arcs landing on one Stage land side by side.
        const to = middle(arc.to) + (k - spread / 2) * 8
        const d = depth(k)
        const x = 0.28 * from + 0.72 * to
        const y = 0.68 * d
        return (
          <g key={`${arc.from}\u0000${arc.to}`} data-testid="stage-row-arc" data-from={arc.from} data-to={arc.to}>
            <path className="w-stage-row__arc" d={`M${from} 0 C ${from} ${d}, ${to} ${d}, ${to} 4`} strokeWidth={1 + Math.min(arc.count, 3)} />
            <path className="w-stage-row__head" d={`M${to - 4} 9 L${to} 2 L${to + 4} 9`} />
            <rect className="w-stage-row__count-bg" x={x - 13} y={y - 8} width={26} height={15} rx={4} />
            <text className="w-stage-row__count" x={x} y={y + 3} textAnchor="middle">
              ×{arc.count}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/** The row of Stages with arcs; `label` names it for a screen reader, `live` — the Run goes on. */
export function StageRowView({ row, label, live }: { row: StageRow; label: string; live: boolean }) {
  return (
    <section className="w-stage-row" data-testid="stage-row" aria-label={label}>
      <div className="w-stage-row__track">
        <ol className="w-stage-row__stages" aria-label="Stages" style={{ gap: GAP }}>
          {row.stages.map((stage) => (
            <StageBox key={stage.id} stage={stage} current={stage.id === row.current} live={live} />
          ))}
        </ol>
        {row.arcs.length > 0 ? <Arcs row={row} /> : null}
      </div>
      {row.arcs.length > 0 ? (
        <ul className="w-stage-row__reasons" data-testid="stage-row-reasons" aria-label="Returns">
          {row.arcs.map((arc) => (
            <li key={`${arc.from}\u0000${arc.to}`} data-testid="stage-row-reason">
              <span aria-hidden="true">↩ </span>
              {arc.fromLabel} → {arc.toLabel} ×{arc.count} · {reasonsText(arc)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="w-stage-row__none" data-testid="stage-row-no-returns">
          No returns to an earlier Stage.
        </p>
      )}
    </section>
  )
}
