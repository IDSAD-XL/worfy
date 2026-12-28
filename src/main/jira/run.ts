// The runs of Triage and of Research (worfy-jira tickets 15 and 05): one mechanism for both. A run is of one epic, and an
// epic has one at a time. What a run asks of a model and what it keeps is said by its Work (./triage.ts, ./research.ts);
// here is how it goes:
//
//   - the Reader (./reader.ts) gets the text of Jira after Masking. It has no tool, and its one folder is empty. A long
//     text goes in parts, one request after the other (./portions.ts). When it finds a text that reads like an instruction
//     to an agent, the run waits for the person before anything goes on;
//   - what goes is decided once, at the start: the choice of fields and stories, and the settings of Masking. Before each
//     request, and before the result is written, they are compared with those of now, and a run whose text is of another
//     choice stops: it is not made anew;
//   - each request has a limit of time, keeps no transcript, and starts in an empty folder outside every Project.
//
// No request calls Jira: the text is the snapshot ticket 01 keeps. «Research again» alone reads it anew, before anything else. A text goes to a model, and an answer to the
// disk, only through JiraMasker, which asks the settings of the Project anew each time.
//
// A run lives in the memory of main. After a restart, a Stop or a failure the disk is as it was and the view offers to begin
// again. The answers about the parts of a long text that came before a failure wait in memory too: the same part is not
// paid for twice. After a Stop, all is asked anew.
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { MAX_PORTIONS, MAX_SCOPED_STORIES } from '../../shared/jira/context'
import type { SuspiciousText, TriageRun } from '../../shared/jira/triage'
import type { OneShot, OneShotOptions } from '../vendors/one-shot'
import { given, storiesFor, type Given } from './context'
import type { JiraMasker } from './masking'
import { movedKeys } from './moved'
import { merged, portionsOf } from './portions'
import { findingsOf, inSteadyOrder, MAX_TEXT, placeIn, READER_CODE_FIELDS, READER_SCHEMA, readerInput, readerPrompt, readReaderAnswer, withoutSite, withStates, type Findings, type ReaderAnswer } from './reader'
import type { JiraSnapshot } from './snapshot'
import { JiraStore } from './store'

/** The tools of a model that reads the code. */
export const CODE_TOOLS: readonly string[] = Object.freeze(['Read', 'Glob', 'Grep'])
/** How long one request may take, when its Work says no other limit. */
export const REQUEST_LIMIT_MS = 5 * 60_000
/** The model of every request, by its alias: the trials were made with it. */
const MODEL = 'sonnet'

/** `text` without the path of the Project's folder, in either slash: a path in it is then relative. */
export function withoutFolder(text: string, folder: string): string {
  const bare = folder.replace(/[/\\]+$/u, '')
  if (bare === '') return text
  return [bare, bare.replaceAll('\\', '/')].reduce((rest, each) => rest.replaceAll(`${each}/`, '').replaceAll(`${each}\\`, ''), text)
}

export interface ScopingRunsDeps {
  /** The Project of the list, undefined once it left it: another object once it was removed and added again. */
  project: (projectId: string) => { path: string } | undefined
  /** The data folder of a Project of the list. */
  dataDir: (projectId: string) => string
  /** The Masking of a Project of the list. */
  masker: (projectId: string) => JiraMasker
  /** The request to Claude Code: the only Vendor that runs one without a Session. */
  oneShot: OneShot
  /** Why Claude Code takes no request now, in words for the person; null when it does. */
  off: () => Promise<string | null>
  /** An empty folder outside every Project; made before a request. */
  runDir: () => string
  /** Calls back after each change of the list of Projects. Asked for once, with the first run. */
  onProjects: (listener: () => void) => void
  /** Reads an epic In work from Jira again and keeps it; a throw says why not, in words for the person. */
  reread: (projectId: string, id: string, signal: AbortSignal) => Promise<void>
  /** Tells the windows that the Triage or the Research of an epic changed. */
  changed: (projectId: string, id: string) => void
}

/** What a run is for. */
export interface Work {
  name: 'Triage' | 'Research'
  /** Its own request, after those of the Reader. */
  step: 'triage' | 'research'
  /** There is a result already, and it stays until this one is made. Jira is read again first. */
  again?: true
  /** What a failure leaves, for the person who waited until the limit. */
  left: string
  /** Asks and keeps the result; a throw is the failure the person reads. */
  run: (scope: Scope) => Promise<void>
}

