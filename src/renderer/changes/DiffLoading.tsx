import { LoadFailed, Skeleton, SkeletonBlock, SkeletonLine } from '../theme/kit/Skeleton'
import './changes.css'

// The outlines of the diff screen (worfy-polish ticket 622): its tree of files and its diff.

/** Whether the list of files is read now or was not read; absent — it is there. An empty screen says nothing until then. */
export type Unread = 'reading' | 'failed'

/** The rows of the tree: how deep each stands and how long its name is, in percent. */
const TREE = [
  [0, 54],
  [1, 72],
  [1, 58],
  [0, 46],
  [1, 80],
  [1, 64],
] as const

/** The outlines of the tree. The diff beside it says what is read. */
export function TreeLoading() {
  return (
    <Skeleton what="the files" testId="changes-tree-reading" silent>
      {TREE.map(([depth, width], row) => (
        <div key={row} className="w-changes__row" style={{ paddingLeft: 12 + depth * 14 }}>
          <SkeletonLine width={width} />
        </div>
      ))}
    </Skeleton>
  )
}

/** The lines of a file, each in percent of its width. */
const LINES = [34, 58, 46, 72, 28, 64]

/** The outlines of two files of the diff. */
export function DiffLoading() {
  return (
    <Skeleton what="the changes" testId="changes-diff-reading">
      {[LINES, LINES.slice(1, 5)].map((lines) => (
        <div key={lines.length}>
          <div className="w-changes__block w-changes__block--head">
            <div className="w-changes__file-head">
              <SkeletonLine width={42} />
            </div>
          </div>
          <div className="w-changes__block is-last">
            {lines.map((width) => (
              <div key={width} style={{ padding: '4px 12px' }}>
                <SkeletonBlock style={{ width: `${width}%`, height: 10 }} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </Skeleton>
  )
}

/** Why the changes could not be read, with Retry. */
export function ChangesFailed({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  return (
    <div className="w-changes__message">
      <LoadFailed text="The changes were not read" reason={reason} onRetry={onRetry} />
    </div>
  )
}

/** Both, before the screen has anything to draw: no subject of it is read yet. */
export function DiffScreenLoading() {
  return (
    <div className="w-changes__main">
      <div className="w-changes__tree">
        <TreeLoading />
      </div>
      <div className="w-changes__column">
        <div className="w-changes__diff">
          <DiffLoading />
        </div>
      </div>
    </div>
  )
}
