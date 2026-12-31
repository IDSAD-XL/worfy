// Opening the Changes view of a Ticket (worfy-changes-view ticket 08; the owner's decision D1 of 2026-11-21): the diff of
// the Ticket over the whole main area, as the Pull requests view shows a PR — not a Node on the Canvas. Three entries
// open it: the button Changes on the Ticket card (canvas/actions/Changes.tsx), Open changes of the Command palette
// (palette/commands.ts), and the block of a comment on code in a sent message (session/QuotedPrompt.tsx), which also asks
// for its line. The view (ChangesView.tsx) has one button back — to the view it was opened from — and Esc does the same.
//
// What the view shows lives here, not in the Layout: the Ticket, the view to go back to, and the scope last picked for
// each Ticket, kept while the window lives (the owner's decision 3 of ticket 08: after a restart the view starts at
// All changes again). What is written there and not saved or sent is kept the same way (ChangesWriting): another Ticket
// shown unmounts the view, and its text must be there when the person comes back (worfy-polish ticket 340). Opening
// reads git only, so a read-only screen opens it too.
//
// Kept free of React and of the Node registry: the palette lives in the toolbar, which does not load the Canvas's
// modules (find/canvas-requests.ts).
import { create } from 'zustand'
import type { ChangesScope } from '../../shared/changes/types'
import type { CodeComment, CommentImage } from '../../shared/chat/quote-comments'
import type { Ticket } from '../../shared/workflow/types'
import { showsChanges } from '../canvas/ticket-card'
import { setView, useNavigation } from '../session/navigation'

/** What the Changes view shows: the Ticket. Part 2 adds a Session and a PR. */
export interface ChangesSubject {
  epic: string
  num: number
}

/** The view the button back of the Changes view returns to. */
export type ChangesBack = 'canvas' | 'session'

const ref = ({ epic, num }: ChangesSubject): string => `${epic}/${String(num).padStart(2, '0')}`

/**
 * Whether the Ticket has something for Changes to read, from the Ticket alone: the worktree branch its status came
 * from, its `Branch:` line, or work on it (a claimed Ticket has its branch) — the cards the layout gives the room of
 * the button (showsChanges of canvas/ticket-card.ts). main gives the final answer (`changes.scopes`): a Ticket whose
 * branch is gone shows that in the view.
 */
export const hasChangesSubject = (ticket: Pick<Ticket, 'state' | 'fromBranch' | 'branch'>): boolean => showsChanges(ticket)

/** The tooltip of the button and the detail of the palette row. */
export const changesTitle = (subject: ChangesSubject): string => `Open the changes of ${ref(subject)}: its diff against the base`

interface ChangesViewState {
  /** The Project of the Ticket shown; null until the view is first opened. */
  projectId: string | null
  subject: ChangesSubject | null
  back: ChangesBack
  /** Counts the openings: each one puts the focus on the view. */
  opened: number
  /** The scope last picked, by `<projectId>:<epic>/<num>`; absent — All changes. */
  scopes: Readonly<Record<string, ChangesScope>>
  /** What is written and not saved or sent yet, by the same key; absent — nothing. */
  writing: Readonly<Record<string, ChangesWriting>>
}

/** The comment in the popover of the Changes view, with the place it was opened on. */
export interface OpenComment {
  /**
   * The comment as Save keeps it, but for its text and images: the repository, the commit and the lines the popover was
   * opened on. A scope picked since does not change them; a Refresh moves them as it moves the saved comments.
   */
  comment: CodeComment
  /** `gone` — an edit of a comment that was sent or deleted meanwhile: Save adds its text as a new one. */
  kind: 'new' | 'edit' | 'gone'
  /** The file (FileEntry.key) its lines are drawn in. */
  key: string
  text: string
  images: CommentImage[]
  /** Images being read and checked. */
  reading: number
  error: string | null
  /** The text and images it opened with. */
  was: { text: string; images: number }
  /** A Refresh read its lines and did not find them. */
  lineChanged: boolean
}

/** What a Ticket's Changes view holds that is not saved or sent yet, and where it goes. */
export interface ChangesWriting {
  popover: OpenComment | null
  /** The message to the agent, in the tray's field. */
  general: string
  /** The Node of the Session «To» keeps with what is written, sent or picked; null while it follows main's default. */
  to: string | null
  /** The Session a Send of this Ticket is on its way to (sendKeyOf), null without one: it ends here, also when another Ticket was shown meanwhile. */
  sending: string | null
  /** Why the last Send did not go. */
  sendError: string | null
}

