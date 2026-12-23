import { useEffect, useState } from 'react'
import type { MessageMaskingChoice } from '../../../shared/ipc/agent'
import { enabledCategories, VALUE_TYPES, type MaskingCategory, type MaskingLevel, type ValueType } from '../../../shared/masking/categories'
import { PLACEHOLDER } from '../../../shared/masking/placeholders'
import type { ProjectMasking } from '../../../shared/projects/action-templates'
import { invoke } from '../../ipc'
import { useDraftMasking, type DraftMasking } from '../drafts'

// The state of Masking in the input field (worfy-prompt-privacy ticket 06), for the shield and the menus of
// Masking.tsx and for MessageInput.tsx: what main answers of the Session's Masking (every channel `local`), the
// choices the person made for this message, and the placeholders of the field's text. Kept apart from Masking.tsx,
// which holds components only. The choices live with the message's draft (drafts.ts, worfy-polish ticket 309): they come
// back with it and go with it, and a send takes them out at once, so what the person chooses while it is on its way is
// the next message's.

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

/** The masked values of `text` by category, a value once; the ones sent as is not counted. */
export function maskedCounts(text: string, reveal: ReadonlySet<string>): { total: number; byCategory: Partial<Record<MaskingCategory, number>> } {
  const seen = new Set<string>()
  const byCategory: Partial<Record<MaskingCategory, number>> = {}
  for (const piece of maskedPieces(text)) {
    if (seen.has(piece.placeholder) || reveal.has(piece.placeholder) || piece.category === null) continue
    seen.add(piece.placeholder)
    byCategory[piece.category] = (byCategory[piece.category] ?? 0) + 1
  }
  return { total: seen.size, byCategory }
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

/** `text` with `inserted` put in at `at`, or at its end when the text got shorter meanwhile. */
export function insertAt(text: string, at: number, inserted: string): string {
  const place = Math.min(at, text.length)
  return text.slice(0, place) + inserted + text.slice(place)
}

/** The field's Masking: what the shield, the menu of a masked piece and the send work with. */
export interface InputMasking {
  /** Main answered for this Session: the field masks its pastes and shows the shield. */
  ready: boolean
  /** The Masking of the Project the Session is in; null outside one. */
  project: ProjectMasking | null
  /** What this message goes by: the shield's choice, or the Project's. */
  current: ProjectMasking
  /** The shield chose for this message: the Project's settings stay as they are. */
  overridden: boolean
  choose(next: ProjectMasking): void
  /** The placeholders this message sends as is. */
  reveal: ReadonlySet<string>
  toggleReveal(placeholder: string): void
  /** Puts `placeholders` on the list this message sends as is (the review sheet, ticket 07). */
  keepAsIs(placeholders: readonly string[]): void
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
}

/** The choices of a message on its way. */
export interface TakenChoice {
  choice: MessageMaskingChoice | undefined
  /**
   * The message was not sent, and its text, its files or both are back in the field: so are its choices. A level chosen
   * meanwhile stays; Send as is comes back with the text alone, since the next message's text did not ask for it.
   */
  giveBack(back: { text: boolean; files: boolean }): void
}

/** What main answered for a Session. */
interface Answer {
  sessionId: string
  ok: boolean
  project: ProjectMasking | null
  values: Record<string, string>
}

/**
 * The Masking of the input field of Session `sessionId` and its conversation (the SDK session id); the choices are of
 * the draft under `draft` (drafts.ts). Another Session starts over.
 */
export function useInputMasking(sessionId: string | null, conversation: string | null, draft: string | undefined): InputMasking {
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
  /** The choices when they were made in this Session: a placeholder of another one's table may stand for another value here. */
  const own = (choices: DraftMasking | null) => (choices !== null && (choices.sessionId === sessionId || choices.conversation === conversation) ? choices : null)
  const change = (next: (reveal: readonly string[]) => Partial<Pick<DraftMasking, 'override' | 'reveal'>>) => {
    if (sessionId === null) return
    setStored((now) => {
      const before = own(now)
      const reveal = before?.reveal ?? []
      return { ...before, reveal, sessionId, conversation: conversation ?? sessionId, ...next(reveal) }
    })
  }
  const choices = own(stored)
  const override = choices?.override ?? null
  const reveal: ReadonlySet<string> = new Set(choices?.reveal)
  const preview = previewOf !== null && previewOf === sessionId
  const choice = (): MessageMaskingChoice | undefined => (override === null && reveal.size === 0 ? undefined : { ...(override === null ? {} : { override }), reveal: [...reveal] })

  return {
    ready,
    project,
    current: override ?? project ?? MASKING_OFF,
    overridden: override !== null,
    choose: (next) => change(() => ({ override: next })),
    reveal,
    toggleReveal: (placeholder) => change((now) => ({ reveal: now.includes(placeholder) ? now.filter((each) => each !== placeholder) : [...now, placeholder] })),
    values: mine?.values ?? {},
    keepAsIs: (placeholders) => change((now) => ({ reveal: [...new Set([...now, ...placeholders])] })),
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
        giveBack: ({ text, files }) => {
          if (text && preview) setPreviewOf(sessionId)
          // The draft's choices as they were, another Session's too: the message took the whole draft along.
          if (stored === null || !(text || files)) return
          setStored((now) => {
            // The person chose meanwhile, in another Session than the one of these choices.
            if (now !== null && now.sessionId !== stored.sessionId && now.conversation !== stored.conversation) return now
            return { ...stored, override: now?.override ?? stored.override, reveal: [...new Set([...(now?.reveal ?? []), ...(text ? stored.reveal : [])])] }
          })
        },
      }
    },
  }
}

/** The text of the field as the driver would get it with the field's choices, read from main while the preview is on. */
export function useMaskingPreview(sessionId: string | null, text: string, masking: InputMasking): string | null {
  const on = masking.preview && masking.ready && sessionId !== null
  // The Session, the text and the choices in one string: the preview is asked again when one of them changes.
  const key = JSON.stringify([sessionId, text, masking.choice() ?? null])
  const [shown, setShown] = useState<{ key: string; text: string } | null>(null)
  useEffect(() => {
    if (!on) return
    const [id, body, choice] = JSON.parse(key) as [string, string, MessageMaskingChoice | null]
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
export interface HeldPaste {
  text: string
  start: number
  end: number
}

/** A paste of `text` opens the review sheet: it is long, and Masking of this message turns a category on. */
export function opensSheet(text: string, masking: InputMasking): boolean {
  const { level, categories } = masking.current
  return text.length >= LONG_PASTE && masking.ready && enabledCategories(level, categories).size > 0
}
