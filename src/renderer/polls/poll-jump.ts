// A press in Needs you brings the poll it speaks of into view (worfy-live-blocks ticket 06): the chat of the Session goes to
// its last poll that is open, by the jump the comments on quotes use (Transcript.tsx). A poll that is folded or gone leaves
// the chat where it opens.
import { useCallback, useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import type { EarlierControl, TranscriptJump } from '../session/Transcript'
import { isOpen, pollDraft, pollKey } from './poll-store'
import type { PollsHere } from './polls'

/** How long a chat that opens may take to read its history: a poll that shows later is not what was pressed for. */
const WAITS_MS = 10_000

interface PollAsk {
  sessionId: string
  seq: number
}

const usePollAsk = create<{ ask: PollAsk | null }>(() => ({ ask: null }))
let asks = 0

/** The chat of the live Session `sessionId` is to show its open poll, once it has it. */
export function showPoll(sessionId: string): void {
  asks += 1
  const ask = { sessionId, seq: asks }
  usePollAsk.setState({ ask })
  setTimeout(() => done(ask.seq), WAITS_MS)
}

/** The ask `seq` was answered, or is too old. */
const done = (seq: number): void => usePollAsk.setState(({ ask }) => (ask?.seq === seq ? { ask: null } : {}))

/** The anchor of the last poll that shows its questions; null: none does. */
function openPoll({ polls, session }: PollsHere): string | null {
  return [...polls].findLast(([anchor, { state }]) => isOpen(state, pollDraft(pollKey(session, anchor))))?.[0] ?? null
}

interface Jumps {
  jump: TranscriptJump | null
  onJump: (row: HTMLElement, jump: TranscriptJump) => void
}

/**
 * The jumps of a chat, `other`, and the one to its poll; the newer of the two is the one the Transcript gets. `earlier`: the
 * messages before those the chat has. `past`: where those begin in the file, which opening of the file they are of, and
 * whether an earlier visit left them: a poll of theirs may be answered by now, so the ask waits for this visit's opening.
 */
export function usePollJump(polls: PollsHere | null, other: Jumps, earlier: EarlierControl | undefined, past: { earlier: number | null; opening?: number; kept?: true }): Jumps {
  const { jump: otherJump, onJump: onOther } = other
  const ask = usePollAsk((state) => state.ask)
  const [mine, setMine] = useState<{ ask: number; jump: TranscriptJump; over: TranscriptJump | null } | null>(null)
  const isAsked = ask !== null && polls !== null && past.kept !== true && ask.sessionId === polls.sessionId && ask.seq !== mine?.ask
  // The agent may have written much since it asked: read on until a poll comes. The last one is the only one that may be open.
  const readsOn = isAsked && polls.polls.size === 0 && earlier?.loading === false
  const load = useRef(earlier?.load)
  useEffect(() => {
    load.current = earlier?.load
  })
  // Where it was read from last: a read that failed, or brought nothing, is not begun again by the same press. A chat that
  // was open before shows what it had until its file is opened again, and reads nothing till then: so it is once for each opening.
  const readFrom = useRef('')
  const place = `${ask?.seq} ${past.opening} ${past.earlier}`
  useEffect(() => {
    if (!readsOn || readFrom.current === place) return
    readFrom.current = place
    load.current?.()
  }, [readsOn, place])
  if (isAsked) {
    const anchor = openPoll(polls)
    // Between the whole numbers: never the `seq` of a jump of the comments, nor of a call (session-mode.ts).
    if (anchor !== null) setMine({ ask: ask.seq, jump: { seq: ask.seq + 0.5, anchor }, over: otherJump })
  }
  const answered = mine?.ask
  useEffect(() => {
    if (answered !== undefined) done(answered)
  }, [answered])
  const jump = mine !== null && mine.over === otherJump ? mine.jump : otherJump
  const onJump = useCallback(
    (row: HTMLElement, to: TranscriptJump) => {
      if (to.seq % 1 === 0) return onOther(row, to)
      ;(row.querySelector('.w-poll') ?? row).scrollIntoView?.({ block: 'start' })
    },
    [onOther],
  )
  return { jump, onJump }
}
