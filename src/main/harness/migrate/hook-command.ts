// Which file a hook command of settings.json runs (worfy-polish ticket 381). The move form offers a row
// for a hook that runs a file of the old Harness, directly or through an interpreter
// (`bash $HOME/.claude/hooks/stop.sh`). A command that cannot be read for certain is not guessed at: when
// it names a file the move takes, the move is refused (apply.ts) instead of leaving a hook without its file.
import { isAbsolute, join, relative, resolve } from 'node:path'
import { splitCommand } from '../status-line'

/** The file a command runs, with `$HOME`, `${HOME}` and `~` expanded; null when it is not an absolute path then. */
export function commandTarget(command: string, userHome: string): string | null {
  return pathTarget(splitCommand(command).head, userHome)
}

/** A path as a command names it, with `$HOME`, `${HOME}` and `~` expanded; null when it is not an absolute path then. */
export function pathTarget(path: string, userHome: string): string | null {
  let head = path
  if (head === '~' || head.startsWith('~/')) head = join(userHome, head.slice(1))
  else if (head.startsWith('$HOME/')) head = join(userHome, head.slice('$HOME/'.length))
  else if (head.startsWith('${HOME}/')) head = join(userHome, head.slice('${HOME}/'.length))
  return isAbsolute(head) ? resolve(head) : null
}

/** `path` relative to `root` when inside it (not equal), else null. */
export function inside(root: string, path: string): string | null {
  const rel = relative(resolve(root), resolve(path))
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? null : rel
}

/**
 * The options an interpreter may get before its file: those that stand alone, and those that take the
 * next word. Any other one (`-c`, `-e`, `-m`, `-s`) leaves the command unread.
 */
interface Interpreter {
  name: RegExp
  flag: RegExp
  value: RegExp
  /** Options that load one more file, so the file the command runs is not the only one. */
  loads: RegExp | null
}
const INTERPRETERS: readonly Interpreter[] = [
  {
    name: /^(?:ba|da|z)?sh(?:\.exe)?$/i,
    flag: /^(?:[-+](?!.*[cosO])[a-zA-Z]+|--(?:login|noprofile|norc|posix|verbose))$/,
    value: /^[-+](?!.*[cs])[a-zA-Z]*[oO]$/,
    loads: null,
  },
  {
    name: /^node(?:\.exe)?$/i,
    flag: /^--(?:no-[\w-]+|enable-source-maps|preserve-symlinks(?:-main)?|trace-(?:warnings|uncaught|deprecation|exit)|experimental-(?:strip-types|transform-types|vm-modules)|(?!eval|print)[\w-]+=.*)$/,
    value: /^(?:-r|-C|--require|--import|--conditions)$/,
    loads: /^(?:-r|--(?:require|import|loader|experimental-loader)(?:=.*)?)$/,
  },
  { name: /^python(?:3(?:\.\d+)?)?(?:\.exe)?$/i, flag: /^-(?:[bBdEiIOPqsSuvx]+|[WX].+)$/, value: /^-[WX]$/, loads: null },
]

/** One command of a hook's text: a list and a pipe have several. */
export interface HookStep {
  /** The file it runs, itself or through an interpreter; null when it names none by an absolute path. */
  target: string | null
  /**
   * Whether `target` is all it runs. Then another path in it is an argument of the person's own script. False
   * for `bash -c`, for RUNNERS and for any program outside the home folder.
   */
  sure: boolean
  /** Whether it does nothing of its own: `true`, `exit 0`, a check such as `[ -x … ]`. */
  idle: boolean
}

export interface HookRun {
  steps: HookStep[]
  /** Whether the text runs commands inside another one: `$(…)`, backticks, `<(…)`. */
  substitutes: boolean
}

/** Programs that run what they get as an argument: one of them is not the person's own script, wherever it is installed. */
const RUNNERS =
  /^(?:env|g?timeout|nohup|nice|time|stdbuf|setsid|sudo|xargs|caffeinate|direnv|mise|bunx?|deno|uvx?|npx|npm|pnpm|yarn|tsx|ts-node|ruby|perl|php|pwsh|fish|ksh)(?:\.exe|\.cmd)?$/i

