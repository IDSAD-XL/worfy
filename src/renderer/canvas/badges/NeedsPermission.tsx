import { useSessionNodeViewOf } from '../../session/node-sessions'
import { PermissionBadge } from '../WaitingBadge'
import type { SlotProps } from './index'

// "Needs permission" on the Node of a Session worfy runs, while Claude Code waits for an answer to
// a permission request (ticket 21; the request itself is a card in the transcript,
// session/PermissionCard.tsx). A click opens the Session, where the card is. While every open
// request is a question (worfy-ui ticket 17), "Waits for answer" (WaitsForAnswer.tsx) stands instead.
export const order = 5

export default function NeedsPermission({ subject }: SlotProps) {
  const view = useSessionNodeViewOf(subject.kind === 'session' ? subject.projectId : undefined, subject.kind === 'session' ? subject.sessionId : '')
  return <PermissionBadge view={subject.kind === 'session' ? view : undefined} />
}
