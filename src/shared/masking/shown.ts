// The real values the chat shows in place of the placeholders of Masking (worfy-prompt-privacy ticket 08), as pure text: the
// chat puts them in, and find in a transcript counts in the text with them (worfy-polish ticket 524). Nothing here is logged.
import { PLACEHOLDER } from './placeholders'

/** The real value behind each placeholder of a Session's table. */
export type MaskedValues = ReadonlyMap<string, string>

/** Whether `text` may hold a placeholder of `values`: cheap, for the many texts that hold none. */
export const mayHoldMasked = (text: string, values: MaskedValues | undefined): values is MaskedValues => values !== undefined && values.size > 0 && text.includes('‹')

/** `text` with the real value in place of each placeholder `values` knows: what Copy takes. */
export function unmask(text: string, values: MaskedValues | undefined): string {
  return mayHoldMasked(text, values) ? text.replace(PLACEHOLDER, (placeholder) => values.get(placeholder) ?? placeholder) : text
}

/** `text` with each known value beside its placeholder: every letter the chat may show of it, in order (mayShow). */
export function withBoth(text: string, values: MaskedValues | undefined): string {
  return mayHoldMasked(text, values) ? text.replace(PLACEHOLDER, (placeholder) => `${values.get(placeholder) ?? ''}${placeholder}`) : text
}
