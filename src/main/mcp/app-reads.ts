// What worfy-app reads of a Project: its workflow, the threads of a PR, the tail of a Session, its Autopilot runs
// (src/shared/assistant/app-reads.ts). The Assistant's own server reads this Machine through them (app-server.ts), and so
// does the other Machine of a pair for its home (src/main/ipc/assistant-home-acts.ts; worfy-assistant-home ticket 06), so
// both give one answer.
//
// A read has two steps. The first takes what main knows, and may wait. The second makes the answer of it at once, with the
// TextsOf of whoever reads: as it is for this Machine, masked for the other one (HistoryMasker waits for nothing). What is
// given through TextsOf is every text of someone else: also a login and a link, which stand outside a block of outside
// text. An Epic's name, a repository and an id go as they are: the next call names them, and the items of a pair do too.
import type { AppToolArgs } from '../../shared/assistant/app-tools'
import type { AppReadAnswer, AppReadName, OutsideText } from '../../shared/assistant/app-reads'
import type { JournalEvent } from '../../shared/autopilot/journal'
import type { PrInboxComment, PrInboxSnapshot } from '../../shared/ipc/pr-inbox'
import { repoFactsOf, type WorkflowModel } from '../../shared/workflow/types'

export const outsideText = (text: string, source: string, author: string | null = null): OutsideText => ({ kind: 'outside-text', source, author, text })

/** A refusal the agent reads; anything else thrown is answered the same way. */
export class ToolError extends Error {
  /** `reason`: text worfy did not write that the refusal rests on; answered beside the message as data. */
  constructor(
    message: string,
    readonly reason?: OutsideText,
  ) {
    super(message)
  }
}

/** No Session of this id runs on this Machine. */
export class NoSessionHere extends ToolError {}

/** One line of a Session's tail. */
export interface TailLine {
  /** ISO time; null when the transcript does not say. */
  at: string | null
  who: 'user' | 'agent'
  text: string
}

export interface AppReadDeps {
  workflow(projectId: string): Promise<Pick<WorkflowModel, 'epics' | 'tickets' | 'error'>>
  /** The PR inbox of a Project; null when it has none. */
  prInbox(projectId: string): PrInboxSnapshot | null
  /** Null: no Session of this id runs on this Machine. */
  sessionTail(sessionId: string, lines: number): Promise<readonly TailLine[] | null>
  /** The newest runs of a Project, newest first, each its journal's events. */
  autopilotRuns(projectId: string, runs: number): Promise<readonly (readonly JournalEvent[])[]>
}

/** What the reader gets of the texts of one owner. */
export interface ReadTexts {
  text(text: string): string
  /** Data, as JSON; `of`: the Session whose words it holds, when that is known. */
  json(value: unknown, of: string | null): string
}
/** Texts that quote these Sessions, by any id each has or had; of none: those of the Project. */
export type TextsOf = (sessions?: readonly string[]) => ReadTexts

/** For the Assistant of this Machine. */
export const AS_IT_IS: TextsOf = () => ({ text: (text) => text, json: (value) => JSON.stringify(value) })

const DEFAULT_TAIL_LINES = 20
/** The most events of one run an answer carries: the newest. */
const RUN_EVENTS_MAX = 40
/** The keys every journal event has, answered beside its details. */
const RUN_KEYS: ReadonlySet<string> = new Set(['at', 'kind', 'run', 'project', 'epic'])

/**
 * Why the PR inbox holds no row of a PR: it is off, its last read failed or waits, it was never read, the PR's
 * details did not read, or the search gave a full page and more PRs may be open. Only an inbox whose whole search
 * did not find the PR says that it is not an open one of it.
 */
