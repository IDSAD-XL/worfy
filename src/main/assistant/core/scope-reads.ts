// Reads the items of the attention core scope by scope for who wants those of every Project at once (worfy-polish 519): the
// file of one Project that cannot be read (no permission, held by another program) costs only its own items. The core
// throws for such a scope at each read until it can read the file; here it is left out, with one line in the log.
import type { AttentionItem } from '../../../shared/assistant/attention'
import { scopeName } from './attention-core'

type Scope = string | null

export class ScopeReads {
  /** The scopes that could not be read the last time. */
  private readonly unreadable = new Set<Scope>()

  constructor(private readonly log: (message: string, error: unknown) => void = (message, error) => console.warn(message, error)) {}

  /** The items of `scope`; null when they cannot be read now. */
  items(core: { items(scope: Scope): readonly AttentionItem[] }, scope: Scope): readonly AttentionItem[] | null {
    try {
      const items = core.items(scope)
      this.unreadable.delete(scope)
      return items
    } catch (error) {
      if (!this.unreadable.has(scope)) this.log(`[assistant] the items of ${scope ?? 'the Machine'} could not be read: they are left out until they can be, and what is kept of them stays`, error)
      this.unreadable.add(scope)
      return null
    }
  }

  /** The items of all `scopes` that can be read; a scope that is no longer among `known` is forgotten. */
  all(core: { items(scope: Scope): readonly AttentionItem[] }, scopes: readonly Scope[], known: readonly Scope[] = scopes): AttentionItem[] {
    for (const scope of this.unreadable) if (!known.includes(scope)) this.unreadable.delete(scope)
    return scopes.flatMap((scope) => this.items(core, scope) ?? [])
  }

  /** The scopes the last read left out. */
  leftOut(): Scope[] {
    return [...this.unreadable]
  }

  /** Whether item `id` may be missing from the last read though it is there: its scope could not be read. */
  missed(id: string): boolean {
    return [...this.unreadable].some((scope) => id.startsWith(`${scopeName(scope)}|`))
  }
}
