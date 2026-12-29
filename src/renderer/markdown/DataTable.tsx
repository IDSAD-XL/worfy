import { cloneElement, isValidElement, useContext, useMemo, type AriaAttributes, type CSSProperties, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { ICON } from './copy-action'
import { AS_WRITTEN, barsOf, changeTable, DataTablesContext, MIN_ROWS, nextSort, sortedRows, useTableViews, type Bar, type Sort, type TableData } from './data-tables'
import './data-table.css'

// A table of a chat (worfy-live-blocks ticket 05): Markdown.tsx draws it so inside ChatTables. Its numbers stand to the
// right (data-tables.ts puts them there), a press on a header sorts it, and Bars shows the size of each number in its cell.
//
// Nothing of it is text of the page: find (session/transcript-find.ts) and the comments on quotes (session/quote-text.ts)
// count the characters of the message. So the sign of the sort and Bars are icons, a bar is a background, and a row that
// was moved says its place in the text in `data-row-at`, for the comments. Find has the rows back as they are written.
//
// The rows and cells are the elements react-markdown made: a row is moved with its links and code in it, and a table with
// nothing chosen is drawn with no element made anew but its headers.

/** Around the messages of a chat: their tables are data. */
export function ChatTables({ streaming = false, asWritten = false, children }: { streaming?: boolean; asWritten?: boolean; children: ReactNode }) {
  const here = useMemo(() => ({ streaming, asWritten }), [streaming, asWritten])
  return <DataTablesContext.Provider value={here}>{children}</DataTablesContext.Provider>
}

type Part = ReactElement<{ children?: ReactNode; className?: string; style?: CSSProperties } & Record<`data-${string}`, unknown> & AriaAttributes>

const partsOf = (children: ReactNode): Part[] => [children].flat().filter((child): child is Part => isValidElement(child))

/** The bars icon: three lines of different lengths from one edge. */
const BARS = (
  <svg {...ICON} strokeWidth={2}>
    <path d="M3 4h10M3 8h5.5M3 12h7.5" />
  </svg>
)

function withBar(cell: Part, bar: Bar | null): Part {
  if (bar === null) return cell
  const place = { '--bar-from': `${bar.from}%`, '--bar-to': `${bar.to}%` } as CSSProperties
  return cloneElement(cell, { className: `${cell.props.className ?? ''} w-md__bar`, style: { ...cell.props.style, ...place } })
}

/** Both ways a column can go, and the way it goes now. */
function SortSign({ sort }: { sort: Sort | null }) {
  return (
    <svg className="w-md__sort-sign" width="8" height="10" viewBox="0 0 8 10" fill="currentColor" aria-hidden="true">
      {sort?.descending === true ? null : <path d="M4 0.5L7 4H1z" />}
      {sort?.descending === false ? null : <path d="M4 9.5L1 6h6z" />}
    </svg>
  )
}

/** Whether the press left words of this header selected, to copy or to comment on. A press of a key (`detail` 0) selects nothing. */
function endsSelection({ detail, currentTarget }: MouseEvent<HTMLElement>): boolean {
  const selection = globalThis.getSelection?.()
  return detail > 0 && selection?.isCollapsed === false && selection.getRangeAt(0).intersectsNode(currentTarget)
}

/** A header as the button that sorts by its column. One with a link keeps the link, with the button after it. */
function sortable(header: Part, table: TableData, column: number, sort: Sort | null, asWritten: boolean): Part {
  const name = (table.headers[column] ?? '').trim()
  const own = sort?.column === column ? sort : null
  const beside = name === '' || table.links[column] === true
  const button = (
    <button
      type="button"
      className={beside ? 'w-md__sort w-md__sort--beside' : 'w-md__sort'}
      data-testid="table-sort"
      data-sorted={own !== null}
      aria-label={beside ? `Sort by ${name === '' ? `column ${column + 1}` : name}` : undefined}
      aria-disabled={asWritten || undefined}
      title={asWritten ? 'Find shows the rows as they are written' : undefined}
      // The second of two quick presses would select a word, and a press with a selection does not sort.
      onMouseDown={asWritten ? undefined : (event) => (event.detail > 1 ? event.preventDefault() : undefined)}
      onClick={asWritten ? undefined : (event) => (endsSelection(event) ? undefined : changeTable(table.key, ({ sort: now }) => ({ sort: nextSort(now, column) })))}
    >
      {beside ? null : <span>{header.props.children}</span>}
      <SortSign sort={own} />
    </button>
  )
  return cloneElement(header, own === null ? {} : { 'aria-sort': own.descending ? 'descending' : 'ascending' }, ...(beside ? [header.props.children].flat() : []), button)
}

/** The `table` of react-markdown; `node` holds what rehypeDataTables read of it, nothing while the message is being written. */
export function DataTable({ node, children, ...rest }: { node?: { data?: unknown } | undefined; children?: ReactNode }) {
  const asWritten = useContext(DataTablesContext)?.asWritten === true
  const read = (node?.data as { table?: TableData } | undefined)?.table
  const view = useTableViews((all) => (read === undefined ? undefined : all[read.key])) ?? AS_WRITTEN
  const table = read !== undefined && read.rows.length >= MIN_ROWS ? read : null
  const sort = asWritten || table === null ? null : view.sort
  const columns = table?.numbers.map((values) => (values === null ? null : barsOf(values))) ?? []
  const canBars = columns.some((bars) => bars?.some((bar) => bar !== null))
  const bars = canBars && view.bars

  let [head, body] = partsOf(children)
  const [headers] = partsOf(head?.props.children)
  if (table !== null && head !== undefined && headers !== undefined) {
    const cells = partsOf(headers.props.children).map((header, column) => sortable(header, table, column, sort, asWritten))
    head = cloneElement(head, {}, cloneElement(headers, {}, cells))
  }
  if (table !== null && body !== undefined && (sort !== null || bars)) {
    const rows = partsOf(body.props.children)
    const order = sort === null ? rows.map((_, at) => at) : sortedRows(table, sort)
    const drawn = (at: number): Part => {
      const row = rows[at]!
      const cells = bars ? partsOf(row.props.children).map((cell, column) => withBar(cell, columns[column]?.[at] ?? null)) : row.props.children
      return cloneElement(row, sort === null ? {} : { 'data-row-at': at }, cells)
    }
    body = cloneElement(body, {}, order.map(drawn))
  }

  return (
    <div className={canBars ? 'w-md__table w-md__table--bars' : 'w-md__table'} data-testid="data-table">
      {canBars && table !== null ? (
        <div className="w-md__table-actions">
          <button type="button" className="w-icon-action" data-testid="table-bars" aria-label="Bars" aria-pressed={bars} title={bars ? 'Hide the bars' : 'Bars: show the size of each number'} onClick={() => changeTable(table.key, (now) => ({ bars: !now.bars }))}>
            {BARS}
          </button>
        </div>
      ) : null}
      <div className="w-md__table-scroll">
        <table {...rest} data-bars={bars || undefined}>
          {head}
          {body}
        </table>
      </div>
    </div>
  )
}
