// The strip "Check copy" (worfy-guided-acceptance ticket 06): it stands across the bottom of the second worfy a check of a screen opens in,
// under the whole window, with what to look at and the three answers of the Acceptance view. In every other worfy
// it is nothing. main says what is to be shown and takes the answer (src/main/acceptance/check-copy-side.ts); the worfy that
// started this one keeps it, and the strip goes on with the next check it names.
//
// The strip is no part of the screen that is checked: it is above every layer, and a press on it closes no menu and takes no
// focus, so the picture taken at "Something is wrong" has what the person was looking at.
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SITTING_WORDS_MAX } from '../../shared/ipc/acceptance'
import type { CheckAnswer, CheckAsk } from '../../shared/ipc/check-copy'
import { hasPreloadBridge, invoke, readableReason, subscribe, windowMachine } from '../ipc'
import { Button } from '../theme/Button'
import { Checkbox } from '../theme/kit/Checkbox'
import { ToggleGroup, ToggleGroupItem } from '../theme/kit/ToggleGroup'
import { openView } from './open-view'
import './check-strip.css'

/** What this worfy is to show; null in one that is no Check copy. */
function useAsk(): CheckAsk | null {
  const [ask, setAsk] = useState<CheckAsk | null>(null)
  useEffect(() => {
    if (!hasPreloadBridge() || windowMachine() !== null) return
    let stop: () => void = () => undefined
    try {
      stop = subscribe('checkCopy.asked', setAsk)
    } catch (error) {
      console.error('checkCopy.asked: cannot subscribe', error)
    }
    void invoke('checkCopy.ask').then((result) => {
      // An event is newer than the answer to this call.
      if (result.ok && result.value !== null) setAsk((now) => now ?? result.value)
    })
    return () => stop()
  }, [])
  return ask
}

/** A press on the strip reaches nobody else, and the focus stays where it is, but for the field of the words. */
function keepPress(event: Event): void {
  if (!(event.target instanceof Element) || event.target.closest('[data-check-strip]') === null) return
  event.stopImmediatePropagation()
  if (event.type === 'mousedown' && event.target.closest('textarea') === null) event.preventDefault()
}

export function CheckStrip() {
  const ask = useAsk()
  const strip = useRef<HTMLElement>(null)
  const [folded, setFolded] = useState(false)
  const there = ask !== null
  useLayoutEffect(() => {
    if (!there) return
    // Before the listeners of the views, which close on a press outside them.
    window.addEventListener('pointerdown', keepPress, true)
    window.addEventListener('mousedown', keepPress, true)
    // The window above the strip is what the strip leaves (shell/shell.css).
    const page = document.documentElement
    const measure = (): void => page.style.setProperty('--check-strip-height', `${strip.current?.offsetHeight ?? 0}px`)
    measure()
    const watch = new ResizeObserver(measure)
    if (strip.current !== null) watch.observe(strip.current)
    return () => {
      window.removeEventListener('pointerdown', keepPress, true)
      window.removeEventListener('mousedown', keepPress, true)
      watch.disconnect()
      page.style.removeProperty('--check-strip-height')
    }
  }, [there])
  if (ask === null) return null
  return createPortal(
    // aria-live: a window of worfy that hides the page behind it from a screen reader leaves such a place alone (theme/kit/Dialog.tsx).
    <section ref={strip} className="w-check-strip" aria-label="Check copy" aria-live="off" data-check-strip="" data-testid="check-strip">
      <Check key={ask.n} ask={ask} folded={folded} onFold={setFolded} />
    </section>,
    document.body,
  )
}

type Answer = Exclude<CheckAnswer['kind'], 'shown' | 'failed'>
const ANSWERED: Record<Answer, string> = { yes: 'Yes', wrong: 'Something is wrong', skip: 'Skipped' }

