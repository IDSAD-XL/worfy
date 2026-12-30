// «worfy now reports its own errors» (worfy-insights ticket 05): the notice before the first Report leaves the computer. It
// stands above the toasts in their corner (toast/ToastRegion.tsx) until the person closes it, and First run has the same text
// under its checks. The words are those of src/shared/insights/notice.ts; when it is shown is in store.ts.
import { useEffect, useId } from 'react'
import { NOTICE_CAUSES_HERE, NOTICE_TEXT, NOTICE_TITLE } from '../../shared/insights/notice'
import { openSettings } from '../settings/settings-window'
import { Button } from '../theme/Button'
import './insights.css'
import { closeNotice, followInsights, toldInFirstRun, useInsights, useSeen } from './store'

function NoticeText({ titleId }: { titleId: string }) {
  const causesHere = useInsights(({ state }) => state?.causesHere === true)
  return (
    <>
      <h2 id={titleId} className="w-insights__title">
        {NOTICE_TITLE}
      </h2>
      {[...NOTICE_TEXT, ...(causesHere ? [NOTICE_CAUSES_HERE] : [])].map((text) => (
        <p key={text} className="w-insights__text">
          {text}
        </p>
      ))}
    </>
  )
}

export function InsightsNotice() {
  const titleId = useId()
  return (
    <section className="w-insights-notice" aria-labelledby={titleId} data-testid="insights-notice">
      <NoticeText titleId={titleId} />
      <div className="w-insights-notice__actions">
        <Button
          onClick={() => {
            closeNotice()
            openSettings('DiagnosticsSection')
          }}
        >
          Open Diagnostics
        </Button>
        <Button variant="primary" onClick={closeNotice}>
          Got it
        </Button>
      </div>
    </section>
  )
}

/** The same text in First run, under the list of its checks; nothing while worfy sends no Reports. */
export function FirstRunInsights() {
  const titleId = useId()
  useEffect(followInsights, [])
  const shown = useInsights(({ state }) => state?.available === true && state.on)
  const toTell = useInsights(({ state }) => state?.toTell === true)
  useSeen(shown && toTell, toldInFirstRun)
  if (!shown) return null
  return (
    <section className="w-insights-first-run" aria-labelledby={titleId} data-testid="first-run-insights">
      <NoticeText titleId={titleId} />
    </section>
  )
}
