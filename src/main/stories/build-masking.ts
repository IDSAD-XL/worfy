// The Masking of the build of a Code story (worfy-polish ticket 563; ADR-0094, Amendment 2026-12-28). The build is a request
// of worfy's own, no message of a Session, so it masks by itself all that goes to the model: the title, the diff, the text
// and the verdicts of the PR, the Ticket with the name of its file, the spec and the stories of an Epic.
//
// - The model reads no file itself: with the changed files after Masking in the request it needs none, and what it read by
//   itself nothing would mask. The files are those of the PR's head, up to a bound (./masked-code.ts); the ones left out are
//   named. When only the files are too much for Masking, the request goes without them. An Epic has no files: the stories
//   of its PRs quote the code.
// - The settings are the Project's, read anew for each build. When they cannot be read, or there is too much to hide, nothing
//   goes: maskStory throws. Masking that is off, or on «Detect only», gives null: the build is the one without it.
// - The masker is the one of a Jira epic's texts (src/main/jira/masking.ts): two readings, so a password a file names is
//   hidden in the diff that has it bare. A new table for each build, in memory only: the numbers mean nothing outside this
//   request, and the words of a colleague's PR do not go to the disk (ADR-0105). Of its values, the caller keeps those the
//   story itself has (store.ts).
// - What the model answers gets the values back and is checked against the code (./masked-answer.ts).
import type { StoryInput } from '../../shared/ipc/stories'
import { MODEL_LINE } from '../../shared/masking/model-line'
import { PlaceholderTable } from '../../shared/masking/placeholders'
import type { ReadMaskingSettings } from '../../shared/masking/unreadable'
import { JiraMasker, mapTexts, type TextPath, type TextPlace } from '../jira/masking'
import { startOf } from './ask'
import { CUT_NOTE } from './by-button'
import { hiddenOf, opener } from './hidden'
import { settledAnswer } from './masked-answer'
import { chosenFiles, diffFiles, excerpt, filesAt, numbered, type LeftFile } from './masked-code'
import { storyPrompt, type GivenFiles, type MaskedStory, type StoryRequest } from './one-shot'

const WHOLE = { name: 'this story', full: 'Make the story of a smaller PR: Masking then has less to look for.', spelled: true as const }

const NAMES: Readonly<Record<string, string>> = { diff: 'the diff of the PR', prText: 'the text of the PR', ticket: 'the file of the Ticket', verdicts: 'a review verdict of the PR', spec: 'the spec of the Epic', chapters: 'the story of a PR', files: 'a file of the PR' }

/** What the person can do about a text that is too much for Masking. */
const placeOf = (path: TextPath): TextPlace => ({ what: NAMES[String(path[0])] ?? 'the PR', way: 'Make the story of a smaller PR' })

/** `text` without the half of a line, and of a value in it, that a cut to the size of a request left (cutMaterial). */
function wholeLines(text: string): string {
  if (!text.endsWith(CUT_NOTE)) return text
  const cut = text.slice(0, -CUT_NOTE.length)
  return startOf(cut, cut.length - 1) + CUT_NOTE
}

/** What a request holds besides the material: files, and the names of those it does not hold. */
interface Files {
  files: { path: string; text: string }[]
  left: LeftFile[]
}

/** The material of `input` as an object of the texts the model gets, and back into an input. */
function textsOf(input: StoryInput): { texts: Record<string, unknown>; back: (texts: Record<string, unknown>) => StoryInput } {
  if (input.kind === 'epic') {
    const { header, spec, chapters, verdicts } = input
    return {
      texts: { epic: header.epic, spec, chapters, verdicts },
      back: ({ epic, ...rest }) => ({ ...input, ...rest, header: { ...header, epic: String(epic) } }) as StoryInput,
    }
  }
  const { header, diff, prText, ticket, verdicts } = input
  return {
    texts: { title: header.title, epic: header.epic, diff, prText, ticket, verdicts },
    back: ({ title, epic, ...rest }) => ({ ...input, ...rest, header: { ...header, title: String(title), epic: epic === null ? null : String(epic) } }) as StoryInput,
  }
}

/** The request of the story after Masking by the settings `read` gives for the Project at `root`; null when they hide nothing. Throws when they cannot be read. */
export async function maskStory(root: string, read: () => ReadMaskingSettings, { storyId, folder, input }: Pick<StoryRequest, 'storyId' | 'folder' | 'input'>, check: () => void): Promise<MaskedStory | null> {
  const masker = new JiraMasker(root, read, WHOLE)
  const goes = masker.textGoes()
  if (goes.kind === 'nothing') throw new Error(goes.reason)
  if (goes.kind !== 'masked') return null

  const { texts, back } = textsOf(input)
  const material = mapTexts(texts, new Set(), wholeLines)
  const head = input.kind === 'pr' ? input.header.commit : null
  const changed = input.kind === 'pr' ? diffFiles(String(material.diff)) : []
  const paths = changed.map(({ path }) => path)
  const inCommit = head === null ? new Map<string, string>() : await filesAt(folder, head, paths)
  check()

  const mask = async ({ files, left }: Files): Promise<{ table: PlaceholderTable; masked: Record<string, unknown> & Files; originals: string[] }> => {
    const table = new PlaceholderTable()
    const whole = { ...material, files, left }
    const originals: string[] = []
    mapTexts(whole, new Set(), (text) => (originals.push(text), text))
    return { table, originals, masked: await masker.masked({ table: () => table, saveTable: () => undefined }, storyId, whole, [], check, placeOf) }
  }
  const chosen = chosenFiles(paths, inCommit)
  const { table, masked, originals } = await mask(chosen).catch((error: unknown) => {
    check()
    if (chosen.files.length === 0) throw error
    // The files may be what is too much: the diff shows the change without them. A refusal of anything else comes again.
    return mask({ files: [], left: [...chosen.left, ...chosen.files.map(({ path }) => ({ path, why: 'too much for Masking' }))] })
  })
  const { files, left, ...rest } = masked
  const isHiding = Object.keys(table.snapshot().values).length > 0
  const given: GivenFiles = { files: files.map(({ path, text }) => ({ path, text: numbered(text, (placeholder) => table.valueOf(placeholder)) })), left, note: isHiding ? MODEL_LINE : null }
  const prompt = storyPrompt(folder, back(rest), given)

  /** The masked text of each file given, by its real path. */
  const shown = new Map(chosen.files.map(({ path }, at) => [path, given.files[at]?.text ?? '']))
  const others = new Map<string, Promise<string | null>>()
  const text = (path: string, at: string | null): Promise<string | null> => {
    const commit = at ?? head
    const known = commit === head ? inCommit?.get(path) : undefined
    if (known !== undefined) return Promise.resolve(known)
    const key = `${String(commit)} ${path}`
    const found = others.get(key) ?? (commit === null ? Promise.resolve(null) : filesAt(folder, commit, [path]).then((all) => all?.get(path) ?? null))
    others.set(key, found)
    return found
  }
  return {
    prompt,
    settle: (structured, again) =>
      settledAnswer(structured, {
        kind: input.kind,
        language: input.header.language,
        open: opener(table, originals),
        changed,
        text,
        shown: (path, from, to) => excerpt(shown.get(path) ?? '', from, to),
        placeholders: Object.keys(table.snapshot().values).filter((placeholder) => prompt.includes(placeholder)),
        again,
        check,
      }),
    hidden: () => hiddenOf(table),
  }
}
