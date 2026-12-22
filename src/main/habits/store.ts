// The store of Habits (worfy-habits ticket 02; src/shared/habits.ts). A Project's own Habits lie in habits.json of its
// data folder, next to its settings.json; the Habits of every Project lie in habits.json of worfy's data folder. Both
// are worfy's own state (ADR-0005) and go through src/main/storage/json-file.ts, as the settings stores do: an atomic
// write, and a damaged file set aside with a log line and read as an empty list, never an exception.
//
// The write methods are called only by the IPC handlers of src/main/ipc/habits.ts, that is from the owner's window: no
// agent tool, Card API operation, MCP server or canvas tool reaches them (test/contract/habits-store.test.ts).
// A Session only reads, through list(): sessionHabitsOf (src/main/agent/app-registry.ts) at each message.
//
// shortcut: each call reads the files again and nothing is cached; redo it if list() shows up in the timing of a message
// (it reads two small files per message).
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { habitSchema, habitText, MAX_ENABLED, type Habit, type HabitScope, type HabitSource } from '../../shared/habits'
import { projectStore } from '../projects/store'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { dataRoot } from '../storage/paths'

const fileSchema = z.object({ version: z.literal(1), habits: z.array(habitSchema) })

/** habits.json of a folder: a Project's data folder, or worfy's data folder for the Habits of every Project. */
export function habitsFile(dir: string): string {
  return join(dir, 'habits.json')
}

/** Where the store finds its files. */
export interface HabitPlaces {
  /** worfy's data folder: the Habits of every Project. */
  appDir: string
  /** The data folder of a Project; throws for a Project the Machine does not know. */
  projectDir(projectId: string): string
  /** Every Project of the Machine: a Habit of every Project counts against each one's limit. */
  projectIds(): readonly string[]
  /** The name of a Project, for a refusal that says where the limit is reached; its id where none is given. */
  projectName?(projectId: string): string
}

export interface HabitStoreOptions {
  now?: () => Date
  newId?: () => string
}

/** A Habit the owner adds; enabled unless said otherwise. */
export interface NewHabit {
  text: string
  scope: HabitScope
  source: HabitSource
  enabled?: boolean | undefined
}

/** What the owner may change of a Habit. */
export interface HabitChange {
  text?: string | undefined
  enabled?: boolean | undefined
  scope?: HabitScope | undefined
}

const byCreation = (a: Habit, b: Habit): number => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)

export class HabitStore {
  private readonly now: () => Date
  private readonly newId: () => string

  constructor(
    private readonly places: HabitPlaces,
    options: HabitStoreOptions = {},
  ) {
    this.now = options.now ?? (() => new Date())
    this.newId = options.newId ?? randomUUID
  }

  /**
   * The Habits a Session of Project `projectId` gets: every Project's first, then its own, each by creation. An id found
   * in both files (a change of scope whose second write failed) is listed once, as the file of every Project has it.
   */
  list(projectId: string): Habit[] {
    const seen = new Set<string>()
    return [...this.read('all', projectId), ...this.read('project', projectId)].filter((habit) => !seen.has(habit.id) && seen.add(habit.id))
  }

  /**
   * The texts of the first MAX_ENABLED enabled Habits of Project `projectId`, in the order of list(). The writes refuse
   * an eleventh, but they check only the Projects the Machine lists then: a Project removed and added back keeps its
   * habits.json and its id, and may come back with more. The texts are as the files hold them; what a message gets is
   * checked too (messageHabits, src/shared/habits.ts), and no Session reads its Habits here.
   */
  enabledFor(projectId: string): string[] {
    return this.list(projectId)
      .filter((habit) => habit.enabled)
      .slice(0, MAX_ENABLED)
      .map((habit) => habit.text)
  }

  /** Adds a Habit; a bad text or one enabled Habit too many throws with the reason, and nothing is written. */
  addHabit(projectId: string, habit: NewHabit): Habit {
    const added: Habit = {
      id: this.newId(),
      text: habitText(habit.text),
      enabled: habit.enabled ?? true,
      scope: habit.scope,
      source: habit.source,
      createdAt: this.now().toISOString(),
    }
    this.checkLimit(projectId, added)
    this.write(added.scope, projectId, [...this.read(added.scope, projectId), added])
    return added
  }

