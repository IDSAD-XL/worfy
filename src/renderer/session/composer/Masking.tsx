import { useState, type RefObject } from 'react'
import { CATEGORIES, enabledCategories, LEVELS, type MaskingCategory } from '../../../shared/masking/categories'
import { Checkbox } from '../../theme/kit/Checkbox'
import { Popover } from '../../theme/kit/Popover'
import type { ComposerItemProps } from './index'
import { CATEGORY_LABELS, LEVEL_LABELS, MASKING_OFF, maskedCounts, maskEverywhere, selectedPiece, type InputMasking, type MaskedPiece } from './masking-input'
import './masking.css'

// Masking in the input field (worfy-prompt-privacy ticket 06; the epic's spec, the part on the interface; the Masking
// prototype in docs/product/prompt-privacy, variant C for the shield, variant A for a click on a masked piece). The
// table "placeholder → value" lives in main, in the Session's Masking (src/main/agent/session/masking.ts); the state
// of the field is masking-input.ts. Every channel is `local`, so a window of a Linked machine has no shield and pastes
// as before (Session.send still masks).
//
// - A paste is masked in main before it reaches the field (MessageInput.tsx): the field, and so its draft on disk
//   (drafts.ts), holds placeholders only.
// - The shield sits on the Send button, a badge over its corner that takes no room of the send group (MessageInput.tsx):
//   the group is as wide as without it. It counts the masked values in the field, a value once, and shows no number at
//   0. Its menu: the level slider, the categories with their counts, Detect only and Preview for the model. The level,
//   categories and mode chosen there are this message's — its pastes and its send — and never the Project's
//   settings; the send takes the field back to them.
// - A click on a placeholder in the field opens its menu: Send as is (the driver gets the real value of this one, the
//   others stay masked; worfy's queue, `prompt` event and draft keep the placeholder, the agent's own transcript holds
//   the value the model got), Always mask (the value
//   goes on the Project's own word list) and its category. A selection offers Mask: the piece, wherever it stands in
//   the field outside a placeholder, becomes a placeholder of its own; a selection that cuts a placeholder offers
//   nothing.
// - The boundary hints (ticket 09, advisor's decision 8): the shield's menu ends with what Masking does not cover —
//   what the agent reads itself — and that it can miss things; the field says that an image in it is not checked and
//   that a file named with `@` is read by the agent itself (MaskingBoundary).

/** The only item on the Send button: its order does not matter. */
export const order = 10
/** On the Send button, in the send group (index.ts). */
export const line = 'send'

function ShieldIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 1.75 2.75 3.6v4.1c0 3.1 2.2 5.4 5.25 6.55 3.05-1.15 5.25-3.45 5.25-6.55V3.6L8 1.75Z" />
    </svg>
  )
}