/** What a run is of, fixed at its start, and all it may do. */
export interface Scope {
  readonly id: string
  readonly project: { path: string }
  readonly store: JiraStore
  readonly masker: JiraMasker
  /** Held to the end: Jira may be read again meanwhile, and the result is of this text. */
  readonly base: JiraSnapshot
  readonly goes: Given
  /** The epic and its stories, in the order their keys go to a model in. */
  readonly issues: readonly { key: string }[]
  /** Aborted by «Stop», Unlink, and once the Project left the list. */
  readonly signal: AbortSignal
  /** Throws once the run was stopped, or the epic is not In work any more. Asked before every request and before the write. */
  check(): void
  /** Throws when another choice, or other settings of Masking, hold now than when the text was made. */
  same(): void
  /**
   * What the Reader says of the text; when it was read before by the same requests (`known`), that. `read` names the
   * requests. Read anew, it waits for the person when a text reads like an instruction to an agent.
   */
  read(known?: { read: string | undefined; found: Findings }): Promise<{ found: Findings; read: string }>
  /** The request of the Work itself, over the code of the Project. */
  ask(prompt: string, options: Pick<OneShotOptions, 'outputSchema' | 'maxReads'>, limitMs?: number): Promise<unknown>
  /** Forgets the answers of the Reader: the result is kept. */
  forget(): void
}

/** One run: what the view shows of it, how to stop it, and what goes on when the person decided. */
interface Run {
  readonly projectId: string
  readonly id: string
  /** The Project as it was at the start: the run is of this one alone. */
  readonly project: { path: string }
  readonly work: Work
  view: TriageRun
  readonly stop: AbortController
  goOn?: () => void
}

export const NO_PROJECT = 'This Project is no longer in the list.'
const messageOf = (error: unknown): string => (error instanceof Error && error.message !== '' ? error.message : String(error))
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex')
const keyOf = (projectId: string, id: string): string => `${projectId} ${id}`
const thousands = (count: number): string => count.toLocaleString('en-US')

/** The fields of an answer that code wrote: a key is not a text, and stays one the store can read. */
export const CODE_FIELDS = ['madeAt', 'read', 'story', 'on', 'kind', 'advice', 'size', 'how'] as const

export class ScopingRuns {
  private readonly runs = new Map<string, Run>()
  /**
   * The Reader's answers of the last run of an epic, when that one failed, by the hash of the request each is of. They go
   * with the Jira link: the next one may give the placeholders in them to other values.
   */
  private readonly answered = new Map<string, { project: { path: string }; of: number; parts: Map<string, ReaderAnswer> }>()
  private listening = false

  constructor(private readonly deps: ScopingRunsDeps) {}

  /** What the view shows of the run of an epic. One of a Project that left the list is stopped: added again, it is another Project. */
  view(projectId: string, id: string): TriageRun | null {
    this.dropGone()
    return this.runs.get(keyOf(projectId, id))?.view ?? null
  }

  /** Whether nothing stands in the way of a new run. */
  free(projectId: string, id: string): boolean {
    const view = this.view(projectId, id)
    return view === null || view.kind === 'failed'
  }

  store(projectId: string): JiraStore {
    if (this.deps.project(projectId) === undefined) throw new Error(NO_PROJECT)
    return new JiraStore(this.deps.dataDir(projectId))
  }

  /** Begins `work`, unless a run goes on or waits for the person. It ends at once while the stories have to be chosen first. */
  begin(projectId: string, id: string, work: Work): void {
    const project = this.deps.project(projectId)
    if (project === undefined) throw new Error(NO_PROJECT)
    if (!this.free(projectId, id)) return
    if (!this.listening) {
      this.listening = true
      this.deps.onProjects(() => this.dropGone())
    }
    const run: Run = { projectId, id, project, work, view: viewOf(work, { kind: 'running', step: 'start', activity: null }), stop: new AbortController() }
    this.runs.set(keyOf(projectId, id), run)
    this.deps.changed(projectId, id)
    void this.go(run).then(
      () => this.end(run),
      (error: unknown) => {
        const { parts, of } = this.answered.get(keyOf(projectId, id)) ?? { parts: new Map(), of: 0 }
        this.show(run, { kind: 'failed', message: messageOf(error), ...(parts.size === 0 ? {} : { read: { parts: parts.size, of } }) })
      },
    )
  }

