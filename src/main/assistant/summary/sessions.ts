// What each Session worfy runs is doing, kept in memory for the text of Summary (worfy-polish ticket 370): the last
// message given to its agent, what the agent said before and after it, the requests that wait, and the questions already
// answered with their answers. It hears the Sessions as the attention core does (SessionRegistry.observe) and reads no
// transcript, so it knows a Session from its first event since worfy started. Nothing here is written to a file or a log.
import type { AgentEvent, OpenRequestEvent, SessionState } from '../../../shared/agent/events'

/** The most characters of one text kept: it is masked whole before it is cut for the digest. */
export const NOTE_TEXT_MAX = 10_000
/** How many answered questions of one Session are kept. */
export const ANSWERED_KEEP = 5
/** How many Sessions are kept: the ones heard longest ago leave first. */
export const SESSIONS_KEEP = 200

export interface OpenRequestNote {
  id: string
  kind: 'question' | 'permission'
  /** The question, or the name of the tool that asks. */
  text: string
}

export interface AnsweredNote {
  question: string
  /** Null: the person declined to answer. */
  answer: string | null
  at: number
}

export interface SessionNote {
  id: string
  projectId: string | null
  cwd: string | null
  state: 'works' | 'ended' | 'error' | 'closed'
  /** The last message given to the agent: the person's, or worfy's for a Run or a Schedule. */
  asked: string | null
  saidBefore: string | null
  /** The last words of the turn before, when the agent began this one by itself (a background task of it ended, ADR-0029). */
  saidLast: string | null
  /** Whether the agent began this turn by itself. */
  byItself: boolean
  /** What the agent said last in this turn. */
  said: string | null
  open: OpenRequestNote[]
  /** What the person answered since the agent last spoke. */
  settled: AnsweredNote[]
  answered: AnsweredNote[]
  /** The time of its last change. */
  at: number
}

export interface NotedSessions {
  observe(sink: (sessionId: string, event: AgentEvent) => void): () => void
  list(): readonly { sessionId: string; cwd: string; state: SessionState }[]
  find(sessionId: string): { openRequests(): OpenRequestEvent[] } | undefined
  /** worfy quits: what the Sessions send now is the quit, not news. */
  isDeparting?(): boolean
}

export interface SessionNotesDeps {
  sessions: NotedSessions
  projectOf(cwd: string): string | null
  now(): number
  /** Told of a change a text may tell of: not of each piece an agent writes. */
  changed(): void
}

const FRESH = { asked: null, saidBefore: null, saidLast: null, byItself: false, said: null, open: [], settled: [], answered: [] } satisfies Partial<SessionNote>

const kept = (text: string): string => text.slice(0, NOTE_TEXT_MAX)

function requestNotes(event: OpenRequestEvent): OpenRequestNote[] {
  if (event.type === 'permission_request') return [{ id: event.requestId, kind: 'permission', text: event.toolName }]
  return event.questions.map((each) => ({ id: event.requestId, kind: 'question', text: kept(each.question) }))
}

/** The answer to `question`; a question cut at NOTE_TEXT_MAX is found by its beginning. */
function answerOf(answers: Readonly<Record<string, string>>, question: string): string {
  return Object.entries(answers).find(([asked]) => kept(asked) === question)?.[1] ?? ''
}

export class SessionNotes {
  private readonly notes = new Map<string, SessionNote>()

  constructor(private readonly deps: SessionNotesDeps) {}

  list(): readonly SessionNote[] {
    return [...this.notes.values()]
  }

  /** Follows the Sessions from now on, the ones that run already included; answers the function that stops it. */
  start(): () => void {
    for (const info of this.deps.sessions.list()) {
      if (info.state === 'closed') continue
      const note = this.of(info.sessionId)
      this.place(note, info.cwd)
      note.state = info.state === 'busy' || info.state === 'needs_permission' ? 'works' : info.state === 'error' ? 'error' : 'ended'
      note.open = this.openNow(info.sessionId)
    }
    return this.deps.sessions.observe((id, event) => {
      if (this.deps.sessions.isDeparting?.() !== true && this.take(id, event)) this.deps.changed()
    })
  }

