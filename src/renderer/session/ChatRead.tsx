// What a chat shows of the read of its history (worfy-polish ticket 621): the outlines of the last messages while it is
// read, why it was not read with Retry, and, over the messages of a Session that runs already, that the ones before them are
// on their way. A history that was read and is empty is the Transcript's own "No messages yet".
import type { HistoryRead } from '../claude-home/useClaudeHome'
import { useLongWords, useWait } from '../theme/kit/loading'
import { LoadFailed, SkeletonMessages } from '../theme/kit/Skeleton'
import { Spinner } from '../theme/kit/Spinner'

/** In place of the rows of a chat that has none yet. */
export function ChatRead({ read }: { read: HistoryRead }) {
  if (read.state === 'reading') return <SkeletonMessages what="the messages" className="w-tr__loading" since={read.since} testId="chat-loading" />
  return (
    <div className="w-tr__empty">
      <LoadFailed text="The messages were not read" reason={read.reason} onRetry={read.retry} />
    </div>
  )
}

/** Over the rows of now, at the top of the log: it takes no room, so no row moves when it comes and goes. */
export function EarlierRead({ since }: { since: number | undefined }) {
  const phase = useWait(since)
  const words = useLongWords()
  return (
    <div className="w-tr-reading">
      <span className="w-skeleton__said" role="status">
        {phase === 'held' ? '' : 'Loading earlier messages\u2026'}
      </span>
      {phase === 'held' ? null : (
        <span className="w-tr-reading__words" aria-hidden="true" data-testid="transcript-reading">
          <Spinner />
          {phase === 'long' ? words : 'Loading earlier\u2026'}
        </span>
      )}
    </div>
  )
}