  /** Stops the runs of the Projects that left the list: a request that was sent costs until it is stopped. */
  private dropGone(): void {
    for (const [key, { project }] of this.answered) if (this.deps.project(key.slice(0, key.indexOf(' '))) !== project) this.answered.delete(key)
    for (const run of this.runs.values()) if (this.deps.project(run.projectId) !== run.project) this.end(run)
  }

  /** «Continue without it»: the facts go on, the texts the person saw do not. */
  goOn(projectId: string, id: string): void {
    this.dropGone()
    this.runs.get(keyOf(projectId, id))?.goOn?.()
  }

  /** Stops the run of the epic, and forgets what its model answered; the Jira link and all that was kept stay. Unlink begins with it. */
  stop(projectId: string, id: string): void {
    this.answered.delete(keyOf(projectId, id))
    const run = this.runs.get(keyOf(projectId, id))
    if (run !== undefined) this.end(run)
  }

  private end(run: Run): void {
    const { projectId, id } = run
    run.stop.abort()
    if (this.runs.get(keyOf(projectId, id)) !== run) return
    this.runs.delete(keyOf(projectId, id))
    this.deps.changed(projectId, id)
  }

  private show(run: Run, view: TriageRun): void {
    const { projectId, id } = run
    if (run.stop.signal.aborted || this.runs.get(keyOf(projectId, id)) !== run) return
    run.view = viewOf(run.work, view)
    this.deps.changed(projectId, id)
  }

  private async go(run: Run): Promise<void> {
    const { projectId, id, project, work } = run
    const store = this.store(projectId)
    const masker = this.deps.masker(projectId)
    const check = (): void => {
      if (run.stop.signal.aborted) throw new Error(`${work.name} was stopped.`)
      if (this.deps.project(projectId) !== project || store.link(id) === undefined) throw new Error('The epic is not In work any more.')
    }
    if (work.again === true) {
      await this.deps.reread(projectId, id, run.stop.signal)
      check()
    }
    const base = store.snapshot(id)
    if (base === undefined) throw new Error('worfy cannot read what it kept of this epic. Open it by its key to read it from Jira again.')
    const choices = store.choices(base)
    if (storiesFor(base, choices) === null) {
      // Triage ends at once, and the view shows the choice.
      if (work.name === 'Triage') return
      throw new Error(`This epic has more than ${MAX_SCOPED_STORIES} stories now. Choose up to ${MAX_SCOPED_STORIES} of them, and press ${work.name}${work.again === true ? ' again' : ''}.`)
    }
    const goes = given(base, choices)
    const basis = (): string => `${JSON.stringify(store.choices(base))} ${masker.basis()}`
    let made: string | undefined
    // Another window read the epic meanwhile, and an issue has another key: the answers name it by that one, the result would not.
    const isMoved = (): boolean => {
      const now = store.snapshot(id)
      return now !== undefined && movedKeys([base], now).size > 0
    }
    const same = (): void => {
      if (basis() !== made || isMoved()) throw new Error(`What goes to the agents was changed while ${work.name} ran, so worfy stopped it. Press the button again: ${work.name} then goes by what is chosen now.`)
    }
    const ask = async (step: 'reader' | Work['step'], prompt: string, options: Partial<OneShotOptions>, part?: { at: number; of: number }, limitMs = REQUEST_LIMIT_MS): Promise<unknown> => {
      const running = { kind: 'running', step, ...(part === undefined || part.of === 1 ? {} : { part }) } as const
      check()
      same()
      this.show(run, { ...running, activity: null })
      const structured = await this.request(run, prompt, options, limitMs, (activity) => this.show(run, { ...running, activity: activity && withoutFolder(activity, project.path) }))
      check()
      return structured
    }

    await work.run({
      id,
      project,
      store,
      masker,
      base,
      goes,
      issues: [goes.epic, ...goes.stories],
      signal: run.stop.signal,
      check,
      same,
      ask: (prompt, options, limitMs) => ask(work.step, prompt, { ...options, readFolders: [project.path], readOnlyTools: CODE_TOOLS }, undefined, limitMs),
      forget: () => void this.answered.delete(keyOf(projectId, id)),
      read: async (known) => {
        made = basis()
        const ordered = inSteadyOrder(goes)
        const hosts = store.hostsOf(base.site)
        const input = readerInput(ordered, hosts)
        const size = JSON.stringify(input).length
        // Before Masking: it takes seconds over so much, and for nothing.
        if (size > MAX_TEXT * MAX_PORTIONS) throw new Error(`This epic has ${thousands(size)} characters of text, and ${work.name} reads ${thousands(MAX_TEXT * MAX_PORTIONS)} at most. Turn off a field with a long text, if there is one.`)
        const issues = [ordered.epic, ...ordered.stories]
        const off = await this.deps.off()
        if (off !== null) throw new Error(off)
        check()
        const maskedInput = withoutSite(await masker.masked(store, id, input, READER_CODE_FIELDS, check, (path) => placeIn(input, path)), hosts)
        const keys = new Map([maskedInput.epic, ...maskedInput.stories].map((issue, at) => [issue.key, issues[at]?.key ?? '']))
        const states = new Map([maskedInput.epic, ...maskedInput.stories].map(({ key, state }) => [key, state]))
        // A request is known again by its text. The status is not of it: each issue has the longest one while the text is cut and
        // hashed, and its own when the request goes.
        const parts = portionsOf(withStates(maskedInput, () => 'in progress'))
        if (parts.length > MAX_PORTIONS) throw new Error(`The text of this epic makes ${parts.length} parts, a request to the model each, and ${work.name} makes ${MAX_PORTIONS} at most. Turn off a field with a long text, if there is one.`)
        const requests = parts.map((input, index) => {
          const part = { at: index + 1, of: parts.length }
          return { part, prompt: readerPrompt(withStates(input, (key) => states.get(key) ?? 'open'), part), hash: hashOf(readerPrompt(input, part)) }
        })
        const read = hashOf(requests.map(({ hash }) => hash).join(' '))
        if (known?.read === read) return { found: known.found, read }
        const before = this.answered.get(keyOf(projectId, id))?.parts
        const answers = new Map<string, ReaderAnswer>()
        this.answered.set(keyOf(projectId, id), { project, of: parts.length, parts: answers })
        // All that are known first: a failure at one part loses none that stand behind it.
        for (const { hash } of requests) {
          const kept = before?.get(hash)
          if (kept !== undefined) answers.set(hash, kept)
        }
        for (const { part, prompt, hash } of requests) if (!answers.has(hash)) answers.set(hash, readReaderAnswer(await ask('reader', prompt, { outputSchema: READER_SCHEMA }, part)))
        const found = await masker.masked(store, id, findingsOf(merged(requests.flatMap(({ hash }) => answers.get(hash) ?? [])), keys), CODE_FIELDS, check)
        if (found.suspicious.length > 0) await this.decision(run, found.suspicious)
        check()
        return { found, read }
      },
    })
  }

