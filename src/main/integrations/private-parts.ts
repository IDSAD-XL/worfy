// What of an Integration's address or command may be a key (worfy-polish ticket 523). Many services give an address with
// the key in it — `https://mcp.example.com/mcp?apiKey=…`, `https://mcp.example.com/s/<key>/mcp` — and a stdio server often
// takes it as an argument. The record keeps them as the person typed them, not in the secret store, so:
// - a Linked machine never gets them (integrationForLinked): it reads the host and the command alone;
// - an error's text hides them as it hides the kept secrets (keysOf goes to scrubServiceText): a service quotes the path it
//   was asked for, and the text goes to the statuses, the Health check rows, the agent and a Linked machine.
import { commandWords } from '../../shared/integrations/command-line'
import type { Integration, IntegrationTransport } from '../../shared/integrations/types'

/** What a Linked machine reads in place of a stdio server's arguments and of each variable's value. */
export const HIDDEN = '‹hidden›'

/**
 * `integration` as a Linked machine reads it. The address is its scheme, host and port: the screen shows the host alone,
 * and any other part may be the key. Every field stays, with a value of its kind, so a build from before reads it too.
 */
export function integrationForLinked(integration: Integration): Integration {
  const { transport } = integration
  if (transport.kind === 'http') return { ...integration, transport: { ...transport, url: new URL(transport.url).origin } }
  return {
    ...integration,
    transport: {
      ...transport,
      args: transport.args.length === 0 ? [] : [HIDDEN],
      env: Object.fromEntries(Object.keys(transport.env).map((name) => [name, HIDDEN])),
    },
  }
}

/** A name — of an option, a variable, a part of a query — whose value is a key; not `keyspace` or `author`. */
const KEY_NAME = /key(?!space|board|word|cloak)|token|secret|passw|pwd|auth(?!or(?!iz))|credential/iu
/** The fewest characters a value under such a name has to be hidden: a shorter one is a word the text has anyway. */
const NAMED_MIN = 4
/** What such a name has beside a key: a short word (`true`, `none`, `main`) or one of these. */
const ORDINARY = /^(?:[A-Za-z]{1,5}|bearer|digest|default|disabled|enabled|optional|required|undefined)$/iu
/** A value with no such name is taken for a key by its look: as long as this, of letters and digits together. */
const LOOKS_MIN = 12
/** What a key by its look is made of; base64 has a `/` too, and a path is told from it by the `=` at its end. */
const KEY_LETTERS = /^(?:[\w.~+=-]+|[A-Za-z\d+/]+={1,2})$/u

const namedKey = (value: string): boolean => value.length >= NAMED_MIN && !ORDINARY.test(value)
const looksLikeKey = (value: string): boolean => value.length >= LOOKS_MIN && KEY_LETTERS.test(value) && /\d/u.test(value) && /[A-Za-z]/u.test(value)

/** How deep a value is looked into: `--header=X-Key: …` is two pairs, an address in the query of an address one more. */
const DEPTH = 3
/** What may be a name before `=` or `:`. */
const NAME = /^-{0,2}[A-Za-z_][\w.-]*$/u
/** The `=` a key of base64 ends with. */
const PADDING = /^=*$/u

/** `value` as it stands and percent-decoded, when that is another text: a service may quote either. */
function forms(value: string): string[] {
  try {
    return [...new Set([value, decodeURIComponent(value)])]
  } catch {
    return [value]
  }
}

/**
 * The keys `find` sees in `written`, a part of an address, as it stands and decoded. An encoded part that is a key once
 * decoded goes as it stands too: a service quotes the address as it got it.
 */
function inForms(written: string, find: (value: string) => string[]): string[] {
  const found = forms(written).flatMap(find)
  return found.length > 0 && written.includes('%') ? [written, ...found] : found
}

