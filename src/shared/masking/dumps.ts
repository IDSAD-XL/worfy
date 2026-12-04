// Dumps of tables in a text (worfy-prompt-privacy ticket 02): CSV and TSV with a header row, psql and mysql
// tables, SQL `INSERT INTO … (columns) VALUES …` and JSON arrays of objects. The name of a column gives each value
// of it a type: People (`name`, `full_name`, `fio`, `customer`, `client` and the like), Contacts, Finance, Network,
// Secrets. Other columns — `id`, amounts, order dates — and NULL are left as they are, so the model still sees the
// schema, the types, the NULLs and the repeats. Names in free text are not looked for (owner decision Q6): only here.
//
// The records of psql's `\x` and mysql's `\G`, psql's `linestyle unicode` and a CSV inside a diff hunk are read too.
// Code is left alone: an SQL bind parameter, a template or a string concatenation is no value, and a line of code
// is no CSV header.
//
// Every reader goes through the text once. A table ends at an empty line or a line that is no row; a statement or
// an array that does not parse ends where it stops parsing, and the search goes on from there, never from its start.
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
  // `phone`, `home_phone`, `phone_no`, `mobile_number`, `cell_phone`, `phone_2`; not `is_mobile` or `phone_type`.
  ['PHONE', new RegExp(`^(?:(?!is_|has_)[a-z]+_)?(?:phone|telephone|tel|mobile|msisdn)(?:_(?:number|no|num|nr|e164|[0-9]+))?$|^${RU_PHONE}$`)],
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
  const snake = snakeName(name)
  for (const [type, pattern] of COLUMNS) if (pattern.test(snake)) return type
  // "and the like" of the ticket: `display_name`, `billing_name`, `customer_full_name` name a person; `file_name` does not.
  const person = /^(?:(.+)_)?(?:full_)?name$/.exec(snake)
  if (person?.[1] !== undefined && !NOT_A_PERSON.test(person[1])) return 'NAME'
  return null
}

/** The words before `_name` of a column that names a thing, not a person: `file_name`, `table_name`, `host_name`. */
const NOT_A_PERSON =
  /(?:^|_)(?:file|table|host|column|db|database|schema|product|company|org|organization|project|app|application|service|package|module|class|function|method|field|key|bucket|queue|topic|branch|repo|repository|model|device|server|domain|city|country|region|zone|street|category|tag|event|job|task|step|test|env|environment|cluster|node|pod|container|image|brand|item|plan|role|group|team|department|dept|index|sheet|tab|view|layer|font|color|var|variable|param|parameter|attribute|attr|property|prop|type|kind|status|state|path|dir|folder|bundle|asset|resource|feature|flag|metric|label|channel|room|site|page|route|endpoint|machine|instance|network|interface|vendor|provider|merchant|shop|store|warehouse|currency|unit|stage|pipeline|workflow|campaign|segment|list|template|document|report|record|entity|object|enum|struct)$/

