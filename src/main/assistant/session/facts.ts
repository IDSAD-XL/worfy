// What worfy tells the Chat of the Assistant about this Machine and its Projects (worfy-polish ticket 556): the time zone and
// the language, each Project with its folder, its repositories, the GitHub login its commands run under and its Vendor
// accounts, and where the skills lie. Without them the model guessed what worfy knows. Data in the first message of a
// conversation, again when something of it changed, and after a compaction (chat.ts); a login is a name, never a token.
//
// They are read anew for each message, in facts-app.ts. A Profile that takes long holds the person's message no longer
// than FACTS_WAIT_MS: it goes with what was read before, and what is read then comes with the next message. After such a
// wait (a Project on a disk that does not answer) the next messages do not wait again while there are earlier facts.
import { createHash } from 'node:crypto'

export interface RepositoryFacts {
  name: string
  folder: string
  /** `owner/name` of its `origin`; null: none, or not on a host. */
  remote: string | null
}

export interface ProjectFacts {
  name: string
  folder: string
  repositories: RepositoryFacts[]
  /** The GitHub login `gh` and `git` run under in its folders; null: the one gh is signed in as, and `githubNote` says why. */
  githubLogin: string | null
  githubNote?: string
  /** The name of its account of each Vendor. */
  vendorAccounts: Record<string, string>
  /** The folder of skills only this Project has, outside its repositories; absent: none. */
  privateSkills?: string
}

/** A Jira site the claude.ai connectors of the person give, with their switch for it in Settings → Assistant (worfy-polish 564). */
export interface JiraSiteFacts {
  site: string
  cloudId: string
  /** The connectors that give it, by their names. */
  connectors: string[]
  /** False: the person turned it off, so it is not asked. */
  on: boolean
}

export interface ChatFacts {
  timeZone: string
  /** The language of worfy's Guide: the one the person reads. */
  language: string
  /** The folder of the person's own skills. */
  skills: string
  projects: ProjectFacts[]
  /** The Jira sites the check of Jira found; absent: it found none yet. */
  jiraSites?: JiraSiteFacts[]
}

/** How long a message of the person waits for the facts. */
export const FACTS_WAIT_MS = 5_000

/** What tells one reading of the facts from another. */
export const factsDigest = (facts: ChatFacts): string => createHash('sha256').update(JSON.stringify(facts)).digest('hex').slice(0, 16)

/** The facts as a message of the Chat carries them; `again`: the conversation was told others before. */
export function factsLines(facts: ChatFacts, again: boolean): string[] {
  return [
    '',
    again
      ? 'What worfy knows of this Machine and its Projects changed; this replaces what it told you before:'
      : 'What worfy knows of this Machine and its Projects. Use it instead of guessing; a Project has skills of its own in `.claude/skills` of its folders too:',
    '```json',
    JSON.stringify(facts),
    '```',
  ]
}

/**
 * Reads the facts with `gather`, one reading at a time, and answers within `waitMs`: the ones just read, else the last
 * ones, else null. Once a reading took longer, the last ones are answered at once until a reading is in time again.
 */
export function factsReader(gather: () => Promise<ChatFacts>, log: (message: string, error: unknown) => void, waitMs: number = FACTS_WAIT_MS): () => Promise<ChatFacts | null> {
  let last: ChatFacts | null = null
  let reading: Promise<ChatFacts | null> | null = null
  let slow = false
  const read = async (): Promise<ChatFacts | null> => {
    const began = performance.now()
    try {
      last = await gather()
    } catch (error) {
      log('[assistant] what worfy tells the chat of the Projects was not read', error)
    } finally {
      reading = null
      slow = performance.now() - began > waitMs
    }
    return last
  }
  return async () => {
    reading ??= read()
    if (slow && last !== null) return last
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((done) => (timer = setTimeout(() => {
      slow = true
      done(null)
    }, waitMs)))
    const facts = await Promise.race([reading, late])
    clearTimeout(timer)
    return facts ?? last
  }
}
