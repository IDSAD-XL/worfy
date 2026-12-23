// The name of an Integration's server (worfy-polish ticket 329; spec of worfy-integrations, the server name in a Session).
// A name is what a conversation and «Always allow» know an account by (`mcp__<server>__<tool>`), so one name leads to one
// account for good: the Machine's store (store.ts) gives each Integration its name once and keeps it, and a name an
// Integration had — before a Rename, or before it was removed — is given to no other. The name is the slug of the label
// while it is free; otherwise the slug with the first characters of the Integration's id, never a number, which would
// depend on what else is there.
import { randomBytes } from 'node:crypto'

/** The longest server name: `mcp__<server>__<tool>` then leaves a tool 97 characters (the spike of ticket 01, 3.5). */
export const SERVER_NAME_MAX = 24
/** The prefix of worfy's own servers (worfy-canvas, worfy-browser, worfy-mind-map): no Integration takes a name under it. */
export const WORFY_PREFIX = 'worfy-'
/** The slug of a label with no Latin letter or digit in it. */
const FALLBACK_SLUG = 'integration'
/** How many characters of the id a name gets at first; more while that name is taken too. */
const ID_PART = 6
/** At most this many, so some of the slug stays within SERVER_NAME_MAX. */
const ID_PART_MAX = 16

/** `slug` cut to `max` characters, without a `-` at its end. */
const cut = (slug: string, max: number): string => slug.slice(0, max).replace(/-+$/u, '')

/**
 * The slug of a label: Latin letters (accents dropped) and digits in lowercase, one `-` for each run of anything else,
 * at most SERVER_NAME_MAX characters; `integration` when nothing is left.
 */
export function serverNameSlug(label: string): string {
  const slug = label
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  const short = cut(slug, SERVER_NAME_MAX)
  return short === '' ? FALLBACK_SLUG : short
}

/** `slug` with the first characters of `id`, as many as make a name outside `taken`. */
export function nameWithId(slug: string, id: string, taken: ReadonlySet<string>): string {
  const characters = id.replaceAll('-', '').slice(0, ID_PART_MAX)
  for (let length = Math.min(ID_PART, characters.length); length <= characters.length; length++) {
    const name = `${cut(slug, SERVER_NAME_MAX - length - 1)}-${characters.slice(0, length)}`
    if (!taken.has(name)) return name
  }
  // Every part of the id is taken: an Integration renamed to and fro many times.
  return nameWithId(slug, randomBytes(ID_PART_MAX / 2).toString('hex'), taken)
}

/** A name for the label `label` of Integration `id`: its slug, or, when that is in `taken` or worfy's own, the slug with a part of the id. */
export function freeServerName(label: string, id: string, taken: ReadonlySet<string>): string {
  const slug = serverNameSlug(label)
  return slug.startsWith(WORFY_PREFIX) || taken.has(slug) ? nameWithId(slug, id, taken) : slug
}

/**
 * `integrations` with a name each: the one it has, and for one without — a list from before names were kept — a free one,
 * given in the list's order. `retired` — names given before that go to nobody. Of two that say one name, which only a
 * file changed by hand has, the second gets another.
 */
export function withServerNames<T extends { id: string; label: string; serverName?: string | undefined }>(integrations: readonly T[], retired: readonly string[] = []): (T & { serverName: string })[] {
  const taken = new Set(retired)
  for (const { serverName } of integrations) if (serverName !== undefined) taken.add(serverName)
  const given = new Set<string>()
  return integrations.map((integration) => {
    const own = integration.serverName
    const serverName = own !== undefined && !given.has(own) ? own : freeServerName(integration.label, integration.id, taken)
    given.add(serverName)
    taken.add(serverName)
    return { ...integration, serverName }
  })
}
