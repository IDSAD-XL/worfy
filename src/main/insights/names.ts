// The names the cleaning of a Report looks for (worfy-insights ticket 02): of the Projects and their repositories, their
// branches and Epics, of the person and the computer. git is only asked: nothing is written, no file of a Project is read.
//
// A name that could not be read is a name that would go out, so a git that did not answer, or own words of Masking that
// are lost, throw: then no text is cleaned, and none is kept (collect.ts). A folder that is gone or is no repository has
// no branches to hide.
import { execFile, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { NAME_KINDS, type NameKind, type PrivateNames } from './clean'

export interface NamedProject {
  id: string
  name: string
  path: string
}

export interface NameSources {
  projects: () => readonly NamedProject[]
  /** The own words of Masking of a Project; throws when they are lost. */
  ownWords: (projectId: string) => readonly string[]
  /** The names of the Epics worfy has read. */
  epics: () => readonly string[]
  /** The Linked machines, with where they answer. */
  machines: () => readonly { name: string; address: string }[]
  /** The claude.ai connectors worfy heard of; throws when those it keeps cannot be read. */
  connectors?: () => readonly string[]
  home: string
  user: string
  host: string
  /** Other folders of the person whose path may have spaces: the data folder. */
  folders: readonly string[]
}

/** What git answered: its exit code, null when it did not start or was stopped. */
export interface GitAnswer {
  code: number | null
  stdout: string
  stderr: string
}
interface Question {
  folder: string
  args: readonly string[]
}

const GIT_MS = 5_000
/** All of git at the quit, which waits for it. */
const GIT_AT_QUIT_MS = 1_500
const BYTES_MAX = 32 * 1024 * 1024
/** How many repositories of a Project above several are looked at. */
const REPOSITORIES_MAX = 200

/** What stands before the name of a branch in many teams, and says nothing. */
const BRANCH_KINDS = new Set(['feature', 'features', 'feat', 'fix', 'fixes', 'bugfix', 'hotfix', 'chore', 'release', 'releases', 'docs', 'test', 'tests', 'refactor', 'batch', 'worktree', 'dependabot', 'renovate', 'revert'])

/** A branch, and the parts of its name that may stand alone: the Epic of `<epic>/02`, `shop-login` of `fix/shop-login`. */
function branchNames(branch: string): string[] {
  const parts = branch.split('/')
  if (parts.length === 1) return [branch]
  const [first = ''] = parts
  return [branch, ...(first.length > 2 && !BRANCH_KINDS.has(first.toLowerCase()) ? [first] : []), ...parts.slice(1).filter((part) => /[^\d._-][-_.]+[^\d._-]/.test(part))]
}

/** Who and what the address of a remote names: `git@host:owner/repo.git`, `https://host/owner/repo`, a folder. */
export function remoteNames(url: string): { repository: string; owners: string[]; host: string | null } {
  const bare = url.trim().replace(/[\\/]+$/, '').replace(/\.git$/i, '')
  const [, host = null, path = bare] = /^(?:[a-z][a-z0-9+.-]*:\/\/)(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.*)$/i.exec(bare) ?? /^(?:[^@/\\:]+@)?([^/\\:]{2,}):(.*)$/.exec(bare) ?? []
  const parts = path.split(/[\\/]+/).filter((part) => part !== '')
  return { repository: parts.at(-1) ?? '', owners: host === null ? [] : parts.slice(0, -1), host }
}

/** Reads the names, asking git by the way: the app asks it in the background, the quit waits for each answer. `inTime` throws when there is no time left. */
function* gather(sources: NameSources, inTime: () => void = () => undefined): Generator<Question, PrivateNames, GitAnswer> {
  const projects = sources.projects()
  const names = { project: new Set<string>(), branch: new Set<string>(sources.epics()), user: new Set<string>(), machine: new Set<string>() }
  const folders = new Set<string>([sources.home, ...sources.folders])
  const person = (name: string): void => {
    names.user.add(name)
    // A name alone, `Ann` of `Ann Lee`; not a word of worfy's own lines, `Will`.
    for (const part of name.split(/\s+/)) if (part.length > 2 && !/^(?:will|may|can|mark|art)$/i.test(part)) names.user.add(part)
  }
  person(sources.user)
  person(basename(sources.home))
  names.machine.add(sources.host).add(sources.host.split('.')[0] ?? '')
  for (const { name, address } of sources.machines()) names.machine.add(name).add(address)

  function* repository(folder: string): Generator<Question, boolean, GitAnswer> {
    const refs = yield { folder, args: ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'] }
    if (refs.code === 128 && /not a git repository/i.test(refs.stderr)) return false
    // The error names no Project: it goes to the log, and the log is read here again.
    if (refs.code !== 0) throw new Error('git did not name the branches of a Project')
    for (const ref of refs.stdout.split(/\r?\n/)) {
      const branch = /^refs\/(?:heads|remotes\/[^/]+)\/(.+)$/.exec(ref)?.[1]
      if (branch !== undefined && branch !== 'HEAD') for (const name of branchNames(branch)) names.branch.add(name)
    }
    const settings = yield { folder, args: ['config', '--get-regexp', String.raw`^(user\.name|remote\..*\.url)$`] }
    // Code 1: none of them is set.
    if (settings.code !== 0 && settings.code !== 1) throw new Error('git did not name the remotes of a Project')
    for (const line of settings.stdout.split(/\r?\n/)) {
      const [, key = '', value = ''] = /^(\S+) (.*)$/.exec(line) ?? []
      if (key === 'user.name') {
        person(value)
      } else if (value !== '') {
        const { repository: own, owners, host } = remoteNames(value)
        names.project.add(own)
        for (const owner of owners) names.user.add(owner)
        if (host !== null) names.machine.add(host)
      }
    }
    return true
  }

  for (const { id, name, path } of projects) {
    names.project.add(id).add(name).add(basename(path))
    folders.add(path)
    inTime()
    for (const epic of epicFolders(path)) names.branch.add(epic)
    if (!existsSync(path) || (yield* repository(path))) continue
    // A folder above several repositories (ADR-0045).
    const inside = readdirSync(path, { withFileTypes: true }).filter((entry) => existsSync(join(path, entry.name, '.git')))
    for (const { name: folder } of inside.slice(0, REPOSITORIES_MAX)) {
      inTime()
      names.project.add(folder)
      folders.add(join(path, folder))
      yield* repository(join(path, folder))
    }
  }
  // A number says nothing of the person and stands in half of all lines.
  const said = (all: ReadonlySet<string>): string[] => [...all].filter((name) => name.trim() !== '' && !/^\d+$/.test(name))
  return {
    folders: [...folders],
    names: { project: said(names.project), branch: said(names.branch), user: said(names.user), machine: said(names.machine) },
    ownWords: [...new Set(projects.flatMap(({ id }) => sources.ownWords(id)))],
    connectors: sources.connectors?.() ?? [],
  }
}

/** The Epics of a Project by the names of their folders: worfy may not have read its workflow yet, or could not. */
function epicFolders(root: string): string[] {
  try {
    return readdirSync(join(root, '.scratch'), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? [entry.name] : []))
  } catch {
    return []
  }
}

/**
 * Every name read since worfy started. A Project taken off the list, a branch deleted or a machine no longer linked is
 * still in the lines before that, and in what worfy says of taking it off.
 */
export class KnownNames {
  private readonly folders = new Set<string>()
  private readonly names: Record<NameKind, Set<string>> = { project: new Set(), branch: new Set(), user: new Set(), machine: new Set() }
  private readonly ownWords = new Set<string>()
  private readonly connectors = new Set<string>()

  /** A Project as it came into the list, before git was asked of it. */
  addProject({ id, name, path }: NamedProject): void {
    this.folders.add(path)
    this.names.project.add(id).add(name).add(basename(path))
  }

  /** Adds what was read now; answers all that is known. */
  add({ folders, names, ownWords, connectors = [] }: PrivateNames): PrivateNames {
    for (const folder of folders) this.folders.add(folder)
    for (const kind of NAME_KINDS) for (const name of names[kind]) this.names[kind].add(name)
    for (const word of ownWords) this.ownWords.add(word)
    for (const connector of connectors) this.connectors.add(connector)
    const { project, branch, user, machine } = this.names
    return { folders: [...this.folders], names: { project: [...project], branch: [...branch], user: [...user], machine: [...machine] }, ownWords: [...this.ownWords], connectors: [...this.connectors] }
  }
}

/** Without the GIT_* variables of the caller, which would point each call at one repository; English, for the one answer read. */
export function gitEnv(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:GIT_|LC_ALL$|LANGUAGE$)/i.test(key)))
  return { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
}
const gitArgs = ({ folder, args }: Question): string[] => ['-C', folder, '-c', 'core.fsmonitor=false', ...args]