/** The shield's menu: the level, the categories with their counts, Detect only, Preview for the model and the limits. */
function ShieldMenu({ masking, counts }: { masking: InputMasking; counts: Partial<Record<MaskingCategory, number>> }) {
  const { current } = masking
  const enabled = enabledCategories(current.level, current.categories)
  const byLevel = enabledCategories(current.level)
  // A category switched back to what the level says keeps no override, as Project settings do.
  const setCategory = (category: MaskingCategory, on: boolean): void => {
    const categories = Object.fromEntries(
      CATEGORIES.flatMap((each) => {
        const value = each === category ? (on === byLevel.has(category) ? undefined : on) : current.categories?.[each]
        return value === undefined ? [] : [[each, value]]
      }),
    )
    masking.choose(Object.keys(categories).length === 0 ? { level: current.level, mode: current.mode } : { level: current.level, categories, mode: current.mode })
  }
  const scope = masking.overridden
    ? `This message only; the Project keeps ${LEVEL_LABELS[(masking.project ?? MASKING_OFF).level]}`
    : masking.project === null
      ? 'The Session is in no Project'
      : 'As the Project settings say'
  return (
    <div className="w-masking__menu">
      <div className="w-masking__row">
        <span className="w-masking__heading">Masking level</span>
        <span data-testid="masking-level">{LEVEL_LABELS[current.level]}</span>
      </div>
      <input
        type="range"
        min={0}
        max={LEVELS.length - 1}
        step={1}
        aria-label="Masking level"
        aria-valuetext={LEVEL_LABELS[current.level]}
        value={LEVELS.indexOf(current.level)}
        onChange={(event) => masking.choose({ level: LEVELS[Number(event.target.value)] ?? 'off', mode: current.mode })}
      />
      <span className="w-masking__note" data-testid="masking-scope">
        {scope}
      </span>
      <div role="group" aria-label="Masking categories" className="w-masking__categories">
        {CATEGORIES.map((category) => (
          <Checkbox key={category} className="w-masking__category" data-category={category} checked={enabled.has(category)} onCheckedChange={(on) => setCategory(category, on)}>
            <span>{CATEGORY_LABELS[category]}</span>
            <span className="w-masking__count" data-testid="masking-category-count">
              {counts[category] ?? 0}
            </span>
          </Checkbox>
        ))}
      </div>
      <div className="w-masking__categories">
        <Checkbox checked={current.mode === 'detect'} onCheckedChange={(detect) => masking.choose({ ...current, mode: detect ? 'detect' : 'mask' })}>
          Detect only
        </Checkbox>
        <Checkbox checked={masking.preview} onCheckedChange={masking.setPreview}>
          Preview for the model
        </Checkbox>
      </div>
      <div className="w-masking__limits" data-testid="masking-limits">
        <span className="w-masking__note">Masking does not cover what the agent reads itself</span>
        <span className="w-masking__note">Masking can miss things</span>
      </div>
    </div>
  )
}

/**
 * The files a prompt names with `@` (`@src/app.ts`, `@./notes/log.txt`): the agent reads them itself, so Masking never
 * sees what is in them. A word counts when it holds a `/` or a dot followed by a letter or digit: `@anna`, `@team.` and
 * an email (no space before its `@`) are no file.
 */
function fileReferences(text: string): string[] {
  const names = [...text.matchAll(/(?:^|\s)@([^\s@]+)/gu)].map((match) => (match[1] ?? '').replace(/[.,;:!?)]+$/u, ''))
  return [...new Set(names.filter((name) => /\/|\.[\p{L}\p{N}]/u.test(name)))]
}

/**
 * The boundary hints of the input field (worfy-prompt-privacy ticket 09, advisor's decision 8): an image in the field is
 * not checked, and a file named with `@` is read by the agent itself, without Masking. Shown only while the message's
 * Masking turns a category on: with Masking off nothing is checked anyway.
 */
export function MaskingBoundary({ text, images, masking }: { text: string; images: boolean; masking: InputMasking }) {
  if (!masking.ready || enabledCategories(masking.current.level, masking.current.categories).size === 0) return null
  const files = fileReferences(text)
  const notes = [
    ...(images ? ['Images are not checked: Masking reads the text of a message only'] : []),
    ...(files.length > 0 ? [`The agent reads ${files.map((file) => `@${file}`).join(', ')} itself, without Masking`] : []),
  ]
  if (notes.length === 0) return null
  return (
    <div className="w-masking__boundary" role="note" data-testid="masking-boundary">
      {notes.map((note) => (
        <span key={note} className="w-masking__note">
          {note}
        </span>
      ))}
    </div>
  )
}

