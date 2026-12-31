import { Skeleton, SkeletonBlock, SkeletonLine } from '../theme/kit/Skeleton'
import './pr-inbox.css'

// The outlines of the Pull requests view (worfy-polish ticket 622): the rows of a list, and both panes before the first
// read of GitHub.

/** The titles of the rows are not of one length, in percent. */
const TITLES = [92, 74, 86, 62, 80]

const Rows = () =>
  TITLES.map((width) => (
    <div key={width} className="w-pr-inbox-item">
      <SkeletonBlock style={{ width: 18, height: 18, borderRadius: '50%' }} />
      <span className="w-pr-inbox-item__main">
        <span className="w-pr-inbox-item__title">
          <SkeletonLine width={width} />
        </span>
        <span className="w-pr-inbox-item__sub">
          <SkeletonLine width={48} />
        </span>
      </span>
    </div>
  ))

/** The results of a search that has not answered yet. */
export function ResultsLoading() {
  return (
    <Skeleton what="the results" testId="pr-search-reading">
      <Rows />
    </Skeleton>
  )
}

/** The list and the pane of the inbox. */
export function PanesLoading() {
  return (
    <Skeleton what="the pull requests" testId="pr-inbox-loading">
      <div className="w-pr-inbox__panes">
        <div className="w-pr-inbox-list">
          <div className="w-pr-inbox-group__title">
            <SkeletonLine width={46} />
          </div>
          <Rows />
        </div>
        <div className="w-pr-inbox-pane__inner">
          <div className="w-pr-inbox-pane__title">
            <SkeletonLine width={64} />
          </div>
          <SkeletonLine width={38} />
          <SkeletonBlock style={{ height: 120, marginTop: 16 }} />
          <SkeletonBlock style={{ height: 72, marginTop: 12 }} />
        </div>
      </div>
    </Skeleton>
  )
}