const askGit = (question: Question): Promise<GitAnswer> =>
  new Promise((resolve) => {
    execFile('git', gitArgs(question), { env: gitEnv(), timeout: GIT_MS, killSignal: 'SIGKILL', maxBuffer: BYTES_MAX, encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) =>
      resolve({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : null, stdout, stderr }),
    )
  })

export async function readNames(sources: NameSources, ask: (question: Question) => Promise<GitAnswer> = askGit): Promise<PrivateNames> {
  const reading = gather(sources)
  let step = reading.next()
  while (!step.done) step = reading.next(await ask(step.value))
  return step.value
}

/** The names at once, for the quit; throws when git takes longer than the quit may wait. */
export function readNamesNow(sources: NameSources, within = GIT_AT_QUIT_MS): PrivateNames {
  const until = performance.now() + within
  const left = (): number => {
    const ms = until - performance.now()
    if (ms < 1) throw new Error('git did not name the branches in time')
    return Math.ceil(ms)
  }
  const reading = gather(sources, () => void left())
  let step = reading.next()
  while (!step.done) {
    const { status, stdout, stderr } = spawnSync('git', gitArgs(step.value), { env: gitEnv(), timeout: left(), killSignal: 'SIGKILL', maxBuffer: BYTES_MAX, encoding: 'utf8', windowsHide: true })
    step = reading.next({ code: status, stdout: stdout ?? '', stderr: stderr ?? '' })
  }
  return step.value
}
