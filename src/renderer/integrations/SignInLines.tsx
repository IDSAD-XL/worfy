// The lines of a sign-in with OAuth under the head of its row (worfy-polish ticket 364): where to finish the one that
// goes on, with Open again, Use a worfy window and Cancel, or why it failed. The same in a Project's Integrations, in
// Settings → Integrations, in Add integration and in the popover of the chip «MCP n/m»; the sign-in itself is sign-in.ts.
import type { ReactNode } from 'react'
import type { SignInVia } from '../../shared/ipc/integrations'
import { Button } from '../theme/Button'
import type { SignIns } from './sign-in'
import './sign-in.css'

/** What a row says while its sign-in goes on; `machine` — the Machine the page opened on, when it is another one. */
function signingInText(via: SignInVia, machine: string | null): string {
  return `Finish signing in in ${via === 'browser' ? 'your browser' : 'the worfy window'}${machine === null ? '' : ` on ${machine}`}`
}

export interface SignInLinesProps {
  id: string
  signIns: SignIns
  /** The name of the Machine the page opens on; null for this one. */
  machine: string | null
  /** The screen may not change anything (a Linked machine with read-only access). */
  disabled?: boolean
  /** «Use a worfy window» after a sign-in in the browser that failed. */
  onUseWindow: () => void
  /** Whether the reason of a failed one stands here; false where the row says it already. */
  reason?: boolean
}

/** The lines of a sign-in under the head of its row: where to finish it with its three buttons, or why it failed. */
export function SignInLines({ id, signIns, machine, disabled = false, onUseWindow, reason = true }: SignInLinesProps): ReactNode {
  const via = signIns.running[id]
  const problem = signIns.problems[id]
  const why =
    problem === undefined || !reason ? null : (
      <span role="alert" className="w-signing__problem" data-testid="integration-sign-in-problem">
        {problem.reason}
      </span>
    )
  if (via === undefined) {
    if (problem === undefined || (why === null && problem.via === 'window')) return null
    return (
      <div className="w-signing" data-testid="integration-sign-in-failed">
        {why}
        {problem.via === 'browser' ? (
          <span className="w-signing__acts">
            <Button disabled={disabled} onClick={onUseWindow} data-testid="integration-use-window">
              Use a worfy window
            </Button>
          </span>
        ) : null}
      </div>
    )
  }
  return (
    <div className="w-signing" data-testid="integration-signing-in" data-via={via}>
      <span role="status" className="w-signing__text">
        {signingInText(via, machine)}
      </span>
      {via === 'browser' ? <span className="w-signing__note">If it shows an error instead of the sign-in page, use a worfy window.</span> : null}
      {why}
      <span className="w-signing__acts">
        {via === 'browser' ? (
          <>
            <Button disabled={disabled} onClick={() => void signIns.openAgain(id)} data-testid="integration-open-again">
              Open again
            </Button>
            <Button disabled={disabled} onClick={() => signIns.useWindow(id)} data-testid="integration-use-window">
              Use a worfy window
            </Button>
          </>
        ) : null}
        <Button disabled={disabled} onClick={() => void signIns.cancel(id)} data-testid="integration-sign-in-cancel">
          Cancel
        </Button>
      </span>
    </div>
  )
}
