// The Masking of a question about lines of a Code story (worfy-polish ticket 532): its request is a one-shot of worfy's
// own, not a message of a Session, so it masks by itself what goes to the model — the story, the diff, the text and the
// verdicts of the PR, the Ticket, the selected lines and the question.
//
// - The settings are the Project's, read anew for each question. When they cannot be read, nothing goes: the masker
//   throws, and the question fails with that reason. Masking that is off, or on «Detect only», changes nothing.
// - The masker is the one of a Jira epic's texts (src/main/jira/masking.ts): two readings, so a password the diff names
//   is hidden in the question that repeats it bare; the event loop runs between two texts, and there is a bound.
// - The table lives as long as the question, in memory only. What the agent answers gets the values back (`open`), each
//   exactly as it stood, before the person sees it or it is kept beside the story. For that `Halcyon` and `halcyon`, one own
//   word, have a placeholder each: the path of a quoted file names another folder in another case. A damaged placeholder gets
//   its value too, and one that names none is shown as `…` (./hidden.ts). The caller keeps with the answer the values it has.
// - With Masking on the agent reads no file itself (worfy-polish ticket 563; ADR-0094, Amendment 2026-12-28): the file of the
//   selected lines and those of the diff go in the request, masked, as in the build of a story (./masked-code.ts).
import { MODEL_LINE } from '../../shared/masking/model-line'
import { PlaceholderTable } from '../../shared/masking/placeholders'
import type { ReadMaskingSettings } from '../../shared/masking/unreadable'
import { JiraMasker, mapTexts, type TextPath, type TextPlace } from '../jira/masking'
import type { AskMaterial, AskRequest } from './ask'
import { hiddenOf, NO_VALUE, opener, type HiddenValue } from './hidden'
import { chosenFiles, diffFiles, numbered, type LeftFile } from './masked-code'
import type { GivenFiles } from './one-shot'

/** What a question and its material are made of: the texts the model gets. */
export interface AskTexts {
  request: AskRequest
  material: AskMaterial
}

export interface MaskedAsk extends AskTexts {
  /** The files of the request, which then reads none itself; null when Masking hides nothing, and the agent reads the checkout. */
  given: GivenFiles | null
  /** A text of the agent with the values back in place of their placeholders. */
  open(text: string): string
  /** The values the request hid. */
  hidden: HiddenValue[]
}

/** The text files of `paths` in the commit the answer quotes; null when git cannot read it. */
export type ReadFiles = (paths: readonly string[]) => Promise<ReadonlyMap<string, string> | null>

const WHOLE = { name: 'this question', full: 'Ask about a smaller PR: Masking then has less to look for.', spelled: true as const }

const NAMES: Readonly<Record<string, string>> = { diff: 'the diff of the PR', prText: 'the text of the PR', ticket: 'the file of the Ticket', verdicts: 'a review verdict of the PR', story: 'the story', code: 'the selected lines', question: 'the question' }

/** What the person can do about a text that is too much for Masking. */
const placeOf = (path: TextPath): TextPlace => ({ what: NAMES[String(path[0])] ?? 'the question', way: 'Ask about a smaller PR' })

/**
 * `texts` masked by the settings `read` gives for the Project at `root`; throws when they cannot be read. `check` throws once the
 * question is stopped. `known`: what was hidden when the story was made: the story has it bare, without the name that told it.
 */
export async function maskQuestion(root: string, read: () => ReadMaskingSettings, { request, material }: AskTexts, check: () => void, readFiles: ReadFiles, known: readonly HiddenValue[] = []): Promise<MaskedAsk> {
  const masker = new JiraMasker(root, read, WHOLE)
  const goes = masker.textGoes()
  if (goes.kind === 'nothing') throw new Error(goes.reason)
  if (goes.kind !== 'masked') return { request, material, given: null, open: (text) => text, hidden: [] }

  const { story, code, question, about } = request
  const paths = [about.path, ...diffFiles(material.diff ?? '').map(({ path }) => path)]
  const chosen = chosenFiles(paths, await readFiles(paths))
  check()
  const mask = async (files: { path: string; text: string }[], left: LeftFile[]) => {
    const table = new PlaceholderTable()
    const whole = { ...material, story, code, question, path: about.path, files, left }
    const originals: string[] = []
    mapTexts(whole, new Set(), (text) => (originals.push(text), table.noteForeign(text), text))
    for (const { type, value } of known) table.spelled(type, value)
    return { table, originals, masked: await masker.masked({ table: () => table, saveTable: () => undefined }, request.questionId, whole, [], check, placeOf) }
  }
  const { table, originals, masked } = await mask(chosen.files, chosen.left).catch((error: unknown) => {
    check()
    if (chosen.files.length === 0) throw error
    // The files may be what is too much; a refusal of anything else comes again.
    return mask([], [...chosen.left, ...chosen.files.map(({ path }) => ({ path, why: 'too much for Masking' }))])
  })
  const open = opener(table, originals)
  return {
    request: { ...request, story: masked.story, code: masked.code, question: masked.question, about: { ...about, path: masked.path } },
    material: { diff: masked.diff, prText: masked.prText, ticket: masked.ticket, verdicts: masked.verdicts, missing: masked.missing },
    given: {
      files: masked.files.map(({ path, text }) => ({ path, text: numbered(text, (placeholder) => table.valueOf(placeholder)) })),
      left: masked.left,
      note: Object.keys(table.snapshot().values).length === 0 ? null : MODEL_LINE,
    },
    open: (text) => open(text, NO_VALUE).text,
    hidden: hiddenOf(table),
  }
}