/** The texts and numbers in a value of JSON, each with the name it stands under (`name` in a list of its own); null — not one. */
function leavesOf(value: string, name: string): [name: string, value: string][] | null {
  if (!/^[[{]/u.test(value)) return null
  const leaves: [string, string][] = []
  try {
    const left: [string, unknown][] = [[name, JSON.parse(value)]]
    for (let next = left.pop(); next !== undefined; next = left.pop()) {
      const [under, item] = next
      if (Array.isArray(item)) for (const each of item) left.push([under, each])
      else if (typeof item === 'object' && item !== null) left.push(...Object.entries(item))
      else if (typeof item === 'string' || typeof item === 'number') leaves.push([under, String(item)])
    }
  } catch {
    return null
  }
  return leaves
}

/** The keys in `value`, which stands under `name`; an address, JSON, `name=value` and `name: value` are looked into. */
function keysIn(value: string, name: string, depth = 0): string[] {
  const bare = value.trim().replace(/^["']|["']$/gu, '')
  if (depth < DEPTH && /^[a-z][a-z0-9+.-]*:\/\//iu.test(bare) && URL.canParse(bare)) return keysOfAddress(new URL(bare), depth + 1)
  // The value of a name that says so, and under any name what stands after `Bearer`.
  const signIn = /^(?:bearer|basic|token|apikey)\s+(\S+)$/iu.exec(bare)
  const named = [...(KEY_NAME.test(name) ? [bare] : []), ...(signIn === null ? [] : [signIn[1]!])].filter(namedKey)
  const leaves = depth < DEPTH ? leavesOf(bare, name) : null
  if (leaves !== null) return [...named, ...leaves.flatMap(([under, each]) => keysIn(each, under, depth + 1))]
  const at = bare.search(/[=:]/u)
  const pair = depth < DEPTH && at > 0 && NAME.test(bare.slice(0, at))
  const found = [...named, ...(pair ? keysIn(bare.slice(at + 1), bare.slice(0, at), depth + 1) : [])]
  if (found.length > 0) return found
  // `<key>==` reads as a pair too. A pair of anything else is an ordinary option: `--transport=http2`.
  return !pair || (bare[at] === '=' && PADDING.test(bare.slice(at))) ? bare.split(':').filter(looksLikeKey) : []
}

function keysOfAddress(url: URL, depth = 0): string[] {
  const byLook = (written: string): string[] => inForms(written, (value) => value.split(':').filter(looksLikeKey))
  const query = [...url.search.slice(1).split('&'), ...url.hash.slice(1).split('&')].flatMap((part) => {
    const at = part.indexOf('=')
    // `?<key>` with no name, and `?<key>==`: the whole part.
    if (at === -1) return part.length >= LOOKS_MIN ? forms(part) : []
    if (PADDING.test(part.slice(at))) return byLook(part)
    return inForms(part.slice(at + 1), (value) => keysIn(value, part.slice(0, at), depth))
  })
  // `https://<key>@host` has no password: the name is the key then.
  const user = url.password === '' ? (url.username.length >= NAMED_MIN ? forms(url.username) : []) : byLook(url.username)
  const password = url.password.length >= NAMED_MIN ? forms(url.password) : []
  // A part of the path with a colon, `bot<number>:<key>`: each side of it.
  return [...password, ...user, ...query, ...url.pathname.split(/[/:]/u).flatMap(byLook)]
}

/**
 * The keys among `args`, the first of which stands after `before`. An argument with spaces — a command for a shell, a
 * connection string — is looked into as a whole and by its words, those the field Arguments would read and those between
 * the spaces (worfy-polish ticket 612).
 */
function keysOfArguments(args: readonly string[], before = '', depth = 0): string[] {
  return args.flatMap((arg, at) => {
    const previous = args[at - 1] ?? before
    const inside = depth < DEPTH && /\s/u.test(arg) ? [commandWords(arg), arg.trim().split(/\s+/u)] : []
    // `--token <value>`: the option before names the argument, unless it has its value: `--token=<value>`.
    const name = !arg.startsWith('-') && /^-[^=]*$/u.test(previous) ? previous : ''
    return [...keysIn(arg, name), ...inside.flatMap((words) => keysOfArguments(words, previous, depth + 1))]
  })
}

/**
 * The parts of `transport` that are, or look like, a key: what no text may carry, the longest first, so one that holds
 * another goes whole.
 *
 * shortcut: a key that is an argument alone — no option before it that says so — is known by its look, so one of letters
 * only is not, nor is one of base64 with a `/` and no `=` at its end; hide every argument when a service is met that
 * quotes such a one.
 */
export function keysOf(transport: IntegrationTransport): string[] {
  const keys =
    transport.kind === 'http'
      ? keysOfAddress(new URL(transport.url))
      : [
          ...keysOfArguments(transport.args),
          ...Object.entries(transport.env).flatMap(([name, value]) => keysIn(value, name)),
        ]
  return [...new Set(keys)].sort((a, b) => b.length - a.length)
}