function Check({ ask, folded, onFold }: { ask: CheckAsk; folded: boolean; onFold: (folded: boolean) => void }) {
  const [view, setView] = useState<{ state: 'opening' | 'shown' } | { state: 'failed'; why: string }>({ state: 'opening' })
  /** The answer on its way, and the refusal that stood when it went: another one gives the check back. */
  const [sent, setSent] = useState<{ kind: Answer; before: number } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** "Something is wrong" was pressed: `picture` when the window was taken. */
  const [wrong, setWrong] = useState<{ picture: boolean } | null>(null)
  const [words, setWords] = useState('')
  const [step, setStep] = useState<number | null>(null)
  const [attach, setAttach] = useState(true)
  const title = useRef<HTMLHeadingElement>(null)

  const say = async (answer: CheckAnswer): Promise<void> => {
    const result = await invoke('checkCopy.say', { n: ask.n, answer })
    if (result.ok) return
    setSent(null)
    setProblem(readableReason(result.error))
  }
  const refusal = ask.refused?.seq ?? 0
  const give = (answer: Extract<CheckAnswer, { kind: Answer }>): void => {
    setProblem(null)
    setSent({ kind: answer.kind, before: refusal })
    void say(answer)
  }

  const open = useEffectEvent((signal: AbortSignal) => openView(ask.open, signal))
  const opened = useEffectEvent((why: string | null): void => {
    setView(why === null ? { state: 'shown' } : { state: 'failed', why })
    void say(why === null ? { kind: 'shown' } : { kind: 'failed', error: why })
  })
  useEffect(() => {
    // Not a button of the check before: Enter pressed once more answers nothing.
    title.current?.focus({ preventScroll: true })
    const leaving = new AbortController()
    void open(leaving.signal).then((why) => {
      if (!leaving.signal.aborted) opened(why)
    })
    return () => leaving.abort()
  }, [])

  const given = sent !== null && sent.before === refusal ? sent.kind : null
  const refused = given === null ? (problem ?? ask.refused?.text ?? null) : null
  const noSkip = given === null ? null : 'Your answer is on its way'
  const noAnswer = noSkip ?? (view.state === 'shown' ? null : 'Wait until the view is shown')
  const noSave = noAnswer ?? (words.trim() === '' ? 'Write what is wrong first' : null)

  const pressedWrong = async (): Promise<void> => {
    const taken = await invoke('checkCopy.look')
    setWrong({ picture: taken.ok && taken.value })
    onFold(false)
  }

  return (
    <>
      <div className="w-check-strip__head">
        <span className="w-check-strip__mark">Check copy</span>
        <h2 ref={title} tabIndex={-1} className="w-check-strip__title" title={ask.title} data-testid="check-title">
          {ask.title}
        </h2>
        <span className="w-acc-muted" data-testid="check-place">
          {ask.ref} · check {ask.at} of {ask.of}
        </span>
        <Button variant="link" aria-expanded={!folded} onClick={() => onFold(!folded)} data-testid="check-fold">
          {folded ? 'Show the steps' : 'Hide the steps'}
        </Button>
      </div>
      {folded ? null : (
        <div className="w-check-strip__body">
          {wrong === null ? (
            <Steps ask={ask} />
          ) : (
            <Wrong ask={ask} words={words} onWords={setWords} step={step} onStep={setStep} picture={wrong.picture ? { attach, onAttach: setAttach } : null} />
          )}
        </div>
      )}
      <div className="w-check-strip__answers" role="group" aria-label="Your answer">
        <p className="w-check-strip__state" role="status" data-testid="check-state" data-state={given === null ? view.state : 'sent'} data-fault={given === null && (refused !== null || view.state === 'failed') ? '' : undefined}>
          {given !== null ? `${ANSWERED[given]}. worfy goes on\u2026` : (refused ?? (view.state === 'failed' ? `It did not open: ${view.why}` : view.state === 'opening' ? 'Opening the view\u2026' : wrong === null ? 'Is it as the steps say?' : null))}
        </p>
        {wrong === null ? (
          <>
            <Button onClick={() => give({ kind: 'skip' })} aria-disabled={noSkip !== null} title={noSkip ?? undefined} data-testid="check-skip">
              Skip
            </Button>
            <Button variant="danger" quiet onClick={() => void pressedWrong()} aria-disabled={noAnswer !== null} title={noAnswer ?? undefined} data-testid="check-wrong">
              Something is wrong
            </Button>
            <Button variant="primary" onClick={() => give({ kind: 'yes' })} aria-disabled={noAnswer !== null} title={noAnswer ?? undefined} data-testid="check-yes">
              Yes, it is right
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => setWrong(null)} aria-disabled={noSkip !== null} title={noSkip ?? undefined} data-testid="check-back">
              Back to the check
            </Button>
            <Button variant="primary" onClick={() => give({ kind: 'wrong', words, step, picture: wrong.picture && attach })} aria-disabled={noSave !== null} title={noSave ?? undefined} data-testid="check-save">
              Save and go on
            </Button>
          </>
        )}
      </div>
    </>
  )
}

function Steps({ ask }: { ask: CheckAsk }) {
  return (
    <>
      <ol className="w-check-strip__steps" data-testid="check-steps">
        {ask.look.map((each, at) => (
          <li key={at}>
            <span className="w-sitting-look__num" aria-hidden="true">
              {at + 1}
            </span>
            <span>
              <b>{each.do}</b>
              <span className="w-sitting-look__see">{each.see}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="w-acc-muted" data-testid="check-not-real">
        This is a second worfy on made-up data. {ask.notReal}
      </p>
    </>
  )
}

interface WrongProps {
  ask: CheckAsk
  words: string
  onWords: (words: string) => void
  step: number | null
  onStep: (step: number | null) => void
  /** Null: the window could not be taken. */
  picture: { attach: boolean; onAttach: (attach: boolean) => void } | null
}

function Wrong({ ask, words, onWords, step, onStep, picture }: WrongProps) {
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])
  return (
    <>
      <label className="w-check-strip__words">
        <span className="w-acc-pane__subtitle">What is wrong?</span>
        <textarea ref={field} className="w-acc-decision__words" placeholder="In your own words" rows={2} maxLength={SITTING_WORDS_MAX} value={words} onChange={(event) => onWords(event.target.value)} data-testid="check-words" />
      </label>
      <div className="w-check-strip__with">
        {ask.look.length > 1 ? (
          <ToggleGroup aria-label="Which step is it? You may leave this open" className="w-segmented" value={step === null ? null : String(step)} onValueChange={(value: string | null) => onStep(value === null ? null : Number(value))}>
            {ask.look.map((each, at) => (
              <ToggleGroupItem key={at} value={String(at + 1)} className="w-segmented__item" title={each.do}>
                Step {at + 1}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : null}
        {picture === null ? null : (
          <Checkbox checked={picture.attach} onCheckedChange={picture.onAttach} data-testid="check-picture">
            Attach this picture
          </Checkbox>
        )}
        <span className="w-acc-muted">{picture === null ? 'Your words go into the Ticket.' : 'Your words go into the Ticket. The picture is this window as it was when you pressed; only the agent gets it.'}</span>
      </div>
    </>
  )
}
