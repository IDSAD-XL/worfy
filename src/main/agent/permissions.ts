// Permission requests of one Session (ticket 21), in worfy's neutral terms (worfy-multi-vendor
// ticket 14, ADR-0094 item 2). A Vendor's driver turns its agent's request into a `PermissionAsk`
// with the options the Vendor offers — Claude Code's canUseTool becomes Allow / Always allow / Deny
// (src/main/vendors/claude/session.ts) — and the gate opens it as a `permission_request` event and
// waits for the user's answer from the transcript (`agent.permission`: the id of an option):
//
// - an option of kind `allow` lets this one request through;
// - an option of kind `allow_always` lets it through, and every later request of the same key in
//   this Session without asking; requests of the same key already open are answered with it too. The
//   key is what the driver says the answer remembers (`remember` of the request), else the subject:
//   Claude's "Always allow" remembers the tool and its command, file or host (worfy-polish ticket 253),
//   Codex's subject is the command or the files already. A request whose `remember` is null (Claude Code
//   says "Always allow" must not be offered, or the call has nothing to remember, ticket 256) always waits
//   for its own answer, and that answer is not kept. The list lives here, in main's memory, on
//   the Session's own gate: it is never written to a settings file, never given to another Session,
//   and a Session started again (a restart of worfy, Resume) starts with an empty one. A crash of
//   the agent does not end the Session: the process the next send starts (session.ts, begin())
//   keeps the list, as the card's "until this Session ends" says;
// - an option of kind `deny` refuses it; the driver tells its agent the user refused.
//
// A tool of an MCP server is remembered with the server its name led to (`server` of the request, worfy-polish ticket
// 334). After a Restart the name may lead to another one: an Integration of worfy yields its name to a server of Claude
// Code. The first request that finds it so makes the gate forget every answer for that name, says so in one line, and
// is asked about like any other.
//
// A Product Session's write outside its folder (worfy-polish ticket 82, `productWrite` of the request)
// is asked the same way, but its `allow_always` option ("Always allow in <folder>") goes to the
// Project's list in its settings, which the driver keeps: the gate neither answers it from this list
// nor adds its key here, and an `allow_always` answer to another request never answers it.
//
// A request nobody answered is cancelled when the turn is interrupted, when the conversation is cleared, when the
// Session closes or its agent dies (cancelAll), and when the Vendor withdraws it itself (the request's signal). The end
// of a turn cancels the turn's own requests alone (cancelOf, worfy-polish ticket 408): one of a Subagent in the
// background (`agent` of the request) goes on waiting, and ends with its Subagent; the Session says when that is over.
//
// Questions with answer options (Claude Code's AskUserQuestion tool, worfy-ui ticket 17) come the
// same way: the gate opens them as a `question_request` instead and waits for `answerQuestion`;
// "Decline" declines them. A question never offers "Always allow", and an `allow_always` answer to
// another request never answers one. Interrupt, close and the Vendor's own withdrawal cancel it like
// any request.
//
// An unattended Session (worfy-daily ticket 02, session-settings.ts) reaches the gate only with a
// parked request (worfy-auto-approve ticket 07, src/main/agent/auto-approve/park.ts): one the approval
// policy left to the owner in On; every other request its driver answers at once (SessionStart.unattended).
// A parked request answers one tool call only: the `allow_always` list neither answers it nor is
// answered by it, and releaseParked (a stop of the run) cancels the parked requests alone.
//
// Auto-approval All (worfy-polish ticket 497; ADR-0098, Amendment 2026-12-26) is answered here, the one place every
// permission request of either Vendor passes, attended or not: ask() begins with approveAll(), and the drivers ask it
// before they answer for an unattended Session. The mode is read at each request through `allApproved`, which the Session
// gives (Session.allApproved). The answer is the request's own `allow` option, told as an `auto_approval` event; nothing
// opens, nothing is remembered. A question and a request marked `choice` go to the person as before. approveOpen()
// answers the requests that wait when the mode is turned on.
//
// The "yes" to a request that was open goes to the agent only after `beforeYes` (worfy-polish ticket 504): the record of
// live Sessions names the calls that wait for their permission as not started (live-sessions.ts), and the call must be out
// of it on the disk before it can start, or a crash right after the answer would call a command that runs one that never
// began. That may take some seconds while another program holds the file; an Interrupt, a close, the Vendor's withdrawal
// and the quit end the wait at once, as a cancel. When it fails for good the call does not start and the turn goes on:
// the agent is refused with true words (NOT_STARTED), and a notice tells the person.
import { randomUUID } from 'node:crypto'
import type { AgentEvent, OpenRequestEvent, PermissionOption } from '../../shared/agent/events'
import { APPROVE_ALL_RULE } from '../../shared/agent/auto-approval'
import { formatAnswers, type Question, type QuestionPick } from '../../shared/agent/questions'
import { visible } from '../../shared/visible'
import type { SessionBeforeYes } from './session/types'
import { NOT_STARTED, type AskServer, type PermissionAsk, type PermissionAsker, type PermissionPick, type QuestionAsk, type QuestionReply } from '../vendors/session'
import { fileToolField } from './tool-targets'

