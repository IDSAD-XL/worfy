// The store of Habits (worfy-habits ticket 02; src/shared/habits.ts). A Project's own Habits lie in habits.json of its
// data folder, next to its settings.json; the Habits of every Project lie in habits.json of worfy's data folder. Both
// are worfy's own state (ADR-0005) and go through src/main/storage/json-file.ts, as the settings stores do: an atomic
// write, and a damaged file set aside with a log line and read as an empty list, never an exception.
//
// The write methods are called only by the IPC handlers of src/main/ipc/habits.ts, that is from the owner's window: no
// agent tool, Card API operation, MCP server or canvas tool reaches them (test/contract/habits-store.test.ts).
// Session.send (ticket 03) only reads, through enabledFor.
//
// shortcut: each call reads the files again and nothing is cached; redo it if enabledFor shows up in the send path's
// timing (it reads two small files per message).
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

  /** The Habits a Session of Project `projectId` gets: every Project's first, then its own, each by creation. */
  list(projectId: string): Habit[] {
    return [...this.read('all', projectId), ...this.read('project', projectId)]
  }

  /** The texts appended to a message of a Session of Project `projectId`: list() without the disabled ones. */
  enabledFor(projectId: string): string[] {
    return this.list(projectId)
      .filter((habit) => habit.enabled)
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

  /** Changes the text, the switch or the scope of a Habit Project `projectId` sees; refused as addHabit is. */
  updateHabit(projectId: string, id: string, change: HabitChange): Habit {
    const current = this.find(projectId, id)
    const updated: Habit = {
      ...current,
      text: change.text === undefined ? current.text : habitText(change.text),
      enabled: change.enabled ?? current.enabled,
      scope: change.scope ?? current.scope,
    }
    this.checkLimit(projectId, updated)
    const others = (scope: HabitScope): Habit[] => this.read(scope, projectId).filter((habit) => habit.id !== id)
    if (updated.scope !== current.scope) this.write(current.scope, projectId, others(current.scope))
    this.write(updated.scope, projectId, [...others(updated.scope), updated])
    return updated
  }

  /** Removes a Habit Project `projectId` sees; an unknown id throws. */
  removeHabit(projectId: string, id: string): void {
    const current = this.find(projectId, id)
    this.write(
      current.scope,
      projectId,
      this.read(current.scope, projectId).filter((habit) => habit.id !== id),
    )
  }

  private find(projectId: string, id: string): Habit {
    const found = this.list(projectId).find((habit) => habit.id === id)
    if (found === undefined) throw new Error(`There is no Habit ${id} in this Project.`)
    return found
  }

  /**
   * Throws when `habit`, saved as it is, would give a Session more than MAX_ENABLED enabled Habits: a Session of
   * Project `projectId` for a Project Habit, a Session of any Project for a Habit of every Project.
   */
  private checkLimit(projectId: string, habit: Habit): void {
    if (!habit.enabled) return
    const projects = habit.scope === 'all' ? [...new Set([projectId, ...this.places.projectIds()])] : [projectId]
    for (const project of projects) {
      const others = this.list(project).filter((item) => item.enabled && item.id !== habit.id)
      if (others.length + 1 > MAX_ENABLED) {
        throw new Error(`A Session takes at most ${MAX_ENABLED} enabled Habits (its Project's and those of every Project): turn one off or remove it first.`)
      }
    }
  }

  private file(scope: HabitScope, projectId: string): string {
    return habitsFile(scope === 'all' ? this.places.appDir : this.places.projectDir(projectId))
  }

  private read(scope: HabitScope, projectId: string): Habit[] {
    const saved = readJsonFile(this.file(scope, projectId), fileSchema)
    // The file decides the scope: a record that says otherwise is read as the file says.
    return (saved?.habits ?? []).map((habit) => ({ ...habit, scope })).sort(byCreation)
  }

  private write(scope: HabitScope, projectId: string, habits: readonly Habit[]): void {
    writeJsonFile(this.file(scope, projectId), fileSchema, { version: 1, habits: [...habits].sort(byCreation) })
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
  })
  return shared
}
