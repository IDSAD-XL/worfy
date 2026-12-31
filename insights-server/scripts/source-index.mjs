// Writes src/source-index.json: which files of worfy an error points at (worfy-insights ticket 09). The stack of a built
// worfy names no source file, so the Worker looks here for the label of a line of the log, the name of a function, the
// reason of an Autopilot stop and the words of a message. `npm run deploy` writes it anew before each deploy; the
// file is not in git. The files themselves are read from GitHub at the commit of the build that sent the error: a file
// that has moved since is missing from the answer, nothing worse.
//
//   node scripts/source-index.mjs            writes src/source-index.json
//   node scripts/source-index.mjs <folder>   prints the index of another checkout of worfy
//
// Read by regular expressions and not by a parser: a wrong name costs a file that did not have to be sent.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'

/** The Worker carries the index with its code: the Free plan takes 3 MB of both together. */
export const INDEX_BYTES_MAX = 300_000
const LABEL = /['"`]\[([A-Za-z][A-Za-z0-9_-]{0,39})\]/g
/** A task that may hold the main thread, by the name the log gives it: a channel of a window, a timer, a watcher. */
const TASK = /\b(?:labelled|runLabelled|invokeChannel)\(\s*'([\w:.-]{1,80})'/g
/** The names a stack can have, of the outer level of a file: a function, a class (`Cycle.stop` is found by `Cycle`), a constant that is a function. */
const FUNCTIONS = [
  /^(?:export )?(?:default )?(?:async )?function\s*\*?\s*([\w$]{3,})/gm,
  /^(?:export )?(?:default )?(?:abstract )?class\s+([\w$]{3,})/gm,
  /^(?:export )?const\s+([\w$]{3,})\s*(?::[^=\n]{1,200})?=\s*(?:async\s*)?(?:\([^()\n]{0,300}\)(?::[^=\n]{1,120})?\s*=>|\($|[\w$]+\s*=>|function\b)/gm,
]
/** A comment, or a text; both, so that an apostrophe in a comment does not begin a text. */
const TOKEN = /\/\/[^\n]*|\/\*[^]*?\*\/|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\$]|\\[^]|\$\{(?:[^{}`]|`[^`]*`)*\}|\$)*`/g
/** What Autopilot calls the reasons of a stop: the list in src/shared/autopilot/cycle.ts. */
const STOPS = /AUTOPILOT_STOP_REASONS = \[([^\]]*)\]/

/** The words of the messages of a file: of the texts in it with three words or more, but for long ones, which are for a model. */
function wordsOf(code) {
  const words = new Set()
  for (const [token] of code.matchAll(TOKEN)) {
    const text = token.replace(/\$\{(?:[^{}`]|`[^`]*`)*\}/g, ' ')
    if (/^\/[/*]/.test(token) || text.length > 300 || !/[a-z]+ [a-z]+ [a-z]+/i.test(text)) continue
    for (const word of text.toLowerCase().match(/[a-z]{4,}/g) ?? []) words.add(word)
  }
  return [...words]
}

const withoutComments = (code) => code.replace(/^\s*(?:\/\/|\/?\*).*$/gm, '')
/** What one file has that an error can name. */
function namesOf(path, code, stops) {
  const text = withoutComments(code)
  const all = (pattern) => Array.from(text.matchAll(pattern), ([, name]) => name)
  return {
    path,
    functions: FUNCTIONS.flatMap(all),
    labels: [...all(LABEL), ...all(TASK)],
    stops: /autopilot/i.test(path) ? stops.filter((reason) => text.includes(`'${reason}'`)) : [],
    // A window only shows what main says: its own texts, those of the rules of its chat too, would name files that have nothing to do with an error.
    words: /^src\/(?:renderer|shared\/chat)\//.test(path) ? [] : wordsOf(code),
  }
}

const folderOf = (path) => path.slice(0, path.lastIndexOf('/') + 1)
const compare = (a, b) => (a < b ? -1 : Number(a > b))

/**
 * The index of the worfy in `root`; its form is `SourceIndex` in src/sources.ts. `windows` false leaves out the functions of the windows,
 * a third of all names.
 */
export function sourceIndex(root, windows = true) {
  const paths = readdirSync(join(root, 'src'), { recursive: true })
    .map((path) => `src/${path.replaceAll('\\', '/')}`)
    .filter((path) => /(?<!\.d)\.(?:ts|tsx|mjs)$/.test(path))
  const codes = new Map(paths.map((path) => [path, readFileSync(join(root, path), 'utf8')]))
  const reasons = [...codes.values()].map((code) => STOPS.exec(code)?.[1]).find((list) => list !== undefined) ?? ''
  const stops = Array.from(reasons.matchAll(/'([a-z-]+)'/g), ([, reason]) => reason)
  const found = paths.map((path) => namesOf(path, codes.get(path), stops))
  for (const { path, labels } of found) {
    // A channel is declared in src/shared/ipc/ and does its work in the file of the same name in src/main/ipc/.
    if (path.startsWith('src/shared/ipc/')) found.find((file) => file.path === path.replace('src/shared/', 'src/main/'))?.labels.push(...labels)
  }
  if (!windows) for (const file of found) if (file.path.startsWith('src/renderer/')) file.functions = []

  // By folders, for the name of each is written once; a file nothing can point at is left out.
  const files = found
    .filter(({ functions, labels, stops, words }) => functions.length + labels.length + stops.length + words.length > 0)
    .sort((a, b) => compare(folderOf(a.path), folderOf(b.path)) || compare(a.path, b.path))
  const folders = {}
  for (const { path } of files) {
    const folder = folderOf(path)
    folders[folder] = [...(folders[folder]?.split(' ') ?? []), path.slice(folder.length)].join(' ')
  }
  /** The places of the files that have each name. */
  const places = (kind) => {
    const map = new Map()
    files.forEach((file, place) => new Set(file[kind]).forEach((name) => map.set(name, [...(map.get(name) ?? []), place])))
    return Object.fromEntries(map)
  }
  return {
    folders,
    functions: files.map(({ functions }) => ` ${[...new Set(functions)].join(' ')} `),
    labels: places('labels'),
    stops: places('stops'),
    // The first number and then the steps to the next, to the base 36: the words of messages are the largest part.
    words: Object.fromEntries(Object.entries(places('words')).map(([word, all]) => [word, all.map((place, at) => (place - (all[at - 1] ?? 0)).toString(36)).join(' ')])),
  }
}

/** The index as the Worker takes it. A worfy that has grown too large for it goes without the functions of the windows, so that a deploy does not stop here. */
export function indexJson(root, most = INDEX_BYTES_MAX) {
  for (const windows of [true, false]) {
    const json = JSON.stringify(sourceIndex(root, windows))
    if (json.length <= most) return json
  }
  throw new Error(`the index of the sources is over ${most} bytes: leave more out in scripts/source-index.mjs`)
}

if (import.meta.main) {
  const [folder] = process.argv.slice(2)
  const json = indexJson(resolve(folder ?? join(import.meta.dirname, '../..')))
  if (folder !== undefined) process.stdout.write(json)
  else {
    writeFileSync(join(import.meta.dirname, '../src/source-index.json'), json)
    process.stdout.write(`src/source-index.json: ${json.length} bytes\n`)
  }
}
