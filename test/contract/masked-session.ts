// The Masking of one Session (src/main/agent/session/masking.ts, worfy-prompt-privacy ticket 03) for tests whose
// Sessions are stand-ins: a real SessionMasker with Masking on at level `secrets` and the own word list `ownWords`,
// its table in memory. `masked` gives a text as Session.send would give it to the agent; `keepUnmasked` is the
// Session's own. The Session's folder `cwd` is kept, as a Session keeps it.
import { SessionMasker } from '../../src/main/agent/session/masking'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'

export function maskedSession(cwd: string, ownWords: readonly string[]): { keepUnmasked(names: readonly string[]): void; masked(text: string): string } {
  const table = new PlaceholderTable()
  const masker = new SessionMasker(
    { settings: () => ({ level: 'secrets', ownWords: [...ownWords] }), store: { table: () => table, saveTable: () => undefined }, copiesDir: cwd },
    'claude',
    cwd,
    undefined,
  )
  return {
    keepUnmasked: (names) => masker.keepUnmasked(names),
    // The Vendor's id is not needed: the table stays in memory either way.
    masked: (text) => masker.message(text, [], null).text,
  }
}
