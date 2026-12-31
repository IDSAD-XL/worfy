// The answer of `home.watch` as the push scheduler reads it (worfy-mobile ticket 17): the Projects as last sent, and which of
// them have to be built again. One keeper stands behind all phones (src/main/ipc/home.ts).
//
// - Nothing is listened to, read or timed before the first read; `closed` ends all of it, a read under way too.
// - A Project is built again only after a source told of it, and once more at the scheduler's safety tick (`fresh`). One that
//   came out the same is the same object, so a phone is sent its place alone (homePatchOf).
// - A chat that works moves all the time. A Project of which only that changed (`now` and the times of its chats) is sent at
//   most once in MOTION_MS: until then the one sent last stands, and the scheduler is asked to read again when it is over.
// - Each Project is held to its contract alone: the channel checks the answer as a whole, and one Project would refuse all.
import { isDeepStrictEqual } from 'node:util'
import { homeProjectSchema, type Home, type HomeProject } from '../../shared/ipc/home'
import type { MaskedSessions } from '../agent/client-events'
import type { PushPace } from '../push/scheduler'
import { homeProjectOf, NO_FACTS, withoutMotion, type HomeFacts } from './project'

/** The least time between two sends of a Project whose chats alone moved. */
export const MOTION_MS = 5_000

/** How many Projects are built at once. */
const AT_ONCE = 4

export interface HomeListed {
  readonly id: string
  readonly name: string
  readonly path: string
}

/** Tells of a Project whose facts may be others now, null: of every one; `motion`: only what its chats do. */
export type HomeChanged = (projectId: string | null, motion?: 'motion') => void

export interface HomeSources {
  /** The Projects a phone may see, in the order of worfy's list. */
  projects(): readonly HomeListed[]
  /** Starts following the sources; answers the function that ends it. */
  listen(changed: HomeChanged): () => void
  /**
   * What main has of a Project now; `fresh`: nothing kept on the word of events is trusted. `since`: when the answer was
   * asked for, by performance.now(): the sources of all its Projects are waited for together.
   */
  facts(project: HomeListed, fresh: boolean, since: number): Promise<HomeFacts>
}

interface Kept {
  readonly project: HomeProject
  /** When the answer it came new in was ready. */
  since: number
}

export class HomeKeeper {
  private readonly kept = new Map<string, Kept>()
  private readonly dirty = new Map<string, 'all' | 'motion'>()
  /** The Projects that came new in the read under way. */
  private readonly built: Kept[] = []
  /** The Projects that did not fit their contract when they were built last: said once in the log. */
  private readonly unfit = new Set<string>()
  /** The end of the last Project being made: one at a time is. */
  private making: Promise<unknown> = Promise.resolve()
  private stop: (() => void) | null = null
  private ended = false
  private readAt = 0
  private againAt = Infinity

  /** `touch`: something changed that the answer may show. `now`: a clock that never goes back, ms. */
  constructor(
    private readonly sources: HomeSources,
    private readonly sessions: () => MaskedSessions,
    private readonly touch: () => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  async read(fresh: boolean): Promise<Home> {
    if (this.ended) throw new Error('nobody asks for the Projects any more')
    this.readAt = this.now()
    this.againAt = Infinity
    this.built.length = 0
    this.stop ??= this.sources.listen((projectId, motion) => this.changed(projectId, motion))
    const since = performance.now()
    const idsNow = (): Set<string> => new Set(this.sources.projects().map(({ id }) => id))
    const [listed, ids] = [this.sources.projects(), idsNow()]
    for (const id of [...this.kept.keys()]) if (!ids.has(id)) this.kept.delete(id)
    const projects: HomeProject[] = []
    for (let from = 0; from < listed.length; from += AT_ONCE) {
      projects.push(...(await Promise.all(listed.slice(from, from + AT_ONCE).map((project) => this.project(project, fresh, since)))))
      // A window waits no longer than for a few Projects.
      if (this.ended) break
      await new Promise((next) => setImmediate(next))
    }
    // The whole answer goes out now, not each Project as it was built.
    for (const kept of this.built) kept.since = this.now()
    // One that left the list meanwhile, or is kept on this computer only since, does not go.
    const still = idsNow()
    return { projects: projects.filter(({ id }) => still.has(id)) }
  }

  /** When to read again: once a Project that waits out its MOTION_MS may be sent. */
  pace(): PushPace {
    return this.againAt === Infinity ? {} : { againMs: Math.max(0, this.againAt - this.readAt) }
  }

  closed(): void {
    this.ended = true
    this.stop?.()
    this.stop = null
    this.kept.clear()
    this.dirty.clear()
  }

  private changed(projectId: string | null, motion?: 'motion'): void {
    for (const id of projectId === null ? this.sources.projects().map((project) => project.id) : [projectId]) {
      if (motion === undefined) this.dirty.set(id, 'all')
      else if (!this.dirty.has(id)) this.dirty.set(id, motion)
    }
    this.touch()
  }

  private async project(listed: HomeListed, fresh: boolean, since: number): Promise<HomeProject> {
    const { id } = listed
    const before = this.kept.get(id)
    const why = fresh ? 'all' : this.dirty.get(id)
    if (before !== undefined && why === undefined) return before.project
    if (before !== undefined && why === 'motion' && this.waits(before)) return before.project
    // A change from here on is of the next read.
    this.dirty.delete(id)
    const next = await this.build(listed, fresh, since)
    if (before !== undefined) {
      if (isDeepStrictEqual(before.project, next)) return before.project
      if (isDeepStrictEqual(withoutMotion(before.project), withoutMotion(next)) && this.waits(before)) {
        if (!this.dirty.has(id)) this.dirty.set(id, 'motion')
        return before.project
      }
    }
    if (this.ended) return next
    const kept = { project: next, since: this.now() }
    this.kept.set(id, kept)
    this.built.push(kept)
    return next
  }

  /** Whether `kept` still has to stand, by MOTION_MS; the end of it is when to read again. */
  private waits({ since }: Kept): boolean {
    const until = since + MOTION_MS
    if (this.now() >= until) return false
    this.againAt = Math.min(this.againAt, until)
    return true
  }

  /** A Project whose facts cannot be read, or do not fit its contract, is shown by its name alone: left out, it would look removed. */
  private async build(listed: HomeListed, fresh: boolean, since: number): Promise<HomeProject> {
    const { id } = listed
    /** Its facts are read beside those of others; it is made after them, for the pieces of all would hold a window together. */
    const made = (facts: HomeFacts): Promise<HomeProject> => {
      const project = this.making.then(async () => {
        await new Promise((next) => setImmediate(next))
        return homeProjectOf(listed, facts, this.sessions())
      })
      this.making = project.catch(() => undefined)
      return project
    }
    try {
      const project = await made(await this.sources.facts(listed, fresh, since))
      const fits = homeProjectSchema.safeParse(project)
      if (fits.success) {
        this.unfit.delete(id)
        return project
      }
      // The places alone: what stands there is the Project's.
      if (!this.unfit.has(id)) console.warn(`[home] ${id} does not fit its contract: ${fits.error.issues.slice(0, 5).map(({ path, code }) => `${path.join('.')} (${code})`).join(', ')}`)
      this.unfit.add(id)
    } catch (error) {
      console.warn(`[home] ${id} could not be read`, error)
    }
    return made(NO_FACTS)
  }
}
