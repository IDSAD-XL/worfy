// What of an Integration's address or command may be a key (worfy-polish ticket 523). Many services give an address with
// the key in it — `https://mcp.example.com/mcp?apiKey=…`, `https://mcp.example.com/s/<key>/mcp` — and a stdio server often
// takes it as an argument. The record keeps them as the person typed them, not in the secret store, so:
// - a Linked machine never gets them (integrationForLinked): it reads the host and the command alone;
// - an error's text hides them as it hides the kept secrets (keysOf goes to scrubServiceText): a service quotes the path it
//   was asked for, and the text goes to the statuses, the Health check rows, the agent and a Linked machine.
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

/** A name — of an option, a variable, a part of a query — whose value is a key. */
const KEY_NAME = /key|token|secret|passw|pwd|auth|credential/iu
/** The fewest characters a value under such a name has to be hidden: a shorter one is a word the text has anyway. */
const NAMED_MIN = 4
/** A value with no such name is taken for a key by its look: as long as this, of letters and digits together. */
const LOOKS_MIN = 12

const looksLikeKey = (value: string): boolean => value.length >= LOOKS_MIN && /^[\w.~+=-]+$/u.test(value) && /\d/u.test(value) && /[A-Za-z]/u.test(value)

/** `value` as it stands and percent-decoded: a service may quote either. */
function forms(value: string): string[] {
  try {
    return [value, decodeURIComponent(value)]
  } catch {
    return [value]
  }
}

/** The keys in `value`, which stands under `name`; an address and `name=value` are looked into. */
function keysIn(value: string, name: string): string[] {
  const bare = value.replace(/^["']|["']$/gu, '')
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(bare) && URL.canParse(bare)) return keysOfAddress(new URL(bare))
  const pair = /^([^=]+)=(.+)$/u.exec(bare)
  if (pair !== null && /^-{0,2}[A-Za-z_][\w.-]*$/u.test(pair[1]!)) return keysIn(pair[2]!, pair[1]!)
  return (KEY_NAME.test(name) && bare.length >= NAMED_MIN) || looksLikeKey(bare) ? [bare] : []
}

function keysOfAddress(url: URL): string[] {
  const query = [...url.search.slice(1).split('&'), ...url.hash.slice(1).split('&')].flatMap((part) => {
    const at = part.indexOf('=')
    // `?<key>` with no name: the whole part.
    return at === -1 ? (part.length >= LOOKS_MIN ? forms(part) : []) : forms(part.slice(at + 1)).flatMap((value) => keysIn(value, part.slice(0, at)))
  })
  // `https://<key>@host` has no password: the name is the key then.
  const user = url.password === '' ? url.username : looksLikeKey(url.username) ? url.username : ''
  const signIn = [url.password, user].filter((part) => part.length >= NAMED_MIN).flatMap(forms)
  return [...signIn, ...query, ...url.pathname.split('/').flatMap(forms).filter(looksLikeKey)]
}

/**
 * The parts of `transport` that are, or look like, a key: what no text may carry, the longest first, so one that holds
 * another goes whole.
 *
 * shortcut: a key that is an argument alone — no option before it that says so — is known by its look, so one of letters
 * only is not; hide every argument when a service is met that quotes such a one.
 */
export function keysOf(transport: IntegrationTransport): string[] {
  const keys =
    transport.kind === 'http'
      ? keysOfAddress(new URL(transport.url))
      : [
          // `--token <value>`: the option before names the argument.
          ...transport.args.flatMap((arg, at) => keysIn(arg, !arg.startsWith('-') && transport.args[at - 1]?.startsWith('-') === true ? transport.args[at - 1]! : '')),
          ...Object.entries(transport.env).flatMap(([name, value]) => keysIn(value, name)),
        ]
  return [...new Set(keys)].sort((a, b) => b.length - a.length)
}
