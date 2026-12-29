// How many lines of the Sessions of worfy were merged (worfy-insights ticket 03). Once a day, before the Report of the day is
// written, the merged pull requests the PR tracker already knows are looked through: GitHub is asked nothing, and git
// fetches nothing. One counts when it went into a branch where work is gathered (the main one, `develop`, a release) and a
// Session of worfy worked on its branch (./sessions.ts); its lines are those between the first parent of its merge commit
// and that commit, by ./kinds.ts.
//
// - That is the whole change after a squash and after a merge commit. After a rebase GitHub names only the last commit: its
//   lines alone are counted, and the pull request is marked `rebased`.
// - `insights/merged.json` is what keeps a pull request from being counted twice, and what a Report takes its sums from, so
//   a day that is closed again says the same. No name is in it: a repository, a branch and a pull request lie there as
//   a hash. The one of a pull request is made of its address: a repository that is open in two Projects has it once.
// - A merge commit that is not in the repository yet, or a git that failed or was too slow, waits for the next days.
// - One Project that fails is passed over, and tried again the next day: its pull requests are not marked as seen.
import { hash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import type { OutboxReport } from '../../../shared/insights/schema'
import { parseGenerated } from '../../../shared/changes/parse'
import type { ChangesGit } from '../../changes/git'
import type { TrackedPull } from '../../github/prs'
import { readJsonFile } from '../../storage/json-file'
import type { MergedLines } from '../collect'
import { DAY_MS, dayOf, writePrivate } from '../outbox'
import { kindOf, PatchLines, type LineKind } from './kinds'

export const MERGED_FILE = 'merged.json'
export const PULLS_A_DAY = 20
export const DIFF_TIMEOUT_MS = 10_000
export const KEPT_DAYS = 90
export const WAIT_DAYS = 7

const hashSchema = z.string().regex(/^[0-9a-f]{16}$/)
const count = z.int().nonnegative()
const linesSchema = z.strictObject({ code: count, tests: count, docs: count })
const pullSchema = z.strictObject({ pr: hashSchema, branch: hashSchema, ticket: z.boolean() })
const countedSchema = pullSchema.extend({ day: z.iso.date(), rebased: z.literal(true).optional(), added: linesSchema, deleted: linesSchema })
const waitingSchema = pullSchema.extend({ commit: z.string(), head: z.string().nullable(), since: z.iso.date() })
const repositorySchema = z.strictObject({
  /** Everything merged before this moment was looked at. */
  upTo: z.number(),
  counted: z.array(countedSchema),
  waiting: z.array(waitingSchema),
})
const fileSchema = z.strictObject({ v: z.literal(1), repositories: z.record(hashSchema, repositorySchema) })
type Lines = z.infer<typeof linesSchema>
type Repository = z.infer<typeof repositorySchema>
type Waiting = z.infer<typeof waitingSchema>

/** A repository of a Project. */
export interface MergedRepository {
  folder: string
  /** What the PR tracker found so far; null while GitHub has not answered it (PrTracker.known). */
  pulls: readonly TrackedPull[] | null
  /** The name of its main branch; null when nothing here says it. */
  main: () => Promise<string | null>
}

export interface MergedOptions {
  /** <data folder>/insights. */
  folder: string
  projects: () => readonly { id: string; path: string }[]
  repositories: (root: string) => Promise<readonly MergedRepository[]>
  /** Those of `bases` where work is gathered, whatever the main branch: no pull request from one of them counts (gatheringBranches). */
  gathering: (project: { id: string; path: string }, bases: readonly string[]) => Promise<ReadonlySet<string>>
  /** Those of `branches` a Session of worfy worked on, each with whether it is the branch of a Ticket. */
  branches: (project: { id: string; path: string }, branches: readonly string[]) => Promise<ReadonlyMap<string, boolean>>
  git: ChangesGit
  /** Told that a Project was passed over: once for each time. */
  failed: (error: unknown) => void
  now?: () => number
}

const short = (...parts: readonly string[]): string => hash('sha256', JSON.stringify(parts), 'hex').slice(0, 16)
const none = (): Lines => ({ code: 0, tests: 0, docs: 0 })
const startOf = (day: string): number => Date.parse(`${day}T00:00:00.000Z`)
const COMMIT = /^[0-9a-f]{40,64}$/

/** What `commit` brought into the branch it was merged into; null when git cannot say now. */
export async function linesOf(git: ChangesGit, cwd: string, commit: string): Promise<{ added: Lines; deleted: Lines } | null> {
  if (!COMMIT.test(commit)) return null
  const patch = new PatchLines()
  const read = await git(cwd, ['diff', '-U0', '-M', '--ignore-submodules=all', `${commit}^1`, commit, '--'], { timeoutMs: DIFF_TIMEOUT_MS, onChunk: (chunk) => patch.write(chunk) })
  if (read.code !== 0) return null
  const files = [...patch.files].flatMap(([path, lines]): [string, LineKind, typeof lines][] => {
    const kind = kindOf(path)
    return kind === null ? [] : [[path, kind, lines]]
  })
  const generated = await generatedOf(git, cwd, commit, files.map(([path]) => path))
  const added = none()
  const deleted = none()
  for (const [path, kind, lines] of files) {
    if (generated.has(path)) continue
    added[kind] += lines.added
    deleted[kind] += lines.deleted
  }
  return { added, deleted }
}

async function generatedOf(git: ChangesGit, cwd: string, commit: string, paths: readonly string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set()
  const input = `${paths.join('\0')}\0`
  // A git before 2.40 knows no --source: it answers by the files that are checked out.
  for (const source of [[`--source=${commit}`], []]) {
    const read = await git(cwd, ['check-attr', '-z', '--stdin', ...source, 'linguist-generated'], { input, timeoutMs: DIFF_TIMEOUT_MS })
    if (read.code === 0) return parseGenerated(read.stdout)
  }
  return new Set()
}

/**
 * Whether `commit` is only the last of several commits a rebase put on the main branch: it has one parent and is the head of
 * the pull request over again, whose branch had more commits than that one.
 */
export async function isRebased(git: ChangesGit, cwd: string, commit: string, head: string | null): Promise<boolean> {
  if (head === null || !COMMIT.test(head) || !COMMIT.test(commit)) return false
  const log = async (...args: string[]): Promise<string | null> => {
    const read = await git(cwd, ['log', ...args, '--'], { timeoutMs: DIFF_TIMEOUT_MS })
    return read.code === 0 ? read.stdout : null
  }
  if ((await log('-1', '--format=%P', commit))?.trim().includes(' ') !== false) return false
  const same = '--format=%an%x00%at%x00%B'
  const merged = await log('-1', same, commit)
  if (merged === null || merged !== (await log('-1', same, head))) return false
  return (await log('-2', '--format=%H', `${commit}^1..${head}`))?.trim().includes('\n') === true
}

export class Merged implements MergedLines {
  private readonly repositories: Record<string, Repository>
  /** The repositories whose waiting pull requests were tried for a day already. */
  private readonly tried = new Set<string>()
  private dropped = false

  constructor(private readonly options: MergedOptions) {
    this.repositories = readJsonFile(join(options.folder, MERGED_FILE), fileSchema)?.repositories ?? {}
  }

  of(day: string): OutboxReport['code'] {
    const pulls = Object.values(this.repositories).flatMap(({ counted }) => counted.filter((pull) => pull.day === day))
    const sum = (side: 'added' | 'deleted'): Lines => pulls.reduce((total, pull) => ({ code: total.code + pull[side].code, tests: total.tests + pull[side].tests, docs: total.docs + pull[side].docs }), none())
    const branches = (of: typeof pulls): number => new Set(of.map(({ branch }) => branch)).size
    return { added: sum('added'), deleted: sum('deleted'), branches: branches(pulls), tickets: branches(pulls.filter(({ ticket }) => ticket)) }
  }

  drop(): void {
    this.dropped = true
  }

  async count(days: readonly string[], since = 0): Promise<boolean> {
    let answered = true
    for (const project of this.options.projects()) {
      try {
        if (!(await this.countProject(project, days, since))) answered = false
      } catch (error) {
        this.options.failed(error)
      }
      if (this.dropped) return true
      this.save(days)
    }
    return answered
  }

  private async countProject(project: { id: string; path: string }, days: readonly string[], since: number): Promise<boolean> {
    const repositories = (await this.options.repositories(project.path)).map((repository) => {
      const key = short(project.id, repository.folder)
      // What was merged before worfy began to count is not its work of today.
      const kept = (this.repositories[key] ??= { upTo: Math.max(startOf(days[0]!), since), counted: [], waiting: [] })
      // The clock was ahead, and was put right since.
      kept.upTo = Math.min(kept.upTo, (this.options.now ?? Date.now)())
      return { key, kept, repository }
    })
    /** The first of `days` from `day` on with room for one more pull request of this Project. */
    const dayFor = (day: string): string | undefined =>
      days.find((each) => each >= day && repositories.reduce((sum, { kept }) => sum + kept.counted.filter((pull) => pull.day === each).length, 0) < PULLS_A_DAY)
    let answered = true
    for (const { key, kept, repository } of repositories) {
      await this.countWaiting(key, kept, repository.folder, days, dayFor)
      if (repository.pulls === null) answered = false
      else await this.countPulls(project, kept, repository, repository.pulls, days, dayFor)
    }
    return answered
  }

  private async countPulls(project: { id: string; path: string }, kept: Repository, { folder: cwd, main: mainOf }: MergedRepository, known: readonly TrackedPull[], days: readonly string[], dayFor: (day: string) => string | undefined): Promise<void> {
    const end = startOf(days.at(-1)!) + DAY_MS
    const due = known
      .flatMap((pull) => {
        const at = pull.state === 'MERGED' && pull.mergedAt !== null ? Date.parse(pull.mergedAt) : NaN
        const pr = short(pull.url)
        const waits = kept.waiting.some((each) => each.pr === pr)
        return at >= kept.upTo && at < end && pull.mergeCommit !== null && !waits ? [{ pull, pr, commit: pull.mergeCommit, at }] : []
      })
      .sort((a, b) => a.at - b.at)
    if (due.length === 0) return
    const main = await mainOf()
    const merges = known.filter(({ state, mergedAt }) => state === 'MERGED' && mergedAt !== null)
    const gathering = await this.options.gathering(project, [...new Set(merges.flatMap(({ baseBranch }) => baseBranch ?? []))])
    // One into a branch of work comes on with that branch, and is counted there.
    const isGathered = ({ branch, baseBranch }: TrackedPull): boolean => baseBranch !== null && branch !== main && (baseBranch === main || gathering.has(baseBranch))
    // A fix that went into two of them as it was, `main` and `develop`, is one work: its first merge counts.
    const isAgain = ({ branch, headSha, mergedAt, number }: TrackedPull): boolean =>
      headSha !== null &&
      merges.some((other) => {
        const earlier = Date.parse(other.mergedAt!) - Date.parse(mergedAt!) || other.number - number
        return earlier < 0 && other.branch === branch && other.headSha === headSha && isGathered(other)
      })
    const isWork = (pull: TrackedPull): boolean => isGathered(pull) && !isAgain(pull)
    const linked = await this.options.branches(project, due.flatMap(({ pull }) => (isWork(pull) ? [pull.branch] : [])))
    for (const { pull, pr, commit, at } of due) {
      const ticket = isWork(pull) ? linked.get(pull.branch) : undefined
      if (ticket !== undefined) {
        const day = dayFor(dayOf(at))
        // The rest is for the next day.
        if (day === undefined) {
          kept.upTo = at
          return
        }
        const waits = { pr, branch: short(pull.url.replace(/\/pull\/\d+$/u, ''), pull.branch), ticket, commit, head: pull.headSha, since: days.at(-1)! }
        if (!(await this.countOne(kept, cwd, waits, day))) kept.waiting.push(waits)
      }
      kept.upTo = at + 1
    }
  }

  private async countWaiting(key: string, kept: Repository, cwd: string, days: readonly string[], dayFor: (day: string) => string | undefined): Promise<void> {
    const last = days.at(-1)!
    if (this.tried.has(`${key} ${last}`)) return
    this.tried.add(`${key} ${last}`)
    for (const waits of [...kept.waiting]) {
      const old = startOf(last) - startOf(waits.since) >= WAIT_DAYS * DAY_MS
      const day = dayFor(waits.since)
      if ((day !== undefined && (await this.countOne(kept, cwd, waits, day))) || old) kept.waiting = kept.waiting.filter((each) => each !== waits)
    }
  }

  /** Whether it is counted already, in whatever Project. */
  private isCounted(pr: string): boolean {
    return Object.values(this.repositories).some(({ counted }) => counted.some((pull) => pull.pr === pr))
  }

  /** True when it needs no more work, for it is counted now or was before; false when git cannot say now what was merged. */
  private async countOne(kept: Repository, cwd: string, { pr, branch, ticket, commit, head }: Waiting, day: string): Promise<boolean> {
    if (this.isCounted(pr)) return true
    const lines = await linesOf(this.options.git, cwd, commit)
    if (lines === null) return false
    const rebased = await isRebased(this.options.git, cwd, commit, head)
    kept.counted.push({ pr, branch, ticket, day, ...(rebased ? { rebased } : {}), ...lines })
    return true
  }

  private save(days: readonly string[]): void {
    const oldest = dayOf(startOf(days.at(-1)!) - KEPT_DAYS * DAY_MS)
    for (const [key, kept] of Object.entries(this.repositories)) {
      kept.counted = kept.counted.filter(({ day }) => day > oldest)
      // Of a Project that is gone nothing stays.
      if (kept.counted.length === 0 && kept.waiting.length === 0 && dayOf(kept.upTo) <= oldest) delete this.repositories[key]
    }
    writePrivate(this.options.folder, MERGED_FILE, fileSchema, { v: 1, repositories: this.repositories })
  }
}
