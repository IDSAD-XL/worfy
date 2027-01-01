// A Check recipe: the file beside a Ticket that says what to open for one manual item and where to look
// (worfy-guided-acceptance ticket 02). `<Tickets root>/<epic>/checks/<NN>-<item>.json`, named by the line
// `- check: ../checks/<NN>-<item>.json` under the item (src/shared/workflow/evidence.ts). The implementer writes it and
// `check-recipe` of the Harness checks it before the PR; worfy only reads it (ADR-0002) and runs nothing it says: there is
// no field for a command.
//
// This is the second copy of the rules of harness/lib/recipe.cjs. The two give the same answer, word for word: they are
// held together by test/contract/recipe-rules-agree.test.ts on the shared cases of the Harness
// (harness/bin/tests/fixtures/recipe/cases.json). A change of a rule goes into both. Pure: no Node, no DOM. What needs the
// disk — the Ticket, the section, the pictures, the folder of the data — is not looked at here.
import { z } from 'zod'
import { evidenceFileOf } from '../workflow/evidence'

export const RECIPE_PLACES = ['text', 'pictures', 'app'] as const
/** Names kept for later: a recipe with one of them is not broken, it is not supported yet. */
export const RECIPE_PLACES_LATER = ['page', 'terminal'] as const
/** Why worfy cannot open the check: another machine, an account, days of waiting, the system itself, live work. */
export const RECIPE_CANNOT = ['machine', 'account', 'time', 'system', 'live'] as const
/**
 * What `app` opens: the ShellViews (src/renderer/shell/Toolbar.tsx; test/unit/view-registry.test.tsx) but those of one Epic,
 * which the made-up Project does not have, and the Settings.
 */
export const RECIPE_VIEWS = ['canvas', 'session', 'pipeline', 'history', 'pull-requests', 'jira', 'acceptance', 'schedules', 'week', 'settings'] as const
export const RECIPE_THEMES = ['light', 'dark'] as const
export const RECIPE_FILE_BYTES = 64 * 1024
/** The limits of the folder of `data`, all its files together. */
export const RECIPE_DATA_FILES = 50
export const RECIPE_DATA_BYTES = 2 * 1024 * 1024
const SOURCES = ['spec', 'ticket', 'adr', 'epic'] as const
const TITLE_MAX = 120
const LINE_MAX = 200

const ITEM = /^[0-9a-f]{16}$/u
const COMMIT = /^[0-9a-f]{7,40}$/iu
const HEADING = /^ {0,3}#{1,6}[ \t]+\S/u
const NOT_ONE_LINE = /[\p{Cc}\u2028\u2029]/u
const PICTURE = /[^/]\.(?:png|jpe?g|webp|gif)$/iu

/** One thing wrong with a recipe: `not-supported` — a newer worfy may open it; `form` — the file is broken. */
export interface RecipeProblem {
  kind: 'form' | 'not-supported'
  /** The field, as `look[0].see`; '' — the file as a whole. */
  field: string
  /** Why, in a few words after the field's name: "is missing". */
  text: string
}

// --- the rules of a value: why it does not fit, null when it does ----------------------------------------------------
type Rule = (value: unknown) => string | null

const MISSING = 'is missing'
const NOT_OBJECT = 'expected an object'

const line =
  (most: number): Rule =>
  (value) => {
    if (value === undefined) return MISSING
    if (typeof value !== 'string') return 'expected text'
    if (value.trim() === '') return 'is empty'
    if (NOT_ONE_LINE.test(value)) return 'expected one line'
    return value.length > most ? `is longer than ${most} characters` : null
  }
const matching =
  (pattern: RegExp, wanted: string): Rule =>
  (value) =>
    value === undefined ? MISSING : typeof value === 'string' && pattern.test(value) ? null : `expected ${wanted}`
const oneOf =
  (list: readonly string[]): Rule =>
  (value) =>
    value === undefined ? MISSING : typeof value === 'string' && list.includes(value) ? null : `expected one of ${list.join(', ')}`
