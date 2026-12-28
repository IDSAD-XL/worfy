// The rows of the daily Reports in Settings → Diagnostics (worfy-insights ticket 05): the switch, when the last one went with
// a window that shows it, and the id of this installation. While worfy has no address to send to, only the switch is there,
// off, and it says why.
import { useEffect, useId, useState } from 'react'
import { insightsOf } from '../../shared/settings/app-settings'
import { invoke, readableReason } from '../ipc'
import { SettingRow, SettingSwitch } from '../settings/controls'
import type { SettingsRows } from '../settings/search'
import { setAppSettings, useAppSettings } from '../settings/useAppSettings'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { showToast } from '../toast/toasts'
import './insights.css'
import { followInsights, useInsights } from './store'

const available = (): boolean => useInsights.getState().state?.available === true

export const reportRows = {
  reports: {
    label: 'Send daily reports',
    description: 'Once a day worfy sends its developer errors of worfy with a few cleaned lines of its log, which features you used, and how many lines of code were merged. Off, worfy counts none of it, and what was not sent yet is deleted.',
    words: 'telemetry analytics statistics privacy errors crash',
  },
  last: { label: 'Last report', words: 'show what was sent telemetry privacy', available },
  install: { label: 'Installation ID', words: 'copy telemetry', available },
} satisfies SettingsRows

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

/** `report` with a line for each field; the text itself when it cannot be read as JSON. */
function spread(report: string): string {
  try {
    return JSON.stringify(JSON.parse(report), null, 2)
  } catch {
    return report
  }
}

/** The last Report, all of it; Copy gives the very text the server took. */
function LastReport({ report, onClose }: { report: string; onClose: () => void }) {
  const titleId = useId()
  return (
    <Dialog open onClose={onClose} labelledBy={titleId} className="w-insights-report" data-testid="insights-report">
      <h2 id={titleId} className="w-insights-report__title">
        What was sent
      </h2>
      <pre className="w-insights-report__text" data-testid="insights-report-text">
        {spread(report)}
      </pre>
      <div className="w-insights-report__actions">
        <CopyButton text={report} />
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
  const on = useAppSettings(insightsOf)
  const [problem, setProblem] = useState<string>()
  const [report, setReport] = useState<string>()
  const here = state?.available === true
  const show = (): void => {
    setProblem(undefined)
    void invoke('insights.lastReport').then((result) => {
      if (!result.ok) setProblem(`The report could not be read: ${readableReason(result.error)}`)
      else if (result.value === null) setProblem('The report is not on this computer any more.')
      else setReport(result.value)
    })
  }
  return (
    <>
      <SettingRow
        row={reportRows.reports}
        description={
          <>
            {reportRows.reports.description}
            {state !== null && !here ? <span className="w-insights-line">This worfy has no address to send reports to, so it counts and sends nothing.</span> : null}
            {here && on && state.stopped ? <span className="w-insights-line">The developer asked this build to count and send nothing more. The next build starts again.</span> : null}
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
          checked={here && on}
          disabled={!here}
          onChange={(next) => void setAppSettings({ insights: next }).then((reason) => setProblem(reason === undefined ? undefined : `Not saved: ${reason}`))}
          testId="settings-insights"
        />
      </SettingRow>
      {here ? (
        <>
          <SettingRow row={reportRows.last} description={state.lastSent === null ? 'Nothing sent yet' : `Last sent: ${dateOf(state.lastSent)}`} testId="settings-insights-last">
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
      {report === undefined ? null : <LastReport report={report} onClose={() => setReport(undefined)} />}
    </>
  )
}
