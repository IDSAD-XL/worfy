import { useContext } from 'react'
import { MaskingContext, maskedText } from './transcript-view'
import './question-card.css'

export interface AnswerOptionProps {
  /** What stands before the mark: the key that picks it, or the agent's letter; without it no room is kept. */
  sign?: string
  label: string
  description: string
  /** Several can be chosen: the mark is a square. */
  multi?: boolean
  /** The agent advises this one. */
  advised?: boolean
  /** The name and what is said of it run on as one text, for a poll: an option takes one line where they fit. Its button has `w-question__option--dense`. */
  dense?: boolean
  /** The ids find knows the name and what is said of it by (transcript-find.ts). */
  find?: { label: string; note: string }
}

/** The inside of an option's button, in the question card and in a poll (../polls/Poll.tsx): its mark, its whole name and what is said of it. */
export function AnswerOption({ sign, label, description, multi = false, advised = false, dense = false, find }: AnswerOptionProps) {
  const { shown } = useContext(MaskingContext)
  return (
    <>
      {sign === undefined ? null : (
        <span className="w-question__key w-mono" aria-hidden="true">
          {sign}
        </span>
      )}
      <span className="w-question__mark" aria-hidden="true" data-multi={multi} />
      <span className={dense ? 'w-question__label w-question__label--dense' : 'w-question__label'}>
        <span className="w-question__name">
          {find === undefined ? maskedText(label, shown) : <span data-find={find.label}>{maskedText(label, shown)}</span>}
          {dense && advised ? ' ' : null}
          {advised ? <span className="w-question__advised">Advice</span> : null}
        </span>
        {dense && description !== '' ? ' ' : null}
        {description !== '' ? <span className="w-question__description" data-find={find?.note}>{maskedText(description, shown)}</span> : null}
      </span>
    </>
  )
}