export const useChangesView = create<ChangesViewState>(() => ({ projectId: null, subject: null, back: 'canvas', opened: 0, scopes: {}, writing: {} }))

/** The key of a Ticket in `scopes` and `writing`. */
const scopeKeyOf = (projectId: string, { epic, num }: ChangesSubject): string => `${projectId}:${epic}/${num}`

/** All changes: one object, so a selector of the store gives the same value each time. */
const ALL: ChangesScope = { kind: 'all' }

/** The scope the view keeps for the Ticket; All changes when it keeps none. */
export function changesScopeFor(scopes: ChangesViewState['scopes'], projectId: string, subject: ChangesSubject): ChangesScope {
  return scopes[scopeKeyOf(projectId, subject)] ?? ALL
}

/** Keeps the scope picked for the Ticket while the window lives. */
export function setChangesScope(projectId: string, subject: ChangesSubject, scope: ChangesScope): void {
  useChangesView.setState((state) => ({ scopes: { ...state.scopes, [scopeKeyOf(projectId, subject)]: scope } }))
}

/** Nothing written: one object, as ALL. */
const NOTHING: ChangesWriting = { popover: null, general: '', to: null, sending: null, sendError: null }

/** What is written in the Ticket's view and not saved or sent. */
export function changesWritingFor(writing: ChangesViewState['writing'], projectId: string, subject: ChangesSubject): ChangesWriting {
  return writing[scopeKeyOf(projectId, subject)] ?? NOTHING
}

/** The Session of a Node, as a Send names it: the same before and after the Session reports its id. */
export const sendKeyOf = (projectId: string, nodeId: string): string => `${projectId}/${nodeId}`

/**
 * Whether a Send of any Ticket is on its way to the Session: it takes every comment the Session holds, those of the
 * other Tickets too, so none of them can be sent, changed or moved until it ends.
 */
export const isSendingTo = (writing: ChangesViewState['writing'], key: string): boolean => Object.values(writing).some((each) => each.sending === key)

/** Changes what is written in the Ticket's view, shown or not: an image read or a Send may end after another Ticket was opened. */
export function changeWriting(projectId: string, subject: ChangesSubject, change: (now: ChangesWriting) => Partial<ChangesWriting>): void {
  useChangesView.setState((state) => {
    const now = changesWritingFor(state.writing, projectId, subject)
    return { writing: { ...state.writing, [scopeKeyOf(projectId, subject)]: { ...now, ...change(now) } } }
  })
}

/**
 * Shows the Changes of the Ticket over the whole main area. `back` — the view its button back returns to: the Canvas
 * from the card and the palette, the Session view from a message of the Session view.
 */
export function openChanges(projectId: string, subject: ChangesSubject, back: ChangesBack = 'canvas'): void {
  useLineRequests.setState({ request: null })
  useChangesView.setState((state) => ({ projectId, subject: { epic: subject.epic, num: subject.num }, back, opened: state.opened + 1 }))
  setView('changes')
}

/** The button back and Esc: the view the Changes view was opened from. */
export function closeChanges(): void {
  if (useNavigation.getState().view === 'changes') setView(useChangesView.getState().back)
}

// ── a line asked for from a sent message ────────────────────────────────────

/** A line of a Ticket's diff that a block of a sent message asks Changes to show (ticket 05). */
export interface LineRequest extends ChangesSubject {
  projectId: string
  path: string
  side: 'old' | 'new'
  line: number
  seq: number
}

export const useLineRequests = create<{ request: LineRequest | null }>(() => ({ request: null }))
let lastSeq = 0

/**
 * The block of a comment on code in a sent message (session/QuotedPrompt.tsx): opens the Ticket's Changes view and
 * leaves the line for it to bring into view once its files are read (lineRequestFor). Back goes to the view the
 * message was in: the Session view, else the Canvas.
 */
export function openChangesAtLine(projectId: string, subject: ChangesSubject, at: { path: string; side: 'old' | 'new'; line: number }): void {
  const back: ChangesBack = useNavigation.getState().view === 'session' ? 'session' : 'canvas'
  openChanges(projectId, subject, back)
  lastSeq += 1
  useLineRequests.setState({ request: { projectId, epic: subject.epic, num: subject.num, ...at, seq: lastSeq } })
}

/** The line asked for the Ticket shown; null when there is none. Another opening of the view drops it. */
export function lineRequestFor(request: LineRequest | null, projectId: string, subject: ChangesSubject): LineRequest | null {
  if (request === null || request.projectId !== projectId || request.epic !== subject.epic || request.num !== subject.num) return null
  return request
}