  /** What the Session waits an answer to now: a request of a Subagent in the background outlives the turn (worfy-polish ticket 417). */
  private openNow(id: string): OpenRequestNote[] {
    return (this.deps.sessions.find(id)?.openRequests() ?? []).flatMap(requestNotes)
  }

  private of(id: string): SessionNote {
    let note = this.notes.get(id)
    if (note === undefined) {
      note = { id, projectId: null, cwd: null, state: 'ended', ...FRESH, at: this.deps.now() }
      if (this.notes.size >= SESSIONS_KEEP) this.notes.delete([...this.notes.values()].reduce((a, b) => (b.at < a.at ? b : a)).id)
      this.notes.set(id, note)
    }
    return note
  }

  private place(note: SessionNote, cwd: string): void {
    if (note.cwd === cwd && note.projectId !== null) return
    note.cwd = cwd
    note.projectId = this.deps.projectOf(cwd)
  }

  /**
   * The state alone tells of a turn Claude Code begins by itself: no message comes before it (ADR-0029). A turn of a
   * message is known from its `prompt` already, and the end of a turn from its `result`.
   */
  private turn(id: string, state: SessionState, at: number): boolean {
    const note = this.of(id)
    const works = note.state === 'works'
    if (state === 'busy' && !works) Object.assign(note, { state: 'works', byItself: true, saidLast: note.said ?? note.saidLast, said: null, settled: [], at })
    else if (state === 'idle' && works) Object.assign(note, { state: 'ended', open: this.openNow(id), at })
    else return false
    return true
  }

  /** Takes an event; answers whether it is news for the text. */
  private take(id: string, event: AgentEvent): boolean {
    if (event.type === 'renamed') {
      const note = this.of(event.from)
      this.notes.delete(event.from)
      const anew = event.newConversation === true
      this.notes.set(id, anew ? { ...note, id, ...FRESH } : { ...note, id })
      return anew
    }
    if (event.type === 'init') {
      // The first message of a new Session comes before its folder is known: only now can the text tell of it.
      const note = this.of(id)
      const unplaced = note.projectId === null
      this.place(note, event.cwd)
      return unplaced && note.projectId !== null
    }
    if (event.type === 'text') {
      if (event.parentToolUseId === null && !event.synthetic && event.text.trim() !== '') Object.assign(this.of(id), { said: kept(event.text), settled: [] })
      return false
    }
    const at = event.at ?? this.deps.now()
    const change = (fields: Partial<SessionNote>): true => {
      Object.assign(this.of(id), fields, { at })
      return true
    }
    switch (event.type) {
      case 'prompt': {
        const note = this.of(id)
        return change({ state: 'works', saidBefore: note.said ?? note.saidLast ?? note.saidBefore, saidLast: null, byItself: false, said: null, settled: [], asked: kept(event.text) })
      }
      case 'question_request':
      case 'permission_request':
        return change({ open: [...this.of(id).open, ...requestNotes(event)] })
      case 'permission_resolved':
        return change({ open: this.of(id).open.filter((each) => each.id !== event.requestId) })
      case 'question_resolved': {
        const note = this.of(id)
        const mine = event.outcome === 'cancelled' ? [] : note.open.filter((each) => each.id === event.requestId)
        const done = mine.map((each): AnsweredNote => ({ question: each.text, answer: event.outcome === 'declined' ? null : kept(answerOf(event.answers, each.text)), at }))
        return change({ open: note.open.filter((each) => each.id !== event.requestId), settled: [...note.settled, ...done], answered: [...note.answered, ...done].slice(-ANSWERED_KEEP) })
      }
      case 'result':
        return change({ state: event.isError ? 'error' : 'ended', open: this.openNow(id) })
      case 'state':
        if (event.state === 'error') return change({ state: 'error', open: [] })
        if (event.state === 'closed') return change({ state: 'closed', open: [] })
        return this.turn(id, event.state, at)
      default:
        return false
    }
  }
}
