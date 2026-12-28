import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MessageMaskingChoice } from '../../../shared/ipc/agent'
import { CATEGORIES, enabledCategories, LEVELS, VALUE_TYPES, type MaskingCategory, type MaskingLevel, type ValueType } from '../../../shared/masking/categories'
import { PLACEHOLDER, PlaceholderTable } from '../../../shared/masking/placeholders'
import type { ProjectMasking } from '../../../shared/projects/action-templates'
import { invoke, showSubscribeError, subscribe } from '../../ipc'
import { draftKey, keepDraftMasking, useDraftMasking, type Back, type DraftMasking, type DraftSession, type KeptPlace } from '../drafts'

// The state of Masking in the input field (worfy-prompt-privacy ticket 06), for the shield and the menus of
// Masking.tsx and for MessageInput.tsx: what main answers of the Session's Masking (every channel `local`), the
// choices the person made for this message, and the placeholders of the field's text. Kept apart from Masking.tsx,
// which holds components only. The choices live with the message's draft (drafts.ts, worfy-polish ticket 309): they come
// back with it and go with it, and a send takes them out at once, so what the person chooses while it is on its way is
// the next message's. The level is the draft's, whichever Session the Node has now; Send as is counts in the Session it
// was made in alone, by whose table a placeholder has its value.

export const LEVEL_LABELS: Readonly<Record<MaskingLevel, string>> = {
  off: 'Off',
  secrets: 'Secrets',
  secretsContacts: 'Secrets + contacts',
  allPersonal: 'All personal',
}

export const CATEGORY_LABELS: Readonly<Record<MaskingCategory, string>> = {
  secrets: 'Secrets',
  finance: 'Finance',
  contacts: 'Contacts',
  network: 'Network',
  people: 'People',
  identifiers: 'Identifiers',
  ownWords: 'Own words',
}

/** Masking off: what the field goes by outside a Project, until the shield chooses a level. */
export const MASKING_OFF: ProjectMasking = { level: 'off', mode: 'mask' }

/** A placeholder in the field: where it stands, and its category. */
export interface MaskedPiece {
  placeholder: string
  start: number
  end: number
  category: MaskingCategory | null
}

/** The placeholders of `text`, where each stands. */
export function maskedPieces(text: string): MaskedPiece[] {
  return [...text.matchAll(PLACEHOLDER)].map((match) => {
    const placeholder = match[0]
    const type = placeholder.slice(1, placeholder.lastIndexOf('_'))
    return { placeholder, start: match.index, end: match.index + placeholder.length, category: Object.hasOwn(VALUE_TYPES, type) ? VALUE_TYPES[type as ValueType] : null }
  })
}

/** The placeholder the caret at `position` stands inside of, its edges aside; null for none. */
export function pieceAt(text: string, position: number): MaskedPiece | null {
  return maskedPieces(text).find((piece) => piece.start < position && position < piece.end) ?? null
}

/** The masked values of `text` by category, a value once by `first` (InputMasking); the ones sent as is not counted. */
export function maskedCounts(text: string, reveal: ReadonlySet<string>, first: (placeholder: string) => string = (placeholder) => placeholder): { total: number; byCategory: Partial<Record<MaskingCategory, number>> } {
  const seen = new Set<string>()
  const byCategory: Partial<Record<MaskingCategory, number>> = {}
  for (const piece of maskedPieces(text)) {
    const value = first(piece.placeholder)
    if (seen.has(value) || reveal.has(value) || piece.category === null) continue
    seen.add(value)
    byCategory[piece.category] = (byCategory[piece.category] ?? 0) + 1
  }
  return { total: seen.size, byCategory }
}

/** What a message of `text` sends as is once `more` join `now`: of those only the ones that still stand in it (worfy-polish ticket 432). */
export function asIsIn(text: string, now: Iterable<string>, more: readonly string[]): string[] {
  const standing = new Set(maskedPieces(text).map((piece) => piece.placeholder))
  return [...new Set([...[...now].filter((each) => standing.has(each)), ...more])]
}

/**
 * The selected piece «Mask» would mask: trimmed; null for none, a blank one, one with a placeholder's mark in it, or
 * one that starts or ends inside a placeholder: Mask never cuts a placeholder.
 */