const number: Rule = (value) => (value === undefined ? MISSING : Number.isSafeInteger(value) && (value as number) >= 1 ? null : 'expected a whole number from 1')
const heading: Rule = (value) => line(Infinity)(value) ?? (HEADING.test(value as string) ? null : 'expected the whole heading line, marks included: "## …"')
// The folder of the Epic does not matter for the form: the path leads out of `checks/` to its own `evidence/` whatever its name.
const picture: Rule = (value) =>
  value === undefined
    ? MISSING
    : typeof value === 'string' && recipePictureOf('epic', value) !== null
      ? null
      : 'expected a picture of the evidence folder of this epic: "../evidence/<name>.png", also jpg, jpeg, webp, gif'
const dataFolder: Rule = (value) => (typeof value === 'string' && recipeDataOf('epic', value) !== null ? null : 'expected a folder inside checks/: "data/<name>"')

// --- the shape ---------------------------------------------------------------------------------------------------------
/** A value of type T by `rule`, with the rule's own words as the reason. `abort: false`: a list still says its size after a wrong entry. */
const by = <T>(rule: Rule): z.ZodType<T, T> => z.custom<T>((value) => rule(value) === null, { abort: false, error: (issue) => rule(issue.input) ?? '' })
const object = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape, { error: (issue) => (issue.input === undefined ? MISSING : NOT_OBJECT) })
// Not `.min().max()`: zod names no entry of a list that is too long, and calls a text too short a list.
const list = <T extends z.ZodType>(entry: T, least: number, most: number) =>
  z
    .array(entry, { error: (issue) => (issue.input === undefined ? MISSING : 'expected a list') })
    .refine((value) => value.length >= least && value.length <= most, {
      error: (issue) => `expected ${least} to ${most} entries, got ${(issue.input as unknown[]).length}`,
      when: ({ value }) => Array.isArray(value),
    })
/** One of several shapes, told apart by the value of `key`. */
const wrongKey =
  (key: string, rule: Rule) =>
  (issue: { code?: string | undefined; input?: unknown }): string =>
    issue.code === 'invalid_union' ? (rule((issue.input as Record<string, unknown>)[key]) ?? '') : issue.input === undefined ? MISSING : NOT_OBJECT

const common = {
  version: z.literal(1),
  item: by<string>(matching(ITEM, "the hash of the item's text: 16 hex digits")),
  title: by<string>(line(TITLE_MAX)),
  written_for: by<string>(matching(COMMIT, 'a commit: 7 to 40 hex digits')),
}
const look = list(object({ do: by<string>(line(LINE_MAX)), see: by<string>(line(LINE_MAX)) }), 1, 3)
const prepared = list(by<string>(line(LINE_MAX)), 0, 5).optional()
const notReal = by<string>(line(LINE_MAX))
const section = by<string>(heading)

const textRecipe = object({
  ...common,
  place: z.literal('text'),
  open: z.discriminatedUnion(
    'from',
    [
      object({ from: z.literal('spec'), section }),
      object({ from: z.literal('ticket'), ticket: by<number>(number), section }),
      object({ from: z.literal('adr'), adr: by<number>(number), section }),
      object({ from: z.literal('epic') }),
    ],
    { error: wrongKey('from', oneOf(SOURCES)) },
  ),
  look,
  prepared,
  not_real: notReal.optional(),
})
const picturesRecipe = object({
  ...common,
  place: z.literal('pictures'),
  open: object({ files: list(object({ path: by<string>(picture), theme: by<(typeof RECIPE_THEMES)[number]>(oneOf(RECIPE_THEMES)) }), 1, 4) }),
  look,
  prepared,
  not_real: notReal,
})
const VIEWS_WITHOUT_TITLE = RECIPE_VIEWS.filter((view) => view !== 'session')
const appRecipe = object({
  ...common,
  place: z.literal('app'),
  open: z.discriminatedUnion('view', [object({ view: z.literal('session'), session: by<string>(line(LINE_MAX)) }), object({ view: z.enum(VIEWS_WITHOUT_TITLE) })], {
    error: wrongKey('view', oneOf(RECIPE_VIEWS)),
  }),
  data: by<string>(dataFolder).optional(),
  look,
  prepared,
  not_real: notReal,
})
const cannotRecipe = object({ ...common, cannot: by<(typeof RECIPE_CANNOT)[number]>(oneOf(RECIPE_CANNOT)), why: by<string>(line(LINE_MAX)) })
/** What is judged when the place is not known: the fields every recipe has. The rest depends on the place. */
const anyRecipe = z.looseObject({ ...common, look: look.optional(), prepared })

