// Dumps of tables in a text (worfy-prompt-privacy ticket 02): CSV and TSV with a header row, psql and mysql
// tables, SQL `INSERT INTO … (columns) VALUES …` and JSON arrays of objects. The name of a column gives each value
// of it a type: People (`name`, `full_name`, `fio`, `customer`, `client` and the like), Contacts, Finance, Network,
// Secrets. Other columns — `id`, amounts, order dates — and NULL are left as they are, so the model still sees the
// schema, the types, the NULLs and the repeats. Names in free text are not looked for (owner decision Q6): only here.
//
// Every reader goes through the text once. A table ends where its rows stop matching its header; a statement or an
// array that does not parse ends where it stops parsing, and the search goes on from there, never from its start.
// A quoted value with no closing quote is taken to the end of its line: the value is masked rather than let through.
import type { ValueType } from './categories'

/** A value of a dump column: `text.slice(start, end)`. */
export interface DumpValue {
  start: number
  end: number
  type: ValueType
}

// Column names in Russian are written as escapes: code is ASCII (scripts/check-cyrillic.mjs).
/** The Cyrillic block, for a character class. */
const CYRILLIC = '\\u0400-\\u04ff'
/** imya | familiya | fio | klient */
const RU_NAME = '\\u0438\\u043c\\u044f|\\u0444\\u0430\\u043c\\u0438\\u043b\\u0438\\u044f|\\u0444\\u0438\\u043e|\\u043a\\u043b\\u0438\\u0435\\u043d\\u0442'
/** pochta */
const RU_EMAIL = '\\u043f\\u043e\\u0447\\u0442\\u0430'
/** telefon */
const RU_PHONE = '\\u0442\\u0435\\u043b\\u0435\\u0444\\u043e\\u043d'
/** adres */
const RU_ADDRESS = '\\u0430\\u0434\\u0440\\u0435\\u0441'

/** The type of a column by its name in snake case, as in the prototype of the epic; the first rule that matches wins. */
const COLUMNS: ReadonlyArray<readonly [ValueType, RegExp]> = [
  ['PASSWORD', /^(?:password|passwd|pwd|password_hash|hashed_password|encrypted_password)$/],
  ['TOKEN', /^(?:token|access_token|refresh_token|auth_token|api_token|session_token)$/],
  ['SECRET', /^(?:secret|client_secret|api_key|apikey|secret_key|private_key)$/],
  [
    'NAME',
    new RegExp(
      `^(?:name|first_name|last_name|full_name|middle_name|given_name|family_name|surname|patronymic|fio|customer(?:_name)?|client(?:_name)?|contact_name|holder|card_holder|cardholder|holder_name|${RU_NAME})$`,
    ),
  ],
  ['EMAIL', new RegExp(`^(?:e_?mail|email_address|mail|customer_email|client_email|contact_email|${RU_EMAIL})$`)],
  ['PHONE', new RegExp(`^(?:phone(?:_number)?|telephone|tel|mobile(?:_phone)?|msisdn|contact_phone|${RU_PHONE})$`)],
  ['CARD', /^(?:card(?:_number|_no)?|pan|cc_number|credit_card(?:_number)?)$/],
  ['IBAN', /^(?:iban|account_number|bank_account)$/],
  ['ADDRESS', new RegExp(`^(?:address|addr|street|address_line_?[0-9]?|billing_address|shipping_address|home_address|${RU_ADDRESS})$`)],
  ['DOCUMENT', /^(?:passport(?:_number)?|tax_id|inn|ssn|snils|national_id)$/],
  ['BIRTH_DATE', /^(?:dob|birth_?date|date_of_birth|birthday)$/],
  ['IP', /^(?:ip|ip_address|client_ip|remote_ip|remote_addr)$/],
  ['HOST', /^(?:host|hostname)$/],
]

/**
 * The type of a column by its name: quotes and a table prefix dropped (`"c"."full_name"`), camel case and dashes as
 * snake case (`fullName`, `e-mail`). Null for a column the model may see: `id`, `customer_id`, `amount`, `order_date`.
 */