/** A column name in snake case: quotes and a table prefix dropped, camel case and dashes and spaces as `_`. */
function snakeName(name: string): string {
  const bare = name.trim().replace(/["'`[\]]/g, '')
  return bare
    .slice(bare.lastIndexOf('.') + 1)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
}

/**
 * A key of a JSON object nested under a typed key that keeps no type of its own: `id`, `created_at`, `amount`. Other
 * keys there take the parent's type (`"name": {"first": …, "last": …}`).
 */
const OWN_KEY = /^(?:id|uuid|guid|.+_id|.+_at|date|.+_date|time|.+_time|amount|.+_amount|total|price|currency|status|type|kind|count|qty|quantity|version)$/

/** The type of a JSON key: its own, else the parent's, unless the key is one that keeps none (OWN_KEY). */
function keyType(name: string, parent: ValueType | null): ValueType | null {
  return columnType(name) ?? (parent && !OWN_KEY.test(snakeName(name)) ? parent : null)
}

/** A value that is no data: NULL in its spellings, an empty cell, a dash. */
const NULLISH = /^(?:NULL|null|None|nil|\\N|-|)$/
/**
 * The content of a quoted SQL value that is code, not data: a bind parameter (`'$1'`, `'?'`, `'%s'`, `'%(name)s'`,
 * `':name'`, `'@name'`, `'{name}'`), a template (`'${name}'`, `'{{name}}'`, `'#{name}'`) or the host language's string
 * concatenation (`'" + userName + "'`).
 */
const SQL_CODE = /^(?:\$[0-9]+|\?|%[sd]|%\([\w]+\)s|:[A-Za-z_]\w*|@[A-Za-z_]\w*|\{\w*\})$|\$\{|\{\{|#\{|^["`'][ \t]*\+|\+[ \t]*["`']$/
/** A bare SQL number: a phone or card number stored as a number is data. */
const SQL_NUMBER = /^-?[0-9][0-9.]*$/

/**
 * Whether an SQL value is data to mask. A quoted value is, unless it is code (SQL_CODE). Of bare values only a number
 * is: `$1`, `?`, `:name`, `DEFAULT`, `now()`, a column or a variable of code are not data.
 */
function sqlData(value: string, quoted: boolean): boolean {
  return quoted ? !SQL_CODE.test(value) : SQL_NUMBER.test(value)
}

/** Whether a value of a column of `type` is masked: not NULL, and a bare number in a name column is an id, not a name. */
function maskable(type: ValueType, value: string): boolean {
  return !NULLISH.test(value) && !(type === 'NAME' && /^[0-9]+$/.test(value))
}

// ---- lines: CSV, TSV, psql and mysql tables ----

interface Line {
  /** Where `text` starts in the whole text. */
  start: number
  /** The line without its `\r\n` or `\n`, without the marker of a diff hunk line and without a byte order mark. */
  text: string
}

/** The byte order mark an Excel CSV starts with (U+FEFF). */
const BOM = 0xfeff
/** The header of a diff hunk: the lines after it carry a `+`, `-` or space marker until a line without one. */
const HUNK = /^@@ -[0-9]/

/**
 * The lines of a text. In a diff hunk the `+`, `-` or space marker is cut off (and stays in the text), so a CSV in a
 * diff reads as a CSV and one value on a `-` and a `+` line is one value. A byte order mark (Excel's CSV) is cut too.
 */
function linesOf(text: string): Line[] {
  const lines: Line[] = []
  let inHunk = false
  let start = 0
  for (;;) {
    const newline = text.indexOf('\n', start)
    const end = newline === -1 ? text.length : newline
    let from = start
    const first = text[start]
    if (inHunk && start < end && first !== '+' && first !== '-' && first !== ' ' && first !== '\\') inHunk = false
    if (inHunk && start < end) from++
    if (HUNK.test(text.slice(start, Math.min(end, start + 8)))) inHunk = true
    if (text.charCodeAt(from) === BOM) from++
    lines.push({ start: from, text: text.slice(from, end > from && text[end - 1] === '\r' ? end - 1 : end) })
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

/**
 * Another label of a header cell: a spreadsheet's or a query's (`Amount (EUR)`, `Date/Time`, `#`, `COUNT(*)`,
 * `?column?`, an empty cell). It counts as a column without a type. Code has `=`, braces, quotes or `;` in it.
 */
const HEADER_LABEL = /^[^=<>{}"'`;\\]{0,64}$/
/** The first word of a line of code or a query, not of a header: `SELECT name, email`, `return a, b`. */
const CODE_WORD = /^(?:select|from|where|insert|update|delete|values|return|const|let|var|def|import|export|print|yield|await|and|or|not|in|for|if|else|case|when|then|as)\b/i

/**
 * The column types of a header row: a cell that is a column name has the type its name says, another label none.
 * Null when the row is no header: a cell that is neither, no column with a type, or too few column names (two in a
 * CSV header, one above the rule of a psql or mysql table).
 * A CSV header (`csv`) also starts at the line's start, has no empty last cell and starts no cell with a word of code:
 * lines of code (`  name,` of an argument list) are indented, end in a comma or start with a keyword.
 */
function headerTypes(line: string, cells: Cell[], csv: boolean): Array<ValueType | null> | null {
  if (cells.length < 2) return null
  const names = cells.map((cell) => line.slice(cell.start, cell.end))
  if (csv && (/^\s/.test(line) || names.at(-1) === '' || names.some((name) => CODE_WORD.test(name)))) return null
  if (!names.every((name) => HEADER_NAME.test(name) || HEADER_LABEL.test(name))) return null
  // The rule under a psql or mysql header already says it is one; a CSV header has only itself to show.
  if (names.filter((name) => HEADER_NAME.test(name)).length < (csv ? 2 : 1)) return null
  const types = names.map((name) => (HEADER_NAME.test(name) ? columnType(name) : null))
  return types.some((type) => type !== null) ? types : null
}

/** The values of one row under the column types of its header; a cell past the header's last column has no type. */
function rowValues(line: Line, cells: Cell[], types: Array<ValueType | null>, out: DumpValue[]): void {
  cells.forEach((cell, column) => {
    const type = types[column]
    if (type && maskable(type, line.text.slice(cell.start, cell.end))) out.push({ start: line.start + cell.start, end: line.start + cell.end, type })
  })
}

/** The bar of psql's `linestyle unicode` (U+2502); its rules are drawn with the box characters U+2500 to U+257F. */
const UNICODE_BAR = String.fromCharCode(0x2502)
/** The horizontal line of the box characters (U+2500). */
const BOX_LINE = String.fromCharCode(0x2500)
/** The box characters, U+2500 to U+257F, for a character class. */
const BOX = `${BOX_LINE}-${String.fromCharCode(0x257f)}`
const RULE = new RegExp(`^[ \\t|+:\\-${BOX}]+$`)

/**
 * The rule under a psql header (`----+----`, or the box lines of `linestyle unicode`), around a mysql table
 * (`+----+`) or a Markdown one (`|---|`).
 */
function isRule(line: string): boolean {
  return (line.includes('--') || line.includes(BOX_LINE + BOX_LINE)) && RULE.test(line)
}

/** The cells of a psql, mysql or Markdown row: split by its bar, the outer bars of a bordered table dropped. */
function pipeCells(line: string, bar: string, bordered: boolean): Cell[] {
  const cells = cellsOf(line, bar, false)
  if (bordered) {
    const trimmed = line.trim()
    if (trimmed.startsWith(bar)) cells.shift()
    if (trimmed.endsWith(bar)) cells.pop()
  }
  return cells
}

/** The header of one record of psql's expanded display (`-[ RECORD 1 ]-+----`, `\x`) and of mysql's `\G`. */
const PSQL_RECORD = new RegExp(`^[-${BOX_LINE}]\\[ RECORD [0-9]+ \\][-+${BOX}]*$`)
const MYSQL_RECORD = /^\*{3,} [0-9]+\. row \*{3,}$/

/**
 * The records of psql's `\x` (`full_name | Jane Roe`) or mysql's `\G` (`full_name: Jane Roe`) from line `i`, a record
 * header: one column and its value per line. Returns the line after the last record.
 */
function readRecords(lines: Line[], i: number, out: DumpValue[]): number {
  const header = lines[i]?.text ?? ''
  const psql = PSQL_RECORD.test(header)
  const separator = !psql ? ': ' : header.includes(BOX_LINE) ? UNICODE_BAR : '|'
  let j = i + 1
  for (; j < lines.length; j++) {
    const line = lines[j] as Line
    if (PSQL_RECORD.test(line.text) || MYSQL_RECORD.test(line.text)) continue
    const at = line.text.indexOf(separator)
    if (at <= 0) break
    const name = line.text.slice(0, at).trim()
    if (name === '' || !(HEADER_NAME.test(name) || HEADER_LABEL.test(name))) break
    let start = at + separator.length
    let end = line.text.length
    while (line.text[start] === ' ') start++
    while (end > start && line.text[end - 1] === ' ') end--
    const type = columnType(name)
    if (type && maskable(type, line.text.slice(start, end))) out.push({ start: line.start + start, end: line.start + end, type })
  }
  return j
}

/** The delimiter of a CSV or TSV line: a tab, else a comma, else a semicolon. */
function delimiterOf(line: string): string | null {
  return line.includes('\t') ? '\t' : line.includes(',') ? ',' : line.includes(';') ? ';' : null
}

/**
 * The tables of lines: the records of psql's `\x` and mysql's `\G`; a psql, mysql or Markdown table (a header with a
 * bar, then a rule); CSV or TSV (a header, then rows). A row with another number of cells than its header is masked
 * as far as its cells reach and does not end the table: an empty line or a line without the bar or the delimiter
 * does. Each line is read a bounded number of times.
 */
function findLineTables(text: string, out: DumpValue[]): void {
  const lines = linesOf(text)
  let i = 0
  while (i < lines.length) {
    const header = lines[i]?.text ?? ''
    const next = lines[i + 1]?.text
    if (PSQL_RECORD.test(header) || MYSQL_RECORD.test(header)) {
      i = readRecords(lines, i, out)
      continue
    }
    const bar = header.includes(UNICODE_BAR) ? UNICODE_BAR : '|'
    if (header.includes(bar) && next !== undefined && isRule(next)) {
      const bordered = header.trim().startsWith(bar)
      const types = headerTypes(header, pipeCells(header, bar, bordered), false)
      if (types) {
        let j = i + 2
        for (; j < lines.length; j++) {
          const line = lines[j] as Line
          if (isRule(line.text)) continue
          if (!line.text.includes(bar)) break
          rowValues(line, pipeCells(line.text, bar, bordered), types, out)
        }
        i = j
        continue
      }
    }
    const delimiter = delimiterOf(header)
    if (delimiter && next !== undefined) {
      const headerCells = cellsOf(header, delimiter, true)
      const types = headerTypes(header, headerCells, true)
      let j = i + 1
      for (; types && j < lines.length; j++) {
        const line = lines[j] as Line
        if (line.text.trim() === '' || !line.text.includes(delimiter)) break
        const cells = cellsOf(line.text, delimiter, true)
        // The first row says the header is one: it has as many cells as the header, more (a value with an unquoted
        // delimiter), or fewer because a quoted value runs on to the next line.
        if (j === i + 1 && cells.length < headerCells.length && !cells.at(-1)?.open) break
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
        if (type && value.span && sqlData(text.slice(value.span.start, value.span.end), true)) out.push({ ...value.span, type })
        return value.stop
      }
      const raw = text.slice(value.span.start, value.span.end)
      if (type && maskable(type, raw) && sqlData(raw, value.quoted)) out.push({ ...value.span, type })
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
    if (char === '{') return this.object(type, depth + 1)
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

  private object(parent: ValueType | null, depth: number): boolean {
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
      if (!this.value(keyType(this.text.slice(key.start, key.end), parent), depth)) return false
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