function missingPr(snapshot: PrInboxSnapshot, repo: string, number: number): ToolError {
  const inbox = `the PR inbox of ${snapshot.projectId}`
  const unknown = `so worfy cannot tell whether ${repo}#${number} is open`
  if (!snapshot.enabled) return new ToolError(`${inbox} is off, ${unknown}: the Project's settings turn it off, or none of its repositories is on GitHub`)
  if (snapshot.error !== null) return new ToolError(`${inbox} could not be read last time, ${unknown}`, outsideText(snapshot.error, 'github'))
  if (snapshot.readAt === null) return new ToolError(`${inbox} is not read yet, ${unknown}: try again in a few minutes`)
  if (snapshot.search?.found.includes(`${repo}#${number}`.toLowerCase()) === true) return new ToolError(`${repo}#${number} is an open PR of ${inbox}, but its threads and comments are not read: try again in a few minutes`)
  if (snapshot.search?.complete !== true) return new ToolError(`the last search of ${inbox} gave as many PRs as one page holds and ${repo}#${number} is not among them, ${unknown}`)
  return new ToolError(`${repo}#${number} is not an open PR of ${inbox}`)
}

type Reads = { [Name in AppReadName]: (deps: AppReadDeps, args: AppToolArgs[Name]) => Promise<(textsOf: TextsOf) => AppReadAnswer<Name>> }

const READS: Reads = {
  workflow_read: async (deps, { projectId, epic }) => {
    const model = await deps.workflow(projectId)
    const tickets = model.tickets.filter((ticket) => (epic === undefined ? ticket.state !== 'done' : ticket.epic === epic))
    return (textsOf) => {
      const { text } = textsOf()
      const block = (words: string | null | undefined): OutsideText | null => (words == null ? null : outsideText(text(words), 'workflow'))
      return {
        projectId,
        error: block(model.error?.message),
        epics: model.epics.filter((each) => epic === undefined || each.epic === epic).map((each) => ({ epic: each.epic, title: block(each.title) })),
        tickets: tickets.map((ticket) => ({
          epic: ticket.epic,
          num: ticket.num,
          title: outsideText(text(ticket.title), 'workflow'),
          state: ticket.state,
          // Of a Ticket over several repositories a bare number names no PR (src/shared/pr-inbox/rows.ts, ticketNaming).
          pr: repoFactsOf(ticket).repos.length > 1 ? null : (ticket.pr ?? null),
          blockedBy: ticket.blockedNums,
          blockedReason: block(ticket.blockedReason),
          waits: block(ticket.waits),
        })),
      }
    }
  },

  pr_threads_read: async (deps, { projectId, repo, number }) => {
    const snapshot = deps.prInbox(projectId)
    if (snapshot === null) throw new ToolError(`Project ${projectId} has no PR inbox`)
    const row = snapshot.groups.flatMap((group) => group.rows).find((each) => each.repo.toLowerCase() === repo.toLowerCase() && each.number === number)
    if (row === undefined) throw missingPr(snapshot, repo, number)
    return (textsOf) => {
      const { text } = textsOf()
      const login = (author: string | null): string | null => (author === null ? null : text(author))
      const block = (words: string, author: string | null): OutsideText => outsideText(text(words), 'github', login(author))
      const comment = (each: PrInboxComment) => ({ author: login(each.author), at: each.createdAt, url: text(each.url), body: block(each.body, each.author) })
      return {
        repo: row.repo,
        number: row.number,
        url: text(row.url),
        author: login(row.author),
        title: block(row.title, row.author),
        // A path is the PR author's text too.
        threads: row.threads.map((thread) => ({ path: thread.path === null ? null : block(thread.path, row.author), line: thread.line, resolved: thread.isResolved, outdated: thread.isOutdated, comments: thread.comments.map(comment) })),
        comments: row.comments.map(comment),
      }
    }
  },

  session_tail_read: async (deps, { sessionId, lines }) => {
    const tail = await deps.sessionTail(sessionId, lines ?? DEFAULT_TAIL_LINES)
    if (tail === null) throw new NoSessionHere(`No live Session ${sessionId}`)
    return (textsOf) => {
      const { text } = textsOf([sessionId])
      return { sessionId, lines: tail.map((line) => ({ at: line.at, who: line.who, text: outsideText(text(line.text), 'session', `Session ${sessionId} · ${line.who}`) })) }
    }
  },

  autopilot_runs_read: async (deps, { projectId, runs }) => {
    const read = await deps.autopilotRuns(projectId, runs ?? 1)
    const sessionOf = (event: JournalEvent): string | null => ('session' in event && typeof event.session === 'string' ? event.session : null)
    return (textsOf) => {
      // An event may quote any Session of the runs, whichever it names.
      const { json } = textsOf([...new Set(read.flat().flatMap((event) => sessionOf(event) ?? []))])
      return {
        runs: read.flatMap((events) => {
          const first = events[0]
          if (first === undefined) return []
          // The words of an event that names no Session are taken for those of the one named last before it.
          let last: string | null = null
          const said = events.map((event) => {
            last = sessionOf(event) ?? last
            return { event, of: last }
          })
          return [
            {
              run: first.run,
              epic: first.epic,
              startedAt: first.at,
              events: said.slice(-RUN_EVENTS_MAX).map(({ event, of }) => {
                const { at, kind } = event
                const details = Object.fromEntries(Object.entries(event).filter(([key]) => !RUN_KEYS.has(key)))
                return { at, kind, details: Object.keys(details).length === 0 ? null : outsideText(json(details, of), 'autopilot', 'Autopilot journal') }
              }),
            },
          ]
        }),
      }
    }
  },
}

