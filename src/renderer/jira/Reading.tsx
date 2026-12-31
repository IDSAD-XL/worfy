// A line for each read of a Jira epic that goes on in main (worfy-jira ticket 03; useReadings.ts), with Cancel: a big epic
// takes minutes, and the person may look at another one meanwhile, or have begun the read in another window.
import type { JiraReading } from '../../shared/jira/context'
import { invoke, readableReason } from '../ipc'
import { Button } from '../theme/Button'
import { SpinnerWords } from '../theme/kit/Spinner'
import { showToast } from '../toast/toasts'

const wordsOf = ({ key, what, at, total }: JiraReading): string => (total === 0 ? `Reading ${key}…` : `Reading ${at} of ${total} ${what} of ${key}`)

export interface ReadingLinesProps {
  projectId: string
  readings: readonly JiraReading[]
  /** Called with the press: the button goes, and the focus has to stay in the view. */
  onCancel: () => void
}

export function ReadingLines({ projectId, readings, onCancel }: ReadingLinesProps) {
  const cancel = async (id: string): Promise<void> => {
    onCancel()
    const answer = await invoke('jira.cancel', { projectId, id })
    if (!answer.ok) showToast({ kind: 'error', key: 'jira-cancel', text: `The reading goes on: ${readableReason(answer.error)}` })
  }
  // Two windows may read one epic at once: one line for both, and one Cancel ends both.
  return [...new Map(readings.map((each) => [each.id, each])).values()].map((reading) => (
    <div key={reading.id} className="w-jira-triage__line w-jira__reading">
      {/* A progress bar, not a status: a screen reader does not read out each of 240 issues. */}
      <div
        className="w-jira-triage__text"
        role="progressbar"
        aria-label={`Reading ${reading.key}`}
        aria-valuetext={wordsOf(reading)}
        {...(reading.total === 0 ? {} : { 'aria-valuemin': 0, 'aria-valuemax': reading.total, 'aria-valuenow': reading.at })}
      >
        <SpinnerWords>{wordsOf(reading)}</SpinnerWords>
      </div>
      <Button onClick={() => void cancel(reading.id)}>Cancel</Button>
    </div>
  ))
}
