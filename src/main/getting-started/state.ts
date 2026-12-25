// The state of Getting started (worfy-onboarding epic): worfy's own file `getting-started.json` in
// its data folder (ADR-0005), next to `first-run.json`. Ticket 05 keeps the Demo project there
// (`demo`); ticket 06 adds whether the user was new or existing, whether the section shows, the
// steps marked with their times, whether a rework round was seen and whether the notice was shown;
// ticket 09, the hints of the demo's Stages already shown (`hintsSeen`, not in the snapshot);
// worfy-polish ticket 454, the folder of a demo whose creation has not ended (`creatingDemo`, not in
// the snapshot either).
//
// The file goes through src/main/storage/json-file.ts: the write is atomic (a temporary file renamed
// over the target), and a file that does not read is set aside and the state starts empty. Keys
// this build does not know are kept on a write, so an older build does not drop what a newer one
// wrote. A field that does not parse reads as its empty value; the other keys stay.
//
// Several sources write here — the First run report, the Sessions' events, the Stages of the demo,
// the demo's creation, the window. Each write is one synchronous read-modify-write of the file and
// nothing is kept in memory between calls, so two writes can neither interleave nor drop each
// other's mark, whichever instance over the folder makes them.
import { readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import {
  demoRecordSchema,
  gettingStartedSectionSchema,
  gettingStartedStepSchema,
  gettingStartedUserSchema,
  type DemoRecord,
  type GettingStartedHint,
  type GettingStartedSection,
  type GettingStartedSnapshot,
  type GettingStartedStep,
} from '../../shared/ipc/getting-started'
import { projectStore } from '../projects/store'
import { dataRoot } from '../storage/paths'
import { readJsonFile, writeJsonFile } from '../storage/json-file'

export { demoCostSchema, demoRecordSchema, type DemoCost, type DemoRecord } from '../../shared/ipc/getting-started'

export const GETTING_STARTED_FILE = 'getting-started.json'

/** What the creation put into the demo's folder (contentOf of demo.ts). */
const demoContentSchema = z.object({ entries: z.number().int().nonnegative(), bytes: z.number().int().nonnegative(), digest: z.string().min(1) })
export type DemoContent = z.infer<typeof demoContentSchema>

/**
 * A creation of the demo that has not ended: the folder it made, and what it put there. Left behind
 * when worfy was closed in the middle.
 */
const creatingDemoSchema = z.object({ path: z.string().min(1), content: demoContentSchema })
export type CreatingDemo = z.infer<typeof creatingDemoSchema>

const fileSchema = z.looseObject({
  demo: z.unknown().optional(),
  creatingDemo: z.unknown().optional(),
  user: z.unknown().optional(),
  section: z.unknown().optional(),
  steps: z.unknown().optional(),
  reworkSeen: z.unknown().optional(),
  noticeShown: z.unknown().optional(),
  hintsSeen: z.unknown().optional(),
})
type StateFile = z.output<typeof fileSchema>

const isoTime = z.iso.datetime()

/** The steps of the file that read: a key 1–6 with an ISO time. Others are left out. */
function stepsOf(value: unknown): GettingStartedSnapshot['steps'] {
  const steps: GettingStartedSnapshot['steps'] = {}
  if (typeof value !== 'object' || value === null) return steps
  for (const [key, at] of Object.entries(value)) {
    const step = gettingStartedStepSchema.safeParse(key)
    if (step.success && isoTime.safeParse(at).success) steps[step.data] = at as string
  }
  return steps
}

export interface GettingStartedStateOptions {
  /**
   * The Project list, read once: at the first write with no `user` recorded (decision 7). The app's
   * state reads the app's list; without it the list is empty.
   */
  projects?: () => readonly { readonly id: string }[]
  /**
   * Whether a Project list that did not read was set aside (`projects.json.unreadable-*`): the list
   * reads empty then, but the user had Projects, so they count as existing. Asked after `projects`,
   * whose first read is what sets the file aside.
   */
  lostProjects?: () => boolean
  /** False: the section does not show by itself (WORFY_GETTING_STARTED_AUTO=0, the e2e tests). */
  auto?: () => boolean
  /** Clock for the times of the steps; tests pass a fixed one. */
  now?: () => Date
}

export class GettingStartedState {
  private readonly listeners = new Set<() => void>()

  /** Does no I/O: the file is read on each call. */
  constructor(
    private readonly dir: string,
    private readonly options: GettingStartedStateOptions = {},
  ) {}

  get file(): string {
    return join(this.dir, GETTING_STARTED_FILE)
  }

  /**
   * The state now. With no `user` in the file — no file, or one written before this was decided —
   * this read decides it and writes it (decision 7): a Project in the list besides the demo means an
   * existing user, the section hidden; none, a new user, the section shown. A list that did not read
   * and was set aside counts as Projects: an existing user is never made to go through Getting
   * started. It is not decided again.
   */
  read(): GettingStartedSnapshot {
    return this.snapshotOf(this.update((file) => file))
  }

  /** The Demo project this Machine created, or null. Writes nothing. */
  demo(): DemoRecord | null {
    return this.demoOf(readJsonFile(this.file, fileSchema))
  }

  /**
   * Sets the Demo project's record (null: none) and keeps the rest of the file. The creation that
   * was under way has ended with it: one write, so a cut leaves one of the two, never both.
   */
  setDemo(record: DemoRecord | null): void {
    // Nothing to drop: no file is written.
    if (record === null && readJsonFile(this.file, fileSchema)?.demo === undefined) return
    this.update((file) => {
      const rest: StateFile = { ...file }
      delete rest.demo
      delete rest.creatingDemo
      return record === null ? rest : { ...rest, demo: demoRecordSchema.parse(record) }
    })
  }

  /** The creation of a demo that has not ended, or null. Writes nothing. */
  creatingDemo(): CreatingDemo | null {
    return creatingDemoSchema.safeParse(readJsonFile(this.file, fileSchema)?.creatingDemo).data ?? null
  }

  /** Records that a demo is being created in `creating.path`, before its Profile is written; null: no longer. */
  setCreatingDemo(creating: CreatingDemo | null): void {
    this.update((file) => {
      const rest: StateFile = { ...file }
      delete rest.creatingDemo
      return creating === null ? rest : { ...rest, creatingDemo: creatingDemoSchema.parse(creating) }
    })
  }

  /**
   * The Demo project was removed (ticket 10): its record goes, and the steps it marked, 2 to 6; step
   * 1, the user's setup, stays. One write, so no reader sees the record gone and its steps still
   * marked. The section stays as it is.
   */
  forgetDemo(): void {
    this.update((file) => {
      const rest: StateFile = { ...file }
      delete rest.demo
      const setup = stepsOf(file.steps)['1']
      return { ...rest, steps: setup === undefined ? {} : { '1': setup } }
    })
  }

  /** Marks `step` now; a step already marked keeps its time. True when this call marked it. */
  markStep(step: GettingStartedStep): boolean {
    let marked = false
    this.update((file) => {
      const steps = stepsOf(file.steps)
      if (steps[step] !== undefined) return file
      marked = true
      return { ...file, steps: { ...steps, [step]: (this.options.now?.() ?? new Date()).toISOString() } }
    })
    return marked
  }

  /** Records that the demo Ticket was seen in a rework round. True when this call recorded it. */
  markReworkSeen(): boolean {
    let marked = false
    this.update((file) => {
      if (file.reworkSeen === true) return file
      marked = true
      return { ...file, reworkSeen: true }
    })
    return marked
  }

  setSection(section: GettingStartedSection): GettingStartedSnapshot {
    return this.snapshotOf(this.update((file) => ({ ...file, section })))
  }

  /** The notice for an existing user was shown (ticket 08). */
  noticeSeen(): GettingStartedSnapshot {
    return this.snapshotOf(this.update((file) => ({ ...file, noticeShown: true })))
  }

  /**
   * Records that the hint `id` of the demo Ticket's Stages was shown (ticket 09). True when this
   * call recorded it: the one caller that shows its toast. Hints the file holds that this build does
   * not know are kept.
   */
  hintSeen(id: GettingStartedHint): boolean {
    let first = false
    this.update((file) => {
      const seen = Array.isArray(file.hintsSeen) ? file.hintsSeen.filter((each): each is string => typeof each === 'string') : []
      if (seen.includes(id)) return file
      first = true
      return { ...file, hintsSeen: [...seen, id] }
    })
    return first
  }

  /**
   * Calls `listener` after every write of this instance that changed the file. It gets no state:
   * a listener that writes in turn runs before the listeners after it, so each reads the file
   * itself (read()) and none sends an older state after a newer one.
   */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Reads the file, applies `change`, decides `user` and the section when the file has none, and
   * writes the result when it differs from what was read; then tells the listeners. Synchronous
   * from the read to the write, so no other write of this process comes between them.
   */
  private update(change: (file: StateFile) => StateFile): StateFile {
    const read = readJsonFile(this.file, fileSchema)
    const next = this.decided(change({ ...read }))
    if (read !== undefined && JSON.stringify(next) === JSON.stringify(read)) return next
    writeJsonFile(this.file, fileSchema, next)
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch (error) {
        console.error('[getting-started] a change listener threw', error)
      }
    }
    return next
  }

  /** `file` with `user` and `section` that read; the ones missing are decided now (decision 7). */
  private decided(file: StateFile): StateFile {
    let user = gettingStartedUserSchema.safeParse(file.user).data
    if (user === undefined) {
      const demoId = this.demoOf(file)?.projectId
      const others = (this.options.projects?.() ?? []).filter((project) => project.id !== demoId)
      user = others.length > 0 || this.options.lostProjects?.() === true ? 'existing' : 'new'
    }
    let section = gettingStartedSectionSchema.safeParse(file.section).data
    section ??= user === 'new' && (this.options.auto?.() ?? true) ? 'shown' : 'hidden'
    return { ...file, user, section }
  }

  private demoOf(file: StateFile | undefined): DemoRecord | null {
    const parsed = demoRecordSchema.safeParse(file?.demo)
    return parsed.success ? parsed.data : null
  }

  private snapshotOf(file: StateFile): GettingStartedSnapshot {
    const decided = this.decided(file)
    return {
      user: gettingStartedUserSchema.parse(decided.user),
      section: gettingStartedSectionSchema.parse(decided.section),
      steps: stepsOf(file.steps),
      reworkSeen: file.reworkSeen === true,
      noticeShown: file.noticeShown === true || !(this.options.auto?.() ?? true),
      demo: this.demoOf(file),
    }
  }
}

/** Whether `dir` holds a set-aside copy of `name` (src/main/storage/json-file.ts names it `<name>.unreadable-<time>`). */
function setAsideIn(dir: string, name: string): boolean {
  try {
    return readdirSync(dir).some((entry) => entry.startsWith(`${name}.unreadable-`))
  } catch {
    // No data folder yet: nothing was set aside.
    return false
  }
}

let shared: GettingStartedState | undefined

/**
 * The state of the running app, over dataRoot() and the app's Project list. The section shows by
 * itself unless WORFY_GETTING_STARTED_AUTO is `0` (the e2e tests, test/e2e/launch-env.ts).
 */
export function gettingStartedState(): GettingStartedState {
  shared ??= new GettingStartedState(dataRoot(), {
    projects: () => projectStore().list(),
    lostProjects: () => setAsideIn(dataRoot(), basename(projectStore().file)),
    auto: () => process.env.WORFY_GETTING_STARTED_AUTO !== '0',
  })
  return shared
}