// shortcut: Claude Code's canUseTool types stay importable from here for their importers (options.ts,
// fake-query.ts, src/main/projects/connect.ts); redo when worfy-multi-vendor ticket 16 moves those
// files into the Claude driver.
export type { CanUseToolHandler, PermissionAnswer, PermissionRequestOptions } from './session/types'

/** How an open request ended: an option picked, questions answered or declined, or cancelled. */
type Outcome = { kind: 'option'; id: string } | { kind: 'answers'; answers: Record<string, string> } | { kind: 'declined' } | { kind: 'cancelled' }

/**
 * The `agent` of a request worfy cannot match to the thread that asked: not the main thread's, whose turn cannot end
 * with a call of its own open, and no id of a Subagent. It waits as long as any Subagent may live. Shown to no one.
 */
export const UNKNOWN_AGENT = 'worfy:unknown-agent'

/** What an approval of mode All is told of the call: its shell command, and the files it writes. No argument of an MCP tool. */
function approvedCall({ toolName, input }: PermissionAsk): { command: string | null; targets: string[] } {
  if (toolName.startsWith('mcp') || typeof input !== 'object' || input === null) return { command: null, targets: [] }
  const { command, changes, [fileToolField(toolName) ?? '']: file } = input as Record<string, unknown>
  // Codex's fileChange: a path for each change, and the new one of a file that moves.
  const paths = (Array.isArray(changes) ? changes : []).flatMap((change: { path?: unknown; kind?: { move_path?: unknown } } | null) => [change?.path, change?.kind?.move_path])
  return { command: typeof command === 'string' ? command : null, targets: [file, ...paths].filter((path) => typeof path === 'string') }
}

interface Pending {
  /** What an `allow_always` answer to it remembers: `remember` of the request, else its subject; null: nothing, and none remembered answers it. */
  key: string | null
  /** The MCP server the tool's name led to when it was asked; undefined for any other request. */
  server: AskServer | undefined
  /** The Subagent that asked (PermissionAsk.agent); null: the main thread. */
  agent: string | null
  /** A request the approval policy parked for the owner. */
  parked: boolean
  /** A Product Session's write outside its folder: the list of this gate neither answers it nor learns from it. */
  productWrite: boolean
  options: readonly PermissionOption[]
  /** The permission request itself; null for a question request. */
  ask: PermissionAsk | null
  /** The questions of a question request; null for a permission request. */
  questions: Question[] | null
  /** The event that opened it, for a window that did not see it go out (openRequests). */
  request: OpenRequestEvent
  settle(outcome: Outcome): void
}

/** An answer the gate keeps: the id of its option, and the MCP server it was given for. */
interface Remembered {
  optionId: string
  server: AskServer | undefined
}

/** The line a person reads when worfy asks again about a name it had an answer for. */
export const asksAgain = (now: AskServer, before: AskServer): string =>
  `worfy asks again about the tools of ${now.name}: that name now leads to ${now.title}. "Always allow" was given for ${before.title}.`

/** Longest name of a call in the line below. */
const CALL_SHOWN_MAX = 120

/** The line a person reads when the call they allowed was not started. */
export function notStartedText(request: PermissionAsk): string {
  const [line = ''] = (approvedCall(request).command ?? request.toolName).trim().split(/\r?\n/u)
  const call = visible(line.length > CALL_SHOWN_MAX ? `${line.slice(0, CALL_SHOWN_MAX)}…` : line)
  return `worfy did not start "${call}", though you allowed it: it could not save its record of this Session to the disk. Another program may hold the file, or the disk is full. Nothing was run, and the turn goes on: the agent can ask for it again.`
}

