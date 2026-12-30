// The `statusLine` command that runs worfy's Limits bridge (worfy-harness tickets 14 and 15,
// worfy-windows tickets 08 and 13). Claude Code pipes its status line JSON to that command; the
// bridge copies `rate_limits` into worfy's data folder and runs the user's own command after it,
// with the same input, passing its output through.
//
// The bridge the command names lives in the Harness home, not in the app (worfy-harness-standalone
// ticket 04): the .app ships it in its Resources, and placeBridge() copies it into <harnessHome>
// right before worfy points `statusLine` at it, and refreshBridge() brings that copy up to the app's
// at each start of a packaged build (an Update ships a new bridge). Removing the app then leaves the
// status line working:
// the bridge still runs the user's own command, and writes the Limits only into a data folder that
// is there. A `statusLine` that runs the bridge inside an app (builds before that ticket) is a
// bridge of another build, which the move form rewrites.
//
// One function builds the command for both places that write it: the move form of the old Harness
// (migrate/plan.ts), which repoints the bridge of another build, and the "Limits from terminal" row
// of the first-run screen on Windows (first-run/checks.ts and actions.ts). The forms:
//
//   macOS    <harnessHome>/statusline-bridge.sh '<the user's command>'        (the sh entry, ticket 08)
//   Windows  node 'C:/…/.claude/worfy-harness/statusline-bridge.mjs' '<the user's command>'
//
// Claude Code runs `statusLine` through Git Bash on Windows (its own status line setup agent says
// so, worfy-windows ticket 08), and the bridge runs the user's command through Git Bash too
// (scripts/statusline-bridge.mjs). So both are POSIX shell words: the path with forward slashes and
// the user's command, each in single quotes when it needs quotes, where Git Bash expands nothing —
// in double quotes a `$`, `$(…)` or backtick in the install folder would run.
//
// In the folder of a Vendor account other than the first (worfy-accounts ticket 07) the command names the account
// right after the bridge — `<bridge> --worfy-account <id> '<the user's command>'` — so the bridge writes that account's
// Limits file and never the first account's. Only the id goes into the command: no e-mail, no token.
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, posix, win32 } from 'node:path'
import { parseJsonText } from '../storage/json-text'

/** The sh entry of the bridge, which macOS `statusLine` commands name (electron-builder.yml). */
export const BRIDGE_ENTRY = 'statusline-bridge.sh'
/** The bridge itself, in Node; Windows `statusLine` commands run it with node. */
export const BRIDGE_SCRIPT = 'statusline-bridge.mjs'

/**
 * The bridge file in `dir` that a `statusLine` names: `<dir>/statusline-bridge.mjs` on Windows, the sh
 * entry elsewhere. `dir` is the Harness home for the command worfy writes, and the app's Resources
 * for the copy it comes from.
 */
export function bridgeFile(platform: NodeJS.Platform, dir: string): string {
  return platform === 'win32' ? win32.join(dir, BRIDGE_SCRIPT) : posix.join(dir, BRIDGE_ENTRY)
}

/** The bytes of a file; null when it cannot be read. */
function bytesOf(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch {
    return null
  }
}

/**
 * Copies the bridge — its sh entry and its Node script — from `source` (the app's Resources) into
 * `home` (the Harness home), executable. Both are read first, so a missing one writes nothing. A
 * copy that already holds the same bytes is left alone; another is written beside its target and
 * renamed over it, so a status line that runs meanwhile never reads half a file. Returns how many
 * files it wrote. Throws when a file cannot be read or written.
 */
export function placeBridge(source: string, home: string): number {
  const files = [BRIDGE_ENTRY, BRIDGE_SCRIPT].map((name) => ({ name, bytes: readFileSync(join(source, name)) }))
  mkdirSync(home, { recursive: true })
  let written = 0
  for (const { name, bytes } of files) {
    const target = join(home, name)
    if (bytesOf(target)?.equals(bytes) === true) continue
    const tmp = join(home, `.${name}.${process.pid}`)
    try {
      writeFileSync(tmp, bytes)
      chmodSync(tmp, 0o755)
      renameSync(tmp, target)
      written += 1
    } catch (error) {
      try {
        unlinkSync(tmp)
      } catch {
        // Not written, or renamed already.
      }
      throw error
    }
  }
  return written
}

/** Where refreshBridge() reads the status line and finds the two copies of the bridge. */
export interface RefreshBridgeOptions {
  platform: NodeJS.Platform
  /** Claude Code's settings.json. */
  settingsFile: string
  /** The bridge in the Harness home (bridgeFile()); null in a development build. */
  bridge: string | null
  /** The app's Resources, the copy of this build; null in a development build. */
  source: string | null
}