  /**
   * Changes the text, the switch or the scope of a Habit Project `projectId` sees; refused as addHabit is. The file of
   * the new scope is written first and the Habit leaves the other file after: a failed second write leaves the Habit
   * in both files (list() shows it once), never in neither.
   */
  updateHabit(projectId: string, id: string, change: HabitChange): Habit {
    const current = this.find(projectId, id)
    const updated: Habit = {
      ...current,
      text: change.text === undefined ? current.text : habitText(change.text),
      enabled: change.enabled ?? current.enabled,
      scope: change.scope ?? current.scope,
    }
    this.checkLimit(projectId, updated)
    this.write(updated.scope, projectId, [...this.without(updated.scope, projectId, id), updated])
    this.drop(updated.scope === 'all' ? 'project' : 'all', projectId, id)
    return updated
  }

  /** Removes a Habit Project `projectId` sees, from both files, and answers it as it was; an unknown id throws. */
  removeHabit(projectId: string, id: string): Habit {
    const removed = this.find(projectId, id)
    this.drop('all', projectId, id)
    this.drop('project', projectId, id)
    return removed
  }

  private find(projectId: string, id: string): Habit {
    const found = this.list(projectId).find((habit) => habit.id === id)
    if (found === undefined) throw new Error(`There is no Habit ${id} in this Project.`)
    return found
  }

  private without(scope: HabitScope, projectId: string, id: string): Habit[] {
    return this.read(scope, projectId).filter((habit) => habit.id !== id)
  }

  /** Removes Habit `id` from the file of `scope`; a file that does not hold it is not written. */
  private drop(scope: HabitScope, projectId: string, id: string): void {
    if (this.read(scope, projectId).some((habit) => habit.id === id)) this.write(scope, projectId, this.without(scope, projectId, id))
  }

  /**
   * Throws when `habit`, saved as it is, would add one more enabled Habit to a Session that has MAX_ENABLED: a Session
   * of Project `projectId` for a Project Habit, a Session of any Project for a Habit of every Project. A Project that
   * counts it already gets no more of them, so a new text of an enabled Habit passes even where more than MAX_ENABLED
   * are on (worfy-polish 292). The refusal names the Project that is full (ticket 11), so the owner knows where to turn
   * one off.
   */
  private checkLimit(projectId: string, habit: Habit): void {
    if (!habit.enabled) return
    const projects = habit.scope === 'all' ? [...new Set([projectId, ...this.places.projectIds()])] : [projectId]
    for (const project of projects) {
      const enabled = this.list(project).filter((item) => item.enabled)
      if (enabled.length >= MAX_ENABLED && !enabled.some((item) => item.id === habit.id)) {
        const name = this.places.projectName?.(project) ?? project
        throw new Error(
          `A Session takes at most ${MAX_ENABLED} enabled Habits (its Project's and those of every Project), and Project "${name}" already has ${MAX_ENABLED} enabled: turn one off or remove it first.`,
        )
      }
    }
  }

  private file(scope: HabitScope, projectId: string): string {
    return habitsFile(scope === 'all' ? this.places.appDir : this.places.projectDir(projectId))
  }

  private read(scope: HabitScope, projectId: string): Habit[] {
    const saved = readJsonFile(this.file(scope, projectId), fileSchema)
    // The file decides the scope: a record that says otherwise is read as the file says. The one sort of the store: a
    // file written by hand, or by a write that appended a changed Habit, is read in the order of creation all the same.
    return (saved?.habits ?? []).map((habit) => ({ ...habit, scope })).sort(byCreation)
  }

  private write(scope: HabitScope, projectId: string, habits: readonly Habit[]): void {
    writeJsonFile(this.file(scope, projectId), fileSchema, { version: 1, habits: [...habits] })
  }
}

let shared: HabitStore | undefined

/** The store of the running app, over worfy's data folder and its Projects. Made on first use; making it reads nothing. */
export function appHabitStore(): HabitStore {
  shared ??= new HabitStore({
    appDir: dataRoot(),
    projectDir: (projectId) => projectStore().dataDir(projectStore().get(projectId).id),
    projectIds: () => projectStore()
      .list()
      .map((project) => project.id),
    projectName: (projectId) => projectStore()
      .list()
      .find((project) => project.id === projectId)?.name ?? projectId,
  })
  return shared
}