const CANCELLED: Outcome = { kind: 'cancelled' }

export class PermissionGate implements PermissionAsker {
  /** Keys (PermissionAsk.remember, else the subject) the user answered with an `allow_always` option in this Session, and what was answered. */
  private readonly remembered = new Map<string, Remembered>()
  private readonly open = new Map<string, Pending>()
  /** Each "yes" the agent has not got yet (held): who asked, and how to cancel it. */
  private readonly passing = new Set<{ agent: string | null; parked: boolean; cancel(): void }>()

  /**
   * `emit` gets the request and resolution events; `changed` is called with the number of open
   * requests each time it changes, so the Session can show `needs_permission`. `beside`: whether the main thread
   * goes on while the Subagent `agent` waits (worfy-polish ticket 413); the request's event says it (`background`).
   * `allApproved`: whether Auto-approval of the Session's Project is All now, asked at each request (worfy-polish ticket 497).
   * `beforeYes`: what must be done before the call of an answered request may start (worfy-polish ticket 504).
   */
  constructor(
    private readonly emit: (event: AgentEvent) => void,
    private readonly changed: (pending: number) => void,
    private readonly beside: (agent: string) => boolean = () => false,
    private readonly allApproved: () => boolean = () => false,
    private readonly beforeYes: SessionBeforeYes = () => null,
  ) {}

  /** What the event of a request of `agent` says of the turn: nothing unless it goes on without the answer. */
  private background(agent: string | null | undefined): { background?: true } {
    return typeof agent === 'string' && this.beside(agent) ? { background: true } : {}
  }

  /** Open requests. */
  get pending(): number {
    return this.open.size
  }

  /** Whether `named` names an open request: by the Subagent that asked (null: the main thread) and the request's id. */
  some(named: (agent: string | null, requestId: string) => boolean): boolean {
    return [...this.open].some(([requestId, { agent }]) => named(agent, requestId))
  }

  /** Open requests the approval policy parked for the owner. */
  get parked(): number {
    let count = 0
    for (const pending of this.open.values()) if (pending.parked) count += 1
    return count
  }

  /**
   * The events of the requests still open, oldest first (worfy-product-session ticket 30): a window that
   * opened or reloaded after a request went out has no event to draw its card from, while the Session
   * stands at `needs_permission`; the view asks for these (`agent.requests`).
   */
  openRequests(): OpenRequestEvent[] {
    return [...this.open.values()].map((pending) => pending.request)
  }

  /** The keys an `allow_always` answer covers in this Session (Claude: the tool and its command, file or host). */
  alwaysAllowed(): string[] {
    return [...this.remembered.keys()]
  }

  readonly approveAll = (request: PermissionAsk): string | null => {
    if (request.choice === true || request.signal.aborted) return null
    const allow = request.options.find((option) => option.kind === 'allow')
    if (allow === undefined || !this.allApproved()) return null
    const { agent } = request
    this.emit({
      type: 'auto_approval',
      mode: 'all',
      outcome: 'allow',
      rule: APPROVE_ALL_RULE,
      tool: request.toolName,
      ...approvedCall(request),
      ...(typeof agent === 'string' && agent !== UNKNOWN_AGENT ? { agent } : {}),
      ...(request.toolUseId === null || request.toolUseId === '' ? {} : { toolUseId: request.toolUseId }),
      ...(request.productWrite === undefined ? {} : { productWrite: request.productWrite }),
    })
    return allow.id
  }

  /** Answers the open requests mode All covers (approveAll), after the mode was turned on; questions and choices stay open. */
  approveOpen(): void {
    for (const [requestId, { ask }] of [...this.open]) {
      const id = ask === null ? null : this.approveAll(ask)
      if (id !== null) this.settle(requestId, { kind: 'option', id })
    }
  }

