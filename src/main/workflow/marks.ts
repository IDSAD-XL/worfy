// The agents' marks of a Ticket (ADR-0067, item 2): `review` and `check/<name>`, each bound to a
// commit SHA. One interface, two stores by the Project's mode, both only read here:
// - Full mode — the commit statuses of the PR's head commit, from the `statusCheckRollup` the PR
//   tracker already reads (src/main/github/prs.ts): the context is the kind, the state the verdict.
//   GitHub keeps the newest status per context, and the rollup is of the head commit only, so every
//   such mark is on the head SHA. `skipped` is written there as `success` with the description
//   `skipped`; the rollup carries no description, so it reads as `success` — the Stage passes either way.
// - Silent mode — `<Harness home>/runs/<project>/marks/<epic>-<NN>.json`, the file `bin/ticket mark`
//   appends to: `{epic, num, marks: [{kind, verdict, sha, at}]}`, `<NN>` spelled as in the Ticket file's
//   name (`007-x.md`: `007`). A missing file is no marks; a broken one is no marks too, and the reason
//   goes to the log once until it changes. Nothing is written.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { markVerdictSchema, type MarkFact } from '../../shared/workflow/pipeline'
import type { MarkStatus } from '../github/prs'

/** The kinds of marks a Stage reads; `deploy` is a deploy script's status, read by src/main/github/deployments.ts. */
const AGENT_KIND = /^(review|check\/[a-z0-9][a-z0-9-]*)$/u

const VERDICT_OF_STATE: Record<string, MarkFact['verdict']> = { SUCCESS: 'success', FAILURE: 'failure', ERROR: 'failure', PENDING: 'pending', EXPECTED: 'pending' }

/** Full mode: the agents' marks among the head commit's statuses, as marks on `headSha`. */
export function marksFromStatuses(statuses: readonly MarkStatus[], headSha: string | null): MarkFact[] {
  if (headSha === null) return []
  return statuses.flatMap((status) => {
    const verdict = VERDICT_OF_STATE[status.state]
    return AGENT_KIND.test(status.context) && verdict !== undefined ? [{ kind: status.context, verdict, sha: headSha, at: status.at }] : []
  })
}

const markFileSchema = z.object({
  marks: z.array(
    z.object({
      kind: z.string().regex(AGENT_KIND),
      verdict: markVerdictSchema,
      sha: z.string().regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/u),
      at: z.string().nullish(),
    }),
  ),
})

/** The file `bin/ticket mark` keeps a Ticket's marks in, in Silent mode; `num` is the number as the Ticket file's name spells it. */
export const markFilePath = (harnessHome: string, project: string, epic: string, num: string): string => join(harnessHome, 'runs', project, 'marks', `${epic}-${num}.json`)

/**
 * The spellings of `num` the marks files of the Epic are named by. The workflow model has the number only, so they come from
 * the names in the folder: an Epic has one Ticket of a number, and `bin/ticket` refuses two. `05` is always among them and
 * is not looked for there: the file system may match the Epic's name in another letter case.
 */
async function spellings(folder: string, epic: string, num: number): Promise<string[]> {
  const usual = String(num).padStart(2, '0')
  const names = await readdir(folder).catch(() => [] as string[])
  const others = names.flatMap((name) => {
    if (!name.startsWith(`${epic}-`) || !name.endsWith('.json')) return []
    const digits = name.slice(epic.length + 1, -'.json'.length)
    return /^\d+$/u.test(digits) && Number(digits) === num && digits !== usual ? [digits] : []
  })
  return [usual, ...others]
}

export interface SilentMarksOptions {
  harnessHome: string
  /** The Profile's name, `_resolved.name`. */
  project: string
  /** Where the reason a file is broken goes; console.warn by default. */
  log?: ((message: string) => void) | undefined
}

/** Reads the Silent mode marks files; remembers which broken file it has already logged. */
export class SilentMarks {
  private readonly logged = new Map<string, string>()

  constructor(private readonly options: SilentMarksOptions) {}

  /** The marks of one Ticket, oldest first. Two files are left by a renamed Ticket file (`5-x.md` to `05-x.md`): both count. */
  async read(epic: string, num: number): Promise<MarkFact[]> {
    const { harnessHome, project } = this.options
    const found: MarkFact[][] = []
    for (const spelled of await spellings(join(harnessHome, 'runs', project, 'marks'), epic, num)) {
      const marks = await this.readFile(markFilePath(harnessHome, project, epic, spelled))
      if (marks.length > 0) found.push(marks)
    }
    if (found.length < 2) return found[0] ?? []
    const time = (mark: MarkFact): number => Date.parse(mark.at ?? '') || 0
    return found.flat().sort((a, b) => time(a) - time(b))
  }

  private async readFile(file: string): Promise<MarkFact[]> {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.logged.delete(file)
        return []
      }
      return this.broken(file, `it cannot be read: ${(error as Error).message}`)
    }
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch (error) {
      return this.broken(file, `it is not JSON: ${(error as Error).message}`)
    }
    const parsed = markFileSchema.safeParse(json)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return this.broken(file, `it is not a marks file: ${issue ? `${issue.path.join('.') || '(the whole file)'}: ${issue.message}` : ''}`)
    }
    this.logged.delete(file)
    return parsed.data.marks.map((mark) => ({ kind: mark.kind, verdict: mark.verdict, sha: mark.sha, at: mark.at ?? null }))
  }

  private broken(file: string, reason: string): MarkFact[] {
    if (this.logged.get(file) !== reason) {
      this.logged.set(file, reason)
      ;(this.options.log ?? ((message: string) => console.warn(message)))(`[pipeline] the marks of ${file} are not read, ${reason}; the Ticket counts as having no marks`)
    }
    return []
  }
}
