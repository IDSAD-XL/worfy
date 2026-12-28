// An issue that goes to another project of Jira has another key, and the id of before (worfy-jira ticket 20). What Research
// found and what the person decided name the stories by their keys, so these follow, before the epic is kept as it is now
// (JiraStore.save).
import type { JiraSnapshot } from './snapshot'

type Issues = Pick<JiraSnapshot, 'epic' | 'stories'>

/** The key each issue has now, by its id. */
export const keysOf = ({ epic, stories }: Issues): Map<string, string> => new Map([epic, ...stories].map(({ id, key }) => [id, key]))

/**
 * The keys of before that are others `now`, each with the one of now. `kept`: what was read before, the oldest first. When a
 * key is of one issue there and of another one later, the later one is meant.
 */
export function movedKeys(kept: readonly (Issues | undefined)[], now: Issues): Map<string, string> {
  const current = keysOf(now)
  const moved = new Map<string, string>()
  for (const issues of kept) {
    if (issues !== undefined) for (const [id, key] of keysOf(issues)) moved.set(key, current.get(id) ?? key)
  }
  return new Map([...moved].filter(([before, after]) => before !== after))
}

/** The fields that hold a key, or a list of them. Every other text is a model's or the person's, and stays as it was written. */
const KEY_FIELDS: ReadonlySet<string> = new Set(['key', 'story', 'on', 'about', 'after', 'out'])

/** `value` with the keys of `moved` in place of those of before. */
export function withKeys<T>(value: T, moved: ReadonlyMap<string, string>): T {
  const walk = (each: unknown, isKey: boolean): unknown => {
    if (typeof each === 'string') return isKey ? (moved.get(each) ?? each) : each
    if (Array.isArray(each)) return each.map((item) => walk(item, isKey))
    if (typeof each !== 'object' || each === null) return each
    return Object.fromEntries(Object.entries(each).map(([name, inner]) => [name, walk(inner, KEY_FIELDS.has(name))]))
  }
  return walk(value, false) as T
}