  readonly ask = (request: PermissionAsk): Promise<PermissionPick> => {
    const approved = this.approveAll(request)
    if (approved !== null) return Promise.resolve(approved)
    const parked = request.parked !== undefined
    const productWrite = request.productWrite !== undefined
    const key = request.remember === undefined ? request.subject : request.remember
    const remembered = parked || productWrite || key === null ? undefined : this.remembered.get(key)
    const moved = remembered !== undefined && remembered.server?.integration !== request.server?.integration
    if (remembered !== undefined && !moved) return Promise.resolve(remembered.optionId)
    const { signal } = request
    if (signal.aborted) return Promise.resolve(null)
    if (moved) this.forgetServer(remembered.server, request.server)
    const requestId = randomUUID()
    const opened: OpenRequestEvent = {
      type: 'permission_request',
      requestId,
      subject: request.subject,
      toolName: request.toolName,
      toolUseId: request.toolUseId,
      input: request.input,
      title: request.title,
      description: request.description,
      blockedPath: request.blockedPath,
      suggestions: request.suggestions,
      options: request.options.map((option) => ({ ...option })),
      ...(request.parked === undefined ? {} : { parked: { rule: request.parked.rule, targets: [...request.parked.targets] } }),
      ...(request.productWrite === undefined ? {} : { productWrite: { ...request.productWrite } }),
      ...this.background(request.agent),
      ...(request.begun === undefined ? {} : { begun: request.begun }),
      ...(request.reason === undefined ? {} : { reason: request.reason }),
    }
    return new Promise<PermissionPick>((resolve) => {
      const onAbort = () => this.settle(requestId, CANCELLED)
      this.open.set(requestId, {
        key,
        server: request.server,
        agent: request.agent ?? null,
        parked,
        productWrite,
        options: request.options,
        ask: request,
        questions: null,
        request: opened,
        settle: (outcome) => {
          signal.removeEventListener('abort', onAbort)
          const picked = outcome.kind === 'option' ? outcome.id : null
          this.emit({ type: 'permission_resolved', requestId, decision: picked ?? 'cancelled' })
          const yes = picked !== null && request.options.find((option) => option.id === picked)?.kind !== 'deny'
          resolve(yes ? this.held(request, picked) : picked)
        },
      })
      signal.addEventListener('abort', onAbort, { once: true })
      this.emit(opened)
      this.changed(this.open.size)
    })
  }

  /** The "yes" `picked` once the call may start: null when it was cancelled meanwhile, NOT_STARTED when it may not. */
  private held(request: PermissionAsk, picked: string): PermissionPick | Promise<PermissionPick> {
    const { signal } = request
    const over = new AbortController()
    const before = this.beforeYes(request.toolUseId, over.signal)
    if (before === null) return picked
    return new Promise((resolve) => {
      const end = (pick: PermissionPick): void => {
        // The first end counts: an answer after a cancel comes too late, as one to a request that is gone.
        if (!this.passing.delete(yes)) return
        signal.removeEventListener('abort', yes.cancel)
        resolve(pick)
      }
      const yes = {
        agent: request.agent ?? null,
        parked: request.parked !== undefined,
        cancel: (): void => {
          over.abort()
          end(null)
        },
      }
      const failed = (): void => {
        if (!this.passing.has(yes)) return
        this.emit({ type: 'notice', kind: 'notification', text: notStartedText(request) })
        end(NOT_STARTED)
      }
      this.passing.add(yes)
      signal.addEventListener('abort', yes.cancel, { once: true })
      if (signal.aborted) return yes.cancel()
      before.then(
        (may) => (may === 'go' ? end(picked) : may === 'cancel' ? end(null) : failed()),
        (error: unknown) => {
          console.error('[agent] a permission was not passed on: what comes before it failed', error)
          failed()
        },
      )
    })
  }

  readonly askQuestions = (request: QuestionAsk): Promise<QuestionReply> => {
    const { signal, questions } = request
    if (signal.aborted) return Promise.resolve({ outcome: 'cancelled' })
    const requestId = randomUUID()
    const opened: OpenRequestEvent = { type: 'question_request', requestId, toolUseId: request.toolUseId, questions, ...this.background(request.agent) }
    return new Promise<QuestionReply>((resolve) => {
      const onAbort = () => this.settle(requestId, CANCELLED)
      this.open.set(requestId, {
        key: null,
        server: undefined,
        agent: request.agent ?? null,
        parked: false,
        productWrite: false,
        options: [],
        ask: null,
        questions,
        request: opened,
        settle: (outcome) => {
          signal.removeEventListener('abort', onAbort)
          const reply: QuestionReply =
            outcome.kind === 'answers' ? { outcome: 'answered', answers: outcome.answers } : outcome.kind === 'declined' ? { outcome: 'declined' } : { outcome: 'cancelled' }
          this.emit({ type: 'question_resolved', requestId, outcome: reply.outcome, answers: reply.outcome === 'answered' ? reply.answers : {} })
          resolve(reply)
        },
      })
      signal.addEventListener('abort', onAbort, { once: true })
      this.emit(opened)
      this.changed(this.open.size)
    })
  }