  /** Waits for «Continue without it»; «Stop» rejects. */
  private decision(run: Run, suspicious: SuspiciousText[]): Promise<void> {
    return new Promise((resolve, reject) => {
      run.stop.signal.addEventListener('abort', () => reject(new Error(`${run.work.name} was stopped.`)), { once: true })
      run.goOn = () => {
        run.goOn = undefined
        this.show(run, { kind: 'running', step: run.work.step, activity: null })
        resolve()
      }
      this.show(run, { kind: 'waiting', suspicious })
    })
  }

  /** One request: in the empty folder, without a transcript, stopped with the run and after `limitMs`. */
  private async request({ work, stop: { signal } }: Run, prompt: string, options: Partial<OneShotOptions>, limitMs: number, onActivity: (text: string | null) => void): Promise<unknown> {
    const cwd = this.deps.runDir()
    mkdirSync(cwd, { recursive: true })
    const limit = new AbortController()
    const timer = setTimeout(() => limit.abort(), limitMs)
    try {
      const { structured } = await this.deps.oneShot(prompt, {
        cwd,
        readFolders: [cwd],
        ephemeral: true,
        model: MODEL,
        signal: AbortSignal.any([signal, limit.signal]),
        // Only the reads: the lines of Claude Code's own start and end say nothing about this work.
        onActivity: (text) => onActivity(CODE_TOOLS.some((tool) => text.startsWith(`${tool} `)) ? text : null),
        ...options,
      })
      if (limit.signal.aborted) throw new Error('too late')
      return structured
    } catch (error) {
      if (limit.signal.aborted && !signal.aborted) throw new Error(`The model gave no answer in ${limitMs === REQUEST_LIMIT_MS ? 'five' : limitMs / 60_000} minutes, so worfy stopped it. ${work.left}`, { cause: error })
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
}

/** What a window has to know besides: which of the two buttons began it. */
const viewOf = ({ name, again }: Work, view: TriageRun): TriageRun => (name === 'Research' ? { ...view, research: true, ...(again === true ? { again } : {}) } : view)
