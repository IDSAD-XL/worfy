import { LoadFailed, SkeletonRows } from '../../theme/kit/Skeleton'
import '../sidebar-section.css'

// What a section of the sidebar shows instead of its rows (worfy-polish ticket 622): their outlines until they are read,
// and the reason with Retry when they could not be.

/** The outlines of a section's rows, one line each; `two` for rows with a second line. */
export function SectionLoading({ what, count = 3, two = false }: { what: string; count?: number; two?: boolean }) {
  return <SkeletonRows what={what} testId="section-reading" count={count} lines={two ? [72, 48] : [78]} row="w-sidebar-section__reading" />
}

export function SectionFailed({ text, reason, onRetry }: { text: string; reason: string; onRetry: () => void }) {
  return (
    <div className="w-sidebar-section__failed">
      <LoadFailed text={text} reason={reason} onRetry={onRetry} />
    </div>
  )
}