/** The shield on Send: the count of masked values in the field, and its menu. */
export default function Shield({ text, masking }: ComposerItemProps) {
  const [open, setOpen] = useState(false)
  if (masking === undefined || !masking.ready) return null
  const { total, byCategory } = maskedCounts(text, masking.reveal, masking.first)
  const name = `Masking: ${total} masked, ${LEVEL_LABELS[masking.current.level]}${masking.current.mode === 'detect' ? ', Detect only' : ''}`
  const trigger = (
    <button type="button" className="w-masking__shield" aria-label={name} title={name} data-testid="masking-shield" data-tone={total > 0 ? 'on' : 'zero'} data-mode={masking.current.mode}>
      <ShieldIcon />
      {total > 0 ? <span data-testid="masking-count">{total}</span> : null}
    </button>
  )
  return (
    <Popover open={open} onOpenChange={setOpen} trigger={trigger} label="Masking" testId="masking-menu" className="w-masking__popover" side="top" align="end" layer="dialogMenu">
      <ShieldMenu masking={masking} counts={byCategory} />
    </Popover>
  )
}

/**
 * «Mask» for a selection of the field: the piece gets its placeholder in main, and stands as it wherever it is in the
 * field outside a placeholder, in the field's text when main answers. The press keeps the field's selection (no focus
 * move). `hold` holds Send from the press until the answer, else the message goes with the open value (worfy-polish
 * ticket 432); it gives back what lets Send go.
 */
export function MaskSelection({ text, start, end, masking, update, onError, hold }: { text: string; start: number; end: number; masking: InputMasking; update: (change: (current: string) => string) => void; onError: (error: string | null) => void; hold: () => () => void }) {
  const value = selectedPiece(text, start, end)
  if (!masking.ready || value === null) return null
  return (
    <button
      type="button"
      className="w-masking__mask"
      data-testid="masking-mask-selection"
      title="Mask the selected text: the model gets a placeholder in its place"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        const release = hold()
        void masking
          .maskPiece(value)
          .then((answer) => {
            if ('error' in answer) {
              onError(answer.error)
              return
            }
            onError(null)
            update((current) => maskEverywhere(current, value, answer.placeholder))
          })
          .finally(release)
      }}
    >
      Mask
    </button>
  )
}

/**
 * The menu of a masked piece of the field (variant A of the prototype): Send as is, Always mask, its category. Keyed by
 * the placeholder where it is drawn, so another piece starts with no answer of Always mask.
 */
export function MaskedPieceMenu({ piece, masking, anchor, onClose }: { piece: MaskedPiece; masking: InputMasking; anchor: RefObject<HTMLTextAreaElement | null>; onClose: () => void }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [added, setAdded] = useState(false)
  const value = masking.values[piece.placeholder]
  const asIs = masking.reveal.has(masking.first(piece.placeholder))
  const category = piece.category === null ? 'Unknown' : CATEGORY_LABELS[piece.category]
  return (
    <Popover
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      anchor={anchor}
      label={`Masked value ${piece.placeholder}`}
      testId="masked-piece-menu"
      side="top"
      align="start"
      layer="dialogMenu"
    >
      <div className="w-masking__menu">
        <div className="w-masking__row">
          <span className="w-masking__placeholder w-mono">{piece.placeholder}</span>
          <span className="w-masking__note">{asIs ? 'Goes to the model as it is' : 'The model sees the placeholder'}</span>
        </div>
        {value === undefined ? null : (
          <span className="w-masking__value w-mono" title="The real value: it stays on this computer" data-testid="masked-piece-value">
            {value.length > 140 ? `${value.slice(0, 137)}…` : value}
          </span>
        )}
        <button type="button" className="w-masking__action" data-testid="masked-piece-as-is" onClick={() => masking.toggleReveal(piece.placeholder)}>
          {asIs ? 'Mask again' : 'Send as is'}
        </button>
        <button
          type="button"
          className="w-masking__action"
          data-testid="masked-piece-always"
          disabled={added}
          onClick={() =>
            void masking.alwaysMask(piece.placeholder).then((error) => {
              setProblem(error)
              setAdded(error === null)
            })
          }
        >
          {added ? 'Added to the own word list' : 'Always mask'}
        </button>
        <span className="w-masking__note" data-testid="masked-piece-category">
          Category: {category}
        </span>
        {problem === null ? null : (
          <span className="w-masking__note" role="alert">
            {problem}
          </span>
        )}
      </div>
    </Popover>
  )
}
