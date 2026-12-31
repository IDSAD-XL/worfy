import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CATEGORIES, enabledCategories, exactlyCategories, type MaskingCategory } from '../../shared/masking/categories'
import { MAX_SENT_AS_IS } from '../../shared/ipc/agent'
import { invoke } from '../ipc'
import { Checkbox } from '../theme/kit/Checkbox'
import { Dialog } from '../theme/kit/Dialog'
import { SpinnerWords } from '../theme/kit/Spinner'
import { asIsIn, CATEGORY_LABELS, maskedPieces, type HeldPaste, type InputMasking } from './composer/masking-input'
import './composer/masking.css'

// The review sheet of a long paste (worfy-prompt-privacy ticket 07; the epic's spec, the part on the interface; the
// Masking prototype in docs/product/prompt-privacy, variant B). A paste from LONG_PASTE characters — a dump, a report —
// (composer/masking-input.ts) goes into the field only from here (MessageInput.tsx): on the left the original with what Masking found marked, on
// the right the text for the model, at the side the categories with their counts. A category turned on or off here
// is this paste's only: the shield's and the Project's settings stay. The file sits beside MessageInput.tsx, not in
// composer/: every file there is an item of the input field's bar (composer/index.ts).
//
// - What the paste holds comes from main (`agent.maskReview`, `local`): the values of every category, the Project's
//   own words included, and the placeholders a paste by the chosen ones gives, on a copy of the Session's table. When
//   the own words are lost the sheet says that they were not looked for, and why (worfy-polish ticket 437).
// - Insert masked puts the paste in masked by the sheet's categories and those the send masks (`agent.maskPaste`): a
//   value the send would mask but the sheet left open stands as a placeholder sent as is (Send as is of ticket 06), so
//   the model gets it as the sheet showed and the field, and its draft, still hold no real value. Insert as is is the
//   same with every category turned off: the model gets the original.
// - The sheet is a modal window of the kit (theme/kit/Dialog.tsx): the focus stays in it, Esc anywhere closes it and
//   reaches no key of the field, and the field is read-only while it is open, so the paste goes in place of the
//   selection it was pasted over.
// - Closing the sheet — Cancel, Esc, the backdrop — puts nothing in, even while main still masks the paste: the
//   answer is dropped.
// - The focus and Enter go to the button of the mode: Insert masked in Mask, Insert as is in Detect only.
// - A shorter paste, and any paste while Masking turns no category on, goes as before, with no sheet.

/** A value of the paste, as main found it. */
interface Value {
  start: number
  end: number
  category: MaskingCategory
}

/** What main answered for the paste and the categories asked with it. */
interface Review {
  key: string
  found: Value[]
  planned: (Value & { placeholder: string })[]
  ownWordsLost?: string | undefined
  error: string | null
}

/** `text` cut at the values' edges: the text between them as it is, each value as `mark` makes it. */
function pieces<V extends Value>(text: string, values: readonly V[], mark: (value: V, index: number) => ReactNode): ReactNode[] {
  const out: ReactNode[] = []
  let from = 0
  values.forEach((value, index) => {
    out.push(text.slice(from, value.start), mark(value, index))
    from = value.end
  })
  out.push(text.slice(from))
  return out
}

const ACTION = 'w-masking__action'
const PRIMARY = 'w-masking__action w-masking__action--primary'

const lines = (text: string): string => {
  const count = text.split('\n').length
  return `${count} ${count === 1 ? 'line' : 'lines'}`
}

