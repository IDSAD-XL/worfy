// The size of the whole epic on the Scoping screen (worfy-jira ticket 09): the range of changed lines, between the past changes
// that are like it. An answer moves it (src/shared/jira/plan-state.ts), and what the scale cannot show is said in its tooltip.
// Never one number, a sum of the stories, a date or a chance.
import type { CSSProperties } from 'react'
import type { PlanSize } from '../../shared/jira/plan-state'
import { linesText, testsText, type Research } from '../../shared/jira/scoping'
import { Tooltip } from '../theme/kit/Tooltip'

/** Where `lines` stand, in percent. By the root: a small change is told from a smaller one, and a large one fits. */
const placeOf = (lines: number, end: number): number => Math.sqrt(Math.min(lines, end) / end) * 100
/** A range that is drawn is never a line. */
const NARROWEST = 2

const aboutText = (tests: Research['tests']): string =>
  [
    'The changed lines of source code of the whole epic, not a sum of its stories.',
    'The upper bound is doubled already: every miss of the trials was too low.',
    `Tests come on top: ${testsText(tests)}`,
    'To three of the eight epics of the trials 7, 9 and 18 stories were added later.',
    'An answer moves the range by the classes of the stories: such a shift is rough.',
  ].join('\n')

export function SizeScale({ size, research: { similar, tests } }: { size: PlanSize; research: Pick<Research, 'similar' | 'tests'> }) {
  const { low, high, rough, end } = size
  const lines = `${linesText({ low, high })} changed lines`
  const whole = rough ? 'the whole epic, rough' : 'the whole epic'
  const from = Math.min(placeOf(low, end), 100 - NARROWEST)
  const style: CSSProperties = { left: `${from}%`, width: `${Math.max(NARROWEST, placeOf(high, end) - from)}%` }
  return (
    <Tooltip label={aboutText(tests)}>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- its tooltip says what is not on the screen, and the keyboard gets to it with Tab. */}
      <div className="w-jira-scale" role="img" tabIndex={0} aria-label={`Size: ${lines}, ${whole}`}>
        <span className="w-jira-scale__words">
          <strong>{lines}</strong>
          <span className="w-jira-muted">{whole}</span>
        </span>
        <span className="w-jira-scale__track">
          <span className="w-jira-scale__range" style={style} />
          {similar.map(({ commit, source }) => (
            <span key={commit} className="w-jira-scale__past" style={{ left: `${placeOf(source, end)}%` }} />
          ))}
        </span>
        {similar.length === 0 ? null : (
          <span className="w-jira-scale__key w-jira-muted">
            <span className="w-jira-scale__mark" /> similar past changes
          </span>
        )}
      </div>
    </Tooltip>
  )
}
