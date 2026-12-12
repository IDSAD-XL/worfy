// What a panel with the switch `Transcript | Sequence` (ViewSwitch.tsx, worfy-agent-turn ticket 05) keeps: which of
// the two it shows, and «Show in Transcript» of a step — back to the Transcript, with the row of the call brought into
// view (the Transcript's `jump`) and lit for a moment. The panel's other jumps (the quote comments', QuoteComments.tsx)
// go on as before: the newer of the two is the one the Transcript gets.
//
// A panel opened on a turn (OpenedTurn, worfy-agent-turn ticket 08 — Run history's Links, Work track's Span panel)
// switches to Sequence and aims the view at that moment once per ask: the person's own choices after it stay.
import { useCallback, useRef, useState } from 'react'
import { backFromTurn, type OpenedTurn } from '../session/navigation'
import type { TranscriptJump } from '../session/Transcript'
import type { SequenceAim } from './SequenceView'
import type { SessionMode } from './ViewSwitch'

/** How long the row of a call shown from the Sequence view stays lit, ms. */
export const SHOWN_MS = 1600

export interface SessionModeState {
  mode: SessionMode
  setMode: (mode: SessionMode) => void
  /** The jump the Transcript gets. */
  jump: TranscriptJump | null
  /** Its onJump: a call's row is lit here, any other jump goes to `onOther`. */
  onJump: (row: HTMLElement, jump: TranscriptJump) => void
  /** «Show in Transcript» of the call `toolUseId`. */
  showInTranscript: (toolUseId: string) => void
  /** The moment of a turn the Sequence view is to show, until it did (`aimed`); null — none asked. */
  aim: SequenceAim | null
  aimed: () => void
}

/** «Back» of the Sequence view of a Session opened on `turn` in Project `projectId`; undefined — nowhere to go back to. */
export function turnBack(projectId: string, turn: OpenedTurn | undefined): { name: string; onBack: () => void } | undefined {
  const back = turn?.back
  return back === undefined ? undefined : { name: back.name, onBack: () => backFromTurn(projectId) }
}

/** Lights the row of a call brought into view, and keeps it in the middle of the log. */
export function showCallRow(row: HTMLElement): void {
  row.scrollIntoView?.({ block: 'center' })
  row.setAttribute('data-sequence-shown', '')
  setTimeout(() => row.removeAttribute('data-sequence-shown'), SHOWN_MS)
}

/** `other`: the panel's own jump and its handler, or none; `turn`: the turn the panel was opened on, or none. */
export function useSessionMode(other: { jump: TranscriptJump | null; onJump: (row: HTMLElement, jump: TranscriptJump) => void } | null = null, turn?: Pick<OpenedTurn, 'at' | 'seq'>): SessionModeState {
  const [mode, setMode] = useState<SessionMode>('transcript')
  // A new ask of a turn: Sequence, aimed at its moment.
  const [aim, setAim] = useState<SequenceAim | null>(null)
  const [seenTurn, setSeenTurn] = useState<number | null>(null)
  if (turn !== undefined && turn.seq !== seenTurn) {
    setSeenTurn(turn.seq)
    setAim({ at: turn.at, seq: turn.seq })
    setMode('sequence')
  }
  const aimed = useCallback(() => setAim(null), [])
  const otherJump = other?.jump ?? null
  // A new jump of the panel's own (a quote's «Show it») goes to the Transcript: in Sequence it would land in the hidden
  // log, so the panel goes back to the Transcript, as «Show in Transcript» does.
  const [seenOther, setSeenOther] = useState(otherJump)
  if (otherJump !== seenOther) {
    setSeenOther(otherJump)
    if (otherJump !== null) setMode('transcript')
  }
  // The call's jump, and the panel's own jump when it was asked for: a newer one of those wins.
  const [call, setCall] = useState<{ jump: TranscriptJump; over: TranscriptJump | null } | null>(null)
  // Negative: never the `seq` of a quote's jump, which counts up from 1.
  const seq = useRef(0)
  const showInTranscript = useCallback(
    (toolUseId: string) => {
      seq.current -= 1
      setCall({ jump: { seq: seq.current, toolUseId }, over: otherJump })
      setMode('transcript')
    },
    [otherJump],
  )
  const onOther = other?.onJump
  const onJump = useCallback((row: HTMLElement, jump: TranscriptJump) => (jump.toolUseId !== undefined ? showCallRow(row) : onOther?.(row, jump)), [onOther])
  return { mode, setMode, jump: call !== null && call.over === otherJump ? call.jump : otherJump, onJump, showInTranscript, aim, aimed }
}
