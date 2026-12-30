// Reads a live block: the source of a fenced code block `worfy-ui` in an answer of the Assistant (worfy-live-blocks
// ticket 08; spec, section 7). The Assistant is told the notation by src/main/mcp/agent-instructions-chat-blocks.md,
//
//   root = Blocks([tasks])
//   tasks = Tasks(["item-0123456789abcdef"])
//
// one statement `name = value` after another, in any order. A value is a string, a number, `true`, `false` or `null` as
// JSON writes them, a list, a component with its arguments by position, or the name of another statement.
//
// A block only names what worfy knows: a task by the id items_list gave. No title, state, address or command stands in it,
// so there is nothing in it to believe or to run. Pure functions over a text of the model, which may quote other people:
// nothing here throws, and the work is bounded. A block with anything unknown in it is broken as a whole, so that no part
// of an answer goes missing unseen.

/** The language of the code block. */
export const LIVE_BLOCK_LANGUAGE = 'worfy-ui'
/** The longest source that is read, in characters. */
export const LIVE_BLOCK_MAX = 64 * 1024
/** The most tasks of one Tasks. */
export const TASKS_MAX = 20
/** The most tasks of all the lists of a block: each is a card, drawn again whenever the chat opens. */
export const BLOCK_TASKS_MAX = 100
/** How deep a value may go, through its lists and the names it follows. */
const DEPTH_MAX = 32

/** `ids`: each once in the whole block, where it is written first. */
export interface TasksBlock {
  kind: 'tasks'
  ids: string[]
}
export type LiveBlock = TasksBlock

export type LiveReading = { kind: 'blocks'; blocks: LiveBlock[] } | { kind: 'broken'; reason: string }

type Token = { value: string | number } | { word: string } | { sign: string }
type Expression = string | number | boolean | null | Expression[] | { is: string; args: Expression[] } | { ref: string }
type Value = string | number | boolean | null | Value[] | { is: string; args: Value[] }

/** Why a block is broken; caught in parseLiveBlock. */
class Broken extends Error {}

const TOKEN = /\s+|("[^"\\\n]*(?:\\.[^"\\\n]*)*")|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)|([A-Za-z_]\w*)|([=(),[\]])/gy

function tokensOf(source: string): Token[] {
  const tokens: Token[] = []
  const pattern = new RegExp(TOKEN)
  while (pattern.lastIndex < source.length) {
    const at = pattern.lastIndex
    const match = pattern.exec(source)
    if (match === null) throw new Broken(`unexpected text at ${at}`)
    const [, text, number, word, sign] = match
    if (text !== undefined) tokens.push({ value: stringOf(text) })
    else if (number !== undefined) tokens.push({ value: Number(number) })
    else if (word !== undefined) tokens.push({ word })
    else if (sign !== undefined) tokens.push({ sign })
  }
  return tokens
}

function stringOf(literal: string): string {
  try {
    return JSON.parse(literal) as string
  } catch {
    throw new Broken('a string that is not written as in JSON')
  }
}

const CONSTANTS: ReadonlyMap<string, boolean | null> = new Map<string, boolean | null>([
  ['true', true],
  ['false', false],
  ['null', null],
])
const COMPONENTS: ReadonlySet<string> = new Set(['Blocks', 'Tasks'])

/** The statements of `source` by their names. */
function statementsOf(source: string): Map<string, Expression> {
  const tokens = tokensOf(source)
  const statements = new Map<string, Expression>()
  let next = 0
  const isSign = (sign: string): boolean => {
    const token = tokens[next]
    return token !== undefined && 'sign' in token && token.sign === sign
  }
  const take = (sign: string): void => {
    if (!isSign(sign)) throw new Broken(`"${sign}" expected`)
    next += 1
  }
  const listTo = (close: string, depth: number): Expression[] => {
    const items: Expression[] = []
    while (!isSign(close)) {
      items.push(expression(depth))
      if (!isSign(',')) break
      next += 1
    }
    take(close)
    return items
  }
  const expression = (depth: number): Expression => {
    if (depth > DEPTH_MAX) throw new Broken('it goes too deep')
    const token = tokens[next]
    next += 1
    if (token === undefined) throw new Broken('it ends too early')
    if ('value' in token) return token.value
    if ('sign' in token) {
      if (token.sign === '[') return listTo(']', depth + 1)
      throw new Broken(`unexpected "${token.sign}"`)
    }
    const constant = CONSTANTS.get(token.word)
    if (constant !== undefined) return constant
    if (!isSign('(')) return { ref: token.word }
    next += 1
    if (!COMPONENTS.has(token.word)) throw new Broken(`unknown component ${token.word}`)
    return { is: token.word, args: listTo(')', depth + 1) }
  }
  while (next < tokens.length) {
    const token = tokens[next]!
    if (!('word' in token) || CONSTANTS.has(token.word)) throw new Broken('a name expected')
    next += 1
    take('=')
    if (statements.has(token.word)) throw new Broken(`${token.word} is written twice`)
    statements.set(token.word, expression(0))
  }
  return statements
}