export function columnType(name: string): ValueType | null {
  const bare = name.trim().replace(/["'`[\]]/g, '')
  const last = bare.slice(bare.lastIndexOf('.') + 1)
  const snake = last
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  for (const [type, pattern] of COLUMNS) if (pattern.test(snake)) return type
  return null
}

/** A value that is no data: NULL in its spellings, an empty cell, a dash. */
const NULLISH = /^(?:NULL|null|None|nil|\\N|-|)$/
/** Words of SQL that stand where a value would. */
const SQL_WORD = /^(?:default|true|false)$/i

/** Whether a value of a column of `type` is masked: not NULL, and a bare number in a name column is an id, not a name. */
function maskable(type: ValueType, value: string): boolean {
  return !NULLISH.test(value) && !(type === 'NAME' && /^[0-9]+$/.test(value))
}

// ---- lines: CSV, TSV, psql and mysql tables ----

interface Line {
  start: number
  /** The line without its `\r\n` or `\n`. */
  text: string
}

function linesOf(text: string): Line[] {
  const lines: Line[] = []
  let start = 0
  for (;;) {
    const newline = text.indexOf('\n', start)
    const end = newline === -1 ? text.length : newline
    lines.push({ start, text: text.slice(start, end > start && text[end - 1] === '\r' ? end - 1 : end) })
    if (newline === -1) return lines
    start = newline + 1
  }
}

/** A cell of a line, `line.slice(start, end)`, without the spaces around it and without the quotes of a CSV value. */
interface Cell {
  start: number
  end: number
  /** A quoted CSV value with no closing quote on its line: it runs to the line's end. */
  open?: boolean
}

/**
 * The cells of a line split by `delimiter`. With `quotes`, a cell that starts with `"` runs to its closing quote (`""`
 * inside is a quote) and may hold the delimiter; with no closing quote it runs to the end of the line.
 */
function cellsOf(line: string, delimiter: string, quotes: boolean): Cell[] {
  const cells: Cell[] = []
  let at = 0
  for (;;) {
    let start = at
    while (line[start] === ' ') start++
    if (quotes && line[start] === '"') {
      let close = start + 1
      while (close < line.length && !(line[close] === '"' && line[close + 1] !== '"')) close += line[close] === '"' ? 2 : 1
      if (close >= line.length) {
        cells.push({ start: start + 1, end: line.length, open: true })
        return cells
      }
      cells.push({ start: start + 1, end: close })
      const next = line.indexOf(delimiter, close + 1)
      if (next === -1) return cells
      at = next + 1
      continue
    }
    const next = line.indexOf(delimiter, start)
    let trimmed = next === -1 ? line.length : next
    while (trimmed > start && line[trimmed - 1] === ' ') trimmed--
    cells.push({ start, end: trimmed })
    if (next === -1) return cells
    at = next + 1
  }
}

/** A column name of a header row: a word of letters, digits, `_`, `.`, `-` and spaces, at most 64 characters. */
const HEADER_NAME = new RegExp(`^["'\`[]?[A-Za-z_${CYRILLIC}][\\w .${CYRILLIC}-]{0,63}["'\`\\]]?$`)

/** The column types of a header row, or null when a cell is no column name or the row has fewer than two. */
function headerTypes(line: string, cells: Cell[]): Array<ValueType | null> | null {
  if (cells.length < 2) return null
  const names = cells.map((cell) => line.slice(cell.start, cell.end))
  return names.every((name) => HEADER_NAME.test(name)) ? names.map(columnType) : null
}

/** The values of one row under the column types of its header. */
function rowValues(line: Line, cells: Cell[], types: Array<ValueType | null>, out: DumpValue[]): void {
  cells.forEach((cell, column) => {
    const type = types[column]
    if (type && maskable(type, line.text.slice(cell.start, cell.end))) out.push({ start: line.start + cell.start, end: line.start + cell.end, type })
  })
}

/** The rule under a psql header (`----+----`), around a mysql table (`+----+`) or a Markdown one (`|---|`). */
function isRule(line: string): boolean {
  return line.includes('--') && /^[ \t|+:-]+$/.test(line)
}

/** The cells of a psql, mysql or Markdown row: split by `|`, the outer bars of a bordered table dropped. */
function pipeCells(line: string, bordered: boolean): Cell[] {
  const cells = cellsOf(line, '|', false)
  if (bordered) {
    const trimmed = line.trim()
    if (trimmed.startsWith('|')) cells.shift()
    if (trimmed.endsWith('|')) cells.pop()
  }
  return cells
}

/** The delimiter of a CSV or TSV line: a tab, else a comma, else a semicolon. */
function delimiterOf(line: string): string | null {
  return line.includes('\t') ? '\t' : line.includes(',') ? ',' : line.includes(';') ? ';' : null
}

/**
 * The tables of lines: a psql, mysql or Markdown table (a header with `|`, then a rule) and CSV or TSV (a header of
 * column names, then rows with as many cells). Each line is read a bounded number of times.
 */
function findLineTables(text: string, out: DumpValue[]): void {
  const lines = linesOf(text)
  let i = 0
  while (i < lines.length) {
    const header = lines[i]?.text ?? ''
    const next = lines[i + 1]?.text
    if (header.includes('|') && next !== undefined && isRule(next)) {
      const bordered = header.trim().startsWith('|')
      const headerCells = pipeCells(header, bordered)
      const types = headerTypes(header, headerCells)
      let j = i + 2
      if (types) {
        for (; j < lines.length; j++) {
          const line = lines[j] as Line
          if (isRule(line.text)) continue
          if (!line.text.includes('|')) break
          const cells = pipeCells(line.text, bordered)
          if (cells.length !== headerCells.length) break
          rowValues(line, cells, types, out)
        }
        i = j
        continue
      }
    }
    const delimiter = delimiterOf(header)
    if (delimiter && next !== undefined) {
      const headerCells = cellsOf(header, delimiter, true)
      const types = headerTypes(header, headerCells)
      let j = i + 1
      for (; types && j < lines.length; j++) {
        const line = lines[j] as Line
        const cells = cellsOf(line.text, delimiter, true)
        if (line.text.trim() === '' || cells.length > headerCells.length) break
        if (cells.length < headerCells.length) {
          // A value that goes on to the next line (or never closes) ends the table, but its row is masked first.
          if (cells.at(-1)?.open) rowValues(line, cells, types, out)
          break
        }
        rowValues(line, cells, types, out)
      }
      if (j > i + 1) {
        i = j
        continue
      }
    }
    i++
  }
}

// ---- SQL INSERT ----

const INSERT = /\bINSERT[ \t\r\n]+(?:IGNORE[ \t\r\n]+)?INTO[ \t\r\n]+[^\s(]{1,128}[ \t\r\n]*\(/gi
const INSERT_COLUMN = new RegExp(`[ \\t\\r\\n]*([\`"[]?[A-Za-z_${CYRILLIC}][\\w$${CYRILLIC}-]{0,63}[\`"\\]]?)[ \\t\\r\\n]*([,)])`, 'y')
const VALUES = /[ \t\r\n]*VALUES[ \t\r\n]*/iy
const MAX_COLUMNS = 512

const isSpace = (char: string | undefined): boolean => char === ' ' || char === '\t' || char === '\n' || char === '\r'

/** Where a search for a closing quote has once run to the text's end: no later string closes either. */
interface SqlMemo {
  unclosedFrom: number
}

/**
 * The end of an SQL string that opens at `at`, past its closing quote; `''` and `\'` inside are quotes. -1 when
 * unclosed. `memo` keeps the search linear: a text of many `\'` lines would run each search to the text's end.
 */
function sqlStringEnd(text: string, at: number, memo: SqlMemo): number {
  if (at >= memo.unclosedFrom) return -1
  let i = at + 1
  while (i < text.length) {
    const char = text[i]
    if (char === '\\') i += 2
    else if (char === "'") {
      if (text[i + 1] !== "'") return i + 1
      i += 2
    } else i++
  }
  memo.unclosedFrom = at
  return -1
}

/** The end of the line that `at` stands on. */
function lineEnd(text: string, at: number): number {
  const newline = text.indexOf('\n', at)
  return newline === -1 ? text.length : newline
}

/**
 * One value of a tuple from `at`: a string, a number, NULL or an expression (`now()`, `'x'::date`), up to the `,` or `)`
 * that ends it (`end`). `span` is the content of a leading string, else the bare value. A value the text, a `;` or an
 * unclosed string ends first is broken: `end` is null, reading stops at `stop`, and `span` is the content of an
 * unclosed leading string to its line end, if that is what broke it.
 */
type SqlValue = { end: number; span: Cell; quoted: boolean } | { end: null; stop: number; span: Cell | null }

function sqlValue(text: string, at: number, memo: SqlMemo): SqlValue {
  let i = at
  while (isSpace(text[i])) i++
  const start = i
  let quoted: Cell | null = null
  let depth = 0
  for (; i < text.length; i++) {
    const char = text[i]
    if (char === "'") {
      const close = sqlStringEnd(text, i, memo)
      if (close === -1) {
        const stop = lineEnd(text, i)
        return { end: null, stop, span: i === start ? { start: i + 1, end: stop } : null }
      }
      if (i === start) quoted = { start: i + 1, end: close - 1 }
      i = close - 1
    } else if (char === ';') return { end: null, stop: i, span: null }
    else if (char === '(') depth++
    else if (char === ')' || char === ',') {
      if (depth === 0) break
      if (char === ')') depth--
    }
  }
  if (i >= text.length) return { end: null, stop: i, span: null }
  let end = i
  while (end > start && isSpace(text[end - 1])) end--
  return { end: i, span: quoted ?? { start, end }, quoted: quoted !== null }
}

/** The values of `INSERT INTO table (columns) VALUES (…), (…)` under the types of its columns. */
function findInserts(text: string, out: DumpValue[]): void {
  const insert = new RegExp(INSERT.source, INSERT.flags)
  const column = new RegExp(INSERT_COLUMN.source, INSERT_COLUMN.flags)
  const values = new RegExp(VALUES.source, VALUES.flags)
  const memo: SqlMemo = { unclosedFrom: Number.POSITIVE_INFINITY }
  for (let match = insert.exec(text); match; match = insert.exec(text)) {
    const types: Array<ValueType | null> = []
    let at = insert.lastIndex
    let closed = false
    column.lastIndex = at
    for (let part = column.exec(text); part && types.length < MAX_COLUMNS; part = column.exec(text)) {
      types.push(columnType(part[1] ?? ''))
      at = column.lastIndex
      closed = part[2] === ')'
      if (closed) break
    }
    values.lastIndex = at
    // A statement that does not parse is searched on from where it broke, never from its start again.
    insert.lastIndex = closed && values.test(text) ? readTuples(text, values.lastIndex, types, out, memo) : Math.max(at, insert.lastIndex)
  }
}

/** Reads the tuples `(…), (…)` from `at` and returns where reading stopped. */
function readTuples(text: string, at: number, types: Array<ValueType | null>, out: DumpValue[], memo: SqlMemo): number {
  let i = at
  while (text[i] === '(') {
    i++
    for (let column = 0; ; column++) {
      const value = sqlValue(text, i, memo)
      const type = types[column]
      if (value.end === null) {
        if (type && value.span) out.push({ ...value.span, type })
        return value.stop
      }
      const raw = text.slice(value.span.start, value.span.end)
      if (type && maskable(type, raw) && (value.quoted || !SQL_WORD.test(raw))) out.push({ ...value.span, type })
      i = value.end + 1
      if (text[value.end] === ')') break
    }
    while (isSpace(text[i])) i++
    if (text[i] !== ',') return i
    i++
    while (isSpace(text[i])) i++
  }
  return i
}

// ---- JSON arrays of objects ----

const JSON_ARRAY = /\[[ \t\r\n]*\{/g
const JSON_LITERAL = /-?[0-9][0-9.eE+-]{0,63}|true|false|null/y
/** Deeper nesting stops the reader: a dump is a few levels deep, and the stack stays small. */
const MAX_DEPTH = 32

/** A reader of one JSON value at a time, from `at`. The values of keys that name a column go to `out`. */
class JsonReader {
  constructor(
    private readonly text: string,
    public at: number,
    private readonly out: DumpValue[],
  ) {}

  private skipSpace(): void {
    while (isSpace(this.text[this.at])) this.at++
  }

  /** The content of the string at `at`, past its closing quote; null when a line end or the text's end comes first. */
  private string(): Cell | null {
    const start = this.at + 1
    let i = start
    while (i < this.text.length) {
      const char = this.text[i]
      if (char === '"') {
        this.at = i + 1
        return { start, end: i }
      }
      if (char === '\n') break
      i += char === '\\' ? 2 : 1
    }
    this.at = Math.min(i, this.text.length)
    return null
  }

  /** Reads a value under the column type of its key; false when it does not parse. */
  value(type: ValueType | null, depth: number): boolean {
    this.skipSpace()
    const char = this.text[this.at]
    if (char === '{') return this.object(depth + 1)
    if (char === '[') return this.array(type, depth + 1)
    if (char === '"') {
      const start = this.at + 1
      const span = this.string()
      // An unclosed string of a column is masked to its line end.
      const value = span ?? { start, end: this.at }
      if (type && maskable(type, this.text.slice(value.start, value.end))) this.out.push({ ...value, type })
      return span !== null
    }
    JSON_LITERAL.lastIndex = this.at
    const literal = JSON_LITERAL.exec(this.text)
    if (!literal) return false
    // A number in a column of phones, cards or documents is the value itself; true, false and null are no values.
    if (type && /^-?[0-9]/.test(literal[0]) && maskable(type, literal[0])) this.out.push({ start: this.at, end: this.at + literal[0].length, type })
    this.at += literal[0].length
    return true
  }

  private object(depth: number): boolean {
    if (depth > MAX_DEPTH) return false
    this.at++
    this.skipSpace()
    if (this.text[this.at] === '}') {
      this.at++
      return true
    }
    for (;;) {
      this.skipSpace()
      if (this.text[this.at] !== '"') return false
      const key = this.string()
      if (!key) return false
      this.skipSpace()
      if (this.text[this.at] !== ':') return false
      this.at++
      if (!this.value(columnType(this.text.slice(key.start, key.end)), depth)) return false
      const after = this.next('}')
      if (after !== 'more') return after === 'closed'
    }
  }

  private array(type: ValueType | null, depth: number): boolean {
    if (depth > MAX_DEPTH) return false
    this.at++
    this.skipSpace()
    if (this.text[this.at] === ']') {
      this.at++
      return true
    }
    for (;;) {
      if (!this.value(type, depth)) return false
      const after = this.next(']')
      if (after !== 'more') return after === 'closed'
    }
  }

  /** What follows a member: `,` and another member, the bracket `close`, or something that is no JSON. */
  private next(close: '}' | ']'): 'more' | 'closed' | 'broken' {
    this.skipSpace()
    const char = this.text[this.at]
    if (char !== ',' && char !== close) return 'broken'
    this.at++
    return char === ',' ? 'more' : 'closed'
  }
}

/** The values of JSON arrays of objects. An array that does not parse keeps what it gave before the break. */
function findJsonArrays(text: string, out: DumpValue[]): void {
  const start = new RegExp(JSON_ARRAY.source, JSON_ARRAY.flags)
  for (let match = start.exec(text); match; match = start.exec(text)) {
    const reader = new JsonReader(text, match.index, out)
    reader.value(null, 0)
    start.lastIndex = Math.max(reader.at, match.index + 1)
  }
}

/** The values of the dump columns in `text`, of every type; findValues keeps those of the enabled categories. */
export function findDumpValues(text: string): DumpValue[] {
  const out: DumpValue[] = []
  findLineTables(text, out)
  findInserts(text, out)
  findJsonArrays(text, out)
  return out.filter((value) => value.end > value.start)
}
