// The rows of the daily Reports in Settings → Diagnostics (worfy-insights ticket 05): the switch, when the last one went with
// a window that shows it, and the id of this installation. While worfy has no address to send to, only the switch is there,
// off, and it says why.
import { useEffect, useId, useState } from 'react'
import { NOTICE_CAUSES_HERE } from '../../shared/insights/notice'
import { invoke, readableReason } from '../ipc'
import { SettingRow, SettingSwitch } from '../settings/controls'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { showToast } from '../toast/toasts'
import './insights.css'
import { reportRows } from './report-rows'
import { followInsights, useInsights } from './store'

const pad = (value: number): string => String(value).padStart(2, '0')

/** The local date of `time`, YYYY-MM-DD. */
function dateOf(time: string): string {
  const date = new Date(time)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Copies `text`, and says so on itself until it is drawn anew. */
function CopyButton({ text, name }: { text: string; name?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = (): void => {
    void navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => showToast({ kind: 'error', key: 'insights-copy', text: 'Not copied: the clipboard refused it.' }),
    )
  }
  return (
    <Button onClick={copy} aria-label={name === undefined ? undefined : `${copied ? 'Copied' : 'Copy'} ${name}`}>
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}

/** `text` with a line for each field; the text itself when it cannot be read as JSON. */
function spread(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

interface Sent {
  report: string
  /** What Claude last answered here about the cause of an error; null on a computer the server never asked for that. */
  diagnosis: string | null
}

/** The last Report, all of it, and the last cause found here; Copy gives the very texts the server took. */
function LastReport({ sent: { report, diagnosis }, onClose }: { sent: Sent; onClose: () => void }) {
  const titleId = useId()
  return (
    <Dialog open onClose={onClose} labelledBy={titleId} className="w-insights-report" data-testid="insights-report">
      <h2 id={titleId} className="w-insights-report__title">
        What was sent
      </h2>
      <div className="w-insights-report__body">
        {/* First: a Report may be thousands of lines, and nobody would find it below them. */}
        {diagnosis === null ? null : (
          <>
            <h3 className="w-insights-report__part">The last cause of an error Claude looked for on this computer</h3>
            <pre className="w-insights-report__text" data-testid="insights-diagnosis-text">
              {spread(diagnosis)}
            </pre>
            <h3 className="w-insights-report__part">The last report</h3>
          </>
        )}
        <pre className="w-insights-report__text" data-testid="insights-report-text">
          {spread(report)}
        </pre>
      </div>
      <div className="w-insights-report__actions">
        <CopyButton text={diagnosis === null ? report : `${diagnosis}\n${report}`} />
        <Button variant="primary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Dialog>
  )
}

export function DailyReports() {
  useEffect(followInsights, [])
  const state = useInsights((store) => store.state)
  const [problem, setProblem] = useState<string>()
  const [sent, setSent] = useState<Sent>()
  const here = state?.available === true
  const show = (): void => {
    setProblem(undefined)
    void Promise.all([invoke('insights.lastReport'), invoke('insights.lastDiagnosis')]).then(([report, diagnosis]) => {
      if (!report.ok) setProblem(`The report could not be read: ${readableReason(report.error)}`)
      else if (report.value === null) setProblem('The report is not on this computer any more.')
      else if (!diagnosis.ok) setProblem(`The cause that was sent could not be read: ${readableReason(diagnosis.error)}`)
      else setSent({ report: report.value, diagnosis: diagnosis.value })
    })
  }
  return (
    <>
      <SettingRow
        row={reportRows.reports}
        description={
          <>
            {reportRows.reports.description}
            {here && state.causesHere ? <span className="w-insights-line">{NOTICE_CAUSES_HERE}</span> : null}
            {state !== null && !here ? <span className="w-insights-line">This worfy has no address to send reports to, so it counts and sends nothing.</span> : null}
            {here && state.on && state.stopped ? <span className="w-insights-line">The developer asked this build to count and send nothing more. The next build starts again.</span> : null}
            {problem === undefined ? null : (
              <span className="w-insights-line" role="alert">
                {problem}
              </span>
            )}
          </>
        }
        disabled={!here}
        testId="settings-insights-row"
      >
        <SettingSwitch
          label={reportRows.reports.label}
          checked={here && state.on}
          disabled={!here}
          onChange={(next) => void invoke('insights.turn', next).then((result) => setProblem(result.ok ? undefined : `Not saved: ${readableReason(result.error)}`))}
          testId="settings-insights"
        />
      </SettingRow>
      {here ? (
        <>
          <SettingRow
            row={reportRows.last}
            description={
              <>
                {state.lastSent === null ? 'Nothing sent yet' : `Last sent: ${dateOf(state.lastSent)}`}
                {state.lastSent !== null && state.withoutTexts ? <span className="w-insights-line">It went without the texts of its errors: worfy could not read all the names it hides in them. app.log says why.</span> : null}
                {state.refused === null ? null : (
                  <span className="w-insights-line">
                    The server refused the report of {state.refused.day} ({state.refused.status}). It was sent and then deleted here.
                  </span>
                )}
              </>
            }
            testId="settings-insights-last"
          >
            <Button onClick={show} disabled={state.lastSent === null}>
              Show what was sent
            </Button>
          </SettingRow>
          <SettingRow
            row={reportRows.install}
            description={state.install === null ? 'A random ID the server gives this worfy with its first report.' : <span className="w-insights-install">{state.install}</span>}
            testId="settings-insights-install"
          >
            {state.install === null ? null : <CopyButton key={state.install} text={state.install} name="the installation ID" />}
          </SettingRow>
        </>
      ) : null}
      {sent === undefined ? null : <LastReport sent={sent} onClose={() => setSent(undefined)} />}
    </>
  )
}
