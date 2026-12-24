// The lines of a sign-in with OAuth under the head of its row (worfy-polish ticket 364): where to finish the one that
// goes on, with Open again, Use a worfy window and Cancel, or why it failed; with Cancel alone while it waits for a Sign out. The same in a Project's Integrations, in
// Settings → Integrations, in Add integration and in the popover of the chip «MCP n/m»; the sign-in itself is sign-in.ts.
import { useLayoutEffect, useRef, type ReactNode } from 'react'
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

/**
 * The lines of a sign-in under the head of its row: where to finish it with its three buttons, or why it failed. The box
 * and its live region stand there at all times, empty and out of the layout while there is nothing to say: a screen reader
 * tells only what changes in a region it knows already.
 */
export function SignInLines({ id, signIns, machine, disabled = false, onUseWindow, reason = true }: SignInLinesProps): ReactNode {
  const via = signIns.running[id]
  // Main opens the page once the Sign out is over.
  const waiting = via !== undefined && signIns.waiting[id] === true
  const problem = signIns.problems[id]
  const why = problem === undefined || !reason ? null : problem.reason
  const failed = via === undefined && problem !== undefined && (why !== null || problem.via === 'browser')
  const state = via ?? (failed ? 'failed' : 'idle')

  // The button that had the focus goes away with its lines, or with the row's own Sign in: the focus then falls to the
  // page. It moves to this box instead, so Tab goes on from here. The focus of a person who is elsewhere stays there.
  const box = useRef<HTMLDivElement>(null)
  const inside = useRef(false)
  const { own } = signIns
  useLayoutEffect(() => {
    if (document.activeElement !== document.body || !(inside.current || (state !== 'idle' && own(id)))) return
    box.current?.focus({ preventScroll: true })
  }, [state, own, id])

  return (
    <div
      ref={box}
      tabIndex={-1}
      className={state === 'idle' ? 'w-signing w-signing--idle' : 'w-signing'}
      data-testid={state === 'idle' ? undefined : failed ? 'integration-sign-in-failed' : 'integration-signing-in'}
      data-via={via}
      onFocus={() => (inside.current = true)}
      onBlur={() => (inside.current = false)}
    >
      <span role="status" className="w-signing__text">
        {via === undefined ? null : waiting ? 'Signing out first…' : signingInText(via, machine)}
      </span>
      {via === 'browser' && !waiting ? <span className="w-signing__note">If it shows an error instead of the sign-in page, use a worfy window.</span> : null}
      {why === null ? null : (
        <span role="alert" className="w-signing__problem" data-testid="integration-sign-in-problem">
          {why}
        </span>
      )}
      {via === undefined && !(failed && problem?.via === 'browser') ? null : (
        <span className="w-signing__acts">
          {via === 'browser' && !waiting ? (
            <Button disabled={disabled} onClick={() => void signIns.openAgain(id)} data-testid="integration-open-again">
              Open again
            </Button>
          ) : null}
          {via === 'window' || waiting ? null : (
            <Button disabled={disabled} onClick={via === undefined ? onUseWindow : () => signIns.useWindow(id)} data-testid="integration-use-window">
              Use a worfy window
            </Button>
          )}
          {via === undefined ? null : (
            <Button disabled={disabled} onClick={() => void signIns.cancel(id)} data-testid="integration-sign-in-cancel">
              Cancel
            </Button>
          )}
        </span>
      )}
    </div>
  )
}
