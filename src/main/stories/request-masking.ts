// The Masking of a whole request of a Code story, its build or a question about its lines (worfy-polish ticket 563).
//
// A value is often told by what stands beside it: the name of a password, the BEGIN of a private key. The diff may show the
// value without that. So every text worfy could read is looked at first, each by itself: the material, the two sides of the
// diff and every changed file, also one the request has no room for. What was found and stands in the request is put into its
// table, and then the request is masked:
// - of a private key each line that stands in the request, for a hunk may show a few of them (./key-lines.ts);
// - of any other value over a line break the form the diff has, with a mark of the diff at the start of the line.
// A file too full for Masking still says what its first reading found.
import { setImmediate as turn } from 'node:timers/promises'
import { VALUE_TYPES, type ValueType } from '../../shared/masking/categories'
import { normalized, parsePlaceholder, PlaceholderTable } from '../../shared/masking/placeholders'
import { mapTexts, type JiraMasker, type TextPath, type TextPlace } from '../jira/masking'
import { startOf } from './ask'
import type { HiddenValue } from './hidden'
import { keyLinesOf } from './key-lines'
import { chosenFiles, FILES_MAX_CHARS, sidesOf, type LeftFile } from './masked-code'

/** The most characters of a request with files, about: a longer material leaves less room for them, or none. */
export const REQUEST_MAX_CHARS = 400_000
/** How much of a file is looked at in one go. */
const PIECE_CHARS = 1_000_000
/** A longer value over a line break is looked for as it is alone. */
const FORM_MAX_CHARS = 1_000
/** How long the search goes on before other work gets its turn. */
const TURN_MS = 50

/** The files a request may hold: the paths in the order of the request, and the texts worfy could read, null for none. */
export interface RequestFiles {
  paths: readonly string[]
  texts: ReadonlyMap<string, string> | null
  /** The same files in another commit, when `texts` has none: only looked at, never in the request. */
  only?: ReadonlyMap<string, string> | null
  /** The path that gets room before all others. */
  first?: string
}

export interface MaskedRequest<T> {
  table: PlaceholderTable
  /** The texts of the request before Masking. */
  originals: string[]
  /** The paths of `masked.files` as they are. */
  paths: string[]
  masked: T & { files: { path: string; text: string }[]; left: LeftFile[] }
}

/** `text` in pieces of whole lines, where lines end. */
function* piecesOf(text: string): Generator<string> {
  let rest = text
  while (rest.length > PIECE_CHARS) {
    const piece = startOf(rest, PIECE_CHARS) || rest.slice(0, PIECE_CHARS)
    yield piece
    rest = rest.slice(piece.length)
  }
  yield rest
}

const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)

/** `material`, whose field `diff` is `diff`, with the files that fit it, after Masking. `known`: the values hidden before. Throws as JiraMasker.masked. */
export async function maskRequest<T extends object>(
  masker: JiraMasker,
  id: string,
  { material, diff, files, known = [] }: { material: T; diff: string; files: RequestFiles; known?: readonly HiddenValue[] },
  placeOf: (path: TextPath) => TextPlace,
  check: () => void,
): Promise<MaskedRequest<T>> {
  const into = <V>(table: PlaceholderTable, value: V): Promise<V> => masker.masked({ table: () => table, saveTable: () => undefined }, id, value, [], check, placeOf)

  const found: PlaceholderTable[] = []
  const look = async (value: object): Promise<object> => {
    // Other work goes on between two texts.
    await turn()
    check()
    const table = new PlaceholderTable()
    found.push(table)
    return into(table, value)
  }
  // The material is in the request whatever becomes of the files: too much in it is too much, and the refusal names the text.
  await look(material)
  // Too much in one of these: what its first reading found is in the table all the same.
  for (const side of sidesOf(diff)) await look({ diff: side }).catch(check)
  for (const text of [...(files.texts?.values() ?? []), ...(files.only?.values() ?? [])]) for (const piece of piecesOf(text)) await look({ files: piece }).catch(check)

  // A hunk may show the end of a key without its BEGIN, and no file tells the rest.
  const keyLines = new Set(textsIn(material).flatMap((text) => keyLinesOf(text)))

  /** The table of a request of `originals`: what of `known` and `found` stands in it. */
  const tableOf = async (originals: readonly string[]): Promise<PlaceholderTable> => {
    const table = new PlaceholderTable()
    const all = originals.join('\n')
    table.noteForeign(all)
    for (const { type, value } of known) table.spelled(type, value)
    const forms = new Map<ValueType, string>()
    const stands = (type: ValueType, value: string): boolean => {
      let form = forms.get(type)
      if (form === undefined) forms.set(type, (form = normalized(type, all)))
      const wanted = normalized(type, value)
      return wanted !== '' && form.includes(wanted)
    }
    let since = performance.now()
    for (const from of found) {
      for (const [placeholder, value] of Object.entries(from.snapshot().values)) {
        if (performance.now() - since > TURN_MS) {
          await turn()
          check()
          since = performance.now()
        }
        const type = parsePlaceholder(placeholder)?.type
        if (type === undefined) continue
        if (stands(type, value)) {
          // What only follows another value is one behind that value alone.
          const heads = from.followed(placeholder)
          const after = [...(heads ?? [])].flatMap((head) => {
            const [headType, headValue] = [parsePlaceholder(head)?.type, from.valueOf(head)]
            return headType !== undefined && headValue !== undefined && stands(headType, headValue) ? [table.spelled(headType, headValue)] : []
          })
          if (heads === undefined) {
            const own = table.spelled(type, value)
            if (from.soughtAs(placeholder) === 'SECRET') table.placeholderFor('SECRET', value)
            if (from.isByHand(placeholder)) table.noteByHand(own)
          } else for (const head of after) table.spelled(type, value, head)
        }
        if (!value.includes('\n')) continue
        const lines = value.split(/\r?\n/u)
        if (VALUE_TYPES[type] === 'secrets') {
          for (const line of keyLinesOf(value, true)) if (stands(type, line)) table.spelled(type, line)
        } else if (value.length <= FORM_MAX_CHARS) {
          for (const [form] of diff.matchAll(new RegExp(lines.map(literal).join(String.raw`\r?\n[+\- ]`), 'gu'))) table.spelled(type, form)
        }
      }
    }
    for (const line of keyLines) table.spelled('PRIVATE_KEY', line)
    return table
  }

  const mask = async (chosen: ReturnType<typeof chosenFiles>): Promise<MaskedRequest<T>> => {
    const whole = { ...material, ...chosen }
    const originals = textsIn(whole)
    const table = await tableOf(originals)
    return { table, originals, paths: chosen.files.map(({ path }) => path), masked: await into(table, whole) }
  }
  const taken = textsIn(material).reduce((sum, text) => sum + text.length, 0)
  const chosen = chosenFiles(files.paths, files.texts, { room: Math.min(FILES_MAX_CHARS, REQUEST_MAX_CHARS - taken), first: files.first })
  return mask(chosen).catch((error: unknown) => {
    check()
    if (chosen.files.length === 0) throw error
    // The files may be what is too much: the diff shows the change without them. A refusal of anything else comes again.
    return mask({ files: [], left: [...chosen.left, ...chosen.files.map(({ path }) => ({ path, why: 'too much for Masking' }))] })
  })
}

function textsIn(value: object): string[] {
  const texts: string[] = []
  mapTexts(value, new Set(), (text) => (texts.push(text), text))
  return texts
}