/**
 * Brings the copy of the bridge in the Harness home up to this build's (worfy-harness-standalone ticket
 * 04, review round 1): an Update of the app ships a new bridge in its Resources, and the copy the status
 * line runs would otherwise stay the old one for good. Only a copy the user's `statusLine` runs, and
 * that is there, is replaced, and only when its bytes differ (placeBridge); a `statusLine` of the user's
 * own or one that runs another bridge is never followed, and no copy is created. True when a file was
 * written; false otherwise, also when anything failed: the status line keeps the copy it had.
 */
export function refreshBridge({ platform, settingsFile, bridge, source }: RefreshBridgeOptions): boolean {
  if (bridge === null || source === null) return false
  try {
    const found = bridgeOf(statusLineCommandOf(readFileSync(settingsFile, 'utf8')) ?? '')
    if (found === null || !samePath(platform, found.bridge, bridge) || bytesOf(bridge) === null) return false
    return placeBridge(source, (platform === 'win32' ? win32 : posix).dirname(bridge)) > 0
  } catch {
    return false
  }
}

/** The text up to the first space, as written, and the text after it. */
function firstRun(text: string): { head: string; rest: string } {
  const head = /^\S*/.exec(text)?.[0] ?? ''
  return { head, rest: text.slice(head.length) }
}

/**
 * The first word of a command as a POSIX shell reads it, and the text after it as written. A word
 * joins its parts: '…' as it is, "…" where `\` escapes only $, `, ", \ and a newline, and plain
 * text where `\` escapes a space, a quote, `\`, $ or a backtick — so shellWord's `'…'\''…'` reads
 * back as one word, and a Windows path written without quotes (C:\Users\you\x.sh) as written. A
 * quote left open: the text up to the first space, as written.
 */
