// The state of the Jira view as lines above the epic (src/shared/jira/state.ts, worfy-jira tickets 01 and 04): why Jira is
// not read now, with what to press, and what the agents of the Project may do in Jira. Nothing when there is neither.
import type { JiraAccess, JiraState } from '../../shared/jira/state'
import { useNow } from '../limits/useLimits'
import { Button } from '../theme/Button'
import { Tooltip } from '../theme/kit/Tooltip'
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
    case 'choose-site':
      // The view asks for the site itself (SiteChoice.tsx).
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

/** What the line leaves out, in the tooltip of its button; undefined when it says everything. */
function accessHint({ label, tools }: JiraAccess): string | undefined {
  switch (tools) {
    case 'read-only':
      return `The Integration «${label}» is set to Read only: the first Start work does it once. A Session started before that keeps its tools until a restart.`
    case 'own-reads':
      return `The Integration «${label}» has your own list of tools, and none of them writes into Jira. worfy left it as it is.`
    case 'own-unknown':
      return `The Integration «${label}» has your own list of tools, and worfy left it as it is. Its service has not said yet which of them write.`
    case 'all':
    case 'own-writes':
      return undefined
  }
}

const NOT_LIMITED = 'A claude.ai connector or your own MCP server is not limited by this.'

/** One line while the agents cannot write into Jira by an Integration, and a loud one, about those that let them, when they can. */
function Access({ access, onSettings }: { access: readonly JiraAccess[]; onSettings: () => void }) {
  const writes = access.flatMap(({ label, tools }) =>
    tools === 'all' ? [`the Integration «${label}» is set to All tools`] : tools === 'own-writes' ? [`your list of tools of the Integration «${label}» has some that write`] : [],
  )
  if (writes.length > 0) {
    return (
      <div className="w-jira-state" role="note">
        <p className="w-jira-state__text">Agents here can write into Jira: {writes.join(', and ')}. A claude.ai connector or your own MCP server is not limited either.</p>
        <Button onClick={onSettings}>Open Integrations</Button>
      </div>
    )
  }
  const unknown = access.some(({ tools }) => tools === 'own-unknown')
  return (
    <div className="w-jira-state w-jira-state--quiet" role="note">
      <p className="w-jira-state__text">
        {unknown ? 'worfy does not know yet whether agents here can write into Jira by your list of tools.' : 'Agents here can only read Jira.'} {NOT_LIMITED}
      </p>
      <Tooltip label={access.flatMap((each) => accessHint(each) ?? []).join(' ')}>
        <Button onClick={onSettings}>Open Integrations</Button>
      </Tooltip>
    </div>
  )
}