/** A recipe worfy opens, by `place`. */
export type OpenRecipe = z.infer<typeof textRecipe> | z.infer<typeof picturesRecipe> | z.infer<typeof appRecipe>
/** A recipe that says why worfy cannot open the check. */
export type CannotRecipe = z.infer<typeof cannotRecipe>
export type Recipe = OpenRecipe | CannotRecipe
export type RecipeReading = { ok: true; recipe: Recipe } | { ok: false; problems: RecipeProblem[] }

const fieldOf = (path: readonly PropertyKey[]): string => path.map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`)).join('').replace(/^\./u, '')

/** The problems of `value` by `schema`, one for each error. */
function problemsOf(schema: z.ZodType, value: unknown): RecipeProblem[] {
  const read = schema.safeParse(value)
  if (read.success) return []
  return read.error.issues.flatMap((issue): RecipeProblem[] =>
    issue.code === 'unrecognized_keys'
      ? issue.keys.map((key) => ({ kind: 'form', field: fieldOf([...issue.path, key]), text: 'no such field here' }))
      : [{ kind: 'form', field: fieldOf(issue.path), text: issue.message }],
  )
}

const byField = (a: RecipeProblem, b: RecipeProblem): number => (a.field === b.field ? 0 : a.field < b.field ? -1 : 1)
const broken = (...problems: RecipeProblem[]): RecipeReading => ({ ok: false, problems: [...problems].sort(byField) })
const form = (field: string, text: string): RecipeProblem => ({ kind: 'form', field, text })
const later = (field: string, what: unknown): RecipeProblem => ({ kind: 'not-supported', field, text: `${String(what)} is not supported yet` })

/** The recipe of the file `text`, or everything that is wrong with it, by field. */
export function readRecipe(text: string): RecipeReading {
  if (new TextEncoder().encode(text).length > RECIPE_FILE_BYTES) return broken(form('', 'is larger than 64 KB'))
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\uFEFF/u, ''))
  } catch {
    // Not the parser's own reason: it quotes the text of the file.
    return broken(form('', 'is not JSON'))
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return broken(form('', NOT_OBJECT))
  const raw = value as Record<string, unknown>
  const has = (key: string): boolean => Object.hasOwn(raw, key)
  if (!has('version')) return broken(form('version', MISSING))
  if (typeof raw['version'] !== 'number') return broken(form('version', 'expected the number 1'))
  // Another version has other fields: nothing more can be said of it.
  if (raw['version'] !== 1) return broken(later('version', raw['version']))
  if (has('cannot') && has('place')) return broken(form('cannot', 'a recipe has place or cannot, not both'))
  const place = raw['place']
  if (typeof place === 'string' && (RECIPE_PLACES_LATER as readonly string[]).includes(place)) return broken(later('place', place))
  const schema = has('cannot') ? cannotRecipe : place === 'text' ? textRecipe : place === 'pictures' ? picturesRecipe : place === 'app' ? appRecipe : null
  if (schema === null) {
    const why = has('place') ? oneOf(RECIPE_PLACES)(place) : `${MISSING}: a recipe has place or cannot`
    return broken(form('place', why ?? ''), ...problemsOf(anyRecipe, raw))
  }
  const problems = problemsOf(schema, raw)
  return problems.length > 0 ? broken(...problems) : { ok: true, recipe: raw as Recipe }
}

// --- the folder of `data`: what the made-up copy of worfy shows --------------------------------------------------------
export const RECIPE_SESSION_KINDS = ['orchestrator', 'session', 'product'] as const
const NAME = '[A-Za-z0-9][A-Za-z0-9_-]{0,63}'
const DATA_NAME = new RegExp(`^${NAME}$`, 'u')
const TALK_FILE = new RegExp(`^talks/${NAME}\\.jsonl$`, 'u')
const whole =
  (most: number): Rule =>
  (value) =>
    Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= most ? null : `expected a whole number from 1 to ${most}`

const sessionsFile = object({
  version: z.literal(1),
  /** The stand-in script of the copy, `agent/<script>.jsonl`; the copy's own one without it. */
  script: by<string>(matching(DATA_NAME, 'the name of a file of agent/, without .jsonl')).optional(),
  sessions: list(
    object({
      title: by<string>(line(TITLE_MAX)),
      kind: by<(typeof RECIPE_SESSION_KINDS)[number]>(oneOf(RECIPE_SESSION_KINDS)),
      talk: by<string>(matching(TALK_FILE, 'a file of talks/: "talks/<name>.jsonl"')).optional(),
      /** The talk is said this many times over, one after the other. */
      repeat: by<number>(whole(500)).optional(),
      /** How long ago the talk ended. worfy takes a Session idle for a day off the Canvas (ADR-0076). */
      minutes_ago: by<number>(whole(23 * 60)).optional(),
    }),
    0,
    12,
  ),
})
export type RecipeSessions = z.infer<typeof sessionsFile>

/** `sessions.json` of the folder of `data`: the Sessions the copy has, or everything that is wrong with the file. */
export function readRecipeSessions(text: string): { ok: true; data: RecipeSessions } | { ok: false; problems: RecipeProblem[] } {
  const wrong = (...problems: RecipeProblem[]): { ok: false; problems: RecipeProblem[] } => ({ ok: false, problems: [...problems].sort(byField) })
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/u, ''))
  } catch {
    return wrong(form('', 'is not JSON'))
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return wrong(form('', NOT_OBJECT))
  const { version } = raw as Record<string, unknown>
  if (version === undefined) return wrong(form('version', MISSING))
  if (version !== 1) return wrong(later('version', version))
  const problems = problemsOf(sessionsFile, raw)
  if (problems.length > 0) return wrong(...problems)
  const data = raw as RecipeSessions
  const twice = data.sessions.flatMap(({ title, kind }, i) => {
    const before = data.sessions.slice(0, i)
    return [
      ...(before.some((each) => each.title === title) ? [form(`sessions[${i}].title`, 'another Session has this title')] : []),
      ...(kind === 'orchestrator' && before.some((each) => each.kind === kind) ? [form(`sessions[${i}].kind`, 'there is one orchestrator at most')] : []),
    ]
  })
  return twice.length > 0 ? wrong(...twice) : { ok: true, data }
}

/** One message of a talk, as Claude Code keeps it, with the seconds from the start of the talk in place of a time. */
export interface RecipeTalkLine {
  type: 'user' | 'assistant'
  at: number
  content: string | unknown[]
  /** Said in the Subagent of this id, whose talk Claude Code keeps in a file of its own. */
  agent?: string
  /** `toolUseResult` of the message. */
  result?: Record<string, unknown>
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const TALK_FIELDS: Readonly<Record<keyof RecipeTalkLine, Rule>> = {
  type: (value) => (value === 'user' || value === 'assistant' ? null : 'expected one of user, assistant'),
  at: (value) => (Number.isFinite(value) && (value as number) >= 0 ? null : 'expected the seconds from the start of the talk'),
  content: (value) => ((typeof value === 'string' || Array.isArray(value)) && value.length > 0 ? null : 'expected text or a list of blocks'),
  agent: (value) => (value === undefined || (typeof value === 'string' && DATA_NAME.test(value)) ? null : 'expected letters, digits, - and _'),
  result: (value) => (value === undefined || isObject(value) ? null : NOT_OBJECT),
}

/** A talk of the folder of `data`, one message in a line, or its first line that is wrong. */
export function readRecipeTalk(text: string): { ok: true; lines: RecipeTalkLine[] } | { ok: false; problems: RecipeProblem[] } {
  const lines: RecipeTalkLine[] = []
  for (const [i, each] of text.replace(/^\uFEFF/u, '').split(/\r?\n/u).entries()) {
    if (each.trim() === '') continue
    const wrong = (reason: string): { ok: false; problems: RecipeProblem[] } => ({ ok: false, problems: [form(`line ${i + 1}`, reason)] })
    let value: unknown
    try {
      value = JSON.parse(each)
    } catch {
      return wrong('is not JSON')
    }
    if (!isObject(value)) return wrong(NOT_OBJECT)
    for (const [field, rule] of Object.entries(TALK_FIELDS)) {
      const reason = rule(Object.hasOwn(value, field) ? value[field] : undefined)
      if (reason !== null) return wrong(`${field}: ${reason}`)
    }
    const extra = Object.keys(value).find((key) => !Object.hasOwn(TALK_FIELDS, key))
    if (extra !== undefined) return wrong(`${extra}: no such field here`)
    lines.push(value as unknown as RecipeTalkLine)
  }
  return lines.length > 0 ? { ok: true, lines } : { ok: false, problems: [form('', 'holds no line')] }
}

/**
 * What a line `{"fake": …}` of a script of the stand-in agent may say (src/main/agent/fake-script.ts), with the fields of each.
 * The scripts of worfy's own tests can do more: `writes`, `fixture`, `cwd`, `scratchpad` and `mcp_added` name a path of the
 * computer, and the data of a recipe comes from a repository, so nothing here does.
 */
const SCRIPT_LINES: Readonly<Record<string, readonly string[]>> = {
  wait_message: [],
  wait_interrupt: [],
  wait_release: ['name'],
  exit: [],
  crash: ['error'],
  stderr: ['text'],
  context: ['usage', 'error'],
  mcp: ['servers', 'error'],
  permission: ['toolName', 'toolUseId', 'messageId', 'input', 'suggestions', 'keepSignal', 'crash', 'bypassImmune', 'decisionReason', 'agentID'],
  question: ['toolUseId', 'questions', 'agentID'],
  account: ['info', 'error'],
  models: ['models'],
  commands: ['commands'],
}
/** A script starts over after its last line: one of these keeps it from running in a circle. */
const SCRIPT_STOPS: readonly unknown[] = ['wait_message', 'exit', 'crash']

/** What is wrong with a script of the stand-in agent, a file of `agent/`: its first line that is; null when it may be played. */
export function readRecipeScript(text: string): RecipeProblem | null {
  let stops = false
  for (const [i, each] of text.split(/\r?\n/u).entries()) {
    if (each.trim() === '') continue
    const wrong = (reason: string): RecipeProblem => form(`line ${i + 1}`, reason)
    let value: unknown
    try {
      value = JSON.parse(each)
    } catch {
      return wrong('is not JSON')
    }
    if (!isObject(value)) return wrong(NOT_OBJECT)
    // A message of Claude Code, shown as it stands.
    if (!Object.hasOwn(value, 'fake')) continue
    const { fake, ...fields } = value
    const allowed = typeof fake === 'string' && Object.hasOwn(SCRIPT_LINES, fake) ? SCRIPT_LINES[fake]! : null
    if (allowed === null) return wrong(`fake: expected one of ${Object.keys(SCRIPT_LINES).join(', ')}`)
    const extra = Object.keys(fields).find((key) => !allowed.includes(key))
    if (extra !== undefined) return wrong(`${extra}: no such field here`)
    stops ||= SCRIPT_STOPS.includes(fake)
  }
  return stops ? null : form('', 'never waits and never ends: one line has to be {"fake": "wait_message"}, or {"fake": "exit"}')
}

/** A part of a path no system reads another way: no `..`, no separator or drive of Windows, no device name, no `.git`. */
// eslint-disable-next-line no-control-regex
const badPart = (part: string): boolean => /^\.{0,2}$|[\\:*?"<>|\u0000-\u001f\u007f]|[. ]$/u.test(part) || /^(?:\.git|git~\d+|con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/iu.test(part)
/** `.gitignore` and `.gitattributes` are files of a Project like any other. */
const harmlessPart = (part: string): boolean => /^\.git(?:ignore|attributes|keep)$/u.test(part)

/** Whether a file of the folder of `data` may have this path below it, `/` between the parts: the copy writes it on either system. */
export const recipeFileAllowed = (name: string): boolean => name.split('/').every((part) => !badPart(part) || harmlessPart(part))

export interface RecipeData extends Omit<RecipeSessions, 'sessions'> {
  /** Each with the lines of its talk; none for a Session without one. */
  sessions: (RecipeSessions['sessions'][number] & { lines: RecipeTalkLine[] })[]
}
/** What is wrong with the folder of `data`; `missing`: a file that `sessions.json` names is not there. */
export type RecipeDataProblem = Omit<RecipeProblem, 'kind'> & { kind: RecipeProblem['kind'] | 'missing' }

/**
 * What the folder of `data` says for a recipe that opens `open`: its Sessions, each with the lines of its talk, or everything
 * that is wrong. `read(name)` gives the text of a file by its path below the folder, null when there is none.
 */
export function readRecipeData(open: { view: string; session?: string | undefined }, read: (name: string) => string | null): { ok: true; data: RecipeData } | { ok: false; problems: RecipeDataProblem[] } {
  const problems: RecipeDataProblem[] = []
  const at = (kind: RecipeDataProblem['kind'], field: string, text: string): void => void problems.push({ kind, field, text })
  const fileProblems = (name: string, found: readonly RecipeProblem[]): void => found.forEach(({ kind, field, text }) => at(kind, 'data', `${name}: ${field === '' ? '' : `${field} `}${text}`))
  const file = read('sessions.json')
  const said = file === null ? { ok: true as const, data: { version: 1 as const, sessions: [] } } : readRecipeSessions(file)
  if (!said.ok) {
    fileProblems('sessions.json', said.problems)
    return { ok: false, problems }
  }
  const data: RecipeSessions = said.data
  if (data.script !== undefined) {
    const name = `agent/${data.script}.jsonl`
    const text = read(name)
    const wrong = text === null ? null : readRecipeScript(text)
    if (text === null) at('missing', 'data', `there is no ${name}`)
    else if (wrong !== null) fileProblems(name, [wrong])
  }
  const sessions = data.sessions.map((session) => {
    if (session.talk === undefined) return { ...session, lines: [] }
    const text = read(session.talk)
    const talk = text === null ? null : readRecipeTalk(text)
    if (talk === null) at('missing', 'data', `there is no ${session.talk}`)
    else if (!talk.ok) fileProblems(session.talk, talk.problems)
    return { ...session, lines: talk?.ok === true ? talk.lines : [] }
  })
  if (open.view === 'session') {
    const opened = data.sessions.find(({ title }) => title === open.session)
    if (opened === undefined) at('form', 'open.session', 'no Session of the data has this title')
    else if (opened.kind !== 'orchestrator' && opened.talk === undefined) at('form', 'open.session', 'this Session has no talk to show')
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, data: { ...data, sessions } }
}

/** The Ticket and the item a recipe's file name says, `<NN>-<item>.json`; null for another name. */
export function recipeNameOf(name: string): { ticket: number; item: number } | null {
  const match = /^(\d{2,})-([1-9]\d*)\.json$/u.exec(name)
  return match === null ? null : { ticket: Number(match[1]), item: Number(match[2]) }
}

/**
 * The file a path of `open.files` names, `<epic>/evidence/…` below the Tickets root, by the rule of a path in an Evidence
 * line: `checks/` lies beside `issues/`, so a path reads the same from both. Null when it is no picture there, or leads to
 * another Epic.
 */
export function recipePictureOf(epic: string, path: string): string | null {
  if (NOT_ONE_LINE.test(path) || !PICTURE.test(path)) return null
  const file = evidenceFileOf(epic, `\`${path}\``)
  return file !== null && file.startsWith(`${epic}/`) ? file : null
}

/** The folder `data` names, `<epic>/checks/…` below the Tickets root; null when it is not below the Epic's `checks/`. */
export function recipeDataOf(epic: string, path: string): string | null {
  if (NOT_ONE_LINE.test(path) || /^\/|[\\:\s`]/u.test(path)) return null
  const parts = [epic, 'checks']
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.length >= 3 && parts[0] === epic && parts[1] === 'checks' ? parts.join('/') : null
}

/**
 * Whether the recipe was written for other words than the item has now: `hash` is that of the item's text
 * (itemTextHash of src/main/acceptance/sent-store.ts). An item with its box ticked is closed, and its recipe is not opened
 * again.
 */
export function recipeIsStale(recipe: { item: string }, item: { hash: string; checked: boolean }): boolean {
  return !item.checked && recipe.item !== item.hash
}