/** The value of `root` with every name in it followed. A name used in two places is followed once: its value is shared. */
function rootOf(statements: ReadonlyMap<string, Expression>): Value {
  const known = new Map<string, Value>()
  const open = new Set<string>()
  const follow = (name: string, depth: number): Value => {
    const before = known.get(name)
    if (before !== undefined) return before
    const written = statements.get(name)
    if (written === undefined) throw new Broken(`${name} is not written`)
    if (open.has(name)) throw new Broken(`${name} holds itself`)
    open.add(name)
    const value = valueOf(written, depth)
    open.delete(name)
    known.set(name, value)
    return value
  }
  const valueOf = (expression: Expression, depth: number): Value => {
    if (depth > DEPTH_MAX) throw new Broken('it goes too deep')
    if (Array.isArray(expression)) return expression.map((each) => valueOf(each, depth + 1))
    if (typeof expression !== 'object' || expression === null) return expression
    if ('ref' in expression) return follow(expression.ref, depth + 1)
    return { is: expression.is, args: expression.args.map((each) => valueOf(each, depth + 1)) }
  }
  const root = follow('root', 0)
  const unused = [...statements.keys()].filter((name) => !known.has(name))
  if (unused.length > 0) throw new Broken(`never used: ${unused.slice(0, 5).join(', ')}`)
  return root
}

/** The one argument of the component `is`, a list that holds something. */
function itemsOf(value: Value, is: string): Value[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || value.is !== is) throw new Broken(`${is} expected`)
  const [items] = value.args
  if (value.args.length !== 1 || !Array.isArray(items) || items.length === 0) throw new Broken(`${is} takes one list that is not empty`)
  return items
}

function tasksOf(value: Value): TasksBlock {
  const ids = itemsOf(value, 'Tasks').map((id) => {
    if (typeof id !== 'string') throw new Broken('the id of a task is a string')
    return id
  })
  if (ids.length > TASKS_MAX) throw new Broken(`more than ${TASKS_MAX} tasks`)
  return { kind: 'tasks', ids: [...new Set(ids)] }
}

/** The lists of a block. A list all of whose tasks stand in the lists before it is none. */
function listsOf(items: readonly Value[]): LiveBlock[] {
  const seen = new Set<string>()
  let written = 0
  return items.flatMap((item) => {
    const { kind, ids } = tasksOf(item)
    written += ids.length
    if (written > BLOCK_TASKS_MAX) throw new Broken(`more than ${BLOCK_TASKS_MAX} tasks`)
    const fresh = ids.filter((id) => !seen.has(id))
    for (const id of fresh) seen.add(id)
    return fresh.length === 0 ? [] : [{ kind, ids: fresh }]
  })
}

/** Reads the source of one `worfy-ui` code block. Never throws. */
export function parseLiveBlock(source: string): LiveReading {
  if (source.length > LIVE_BLOCK_MAX) return { kind: 'broken', reason: 'it is too long' }
  try {
    return { kind: 'blocks', blocks: listsOf(itemsOf(rootOf(statementsOf(source)), 'Blocks')) }
  } catch (error) {
    if (error instanceof Broken) return { kind: 'broken', reason: error.message }
    throw error
  }
}

/**
 * The sources of the `worfy-ui` blocks of `text` that stand at its top level, as the chat draws them: not in a quote, in a
 * list or inside another code block. A block the text ends in counts too.
 */
export function liveBlocksIn(text: string): string[] {
  if (!text.includes(LIVE_BLOCK_LANGUAGE)) return []
  const sources: string[] = []
  let fence: { mark: string; lines: string[] | null } | null = null
  const end = (): void => {
    if (fence?.lines != null) sources.push(fence.lines.join('\n'))
    fence = null
  }
  for (const line of text.split(/\r?\n/)) {
    const [, mark, info = ''] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? []
    if (fence === null) {
      // The info string of a fence of backticks has none.
      if (mark !== undefined && !(mark.startsWith('`') && info.includes('`'))) fence = { mark, lines: info.trim().split(/\s/)[0] === LIVE_BLOCK_LANGUAGE ? [] : null }
    } else if (mark !== undefined && mark[0] === fence.mark[0] && mark.length >= fence.mark.length && info.trim() === '') end()
    else fence.lines?.push(line)
  }
  end()
  return sources
}
