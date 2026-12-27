// The state of the Jira view as one line (src/shared/jira/state.ts, worfy-jira ticket 01): why Jira is not read now, and
// what to press. Nothing when all is well. worfy-jira ticket 04 draws its table of failures here.
import type { JiraState } from '../../shared/jira/state'
import { Button } from '../theme/Button'

export interface JiraStateLineProps {
  state: JiraState
  /** Does again what failed. */
  onRetry: () => void
  /** Opens Project settings → Integrations. */
  onSettings: () => void
}

export function JiraStateLine({ state, onRetry, onSettings }: JiraStateLineProps) {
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
    case 'failed':
      return (
        <div className="w-jira-state" role="alert">
          <p className="w-jira-state__text">{state.message}</p>
          <Button onClick={onRetry}>Try again</Button>
        </div>
      )
  }
}