/** Reads `name` on this Machine; rejects with the refusal. What it resolves to makes the answer. */
export const readHere = <Name extends AppReadName>(deps: AppReadDeps, name: Name, args: AppToolArgs[Name]): Promise<(textsOf: TextsOf) => AppReadAnswer<Name>> => READS[name](deps, args)

/** The app's parts, loaded at the call: they load much of main. */
export async function appReadDeps(): Promise<AppReadDeps> {
  const [{ projectStore }, { readWorkflow }, { claudeHome }, { harnessScriptEnv }, { sharedPrInbox }, { sharedRegistry }, { vendorDriver }, { VENDOR_IDS }, { readRecentRuns }, { sessionUnder }] = await Promise.all([
    import('../projects/store'),
    import('../workflow/reader'),
    import('../storage/paths'),
    import('../harness/script-env'),
    import('../ipc/pr-inbox'),
    import('../agent/app-registry'),
    import('../vendors/registry'),
    import('../../shared/vendors/vendor'),
    import('../autopilot/journal'),
    import('../agent/client-events'),
  ])
  return {
    workflow: async (projectId) => (await readWorkflow({ root: projectStore().get(projectId).path, claudeHome: claudeHome(), env: harnessScriptEnv })).model,
    prInbox: (projectId) => sharedPrInbox().snapshot(projectId),
    sessionTail: async (sessionId, lines) => {
      const session = sessionUnder(sharedRegistry(), sessionId)
      if (session === undefined) return null
      const { sdkSessionId, cwd } = session.info()
      if (sdkSessionId === null) return []
      for (const vendor of VENDOR_IDS) {
        const entries = await vendorDriver(vendor)
          .history.read(sdkSessionId, cwd)
          .catch(() => null)
        if (entries === null) continue
        return entries
          .filter((entry) => !entry.sidechain)
          .flatMap((entry): TailLine[] => {
            const event = entry.event
            if (event.type === 'text' && !event.synthetic) return [{ at: entry.timestamp ?? null, who: 'agent', text: event.text }]
            if (event.type === 'notice' && event.kind === 'user') return [{ at: entry.timestamp ?? null, who: 'user', text: event.text }]
            return []
          })
          .slice(-lines)
      }
      throw new Error(`The transcript of Session ${sessionId} cannot be read`)
    },
    autopilotRuns: (projectId, runs) => readRecentRuns(projectId, { limit: runs }),
  }
}
