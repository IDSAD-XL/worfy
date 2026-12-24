// What goes on in worfy now, in plain words (worfy-polish ticket 370): the text a small model writes while this tab is open
// (src/main/assistant/summary/), the moment it holds for, and what is wrong with it when it could not be written anew. The
// whole text is marked «Updating…» as soon as something changed (owner, 2026-12-24), never a paragraph of it.
//
// The text is plain: no Markdown, no link and no command of it works. It was written from texts of Sessions, Tickets and
// strangers, so nothing in it may be more than words.
import { useEffect, useRef, type ReactElement } from 'react'
import type { AssistantView, SummaryProblem } from '../../shared/assistant/window'
import { useSidebarScope } from '../shell/sidebar-scope'
import { momentText } from './format'
import { Icon, Spark } from './icons'
import { RateButtons } from './parts'
import { ASSISTANT_SECTION, showSummary, updateSummary } from './useAssistant'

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
 * Tells main that the tab is on the screen, until it leaves, another section takes the panel or the window is hidden: a text
 * is written only then. The sidebar keeps a section it does not show mounted, only hidden (shell/Sidebar.tsx).
 */
function useShown(): void {
  const inFront = useSidebarScope((state) => state.section === ASSISTANT_SECTION)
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

export function SummaryText({ text }: { text: AssistantView['summary']['text'] }): ReactElement {
  useShown()
  const card = useRef<HTMLDivElement>(null)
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
          <button type="button" className="w-asst-button" data-action="update-summary" onClick={() => {
              // The button goes once the request is out: the focus stays at the text, not lost with it.
              card.current?.focus()
              void updateSummary()
            }}>
            Update now
          </button>
        ) : null}
      </div>
      {shown === null ? (
        <p className="w-asst-now__empty">{writing ? 'worfy writes what goes on now.' : old ? 'There is no text yet.' : 'Nothing goes on, and nothing waits for you.'}</p>
      ) : (
        <>
          <div className="w-asst-now__text">
            {shown.text.split(/\n{2,}/u).map((paragraph, index) => (
              // The text is replaced whole: a paragraph has no name of its own.
              <p key={index}>{paragraph}</p>
            ))}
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
