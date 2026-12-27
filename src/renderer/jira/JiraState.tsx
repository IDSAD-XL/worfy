// The state of the Jira view as lines above the epic (src/shared/jira/state.ts, worfy-jira tickets 01 and 04): why Jira is
// not read now, with what to press, and what the agents of the Project may do in Jira. Nothing when there is neither.
import type { JiraAccess, JiraState } from '../../shared/jira/state'
import { useNow } from '../limits/useLimits'
import { Button } from '../theme/Button'
import { showToast } from '../toast/toasts'

export interface JiraStateLineProps {
  state: JiraState
  /** Does again what failed. */
  onRetry: () => void
  /** Opens Project settings → Integrations, where the sign-in and the Tools filter are. */
  onSettings: () => void
}

export function JiraStateLine({ state, onRetry, onSettings }: JiraStateLineProps) {
  return (
    <>
      <Trouble state={state} onRetry={onRetry} onSettings={onSettings} />
      {state.access === undefined ? null : <Access access={state.access} onSettings={onSettings} />}
    </>
  )
}

function Trouble({ state, onRetry, onSettings }: JiraStateLineProps) {
  const now = useNow()
  switch (state.kind) {
    case 'ready':
      return null
    case 'no-integration':
      return (
        <div className="w-jira-state" role="status">
          <p className="w-jira-state__text">To read Jira, this Project needs the Integration Jira and Confluence: add it, or turn it on, in Project settings → Integrations.</p>
          <Button onClick={onSettings}>Open Integrations</Button>
        </div>
      )
    case 'failed': {
      const waits = state.until !== undefined && now < Date.parse(state.until)
      const { report } = state
      // A pause from before whose time is over: nothing is known to be wrong any more.
      if (state.kept === true && state.until !== undefined && !waits) return null
      return (
        <div className="w-jira-state" role={state.kept === true ? 'status' : 'alert'}>
          <p className="w-jira-state__text">{state.message}</p>
          <div className="w-jira-state__buttons">
            {state.cause === 'sign-in' ? <Button onClick={onSettings}>Sign in to Jira</Button> : null}
            {report === undefined ? null : <Button onClick={() => void copyReport(report)}>Copy report</Button>}
            {/* A pause from the disk has nothing that failed just now, so nothing to do again. */}
            {state.kept === true ? null : (
              <Button aria-disabled={waits} onClick={onRetry}>
                Try again
              </Button>
            )}
          </div>
        </div>
      )
    }
  }
}

/** The report goes to the clipboard and nowhere else. */
async function copyReport(report: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(report)
    showToast({ kind: 'info', key: 'jira-report', text: 'The report is copied: the tool and the names of the fields, no text of Jira.' })
  } catch {
    showToast({ kind: 'error', key: 'jira-report', text: 'The report was not copied: the clipboard refused it.' })
  }
}

function accessText({ label, tools }: JiraAccess): string {
  const own = `The agents of this Project have your own list of tools of the Integration «${label}», and worfy left it as it is.`
  switch (tools) {
    case 'read-only':
      return `The agents of this Project can read Jira and cannot write into it: the first Start work sets the Integration «${label}» to Read only. Sessions started before that keep their tools until a restart.`
    case 'all':
      return `The agents of this Project can write into Jira: the Integration «${label}» is set to All tools.`
    case 'own-writes':
      return `${own} Some of these tools write into Jira.`
    case 'own-reads':
      return `${own} None of these tools writes into Jira.`
    case 'own-unknown':
      return `${own} worfy does not know yet whether some of these tools write into Jira.`
  }
}

function Access({ access, onSettings }: { access: readonly JiraAccess[]; onSettings: () => void }) {
  const writes = access.some(({ tools }) => tools === 'all' || tools === 'own-writes')
  return (
    <div className={writes ? 'w-jira-state' : 'w-jira-state w-jira-state--quiet'} role="note">
      <div className="w-jira-state__lines">
        {access.map((each, index) => (
          <p key={index} className="w-jira-state__text">
            {accessText(each)}
          </p>
        ))}
        <p className="w-jira-state__text">worfy does not limit a claude.ai connector or an MCP server of your own: through one of them an agent can still write into Jira.</p>
      </div>
      <Button onClick={onSettings}>Open Integrations</Button>
    </div>
  )
}
