// What goes on in worfy now, in plain words (worfy-polish ticket 370): the text a small model writes while this tab is open
// (src/main/assistant/summary/), the moment it holds for, and what is wrong with it when it could not be written anew. The
// whole text is marked «Updating…» as soon as something changed (owner, 2026-12-24), never a paragraph of it.
//
// The text has a part per Project (ticket 589), a heading per feature, a coloured label at the start of a line and bold words, and nothing more
// (summary-marks.ts, ticket 516): no link, picture, HTML, code or command of it works. It was written from texts of
// Sessions, Tickets and strangers, so the rest of it is only words.
import { Fragment, useEffect, useRef, type ReactElement } from 'react'
import { summaryParts, type SummaryBlock, type SummaryLabel, type SummaryWords } from '../../shared/assistant/summary-marks'
import type { AssistantView, SummaryProblem } from '../../shared/assistant/window'
import { useSectionOnScreen } from '../shell/sidebar-visibility'
import { Chip, type Status } from '../theme/Chip'
import { momentText } from './format'
import { useActs } from './home'
import { Icon, Spark } from './icons'
import { RateButtons } from './parts'
import { ASSISTANT_SECTION, showSummary, updateSummary } from './useAssistant'

const LABELS: Readonly<Record<SummaryLabel, { variant: Status; word: string }>> = {
  waits: { variant: 'blocked', word: 'Waits for you' },
  ready: { variant: 'ready', word: 'Ready' },
  work: { variant: 'working', word: 'In work' },
}

/* The text is replaced whole: no part of it has a name of its own, so each is known by its place. */
const words = (of: readonly SummaryWords[]): ReactElement[] => of.map(({ text, bold }, index) => (bold ? <strong key={index}>{text}</strong> : <Fragment key={index}>{text}</Fragment>))

/** `under`: it stands under the name of a Project, so its heading is one level lower. */
function Block({ block, under }: { block: SummaryBlock; under: boolean }): ReactElement {
  if (block.kind === 'heading') return under ? <h6>{words(block.words)}</h6> : <h5>{words(block.words)}</h5>
  if (block.kind === 'paragraph') return <p>{words(block.words)}</p>
  return (
    <ul>
      {block.lines.map((line, index) => (
        <li key={index}>
          {line.label === null ? null : (
            <>
              <Chip variant={LABELS[line.label].variant} label={LABELS[line.label].word} icon={null} />{' '}
            </>
          )}
          {words(line.words)}
        </li>
      ))}
    </ul>
  )
}

/** Each Project has its name, and a line parts two; `only`: worfy has one Project, whose name says nothing. */
function Parts({ text, only }: { text: string; only: boolean }): ReactElement[] {
  const parts = summaryParts(text)
  // What is of no Project has a name of its own beside the only one.
  const named = !only || parts.filter((part) => part.name !== null).length > 1
  return parts.map(({ name, blocks }, index) => {
    const under = named && name !== null
    return (
      <Fragment key={index}>
        {/* Only seen: the headings tell a screen reader where a Project begins. */}
        {under && index > 0 && parts[index - 1]!.name !== null ? <hr aria-hidden="true" /> : null}
        {under ? <h5 className="w-asst-now__project">{name}</h5> : null}
        {blocks.map((block, at) => (
          <Block key={at} block={block} under={under} />
        ))}
      </Fragment>
    )
  })
}

function reasonText(problem: SummaryProblem): string {
  switch (problem.kind) {
    case 'off':
      return 'Assistant is off.'
    case 'limits':
      return `The Limits hold it${problem.until === null ? '' : ` until ${momentText(problem.until)}`}.`
    case 'daily-limit':
      return 'The daily limit of the Assistant is used.'
    case 'timed-out':
      return 'No answer came in time.'
    case 'failed':
      return 'The request failed.'
  }
}

/**
 * Tells main that the tab is on the screen, until it leaves, another section takes the panel, the sidebar collapses or the
 * window is hidden: a text is written only then. The sidebar keeps a section it does not show mounted, only hidden (shell/Sidebar.tsx).
 */
function useShown(): void {
  const inFront = useSectionOnScreen(ASSISTANT_SECTION)
  useEffect(() => {
    if (!inFront) return
    const tell = (): void => showSummary(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', tell)
    tell()
    return () => {
      document.removeEventListener('visibilitychange', tell)
      showSummary(false)
    }
  }, [inFront])
}

/** `projects`: how many Projects worfy has. */
export function SummaryText({ text, projects }: { text: AssistantView['summary']['text']; projects: number }): ReactElement {
  useShown()
  const card = useRef<HTMLDivElement>(null)
  const update = useActs('summary')(() => void updateSummary())
  const { shown, writing, problem } = text
  const old = !writing && problem !== null
  const state = writing ? 'updating' : old ? 'old' : shown === null ? 'empty' : 'ready'
  return (
    <div ref={card} tabIndex={-1} className="w-asst-card w-asst-now" data-testid="assistant-now" data-state={state} aria-busy={writing}>
      <h4>
        <Spark size={12} />
        What goes on now
      </h4>
      {/* Above the text: a long one would hide the mark below the edge of the section. */}
      <div className="w-asst-now__state">
        <span role="status">
          {writing ? (
            <>
              <Icon name="clock" size={12} />
              Updating…
            </>
          ) : old ? (
            <>
              <Icon name="info" size={12} />
              {shown === null ? null : `Not updated since ${momentText(shown.at)}. `}
              {reasonText(problem)}
            </>
          ) : shown === null ? null : (
            // Heard, not seen: the new text took the place of the old one.
            <span className="w-asst-now__heard">Up to date.</span>
          )}
        </span>
        {old && problem.kind !== 'off' ? (
          <button
            type="button"
            className="w-asst-button"
            data-action="update-summary"
            {...update}
            onClick={(event) => {
              // The button goes once the request is out: the focus stays at the text, not lost with it.
              if (update['aria-disabled'] === undefined) card.current?.focus()
              update.onClick(event)
            }}
          >
            Update now
          </button>
        ) : null}
      </div>
      {shown === null ? (
        <p className="w-asst-now__empty">{writing ? 'worfy writes what goes on now.' : old ? 'There is no text yet.' : 'Nothing goes on, and nothing waits for you.'}</p>
      ) : (
        <>
          <div className="w-asst-now__text">
            <Parts text={shown.text} only={projects === 1} />
          </div>
          <div className="w-asst-now__foot">
            <span className="w-asst-now__moment">As of {momentText(shown.at)}</span>
            <RateButtons target={{ kind: 'summary', id: shown.id }} rating={text.rating} />
          </div>
        </>
      )}
    </div>
  )
}
