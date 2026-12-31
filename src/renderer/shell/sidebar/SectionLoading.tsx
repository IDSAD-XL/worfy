import type { ReactNode } from 'react'
import { readProjectsAgain, useProjects, useProjectsFailure } from '../../projects/useProjects'
import { LoadFailed, SkeletonRows } from '../../theme/kit/Skeleton'
import '../sidebar-section.css'

// What a section of the sidebar shows instead of its rows (worfy-polish ticket 622): their outlines until they are read,
// and the reason with Retry when they could not be. SectionOfProjects is the same for the list of the Projects, which
// every section needs first.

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

interface SectionOfProjectsProps {
  /** What the section lists, for the message of its outlines. */
  what: string
  two?: boolean
  /** The list of the Projects is here, and what the section reads of each is not: the same outlines go on. */
  reading?: boolean
  /** What the section says once the Projects are read. */
  children: ReactNode
}

/** `children` once the list of the Projects is read: until then the outlines, or why it was not read, with Retry. */
export function SectionOfProjects({ what, two = false, reading = false, children }: SectionOfProjectsProps) {
  const state = useProjects()
  const unread = useProjectsFailure()
  if (unread !== undefined) return <SectionFailed text="The Projects could not be read" reason={unread} onRetry={readProjectsAgain} />
  if (state === undefined || reading) return <SectionLoading what={what} two={two} />
  return children
}
