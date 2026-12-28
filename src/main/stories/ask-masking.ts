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
//   word, have a placeholder each: the path of a quoted file names another folder in another case.
// - What the agent reads in the checkout with its own tools is not masked, as the files a Session reads.
import { MODEL_LINE } from '../../shared/masking/model-line'
import { PLACEHOLDER, PlaceholderTable } from '../../shared/masking/placeholders'
import type { ReadMaskingSettings } from '../../shared/masking/unreadable'
import { JiraMasker, type TextPath, type TextPlace } from '../jira/masking'
import type { AskMaterial, AskRequest } from './ask'

/** What a question and its material are made of: the texts the model gets. */
export interface AskTexts {
  request: AskRequest
  material: AskMaterial
}

export interface MaskedAsk extends AskTexts {
  /** The line for the model about the placeholders; null when nothing was hidden. */
  note: string | null
  /** A text of the agent with the values back in place of their placeholders. */
  open(text: string): string
}

const WHOLE = { name: 'this question', full: 'Ask about a smaller PR: Masking then has less to look for.', spelled: true as const }

const NAMES: Readonly<Record<string, string>> = { diff: 'the diff of the PR', prText: 'the text of the PR', ticket: 'the file of the Ticket', verdicts: 'a review verdict of the PR', story: 'the story', code: 'the selected lines', question: 'the question' }

/** What the person can do about a text that is too much for Masking. */
const placeOf = (path: TextPath): TextPlace => ({ what: NAMES[String(path[0])] ?? 'the question', way: 'Ask about a smaller PR' })

/** `texts` masked by the settings `read` gives for the Project at `root`; throws when they cannot be read. `check` throws once the question is stopped. */
export async function maskQuestion(root: string, read: () => ReadMaskingSettings, { request, material }: AskTexts, check: () => void): Promise<MaskedAsk> {
  const table = new PlaceholderTable()
  const { story, code, question, about } = request
  const masked = await new JiraMasker(root, read, WHOLE).masked({ table: () => table, saveTable: () => undefined }, request.questionId, { ...material, story, code, question, path: about.path }, [], check, placeOf)
  return {
    request: { ...request, story: masked.story, code: masked.code, question: masked.question, about: { ...about, path: masked.path } },
    material: { diff: masked.diff, prText: masked.prText, ticket: masked.ticket, verdicts: masked.verdicts, missing: masked.missing },
    note: Object.keys(table.snapshot().values).length === 0 ? null : MODEL_LINE,
    open: (text) => text.replace(PLACEHOLDER, (placeholder) => table.valueOf(placeholder) ?? placeholder),
  }
}