export function splitCommand(command: string): { head: string; rest: string } {
  const text = command.trimStart()
  let head = ''
  let at = 0
  while (at < text.length && !/\s/.test(text.charAt(at))) {
    const char = text.charAt(at)
    const next = text.charAt(at + 1)
    if (char === "'") {
      const end = text.indexOf("'", at + 1)
      if (end < 0) return firstRun(text)
      head += text.slice(at + 1, end)
      at = end + 1
    } else if (char === '"') {
      let end = at + 1
      while (end < text.length && text.charAt(end) !== '"') {
        const escaped = text.charAt(end + 1)
        if (text.charAt(end) === '\\' && escaped !== '' && '$`"\\\n'.includes(escaped)) {
          head += escaped
          end += 2
        } else {
          head += text.charAt(end)
          end += 1
        }
      }
      if (end >= text.length) return firstRun(text)
      at = end + 1
    } else if (char === '\\' && next !== '' && /[\s'"\\$`]/.test(next)) {
      head += next
      at += 2
    } else {
      head += char
      at += 1
    }
  }
  return { head, rest: text.slice(at) }
}

/** The last part of a path with either separator. */
const fileName = (path: string): string => path.split(/[\\/]/).at(-1) ?? ''

/**
 * The bridge a status line command runs, and the text after it (its argument, as written); null
 * when it runs no worfy bridge. Both forms count on every system: `<…>/statusline-bridge.sh …` and
 * `node '<…>/statusline-bridge.mjs' …` (the path in double quotes too, as earlier builds wrote it).
 */
export function bridgeOf(command: string): { bridge: string; rest: string } | null {
  const first = splitCommand(command)
  if (fileName(first.head) === BRIDGE_ENTRY) return { bridge: first.head, rest: first.rest }
  if (/^node(?:\.exe)?$/i.test(fileName(first.head))) {
    const second = splitCommand(first.rest)
    if (fileName(second.head) === BRIDGE_SCRIPT) return { bridge: second.head, rest: second.rest }
  }
  return null
}

/** `text` as one POSIX shell word: as it is when it needs no quotes, else in single quotes. */
export function shellWord(text: string): string {
  return /^[\w./+@-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`
}

/**
 * The `statusLine.command` that runs `bridge` followed by `rest` — the text after the bridge, with
 * its leading space, such as ` 'bash ~/.claude/statusline.sh'`, or '' for none. On Windows
 * `node <bridge>` with forward slashes; elsewhere the entry. The path is a shell word (shellWord):
 * in single quotes when it needs quotes.
 */
export function bridgeCommand(platform: NodeJS.Platform, bridge: string, rest: string): string {
  if (platform === 'win32') return `node ${shellWord(bridge.replace(/\\/g, '/'))}${rest}`
  return `${shellWord(bridge)}${rest}`
}

/**
 * The command that puts `bridge` in front of `current`: a bridge of another build is replaced and
 * its argument kept; any other command becomes the bridge's argument; no command — the bridge
 * alone (it then only copies the Limits and prints nothing).
 */
export function withBridge(platform: NodeJS.Platform, bridge: string, current: string | null, account: string | null = null): string {
  // The folder of a Vendor account other than the first names its account (worfy-accounts ticket 07), so the bridge
  // writes the Limits to that account's file; the first account's folder names none.
  const named = account === null ? '' : ` ${ACCOUNT_FLAG} ${shellWord(account)}`
  if (current === null || current.trim() === '') return bridgeCommand(platform, bridge, named)
  const other = bridgeOf(current)
  return bridgeCommand(platform, bridge, named + (other === null ? ` ${shellWord(current)}` : accountOfRest(other.rest).rest))
}

/** The argument of the bridge that names the Vendor account of the status line (ACCOUNT_FLAG of scripts/statusline-bridge.mjs). */
export const ACCOUNT_FLAG = '--worfy-account'

/**
 * The account the text after a bridge names (`--worfy-account <id> …`), and the text after it, with its leading space;
 * null and the text as it is when it names none.
 */
export function accountOfRest(rest: string): { account: string | null; rest: string } {
  const first = splitCommand(rest)
  if (first.head !== ACCOUNT_FLAG) return { account: null, rest }
  const second = splitCommand(first.rest)
  return { account: second.head, rest: second.rest }
}

/** Whether two paths name one file: on Windows `\` and `/` are one separator and case does not matter. */
export function samePath(platform: NodeJS.Platform, a: string, b: string): boolean {
  if (platform !== 'win32') return posix.normalize(a) === posix.normalize(b)
  return win32.normalize(a).toLowerCase() === win32.normalize(b).toLowerCase()
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** settings.json with its statusLine command set to `command`; the other keys of statusLine stay. */
export function withStatusLineCommand(settings: Json, command: string): Json {
  return { ...settings, statusLine: isObject(settings.statusLine) ? { ...settings.statusLine, command } : { type: 'command', command } }
}

/** What the "Limits from terminal" row finds in settings.json. */
export type LimitsBridgeState =
  | { kind: 'bridged'; command: string }
  | { kind: 'unavailable'; detail: string; reason: string; current: string | null }
  | { kind: 'offer'; detail: string; current: string | null; command: string }

export interface LimitsBridgeOptions {
  platform: NodeJS.Platform
  /** Claude Code's settings.json. */
  settingsFile: string
  /** The bridge `statusLine` should run: bridgeFile() of the Harness home; null in a development build. */
  bridge: string | null
  /**
   * The folder placeBridge() copies `bridge` from: the app's Resources. Unset or null: nothing is
   * copied, and `bridge` has to be in place already.
   */
  source?: string | null
  /** Whether a file is there; tests and the check pass existsSync. */
  exists: (path: string) => boolean
  /**
   * The Vendor account whose folder `settingsFile` is in, other than the first (worfy-accounts ticket 07): the command
   * names it, and a bridge that names another account, or none, is offered anew. Null or unset: the first account's
   * folder, whose command names none.
   */
  account?: string | null
}

/** The statusLine command of a settings.json text; null when there is none. Throws on JSON that is no object. */
export function statusLineCommandOf(text: string): string | null {
  const parsed = parseJsonText(text)
  if (!isObject(parsed)) throw new Error('settings.json holds no JSON object')
  const statusLine = parsed.statusLine
  return isObject(statusLine) && typeof statusLine.command === 'string' ? statusLine.command : null
}

/**
 * Whether `statusLine` of settings.json runs the bridge in the Harness home, with its file there, and
 * the command that would make it do so. The command is offered when the bridge is in place or can be
 * copied from `source`. Reads only.
 */
export function limitsBridgeState({ platform, settingsFile, bridge, source = null, exists, account = null }: LimitsBridgeOptions): LimitsBridgeState {
  let current: string | null = null
  if (exists(settingsFile)) {
    try {
      current = statusLineCommandOf(readFileSync(settingsFile, 'utf8'))
    } catch (error) {
      return { kind: 'unavailable', detail: 'settings.json is not readable', reason: `worfy writes only valid JSON: fix ${settingsFile} first (${error instanceof Error ? error.message : String(error)})`, current: null }
    }
  }
  const found = current === null ? null : bridgeOf(current)
  const ours = bridge !== null && found !== null && samePath(platform, found.bridge, bridge)
  const placed = bridge !== null && exists(bridge)
  if (ours && placed && accountOfRest(found.rest).account === account) return { kind: 'bridged', command: current ?? '' }
  const detail =
    current === null
      ? 'no statusLine in settings.json'
      : found === null
        ? 'statusLine does not run the worfy bridge'
        : ours && placed
          ? 'statusLine names another Vendor account than the one of this folder'
          : ours
            ? `statusLine runs ${bridge}, which is missing`
            : 'statusLine runs a bridge other than the one in the Harness home'
  if (bridge === null) return { kind: 'unavailable', detail, reason: 'A development build has no bridge of its own: the installed worfy offers it', current }
  if (!placed) {
    const from = source === null ? null : bridgeFile(platform, source)
    if (from === null || !exists(from)) return { kind: 'unavailable', detail, reason: `This build has no ${from ?? bridge}`, current }
  }
  return { kind: 'offer', detail, current, command: withBridge(platform, bridge, current, account) }
}