  /**
   * The user's answer to an open request: the id of one of its options. False when the request is
   * no longer open (answered, cancelled, or never made). An option the request does not offer
   * throws, and so does a question, leaving the request open.
   */
  answer(requestId: string, optionId: string): boolean {
    const pending = this.open.get(requestId)
    if (pending === undefined) return false
    if (pending.questions !== null) throw new Error('This request is a question: answer it with its options')
    const option = pending.options.find((each) => each.id === optionId)
    if (option === undefined) throw new Error(`This request does not offer "${optionId}"`)
    this.settle(requestId, { kind: 'option', id: optionId })
    if (option.kind === 'allow_always' && !pending.productWrite && pending.key !== null) {
      this.remembered.set(pending.key, { optionId, server: pending.server })
      // Other requests of the same key already open (parallel Subagents) are covered too: a new
      // request of it would go through without asking, so these do not wait for an answer either.
      for (const [otherId, other] of [...this.open]) {
        if (other.questions === null && !other.parked && !other.productWrite && other.key === pending.key) this.settle(otherId, { kind: 'option', id: optionId })
      }
    }
    return true
  }

  /**
   * The user's answer to an open question request: one pick per question, in the questions' order,
   * or null for "Decline". False when the request is no longer open. Throws, leaving the request
   * open, for a request that is no question and for picks that do not answer every question with
   * its own options (formatAnswers).
   */
  answerQuestion(requestId: string, picks: readonly QuestionPick[] | null): boolean {
    const pending = this.open.get(requestId)
    if (pending === undefined) return false
    if (pending.questions === null) throw new Error('This request is not a question')
    if (picks === null) {
      this.settle(requestId, { kind: 'declined' })
      return true
    }
    this.settle(requestId, { kind: 'answers', answers: formatAnswers(pending.questions, picks) })
    return true
  }

  /** Cancels the parked requests alone: the run that parked them is stopping (orchestrator.ts, setUnattended). */
  releaseParked(): void {
    for (const [requestId, pending] of [...this.open]) {
      if (pending.parked) this.settle(requestId, CANCELLED)
    }
    for (const yes of [...this.passing]) if (yes.parked) yes.cancel()
  }

  /** Cancels each "yes" the agent has not got yet; the open requests stay. */
  dropYes(): void {
    for (const yes of [...this.passing]) yes.cancel()
  }

  /** Cancels every open request: the turn was interrupted, the conversation cleared, or the Session is closing or died. */
  cancelAll(): void {
    this.cancelOf(() => true)
  }

  /** Cancels the open requests of those `over` names: a Subagent by its id, null for the main thread. */
  cancelOf(over: (agent: string | null) => boolean): void {
    for (const [requestId, pending] of [...this.open]) {
      if (over(pending.agent)) this.settle(requestId, CANCELLED)
    }
    for (const yes of [...this.passing]) if (over(yes.agent)) yes.cancel()
  }

  /** Forgets the answers given for `before`, whose name leads to `now`, and tells the person in one line. */
  private forgetServer(before: AskServer | undefined, now: AskServer | undefined): void {
    if (before === undefined || now === undefined) return
    for (const [key, { server }] of [...this.remembered]) {
      if (server?.name === now.name && server.integration !== now.integration) this.remembered.delete(key)
    }
    this.emit({ type: 'notice', kind: 'notification', text: asksAgain(now, before) })
  }

  private settle(requestId: string, outcome: Outcome): void {
    const pending = this.open.get(requestId)
    if (pending === undefined) return
    this.open.delete(requestId)
    pending.settle(outcome)
    this.changed(this.open.size)
  }
}
