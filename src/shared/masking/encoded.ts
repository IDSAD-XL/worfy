// A text with its characters written as `%40` (a URL) or `\u041a` (JSON) read as they are, for the values Masking looks for as
// they are written: an own word, and a value of the Session's table (worfy-polish ticket 571). No DOM, no Node API, no import.

/** A run of `%XX`, or one UTF-16 unit of JSON, its backslashes doubled in a string of other JSON: all of them, so each is read once. */
const ENCODED = /(?:%[0-9a-f]{2})+|(?<!\\)\\+u[0-9a-f]{4}/gi

/** How many bytes of UTF-8 the character that starts with `byte` has; 1 for a byte that starts none. */
const bytesOf = (byte: number): number => (byte < 0xc2 ? 1 : byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : byte < 0xf5 ? 4 : 1)

/** What follows the first byte of a character of UTF-8. */
const REST_OF_CHARACTER = /^(?:%[89ab][0-9a-f])+$/i

/** The one character of UTF-8 that `written`, `%XX` for each of its bytes, stands for; null when it is none. */
function characterOf(written: string): string | null {
  if (written.length === 3) {
    const byte = Number.parseInt(written.slice(1), 16)
    return byte < 0x80 ? String.fromCharCode(byte) : null
  }
  if (!REST_OF_CHARACTER.test(written.slice(3))) return null
  try {
    return decodeURIComponent(written)
  } catch {
    return null
  }
}

/** The characters of `run`, a run of `%XX`, each with the length it takes there; a byte that is no UTF-8 stays as it is. */
function charactersOf(run: string): { text: string; length: number }[] {
  const characters: { text: string; length: number }[] = []
  for (let at = 0; at < run.length; ) {
    const written = run.slice(at, at + 3 * bytesOf(Number.parseInt(run.slice(at + 1, at + 3), 16)))
    const text = characterOf(written)
    characters.push(text === null ? { text: written.slice(0, 3), length: 3 } : { text, length: written.length })
    at += text === null ? 3 : written.length
  }
  return characters
}

export interface Decoded {
  text: string
  /** Where the character at `index` of `text` stands in the text as it was written; at its length, the end of that. */
  at(index: number): number
}

/** `text` with its encoded characters read; null when it has none. The time grows with the length of the text. */
export function decoded(text: string): Decoded | null {
  /** The ends of the encoded characters, in the text read and in the one written. */
  const ends: { read: number; written: number }[] = []
  let read = ''
  let from = 0
  for (const { 0: run, index } of text.matchAll(ENCODED)) {
    read += text.slice(from, index)
    from = index
    for (const character of run.startsWith('%') ? charactersOf(run) : [{ text: String.fromCharCode(Number.parseInt(run.slice(-4), 16)), length: run.length }]) {
      read += character.text
      from += character.length
      ends.push({ read: read.length, written: from })
    }
  }
  if (ends.length === 0) return null
  return {
    text: read + text.slice(from),
    at(index) {
      // The last encoded character that ends at `index` or before it: from there on the two texts are the same up to the next one.
      let [low, high] = [0, ends.length]
      while (low < high) {
        const middle = (low + high) >> 1
        if (ends[middle]!.read <= index) low = middle + 1
        else high = middle
      }
      const last = ends[low - 1]
      return last === undefined ? index : last.written + index - last.read
    },
  }
}