/** `around`: the text of the field that stays when the paste goes in. */
export function MaskingSheet({ sessionId, paste, around, masking, onInsert, onClose }: { sessionId: string; paste: HeldPaste; around: () => string; masking: InputMasking; onInsert: (text: string) => void; onClose: () => void }) {
  const { level, categories, mode } = masking.current
  const byMessage = enabledCategories(level, categories)
  // What the send masks of a text in the field: what the sheet leaves open of those goes as is.
  const sendMasks: ReadonlySet<MaskingCategory> = mode === 'mask' ? byMessage : new Set()
  const [on, setOn] = useState<ReadonlySet<MaskingCategory>>(byMessage)
  const [inserting, setInserting] = useState(false)
  const [review, setReview] = useState<Review | null>(null)
  // Why the paste did not go in: the message would send more values as is than it takes.
  const [refused, setRefused] = useState<string | null>(null)
  // Closed — Cancel, Esc, the backdrop — while main masks the paste: its answer is dropped.
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  // The button of the mode has the focus and Enter: Insert as is in Detect only, which shows and sends as is.
  const asIsFirst = mode === 'detect'

  const masked = (chosen: ReadonlySet<MaskingCategory>): MaskingCategory[] => CATEGORIES.filter((category) => chosen.has(category) || sendMasks.has(category))
  const asked = masked(on)
  const key = JSON.stringify([sessionId, paste.text, asked])
  useEffect(() => {
    const [id, text, chosen] = JSON.parse(key) as [string, string, MaskingCategory[]]
    let gone = false
    void invoke('agent.maskReview', { sessionId: id, text, categories: chosen }).then((result) => {
      if (gone) return
      setReview(result.ok ? { key, ...result.value, error: null } : { key, found: [], planned: [], error: result.error })
    })
    return () => {
      gone = true
    }
  }, [key])
  const shown = review !== null && review.key === key ? review : null

  const insert = async (chosen: ReadonlySet<MaskingCategory>) => {
    if (inserting) return
    setInserting(true)
    setRefused(null)
    const by = masked(chosen)
    const text = by.length === 0 ? paste.text : await masking.paste(paste.text, exactlyCategories(by))
    if (!open.current) return
    // The values the send would mask that the sheet left open: their placeholders, new in this paste, go as is.
    const left = (category: MaskingCategory | null) => category !== null && sendMasks.has(category) && !chosen.has(category)
    const asIs = [...new Set(maskedPieces(text).filter((piece) => left(piece.category) && !paste.text.includes(piece.placeholder)).map((piece) => piece.placeholder))]
    const whole = `${around()}\n${text}`
    const count = asIsIn(whole, masking.reveal, asIs).length
    if (asIs.length > 0 && count > MAX_SENT_AS_IS) {
      setRefused(`The message would send ${count} hidden values as they are, and it takes ${MAX_SENT_AS_IS} at most. Insert the paste masked, or cancel, choose Off on the shield and paste again.`)
      setInserting(false)
      return
    }
    masking.keepAsIs(asIs, whole)
    onInsert(text)
  }
  const toggle = (category: MaskingCategory) =>
    setOn((now) => {
      const next = new Set(now)
      if (!next.delete(category)) next.add(category)
      return next
    })

  const counts = new Map<MaskingCategory, number>()
  for (const value of shown?.found ?? []) counts.set(value.category, (counts.get(value.category) ?? 0) + 1)
  const hidden = shown?.planned.filter((value) => on.has(value.category)).length ?? 0
  const original = pieces(paste.text, shown?.found ?? [], (value, index) => (
    <mark key={index} className="w-masking__found" data-category={value.category} data-on={on.has(value.category)}>
      {paste.text.slice(value.start, value.end)}
    </mark>
  ))
  // A value the sheet leaves open goes to the model as it is.
  const forModel = pieces(paste.text, shown?.planned ?? [], (value, index) =>
    on.has(value.category) ? (
      <span key={index} className="w-masking__placeholder">
        {value.placeholder}
      </span>
    ) : (
      paste.text.slice(value.start, value.end)
    ),
  )

  return (
    // The kit's modal window: Esc and the backdrop close it, the focus stays in it, the page behind takes no key.
    <Dialog
      open
      onClose={onClose}
      label="Review the paste"
      className="w-masking__sheet"
      data-testid="masking-sheet"
      initialFocus={(window) => window.querySelector<HTMLElement>('[data-default]')}
    >
      <div className="w-masking__sheet-top">
        <span className="w-masking__heading">Review the paste</span>
        <span className="w-masking__note" data-testid="masking-sheet-summary">
          {shown === null ? <SpinnerWords>Looking for values…</SpinnerWords> : `${lines(paste.text)} · found ${shown.found.length} · masked ${hidden}`}
        </span>
      </div>
      {shown?.ownWordsLost === undefined ? null : (
        <div className="w-masking__sheet-lost" role="status" data-testid="masking-sheet-own-words-lost">
          {`Own words were not looked for: ${shown.ownWordsLost}`}
        </div>
      )}
      <div className="w-masking__sheet-mid">
        <div className="w-masking__categories w-masking__sheet-side" role="group" aria-label="Categories of this paste">
          {CATEGORIES.filter((category) => counts.has(category)).map((category) => (
            <Checkbox key={category} className="w-masking__category" data-testid={`masking-sheet-category-${category}`} checked={on.has(category)} onCheckedChange={() => toggle(category)}>
              <span>{CATEGORY_LABELS[category]}</span>
              <span className="w-masking__count">{counts.get(category)}</span>
            </Checkbox>
          ))}
          {shown !== null && counts.size === 0 ? <span className="w-masking__note">Nothing found</span> : null}
          {shown?.error != null ? (
            <span className="w-masking__note" role="alert">
              {`The paste could not be checked: ${shown.error}`}
            </span>
          ) : null}
        </div>
        <div className="w-masking__sheet-pane">
          <span className="w-masking__note">Original, as pasted</span>
          <pre className="w-masking__sheet-text w-mono" data-testid="masking-sheet-original">
            {original}
          </pre>
        </div>
        <div className="w-masking__sheet-pane">
          <span className="w-masking__note">What the model gets</span>
          <pre className="w-masking__sheet-text w-mono" data-testid="masking-sheet-model">
            {shown === null ? null : forModel}
          </pre>
        </div>
      </div>
      <div className="w-masking__sheet-bottom">
        {refused === null ? (
          <span className="w-masking__note">The categories here are this paste's only. Esc — cancel the paste</span>
        ) : (
          <span className="w-masking__note" role="alert">
            {refused}
          </span>
        )}
        <button type="button" className="w-masking__action" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className={asIsFirst ? PRIMARY : ACTION} data-default={asIsFirst || undefined} disabled={inserting} onClick={() => void insert(new Set())}>
          Insert as is
        </button>
        <button type="button" className={asIsFirst ? ACTION : PRIMARY} data-default={!asIsFirst || undefined} disabled={inserting} onClick={() => void insert(on)}>
          Insert masked
        </button>
      </div>
    </Dialog>
  )
}