const QUOTED = String.raw`\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"`
/** Quoted text, a redirect (its `&` and `|` end no command), or what ends a command. */
const PARTS = new RegExp(String.raw`(${QUOTED})|((?:(?<!\S)\d+)?[<>]+[&|]?|&>>?)|[;&|\n]`, 'g')
const programOf = (path: string): string => path.split(/[\\/]/).at(-1) ?? ''

/** What a hook command runs; see HookStep. */
export function hookRun(command: string, userHome: string): HookRun {
  const bare = command.replace(new RegExp(QUOTED, 'g'), (part) => (part.startsWith('"') && /`|\$\(/.test(part) ? '`' : ''))
  const steps = command
    .replace(PARTS, (_part, quoted?: string, redirect?: string) => quoted ?? (redirect === undefined ? '\0' : ` ${redirect}`))
    .split('\0')
    .filter((text) => text.trim() !== '')
    .map((text) => stepOf(text, userHome))
  return { steps, substitutes: /`|[$<>]\(/.test(bare) }
}

function stepOf(text: string, userHome: string): HookStep {
  const first = splitCommand(text)
  if (/^(?:true|false|:|exit)$/.test(first.head)) return { target: null, sure: true, idle: true }
  // A check names a file without running it, but what follows depends on that file.
  if (/^(?:test|\[\[?)$/.test(first.head)) return { target: null, sure: false, idle: true }
  const program = programOf(first.head)
  const interpreter = INTERPRETERS.find((each) => each.name.test(program))
  if (interpreter === undefined) {
    const target = pathTarget(first.head, userHome)
    return { target, sure: target !== null && inside(userHome, target) !== null && !RUNNERS.test(program), idle: false }
  }
  let sure = true
  let word = splitCommand(first.rest)
  while (/^[-+]/.test(word.head) && word.head !== '--') {
    if (interpreter.loads?.test(word.head)) sure = false
    if (interpreter.value.test(word.head)) word = splitCommand(word.rest)
    else if (!interpreter.flag.test(word.head)) return { target: null, sure: false, idle: false }
    word = splitCommand(word.rest)
  }
  if (word.head === '--') word = splitCommand(word.rest)
  const target = pathTarget(word.head, userHome)
  // No file at all, a redirect or a variable in its place: not read.
  return { target, sure: sure && (target !== null || !/^$|^\d*[&<>]|\$/.test(word.head)), idle: false }
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A path or a command without its quotes and braces, with `/` as the separator, in lower case. */
const flat = (text: string): string =>
  text
    .replace(/\\(?=\s)|['"{}]/g, '')
    .replaceAll('\\', '/')
    .replace(/\/(?:\.?\/)+/g, '/')
    .toLowerCase()

/**
 * Whether the text of `command` names `rel`, a file of the Claude home: by its whole path in any
 * spelling, or by its name after a `cd` into one of its folders. `claudeHomes` are the spellings of that home.
 */
export function namesFile(command: string, rel: string, claudeHomes: readonly string[], userHome: string): boolean {
  const text = flat(command)
    .replace(/~(?=\/)|\$home\b/g, () => flat(userHome))
    .replace(/\$claude_config_dir\b/g, () => flat(claudeHomes[0] ?? ''))
  const file = flat(rel)
  const slash = file.indexOf('/')
  const [dir, name] = [escape(file.slice(0, slash)), escape(file.slice(slash + 1))]
  const entered = String.raw`/?(?=[\s;&|)])[\s\S]*[\s;&|(=](?:\./)?`
  return claudeHomes.some((home) =>
    new RegExp(`${escape(flat(home))}(?:/${dir}/${name}|${entered}${dir}/${name}|/${dir}${entered}${name})(?![\\w-]|\\.\\w)`).test(text),
  )
}