export function selectedPiece(text: string, start: number, end: number): string | null {
  const [from, to] = [Math.min(start, end), Math.max(start, end)]
  if (pieceAt(text, from) !== null || pieceAt(text, to) !== null) return null
  const value = text.slice(from, to).trim()
  return value === '' || value.includes('‹') || value.includes('›') ? null : value
}

/** `text` with `value` replaced by `placeholder` wherever it stands outside a placeholder: those stay whole. */
export function maskEverywhere(text: string, value: string, placeholder: string): string {
  let masked = ''
  let from = 0
  for (const piece of maskedPieces(text)) {
    masked += text.slice(from, piece.start).split(value).join(placeholder) + piece.placeholder
    from = piece.end
  }
  return masked + text.slice(from).split(value).join(placeholder)
}

/**
 * `text` with the placeholder of each value of the Session's table where the value stands, a longer value first; one inside
 * a longer word is no value, and a placeholder stays whole.
 */
export function hideKnown(text: string, masking: Pick<InputMasking, 'values' | 'first'>): string {
  const known = new Map(Object.entries(masking.values).flatMap(([placeholder, value]) => (value !== '' && text.includes(value) ? [[value, placeholder] as const] : [])))
  if (known.size === 0) return text
  const values = [...known.keys()].sort((one, other) => other.length - one.length).map((value) => value.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'))
  const found = new RegExp(`${PLACEHOLDER.source}|(?<![\\p{L}\\p{N}])(?:${values.join('|')})(?![\\p{L}\\p{N}])`, 'gu')
  return text.replace(found, (piece) => {
    const placeholder = known.get(piece)
    return placeholder === undefined ? piece : masking.first(placeholder)
  })
}

/** The field's Masking: what the shield, the menu of a masked piece and the send work with. */
export interface InputMasking {
  /** Main answered for this Session: the field masks its pastes and shows the shield. */
  ready: boolean
  /** Asks main for the table once more when it could not give it; else nothing. */
  askAgain: () => void
  /** The Masking of the Project the Session is in; null outside one. */
  project: ProjectMasking | null
  /** What this message goes by: the shield's choice, or the Project's. */
  current: ProjectMasking
  /** The shield chose for this message: the Project's settings stay as they are. */
  overridden: boolean
  choose(next: ProjectMasking): void
  /** The one placeholder of the value behind `placeholder`: a paste gives each of its spellings one of its own. */
  first(placeholder: string): string
  /** The values this message sends as is, each by its first placeholder, in every spelling. */
  reveal: ReadonlySet<string>
  toggleReveal(placeholder: string): void
  /** Puts `placeholders` on the list this message sends as is (the review sheet, ticket 07), whose text is `text` by then (asIsIn). */
  keepAsIs(placeholders: readonly string[], text: string): void
  /** The real values of the Session's table, by placeholder. */
  values: Readonly<Record<string, string>>
  /**
   * The pasted text masked in main, by `by` when given (the review sheet's categories, ticket 07), else by the shield's
   * or the Project's settings; the text as it is when main cannot.
   */
  paste(text: string, by?: ProjectMasking): Promise<string>
  /** The placeholder of a piece masked by hand; an error text when it could not be. */
  maskPiece(value: string): Promise<{ placeholder: string } | { error: string }>
  /** Puts the real value on the Project's own word list; an error text when it could not. */
  alwaysMask(placeholder: string): Promise<string | null>
  preview: boolean
  setPreview(on: boolean): void
  /** The choices `agent.send` takes with this message; none when there are none. */
  choice(): MessageMaskingChoice | undefined
  /** The message goes: takes its choices out of the field, which goes by the Project's settings again, with no preview. */
  take(): TakenChoice
  /** The message that waited beside the field comes back into it with `choices`, its own: joined as TakenChoice.giveBack joins them. */
  putBack(choices: DraftMasking | null, back: BackInField): void
}

/** What comes back of a message, and what is there by then (drafts.ts, Back). */
type BackInField = Pick<Back, 'text' | 'typed' | 'stands'> & { files: boolean }

/** The choices of a message on its way. */
export interface TakenChoice {
  choice: MessageMaskingChoice | undefined
  /**
   * The message was not sent, and its text, its files or both are back in the field: so are its choices, and with
   * neither back none are. When something `stands` in the field by then, or a level was chosen in it meanwhile, the level
   * hides what either of the two hides: a refusal never opens a text written under the other. Send as is comes back only
   * with a text that finds none `typed` there, since the next message's text did not ask for it. A message that waits
   * beside the field keeps its choices there, as its draft's.
   */
  giveBack(back: Back & { files: boolean }): void
}

/** What main answered for a Session. */
interface Answer {
  sessionId: string
  ok: boolean
  project: ProjectMasking | null
  values: Record<string, string>
}

/** What stands in the field: a text, files. */
export interface FieldContent {
  text: boolean
  files: boolean
}

/** The categories `masking` hides: none in Detect only, which leaves the text as it is. */
function hidden({ level, categories, mode }: ProjectMasking): ReadonlySet<MaskingCategory> {
  return mode === 'detect' ? new Set() : enabledCategories(level, categories)
}

/** Masking by exactly `categories`, named by the highest level they cover, with the others turned on over it. */
function byLevel(categories: ReadonlySet<MaskingCategory>): ProjectMasking {
  const level = LEVELS.findLast((each) => [...enabledCategories(each)].every((category) => categories.has(category))) ?? 'off'
  const over = [...categories].filter((category) => !enabledCategories(level).has(category))
  return { level, ...(over.length === 0 ? {} : { categories: Object.fromEntries(over.map((category) => [category, true])) }), mode: 'mask' }
}

/**
 * The level that hides what `now` or `back` hides, each the Project's when none was chosen: one of the two when it does
 * alone. A level the person chose is never left to the Project, though that hides as much now: its settings may hide less
 * by the time the message goes (worfy-polish ticket 377). `project` null: main has not told it, so it counts as the
 * strictest.
 */
function hidingBoth(now: ProjectMasking | undefined, back: ProjectMasking | undefined, project: ProjectMasking | null): ProjectMasking | undefined {
  const everything = byLevel(new Set(CATEGORIES))
  const [byNow, byBack] = [hidden(now ?? project ?? everything), hidden(back ?? project ?? everything)]
  if (project === null && (now === undefined) !== (back === undefined)) return Math.min(byNow.size, byBack.size) === 0 ? undefined : everything
  const both = new Set([...byNow, ...byBack])
  const one = both.size === byNow.size ? now : both.size === byBack.size ? back : byLevel(both)
  return one === undefined && [now, back].some((each) => each !== undefined && hidden(each).size > 0) ? byLevel(both) : one
}

const sameSession = (one: DraftSession, other: DraftSession): boolean => one.sessionId === other.sessionId || one.conversation === other.conversation

/** The level of the field, and whose it is while the field is empty, once a message that was not sent is back in it. */
function levelBack({ now, back, standing, here, project }: {
  /** The choices of the field now. */
  now: DraftMasking | null
  /** The level the message went at; none: the Project's. */
  back: ProjectMasking | undefined
  /** Something stood in the field already, in the Session `here`. */
  standing: boolean
  here: DraftSession | null
  project: ProjectMasking | null
}): Pick<DraftMasking, 'override' | 'levelOf'> {
  const chosen = { override: now?.override, levelOf: now?.levelOf ?? null }
  // Chosen meanwhile in the empty field, for a Session that still has it: for the next message, not for this one.
  const meanwhile = chosen.override !== undefined && (chosen.levelOf === null || (here !== null && sameSession(chosen.levelOf, here)))
  if (standing || meanwhile) {
    const override = hidingBoth(chosen.override, back, project)
    return override === chosen.override ? chosen : { override, levelOf: null }
  }
  // What came back, a text or files, takes its level to whichever Session has the draft.
  return { override: back, levelOf: null }
}

/** The choices of a draft once a message is back in it: `now` are the draft's, `was` the message's, `override` the level it went at. */
function choicesBack(now: DraftMasking | null, was: DraftMasking | null, override: ProjectMasking | undefined, { text, typed, stands }: BackInField, here: DraftSession | null, project: ProjectMasking | null): DraftMasking | null {
  const level = levelBack({ now, back: override, standing: stands, here, project })
  if (was === null) return now === null ? null : { ...now, ...level }
  // Send as is chosen meanwhile in another Session than the one of these stays: one draft keeps one Session's.
  const same = now === null || now.reveal.length === 0 || sameSession(now, was)
  return same ? { ...was, ...level, reveal: [...new Set([...(now?.reveal ?? []), ...(text && !typed ? was.reveal : [])])] } : { ...now, ...level }
}

/**
 * The Masking of the input field of Session `sessionId` and its conversation (the SDK session id); the choices are of
 * the draft under `draft` (drafts.ts). Another Session takes the level over with what stands in the field (`content`); an
 * empty one starts by the Project's settings.
 */
export function useInputMasking(sessionId: string | null, conversation: string | null, draft: string | undefined, content: FieldContent): InputMasking {
  const empty = !content.text && !content.files
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [asked, setAsked] = useState(0)
  const [stored, setStored] = useDraftMasking(draft)
  // The Session whose message is previewed.
  const [previewOf, setPreviewOf] = useState<string | null>(null)

  useEffect(() => {
    if (sessionId === null) return
    let gone = false
    void invoke('agent.maskingInput', { sessionId }).then((result) => {
      if (gone) return
      setAnswer(result.ok ? { sessionId, ok: true, project: result.value.settings, values: result.value.values } : { sessionId, ok: false, project: null, values: {} })
    })
    return () => {
      gone = true
    }
  }, [sessionId, asked])

  const refresh = () => setAsked((count) => count + 1)
  const mine = answer !== null && answer.sessionId === sessionId ? answer : null
  const ready = mine?.ok === true
  const project = mine?.project ?? null
  const here: DraftSession | null = sessionId === null ? null : { sessionId, conversation: conversation ?? sessionId }
  const isHere = (session: DraftSession) => session.sessionId === sessionId || session.conversation === conversation
  /** The placeholders sent as is, when they are of this Session: one of another table may stand for another value here. */
  const asIsHere = (now: DraftMasking | null): readonly string[] => (now !== null && isHere(now) ? now.reveal : [])
  const reveals = (next: (now: readonly string[]) => string[]) => {
    if (here !== null) setStored((now) => ({ levelOf: null, ...now, ...here, reveal: next(asIsHere(now)) }))
  }
  const levelHere = stored !== null && (stored.levelOf === null || isHere(stored.levelOf))
  const override = (levelHere || !empty ? stored?.override : null) ?? null
  const table = useMemo(() => PlaceholderTable.restore({ values: mine?.values ?? {}, foreign: [] }), [mine])
  const first = (placeholder: string): string => table.first(placeholder)
  const reveal: ReadonlySet<string> = new Set(asIsHere(stored).map(first))
  // What a send that failed goes by once it is answered: the Session then, and the last Masking main told of its
  // Project; null: none yet.
  const hereNow = useRef(here)
  const projectNow = useRef<ProjectMasking | null>(null)
  useLayoutEffect(() => {
    hereNow.current = sessionId === null ? null : { sessionId, conversation: conversation ?? sessionId }
  }, [sessionId, conversation])
  useLayoutEffect(() => {
    if (ready) projectNow.current = project ?? MASKING_OFF
  }, [ready, project])
  // The Project's settings were saved: the next message goes by the new ones, so the shield shows them.
  const running = sessionId !== null
  useEffect(() => {
    if (!running) return
    try {
      return subscribe('projects.settings.changed', ({ id, settings }) => {
        if (settings.masking !== undefined && draft?.startsWith(draftKey('chat', id, '')) === true) projectNow.current = settings.masking
        setAsked((count) => count + 1)
      })
    } catch (error) {
      showSubscribeError('projects.settings.changed', error)
    }
  }, [running, draft])
  // What another Session's level was chosen for is in the field: the level is this Session's from now on, so emptying
  // the text by hand keeps it, as it does there. Written into a field that was empty, the text is not that level's.
  const wasEmpty = useRef(false)
  // The Session it was taken over for last: once each, so two fields of one draft never take it from each other in turn.
  const takenFor = useRef<string | null>(null)
  useLayoutEffect(() => {
    const written = wasEmpty.current && !empty
    wasEmpty.current = empty
    if (empty || sessionId === null || stored?.override === undefined) return
    if (written && !levelHere) setStored({ ...stored, override: undefined })
    else if (stored.levelOf === null || (!levelHere && takenFor.current !== sessionId)) {
      takenFor.current = sessionId
      setStored({ ...stored, levelOf: { sessionId, conversation: conversation ?? sessionId } })
    }
  }, [empty, sessionId, conversation, stored, levelHere, setStored])
  const preview = previewOf !== null && previewOf === sessionId
  const choice = (): MessageMaskingChoice | undefined => (override === null && reveal.size === 0 ? undefined : { ...(override === null ? {} : { override }), reveal: [...reveal] })

  return {
    ready,
    askAgain: () => {
      if (mine?.ok === false) refresh()
    },
    project,
    current: override ?? project ?? MASKING_OFF,
    overridden: override !== null,
    choose: (next) => {
      if (here !== null) setStored((now) => ({ ...here, reveal: [], ...now, override: next, levelOf: here }))
    },
    first,
    reveal,
    toggleReveal: (placeholder) => {
      const same = (each: string) => first(each) === first(placeholder)
      reveals((now) => (now.some(same) ? now.filter((each) => !same(each)) : [...now, placeholder]))
    },
    values: mine?.values ?? {},
    keepAsIs: (placeholders, text) => reveals((now) => asIsIn(text, now, placeholders)),
    paste: async (text, by) => {
      if (sessionId === null || !ready) return text
      const settings = by ?? override
      const result = await invoke('agent.maskPaste', { sessionId, text, ...(settings === null ? {} : { override: settings }) })
      if (!result.ok) return text
      if (result.value.text !== text) refresh()
      return result.value.text
    },
    maskPiece: async (value) => {
      if (sessionId === null) return { error: 'The Session is not running' }
      const result = await invoke('agent.maskPiece', { sessionId, value })
      if (!result.ok) return { error: result.error }
      refresh()
      return { placeholder: result.value.placeholder }
    },
    alwaysMask: async (placeholder) => {
      if (sessionId === null) return 'The Session is not running'
      const result = await invoke('agent.maskAlways', { sessionId, placeholder })
      return result.ok ? null : result.error
    },
    preview,
    setPreview: (on) => setPreviewOf(on ? sessionId : null),
    choice,
    take: () => {
      setStored(null)
      setPreviewOf(null)
      return {
        choice: choice(),
        giveBack: (back) => {
          if (back.text && !back.apart && preview) setPreviewOf(sessionId)
          if (!back.text && !back.files) return
          const [hereThen, byProject] = [hereNow.current, projectNow.current]
          const joined = (now: DraftMasking | null) => choicesBack(now, stored, override ?? undefined, back, hereThen, byProject)
          if (back.apart) keepDraftMasking(back.key, joined(null))
          else setStored(joined)
        },
      }
    },
    putBack: (choices, back) => {
      const [hereThen, byProject] = [hereNow.current, projectNow.current]
      setStored((now) => choicesBack(now, choices, choices?.override, back, hereThen, byProject))
    },
  }
}

/** The text of the field as the driver would get it with the field's choices, read from main while the preview is on. */
export function useMaskingPreview(sessionId: string | null, text: string, masking: InputMasking): string | null {
  const on = masking.preview && masking.ready && sessionId !== null
  // The Session, the text, the choices and the Project's settings in one string: the preview is asked again when one of
  // them changes.
  const key = JSON.stringify([sessionId, text, masking.choice() ?? null, masking.project])
  const [shown, setShown] = useState<{ key: string; text: string } | null>(null)
  useEffect(() => {
    if (!on) return
    const [id, body, choice] = JSON.parse(key) as [string, string, MessageMaskingChoice | null, ProjectMasking | null]
    let gone = false
    void invoke('agent.maskPreview', { sessionId: id, text: body, ...(choice === null ? {} : { masking: choice }) }).then((result) => {
      if (!gone) setShown({ key, text: result.ok ? result.value.text : `The preview could not be made: ${result.error}` })
    })
    return () => {
      gone = true
    }
  }, [on, key])
  return on && shown !== null && shown.key === key ? shown.text : null
}

/** The length from which a paste opens the review sheet (MaskingSheet.tsx, ticket 07): the 90th percentile of the owner's prompts (spec, advisor's decision 7). */
export const LONG_PASTE = 300

/** A paste the review sheet holds: its text, and the selection of the field it goes in place of. */
export interface HeldPaste extends KeptPlace {
  text: string
}

/** A paste of `text` opens the review sheet: it is long, and Masking of this message turns a category on. */
export function opensSheet(text: string, masking: InputMasking): boolean {
  const { level, categories } = masking.current
  return text.length >= LONG_PASTE && masking.ready && enabledCategories(level, categories).size > 0
}
