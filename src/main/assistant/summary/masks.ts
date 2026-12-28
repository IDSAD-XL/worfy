// The Masking of the digest a text of Summary is written from (worfy-polish ticket 370): each text is masked as a message of
// its Session is, by the table of that Session and the detectors of its Project (maskerOf, src/main/agent/client-events.ts),
// and in Mask even when the Project only detects. A text of no Project goes by DEFAULT_MASKING.
//
// Two Sessions number their values apart, so `‹EMAIL_1›` of one is not `‹EMAIL_1›` of the other. The digest has one
// table of its own: each value gets one name in it, whichever Session it came from. The table lives as long as the
// request, in memory only: the file keeps the text with the names, never the values, and no Session's table is written.
//
// A Project whose Masking settings cannot be read is withheld whole: its own words are known from there only, so nothing
// says what may go.
import { maskText } from '../../../shared/masking/engine'
import { VALUE_TYPES } from '../../../shared/masking/categories'
import { parsePlaceholder, PLACEHOLDER, PlaceholderTable } from '../../../shared/masking/placeholders'
import { DEFAULT_MASKING } from '../../../shared/projects/action-templates'
import { maskerOf, masks, type MaskedSessions, type TextOwner } from '../../agent/client-events'
import type { EntryOwner } from './digest'

/** What stands where a value cannot be named: its table is gone, or it is a secret no screen should show anew. */
export const HIDDEN_VALUE = '[hidden]'

/** `text` with no placeholder left in it: one of a table that is gone. */
export const withoutPlaceholders = (text: string): string => text.replace(PLACEHOLDER, HIDDEN_VALUE)

/** Whether the texts of a Project may go: its Masking settings can be read. */
export function projectReadable(sessions: MaskedSessions, path: string): boolean {
  if (!masks(sessions)) return true
  try {
    maskerOf(sessions, { id: null, cwd: path })
    return true
  } catch {
    return false
  }
}

export class DigestMasks {
  private readonly table = new PlaceholderTable()
  private readonly made = new Map<string, ((text: string) => string) | null>()

  constructor(
    private readonly sessions: MaskedSessions,
    /** The folder of a Project; undefined for one not in the list. */
    private readonly pathOf: (projectId: string) => string | undefined,
  ) {}

  /** What masks a text of `owner`; null when it may not go: worfy cannot tell what to hide in it. */
  of(owner: EntryOwner): ((text: string) => string) | null {
    const key = owner.kind === 'session' ? `session:${owner.id}` : owner.kind === 'project' ? `project:${owner.projectId}` : 'machine'
    let mask = this.made.get(key)
    if (mask === undefined) {
      const once = this.make(owner)
      // Kept, for the digest is put together again as the texts of its Tickets come (install.ts).
      const known = new Map<string, string>()
      mask = once && ((text) => {
        let masked = known.get(text)
        if (masked === undefined) known.set(text, (masked = once(text)))
        return masked
      })
      this.made.set(key, mask)
    }
    return mask
  }

  /** The model's text for the person's own screen: each name of the table as its value, but for a secret. */
  open(text: string): string {
    return text.replace(PLACEHOLDER, (placeholder) => {
      const type = parsePlaceholder(placeholder)?.type
      return type === undefined || VALUE_TYPES[type] === 'secrets' ? HIDDEN_VALUE : (this.table.valueOf(placeholder) ?? HIDDEN_VALUE)
    })
  }

  private make(owner: EntryOwner): ((text: string) => string) | null {
    if (owner.kind === 'machine') return (text) => maskText(withoutPlaceholders(text), DEFAULT_MASKING, this.table).text
    const { sessions } = this
    if (!masks(sessions)) return withoutPlaceholders
    const path = this.pathOf(owner.projectId)
    if (path === undefined) return null
    const whose: TextOwner = owner.kind === 'session' ? { id: owner.id, cwd: owner.cwd ?? path } : { id: null, cwd: path }
    try {
      const masker = maskerOf(sessions, whose)
      return (text) =>
        masker.text(text).replace(PLACEHOLDER, (placeholder) => {
          const type = parsePlaceholder(placeholder)?.type
          const value = masker.valueOf(placeholder)
          return type === undefined || value === undefined ? HIDDEN_VALUE : this.table.placeholderFor(type, value)
        })
    } catch {
      return null
    }
  }
}
