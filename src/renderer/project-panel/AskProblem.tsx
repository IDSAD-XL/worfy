import { isNotMasked } from '../../shared/masking/unreadable'
import { windowMachine } from '../ipc'
import { writeAction } from '../projects/read-only'
import { useReadOnly } from '../projects/useProjects'

/**
 * Why an answer of Needs you did not go. A message Masking could not check has «Send as is» beside the reason, as in the
 * input field (worfy-polish ticket 459): `asIs` sends it unmasked, null when there is nothing to send. Not in a window of
 * a Linked machine: main takes no such message from there.
 */
export function AskProblem({ problem, asIs = null }: { problem: string; asIs?: (() => void) | null }) {
  const readOnly = useReadOnly()
  return (
    <p className="w-needs-you__problem" role="alert">
      {problem}
      {isNotMasked(problem) && windowMachine() === null && asIs !== null ? (
        <>
          {' '}
          <button type="button" className="w-link w-needs-you__action" data-testid="needs-you-send-as-is" {...writeAction(readOnly, asIs, 'Send the message without Masking: the model gets the text as it stands here')}>
            Send as is
          </button>
        </>
      ) : null}
    </p>
  )
}
