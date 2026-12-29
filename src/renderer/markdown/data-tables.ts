// What a table of a chat holds (worfy-live-blocks ticket 05): its cells read once from the parsed text, its columns of
// numbers, the order of its rows for a sort and the bars of its cells. DataTable.tsx draws it.
//
// A chat turns it on for its messages with DataTablesContext; Markdown anywhere else (a Ticket, an ADR, a comment of a pull
// request) draws its tables as before.
import { createContext } from 'react'
import { create } from 'zustand'
import { isBlankCell, numberColumn } from '../../shared/markdown/table-number'

export interface DataTables {
  /**
   * The message is still being written: its tables grow in the order of the text and are read once it is done, so no column
   * changes sides on a half-written cell and a long table costs no more than before.
   */
  streaming: boolean
  /** The rows stand in the order of the text whatever the person chose: find is open and counts in that order. */
  asWritten: boolean
}

/** Set around the messages of a chat whose tables are data; null draws tables as Markdown has them. */
export const DataTablesContext = createContext<DataTables | null>(null)

/** A table of fewer rows is read at a glance: it has no sort and no bars. */
export const MIN_ROWS = 3

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
  data?: Record<string, unknown>
  position?: { start: { offset?: number } }
}

export interface TableData {
  /** The name of the table in the window's memory: its message, or the text of one without a name, and its place there. */
  key: string
  /** The words of each header, as the page shows them. */
  headers: readonly string[]
  /** The headers with a link in them: a link cannot stand inside the button that sorts. */
  links: readonly boolean[]
  /** For each row, the words of each cell. */
  rows: readonly (readonly string[])[]
  /** For each column, its values by row, null for an empty cell; null for a column of text. */
  numbers: readonly (readonly (number | null)[] | null)[]
}

/** The words a cell shows. At this point raw HTML is a node of its own, and Markdown.tsx shows it as text. */
function shownText(node: HastNode): string {
  if (node.type === 'text' || node.type === 'raw') return node.value ?? ''
  if (node.tagName === 'img') return String(node.properties?.['alt'] || 'image')
  return (node.children ?? []).map(shownText).join('')
}

const hasLink = (node: HastNode): boolean => node.tagName === 'a' || (node.children ?? []).some(hasLink)

const elements = (node: HastNode | undefined, ...names: string[]): HastNode[] => (node?.children ?? []).filter(({ tagName }) => tagName !== undefined && names.includes(tagName))

function readTable(table: HastNode, key: string): void {
  const head = elements(elements(table, 'thead')[0], 'tr').map((row) => elements(row, 'th', 'td'))
  const body = elements(elements(table, 'tbody')[0], 'tr').map((row) => elements(row, 'th', 'td'))
  const headers = (head[0] ?? []).map(shownText)
  const rows = body.map((row) => row.map(shownText))
  const numbers = headers.map((_, column) => numberColumn(rows.map((row) => row[column] ?? '')))
  for (const row of [...head, ...body]) {
    for (const [column, cell] of row.entries()) {
      if (numbers[column] == null) continue
      const { className } = (cell.properties ??= {})
      // To the right by data-table.css: the alignment the agent wrote (`:---`) is a style of the cell and wins.
      cell.properties['className'] = [...(Array.isArray(className) ? className : []), 'w-md__number']
    }
  }
  table.data = { ...table.data, table: { key, headers, links: (head[0] ?? []).map(hasLink), rows, numbers } satisfies TableData }
}

/**
 * A rehype plugin for Markdown, the last one: puts what a table holds on its node (`data.table`) and its numbers to the
 * right. `message`: a name of the message that stays; without one its text names it.
 */
export function rehypeDataTables({ message }: { message: string | null }) {
  return (tree: unknown, file: { toString: () => string }): void => {
    const text = String(file)
    const visit = (node: HastNode): void => {
      if (node.tagName !== 'table') return node.children?.forEach(visit)
      readTable(node, `${message ?? text}@${node.position?.start.offset ?? 0}`)
    }
    visit(tree as HastNode)
  }
}

export interface Sort {
  column: number
  descending: boolean
}

/** Text as people sort it: "item 2" before "item 10", the case ignored. */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The places of the rows in the order of `sort`. Equal rows keep the order of the text, empty cells go last either way. */
export function sortedRows({ rows, numbers }: Pick<TableData, 'rows' | 'numbers'>, { column, descending }: Sort): number[] {
  const values = numbers[column]
  const words = rows.map((row) => row[column] ?? '')
  const compare = (a: number, b: number): number => (values == null ? collator.compare(words[a]!, words[b]!) : values[a]! - values[b]!)
  return rows
    .map((_, at) => at)
    .sort((a, b) => {
      const blank = Number(isBlankCell(words[a]!)) - Number(isBlankCell(words[b]!))
      if (blank !== 0 || isBlankCell(words[a]!)) return blank
      return descending ? compare(b, a) : compare(a, b)
    })
}

/** Where a bar starts and ends across its cell, in percent. */
export interface Bar {
  from: number
  to: number
}

/** The bars of a column: from zero, a negative number the other way; null for zero and for an empty cell. */
export function barsOf(values: readonly (number | null)[]): (Bar | null)[] {
  const known = values.filter((value) => value !== null)
  const low = Math.min(0, ...known)
  const span = Math.max(0, ...known) - low
  const place = (value: number): number => Math.round(((value - low) / span) * 1000) / 10
  return values.map((value) => (value === null || value === 0 ? null : { from: place(Math.min(0, value)), to: place(Math.max(0, value)) }))
}

/** What the person chose for a table. It lives in the memory of the window: a restart shows the order of the text again. */
export interface TableView {
  sort: Sort | null
  bars: boolean
}

export const AS_WRITTEN: TableView = { sort: null, bars: false }

/** The tables the person changed, by TableData.key. */
export const useTableViews = create<Record<string, TableView>>(() => ({}))

export function changeTable(key: string, change: (now: TableView) => Partial<TableView>): void {
  useTableViews.setState((all) => {
    const now = all[key] ?? AS_WRITTEN
    return { [key]: { ...now, ...change(now) } }
  })
}

/** The next press on a header: down, up, the order of the text. */
export const nextSort = (now: Sort | null, column: number): Sort | null => (now?.column !== column ? { column, descending: true } : now.descending ? { column, descending: false } : null)
