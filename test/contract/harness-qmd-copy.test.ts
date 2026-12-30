// The git copy qmd reads the documents of a Full mode Project from (harness/lib/qmd-copy.cjs, worfy-polish ticket
// 386). The copy lies at ~/.cache/qmd/<project>-<branch> and outlives "Remove project…": another repository
// connected under the same name must not be searched through the documents of the first one. The scripts are the
// Harness's own, over a temporary home and temporary repositories. qmd is a stand-in that does what `qmd update`
// does with the `update:` lines and writes down the documents it read.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NODE, NODE_DIR, withPath } from '../harness-node'
import { removeTestTree } from '../remove'
import { shellStub } from '../shell-stub'

const REPO = join(import.meta.dirname, '..', '..')
const BIN = join(REPO, 'harness', 'bin')
const WINDOWS = process.platform === 'win32'
// Apart from the user before them: check-personal reads the two together as an address of a person.
const [GITHUB, GITLAB] = ['github.com', 'gitlab.com']
const require = createRequire(import.meta.url)
const { sameRepository, withoutUser } = require(join(REPO, 'harness', 'lib', 'qmd-copy.cjs')) as {
  sameRepository: (one: string, other: string) => boolean
  withoutUser: (text: string) => string
}

/**
 * `qmd update`: each `update:` line as `bash -c <line>` in the folder of its collection, then the documents there. As in
 * qmd 2.8.3 the run ends at the first line that cannot start, and that is also a line whose folder is not there
 * (updateCollections in dist/cli/qmd.js); a collection without a line and without its folder has no documents, and a
 * file in the place of its folder ends the run (fast-glob throws ENOTDIR). index.yml is looked for as qmd does it, not
 * as the Harness does: qmd knows no QMD_INDEX_YML.
 */
const QMD = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), { spawnSync } = require("node:child_process")
const q = require(process.env.STAND_IN_LIB)
const config = process.env.QMD_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(process.env.HOME, ".config"), "qmd")
const file = path.join(config, "index.yml"), args = process.argv.slice(2)
const blocks = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\\n(?=  \\S)/).slice(1) : []
const name = (block) => /^  (\\S+):/.exec(block)[1]
const field = (block, key) => q.unquote((new RegExp("^    " + key + ":(.*)$", "m").exec(block) || ["", ""])[1])
if (args[0] === "--version") console.log("qmd 2.8.3")
if (args[0] === "collection") {
  const left = blocks.filter((block) => name(block) !== args[2])
  fs.writeFileSync(file, left.length > 0 ? ["collections:", ...left].join("\\n") : "collections: {}\\n")
}
if (args[0] === "update") {
  const read = {}, files = {}
  for (const block of blocks) {
    const cwd = field(block, "path"), update = field(block, "update")
    if (update) {
      const run = spawnSync("bash", ["-c", update], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      fs.appendFileSync(process.env.STAND_IN_OUT + ".log", run.error ? String(run.error) : run.stdout + run.stderr)
      if (run.status !== 0) process.exit(1)
    }
    try { fs.readdirSync(cwd) } catch (error) { if (error.code === "ENOTDIR") throw error }
    files[name(block)] = fs.existsSync(cwd) ? fs.readdirSync(cwd).filter((each) => each.endsWith(".md")) : []
    const adr = path.join(cwd, "docs", "adr")
    if (fs.existsSync(adr)) read[name(block)] = fs.readdirSync(adr).map((each) => fs.readFileSync(path.join(adr, each), "utf8").trim())
  }
  fs.writeFileSync(process.env.STAND_IN_OUT, JSON.stringify(read))
  fs.writeFileSync(process.env.STAND_IN_OUT + ".files", JSON.stringify(files))
}
`

/** `ssh -G <host>` over a config of its own, never the person's: two names for GitHub, one of a server on another port. */
const SSH = `#!/usr/bin/env node
const host = process.argv.at(-1)
const [hostname, port] = { "github-work": ["GitHub.com", 22], "Github443": ["ssh.github.com", 443], other: ["git.example.com", 2222] }[host] || [host, 22]
require("node:fs").appendFileSync(process.env.STAND_IN_SSH_LOG, process.argv.slice(2).join(" ") + "\\n")
console.log("user git\\nhostname " + hostname + "\\nport " + port)
`
/** Loaded into a script before it starts: what happens at the rename of the clone to the place of the copy. */
const AT_RENAME = `const fs = require("node:fs"), rename = fs.renameSync
fs.renameSync = (from, to) => {
  if (!String(from).includes(".new-")) return rename(from, to)
  if (process.env.AT_RENAME === "kill") process.exit(9)
  throw new Error("EPERM: the clone cannot be renamed")
}
`
/**
 * Loaded into a script before it starts: a git command that would go to a remote asks git itself, with the same `-c`
 * settings, for the credentials of the URL in ASK_URL, writes them down and ends as an unreachable remote does.
 */
const AT_REMOTE = `const cp = require("node:child_process"), run = cp.spawnSync
cp.spawnSync = (command, args, options) => {
  if (!Array.isArray(args) || !args.some((each) => ["clone", "fetch", "ls-remote"].includes(each))) return run(command, args, options)
  const settings = args.flatMap((each, n) => (each === "-c" ? [each, args[n + 1]] : []))
  const asked = run("git", [...settings, "credential", "fill"], { input: "url=" + process.env.ASK_URL + "\\n\\n", encoding: "utf8" })
  require("node:fs").appendFileSync(process.env.STAND_IN_OUT + ".asked", asked.stdout.split(/\\r?\\n/).filter((line) => /^(username|password)=/.test(line)).join(" ") + "\\n")
  return { status: 128, signal: null, stdout: "", stderr: "fatal: unable to access '" + process.env.ASK_URL + "': no route\\n" }
}
`
/**
 * Loaded into a script before it starts: the code of AT_RUN runs once, at a moment of the script's own work (AT):
 * `clone` — the clone of its copy is whole and not in its place yet; `lock` — it is about to take the lock of the index
 * update; `write` — the new index.yml is about to take the place of the old one. The programs it starts get none of it.
 */
const AT_MOMENT = `const fs = require("node:fs"), path = require("node:path"), { mkdirSync, renameSync } = fs
delete process.env.NODE_OPTIONS
let ran = false
const at = (moment) => {
  if (ran || process.env.AT !== moment) return
  ran = true
  new Function("require", process.env.AT_RUN)(require)
}
fs.renameSync = (from, to) => {
  if (String(from).includes(".new-")) at("clone")
  if (path.basename(String(to)) === "index.yml") at("write")
  return renameSync(from, to)
}
fs.mkdirSync = (folder, options) => {
  if (path.basename(String(folder)) === "refresh.lock") at("lock")
  return mkdirSync(folder, options)
}
`

let root: string
let home: string
let harnessHome: string
let copy: string
let index: string
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-qmd-copy-')))
  home = join(root, 'home')
  harnessHome = join(home, '.claude', 'worfy-harness')
  copy = join(home, '.cache', 'qmd', 'site-main')
  index = join(home, '.config', 'qmd', 'index.yml')
  for (const dir of [join(root, 'bin'), join(harnessHome, 'gate')]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(root, 'bin', 'qmd'), QMD, { mode: 0o755 })
  writeFileSync(join(root, 'ssh'), SSH, { mode: 0o755 })
  writeFileSync(join(root, 'at-rename.cjs'), AT_RENAME)
  writeFileSync(join(root, 'at-remote.cjs'), AT_REMOTE)
  writeFileSync(join(root, 'at-moment.cjs'), AT_MOMENT)
  vi.stubEnv('QMD_COPY_SSH', join(root, 'ssh'))
  vi.stubEnv('STAND_IN_SSH_LOG', join(root, 'ssh.log'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(root)
})

/** Nothing of the machine's own qmd, Harness and git settings, and no variable of a surrounding hook. */
function env(): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|GCM_|GH_|GITHUB_|CLAUDE_|QMD_|XDG_|HARNESS_|EVAL_|PROJECT_CONNECT_|ELECTRON_RUN_AS_NODE$)/i.test(key)))
  return {
    ...withPath(kept, [join(root, 'bin'), NODE_DIR, ...(process.env.PATH ?? '').split(delimiter)]),
    HOME: home,
    USERPROFILE: home,
    HARNESS_HOME: harnessHome,
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    QMD_NPM_PREFIX: join(root, 'no-prefix'),
    PROJECT_CONNECT_QMD: join(root, 'bin', 'qmd'),
    STAND_IN_LIB: join(REPO, 'harness', 'lib', 'qmd-common.cjs'),
    STAND_IN_OUT: join(root, 'read.json'),
    QMD_COPY_SSH: join(root, 'ssh'),
    STAND_IN_SSH_LOG: join(root, 'ssh.log'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    // The github.com origins here are only compared: `update:` runs a fetch from them, and git refuses it before the network.
    // http — for the server on 127.0.0.1 of one test.
    GIT_ALLOW_PROTOCOL: 'file:http',
  }
}
interface Run {
  code: number | null
  stdout: string
  stderr: string
}
const script = (name: string, ...args: string[]): Promise<Run> => scriptWith({}, name, ...args)
/** qmd-collections or qmd-sync-main that is cut at the rename of the clone: a failure of it, or an end of the process. */
const cutAtRename = (how: 'fail' | 'kill', name: string): Promise<Run> => scriptWith({ NODE_OPTIONS: `--require ${slashed(join(root, 'at-rename.cjs'))}`, AT_RENAME: how }, name, 'site')
/** qmd-collections of `site` with the code `run` at a moment of its work (AT_MOMENT). */
const collectAt = (moment: 'clone' | 'lock' | 'write', run: string): Promise<Run> => scriptWith({ NODE_OPTIONS: `--require ${slashed(join(root, 'at-moment.cjs'))}`, AT: moment, AT_RUN: run }, 'qmd-collections', 'site')
/** `qmd update` as a person types it, outside the Harness. */
const qmdUpdate = (): Promise<Run> => start({}, join(root, 'bin', 'qmd'), 'update')
const scriptWith = (extra: NodeJS.ProcessEnv, name: string, ...args: string[]): Promise<Run> => start(extra, join(BIN, name), ...args)
function start(extra: NodeJS.ProcessEnv, file: string, ...args: string[]): Promise<Run> {
  return new Promise((done, reject) => {
    const child = spawn(NODE, [file, ...args], { cwd: root, env: { ...env(), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] })
    const run: Run = { code: null, stdout: '', stderr: '' }
    child.stdout.on('data', (chunk: Buffer) => (run.stdout += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (run.stderr += chunk.toString('utf8')))
    child.on('error', reject)
    child.on('close', (code) => done({ ...run, code }))
  })
}
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'maintenance.auto=false', ...args], { cwd, encoding: 'utf8', env: env(), stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A repository with one ADR and a Ticket, and the bare repository it is pushed to; `work`: its folder. */
function repo(name: string, work = join(root, name)): { origin: string; work: string } {
  const origin = join(root, `${name}.git`)
  mkdirSync(join(work, 'docs', 'adr'), { recursive: true })
  mkdirSync(join(work, '.scratch'))
  git(root, 'init', '-q', '--bare', '-b', 'main', origin)
  git(work, 'init', '-q', '-b', 'main')
  writeFileSync(join(work, 'docs', 'adr', '0001.md'), `decision of ${name}\n`)
  writeFileSync(join(work, '.scratch', '01.md'), `ticket of ${name}\n`)
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'one')
  git(work, 'remote', 'add', 'origin', origin)
  git(work, 'push', '-q', 'origin', 'main')
  return { origin, work }
}
interface Registered {
  profile: string
  match: string
}
const registryFile = (): string => join(harnessHome, 'gate', 'config.json')
const registry = (): Registered[] => (existsSync(registryFile()) ? (JSON.parse(readFileSync(registryFile(), 'utf8')) as { repos: Registered[] }).repos : [])
/** Registers a Full mode Project over the repositories `matches`, as project-connect leaves it; `qmd`: more of that field. */
function register(name: string, matches: string[], qmd: Record<string, unknown> = {}): void {
  const dir = join(harnessHome, 'projects', name)
  mkdirSync(dir, { recursive: true })
  const others = registry().filter((entry) => entry.profile !== name)
  writeFileSync(registryFile(), JSON.stringify({ repos: [...others, ...matches.map((match) => ({ key: match, match, profile: name }))] }))
  writeFileSync(
    join(dir, 'profile.json'),
    JSON.stringify({ schema: 2, name, mode: 'full', language: { reports: 'en', team: 'en' }, worktree: { base: 'origin/main' }, docs: { adr_dir: 'docs/adr' }, tickets: { root: '.scratch/' }, qmd: { collections: [], covers: 'none', fallback_grep: ['docs/adr'], ...qmd } }),
  )
}
const profileOf = (name: string): string => join(harnessHome, 'projects', name, 'profile.json')
/** Other values of fields of a registered Profile. */
const amend = (name: string, fields: object): void => writeFileSync(profileOf(name), JSON.stringify({ ...(JSON.parse(readFileSync(profileOf(name), 'utf8')) as object), ...fields }))
/** git on Windows writes the folder it cloned from with `/`: compared without the difference. */
const slashed = (text: string): string => text.replaceAll('\\', '/')
const adrOf = (folder: string): string => readFileSync(join(folder, 'docs', 'adr', '0001.md'), 'utf8').trim()
/** The update that qmd-mcp and the Stop hook start in the background, and its arguments. */
const UPDATE_JOB = join('..', 'lib', 'qmd-common.cjs')
const updateJob = (): string[] => ['--update-job', join(root, 'bin', 'qmd'), '', 'no-stamp']
/** What the last `qmd update` read, by collection. */
const searched = (): Record<string, string[]> => JSON.parse(readFileSync(join(root, 'read.json'), 'utf8')) as Record<string, string[]>
/** The .md files right in the folder of each collection at the last `qmd update` that reached its end. */
const files = (): Record<string, string[]> => JSON.parse(readFileSync(join(root, 'read.json.files'), 'utf8')) as Record<string, string[]>
const marker = (): string => readFileSync(join(home, '.cache', 'qmd', 'sync-failed-site'), 'utf8')
/** The clone next to the copy while a replacement runs; none after it. */
const asides = (): string[] => readdirSync(dirname(copy)).filter((entry) => entry.includes('.new-'))
/** The folders replaced copies are kept in. */
const kept = (): string[] => readdirSync(dirname(copy)).filter((entry) => entry.includes('.before-')).map((entry) => join(dirname(copy), entry))
/** A clone of `origin` in `folder`, as the copy of another run. */
function clone(origin: string, folder: string): void {
  mkdirSync(dirname(folder), { recursive: true })
  git(root, 'clone', '-q', origin, folder)
}
/** The project `site` over `client-b`, and its copy still of `client-a`. */
function stale(qmd: Record<string, unknown> = {}, folder = copy): { a: ReturnType<typeof repo>; b: ReturnType<typeof repo> } {
  const [a, b] = [repo('client-a'), repo('client-b')]
  clone(a.origin, folder)
  register('site', [b.work], qmd)
  return { a, b }
}

describe('a Project with the name of a removed one, from another repository', () => {
  it.each([
    ['in a folder of its own, the collections of the first one removed', 'client-b', []],
    ['in the folder of the first one, whose collections stay in index.yml (--no-qmd)', 'client-a', ['--no-qmd']],
  ])('is searched through its own documents: %s', async (_name, folder, flags) => {
    register('site', [repo('client-a').work])
    expect(await script('qmd-collections', 'site')).toMatchObject({ code: 0 })
    expect(searched()).toEqual({ 'site-docs': ['decision of client-a'] })

    const removal = await script('project-connect', '--remove', 'site', ...flags)
    expect(removal.code, removal.stderr).toBe(0)
    expect((JSON.parse(removal.stdout) as { removed: { leftover: string[] } }).removed.leftover).toEqual([copy])
    expect(adrOf(copy)).toBe('decision of client-a')

    removeTestTree(join(root, 'client-a'))
    register('site', [repo('client-b', join(root, folder)).work])
    const second = await script('qmd-collections', 'site')
    expect(second.code, second.stderr).toBe(0)
    const [before] = kept()
    expect(before).toMatch(/site-main\.before-\d{8}T\d{6}Z$/)
    expect(slashed(second.stdout)).toContain(slashed(`${copy} was a copy of ${join(root, 'client-a.git')}, which is now in ${before}: ${join(root, 'client-b.git')} is cloned in its place`))
    expect([kept().length, adrOf(before!)]).toEqual([1, 'decision of client-a'])
    expect(searched()).toEqual({ 'site-docs': ['decision of client-b'] })
    expect(adrOf(copy)).toBe('decision of client-b')
    expect(slashed(git(copy, 'remote', 'get-url', 'origin'))).toBe(slashed(join(root, 'client-b.git')))
    expect(asides()).toEqual([])
  })

  it("a collection of the Project's own, with an update: line of its own, does not count as another reader", async () => {
    stale({ collections: ['notes'] })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  notes:\n    path: ${JSON.stringify(copy)}\n    pattern: "**/*.md"\n    update: git pull\n`)
    expect(await script('qmd-collections', 'site')).toMatchObject({ code: 0, stderr: '' })
    expect(adrOf(copy)).toBe('decision of client-b')
  })

  it('a Profile that already names its collections gets the new copy too', async () => {
    const { b } = stale({ collections: ['site-docs'] })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  site-docs:\n    path: ${JSON.stringify(copy)}\n    pattern: "docs/adr/**/*.md"\n    update: qmd-sync-main site\n`)
    const run = await script('qmd-collections', 'site')
    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).toContain(`${b.origin} is cloned in its place`)
    expect(adrOf(copy)).toBe('decision of client-b')
  })

  it('qmd-sync-main replaces the copy, and a marker of an earlier failure goes', async () => {
    stale()
    writeFileSync(join(home, '.cache', 'qmd', 'sync-failed-site'), 'an earlier failure\n')
    const run = await script('qmd-sync-main', 'site')
    expect(run).toMatchObject({ code: 0, stderr: '' })
    expect(run.stdout).toMatch(/is cloned in its place\nqmd-sync-main: copy at [0-9a-f]+\n$/)
    expect(adrOf(copy)).toBe('decision of client-b')
    expect([readdirSync(dirname(copy)).length, asides(), kept().map(adrOf)]).toEqual([2, [], ['decision of client-a']])
  })

  it.each([
    ['qmd-refresh', ['--force', '--wait']],
    ['qmd-collections', ['blog']],
  ])('during the `qmd update` of %s, which holds the lock and runs in the copy, the copy is replaced (Windows: the marker says what to run)', async (name, args) => {
    stale({ collections: ['site-docs'] })
    mkdirSync(dirname(index), { recursive: true })
    const line = `node "${join(BIN, 'qmd-sync-main').replaceAll('\\', '/')}" site`
    writeFileSync(index, `collections:\n  site-docs:\n    path: ${JSON.stringify(copy)}\n    pattern: "docs/adr/**/*.md"\n    update: ${JSON.stringify(line)}\n`)
    register('blog', [join(root, 'client-a')])
    const run = await script(name, ...args)
    expect(run.code, run.stdout + run.stderr).toBe(0)
    if (WINDOWS) {
      expect(marker()).toContain('run qmd-collections site')
      expect(adrOf(copy)).toBe('decision of client-a')
    } else {
      expect(searched()).toMatchObject({ 'site-docs': ['decision of client-b'] })
      expect(readFileSync(join(root, 'read.json.log'), 'utf8')).toContain('is cloned in its place')
    }
    expect(asides()).toEqual([])
    expect(existsSync(join(home, '.cache', 'qmd', 'refresh.lock'))).toBe(false)
  })
})

// On Windows a link to a folder is a junction, which needs no privilege but is not what a person makes for a copy.
it.skipIf(WINDOWS)('a copy that is a link: the clone takes the place of the link, the folder behind it stays', async () => {
  const { a } = stale()
  removeTestTree(copy)
  const behind = join(root, 'behind')
  clone(a.origin, behind)
  symlinkSync(behind, copy)
  expect(await script('qmd-sync-main', 'site')).toMatchObject({ code: 0, stderr: '' })
  expect([adrOf(copy), adrOf(behind), asides()]).toEqual(['decision of client-b', 'decision of client-a', []])
})

describe('the folder of the earlier copy is kept, whatever cuts the replacement', () => {
  it('two replacements keep two folders, with the files a person left in the copy', async () => {
    const { a, b } = stale()
    writeFileSync(join(copy, 'notes.md'), 'mine\n')
    expect(await script('qmd-sync-main', 'site')).toMatchObject({ code: 0, stderr: '' })
    register('site', [a.work])
    expect(await script('qmd-sync-main', 'site')).toMatchObject({ code: 0, stderr: '' })
    register('site', [b.work])
    expect(await script('qmd-sync-main', 'site')).toMatchObject({ code: 0, stderr: '' })
    expect(kept().map(adrOf).sort()).toEqual(['decision of client-a', 'decision of client-a', 'decision of client-b'])
    expect(kept().filter((folder) => existsSync(join(folder, 'notes.md')))).toHaveLength(1)
  })

  it('the clone cannot be renamed to its place: the copy is back, with its files', async () => {
    stale()
    writeFileSync(join(copy, 'notes.md'), 'mine\n')
    const run = await cutAtRename('fail', 'qmd-collections')
    expect(run).toMatchObject({ code: 1, stderr: expect.stringContaining('the copy is not replaced: EPERM: the clone cannot be renamed') as string })
    expect([adrOf(copy), readFileSync(join(copy, 'notes.md'), 'utf8'), asides(), kept()]).toEqual(['decision of client-a', 'mine\n', [], []])
  })

  it.each([
    ['qmd-sync-main', []],
    ['qmd-collections', []],
    ['qmd-collections', ['site-memory']],
  ])('the process ends between the two renames: %s clones the copy again (collections named: %j)', async (name, collections) => {
    stale({ collections })
    mkdirSync(dirname(index), { recursive: true })
    if (collections.length > 0) writeFileSync(index, 'collections:\n  site-memory:\n    path: /m\n    pattern: "**/*.md"\n')
    expect((await cutAtRename('kill', 'qmd-sync-main')).code).toBe(9)
    expect([existsSync(copy), kept().map(adrOf)]).toEqual([false, ['decision of client-a']])
    // The lock of the ended process: qmd-mcp drops it when it starts, and qmd-collections takes it over.
    if (name === 'qmd-sync-main') {
      const stuck = await script(name, 'site')
      expect(stuck.stderr).toContain('refresh.lock was left by a process that is gone: run qmd-collections site')
      removeTestTree(join(dirname(copy), 'refresh.lock'))
    }
    const run = await script(name, 'site')
    expect(run.code, run.stderr).toBe(0)
    expect([adrOf(copy), kept().map(adrOf)]).toEqual(['decision of client-b', ['decision of client-a']])
  })

  it('a copy a person deleted is not made by qmd-sync-main, as before', async () => {
    stale()
    removeTestTree(copy)
    expect((await script('qmd-sync-main', 'site')).stderr).toContain('is not the root of a git repository')
    expect(existsSync(copy)).toBe(false)
  })
})

describe('the clone', () => {
  it('is of the branch of the copy, not of the default one', async () => {
    const { b } = stale({ mirror: { branch: 'develop' } }, join(home, '.cache', 'qmd', 'site-develop'))
    git(b.work, 'checkout', '-q', '-b', 'develop')
    writeFileSync(join(b.work, 'docs', 'adr', '0001.md'), 'decision of develop\n')
    git(b.work, 'commit', '-q', '-a', '-m', 'two')
    git(b.work, 'push', '-q', 'origin', 'develop')
    const run = await script('qmd-sync-main', 'site')
    expect(run).toMatchObject({ code: 0, stderr: '' })
    expect(adrOf(join(home, '.cache', 'qmd', 'site-develop'))).toBe('decision of develop')
  })
})

describe("the token of the Profile's account", () => {
  const USUAL = 'username=usual password=of-the-person'
  beforeEach(() => {
    // As gh: GH_HOST names another default host, and only --hostname outweighs it.
    shellStub(join(root, 'bin', 'gh'), ['case "$*" in', '"auth token --hostname github.com --user octo") echo s3cret-token ;;', '"auth token --user octo") [ -n "$GH_HOST" ] && echo enterprise-token || echo s3cret-token ;;', 'esac'])
    writeFileSync(join(home, '.gitconfig'), '[credential]\n\thelper = "!f() { echo username=usual; echo password=of-the-person; }; f"\n')
  })

  it.each([
    ['qmd-collections', 'site'],
    ['qmd-sync-main', 'site'],
    ['qmd-refresh', '--quiet'],
  ])('%s gives it to https://github.com and to no other address, which gets what git has for it', async (name, argument) => {
    const { origin, work } = repo('client-b')
    register('site', [work])
    amend('site', { github: { account: 'octo' } })
    if (name !== 'qmd-collections') clone(origin, copy)
    if (name === 'qmd-refresh') {
      mkdirSync(dirname(index), { recursive: true })
      writeFileSync(index, `collections:\n  site-docs:\n    path: ${JSON.stringify(copy)}\n    update: qmd-sync-main site\n`)
      writeFileSync(join(dirname(copy), 'last-index'), '')
    }
    const asked: string[] = []
    for (const url of ['https://github.com/acme/site.git', 'https://gitlab.com/acme/site.git', 'https://github.example.com/acme/site.git', 'https://github.com.example.com/acme/site.git', 'http://github.com/acme/site.git']) {
      rmSync(join(dirname(copy), 'last-check'), { force: true })
      const run = await scriptWith({ NODE_OPTIONS: `--require ${slashed(join(root, 'at-remote.cjs'))}`, ASK_URL: url, GH_HOST: 'github.example.com' }, name, argument)
      expect(run.stdout + run.stderr).not.toContain('s3cret-token')
      asked.push(readFileSync(join(root, 'read.json.asked'), 'utf8').trimEnd().split('\n').at(-1)!)
    }
    expect(asked).toEqual(['username=x-access-token password=s3cret-token', USUAL, USUAL, USUAL, USUAL])
    expect(readFileSync(join(root, 'read.json.asked'), 'utf8').trimEnd().split('\n')).toHaveLength(5)
  })

  it('a Profile without an account: git takes the credentials of the person for https://github.com too', async () => {
    register('site', [repo('client-b').work])
    await scriptWith({ NODE_OPTIONS: `--require ${slashed(join(root, 'at-remote.cjs'))}`, ASK_URL: 'https://github.com/acme/site.git' }, 'qmd-collections', 'site')
    expect(readFileSync(join(root, 'read.json.asked'), 'utf8')).toBe(`${USUAL}\n`)
  })

  it('a server that is not GitHub is asked with the credentials of the person', async () => {
    const { b } = stale()
    amend('site', { github: { account: 'octo' } })
    const seen: (string | undefined)[] = []
    const server = createServer((request, response) => {
      seen.push(request.headers.authorization)
      response.writeHead(request.headers.authorization === undefined ? 401 : 403, { 'WWW-Authenticate': 'Basic realm="git"' }).end()
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    try {
      git(b.work, 'remote', 'set-url', 'origin', `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/team/site.git`)
      expect((await script('qmd-collections', 'site')).code).toBe(1)
      const basic = (user: string): string => `Basic ${Buffer.from(user).toString('base64')}`
      expect(seen).toContain(basic('usual:of-the-person'))
      expect(seen).not.toContain(basic('x-access-token:s3cret-token'))
    } finally {
      server.close()
    }
  })

  it.each([
    ['the check of the Stop hook asks nobody', 'qmd-refresh', () => ['--quiet'], false],
    ['an update in the background asks nobody', UPDATE_JOB, updateJob, false],
    ['the first clone of qmd-collections, which a person runs, asks as git does', 'qmd-collections', () => ['blog'], true],
    ['and so does the qmd update it runs', 'qmd-collections', () => ['site'], true],
  ])('no credentials for the server of the origin: %s', async (_name, name, args, asks) => {
    const { origin, work } = repo('client-b')
    clone(origin, copy)
    register('site', [work])
    amend('site', { github: { account: 'octo' } })
    const blog = repo('client-c').work
    register('blog', [blog])
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  site-docs:\n    path: ${JSON.stringify(copy)}\n    update: ${JSON.stringify(`node "${slashed(join(BIN, 'qmd-sync-main'))}" site`)}\n`)
    writeFileSync(join(dirname(copy), 'last-index'), '')
    // A helper without an answer, which writes down whether it may open a window, and the program git asks a person with.
    const [helper, askpass] = [join(root, 'helper.log'), join(root, 'askpass.log')]
    writeFileSync(join(home, '.gitconfig'), `[credential]\n\thelper = "!f() { echo \\"$GCM_INTERACTIVE\\" >> '${slashed(helper)}'; }; f"\n`)
    shellStub(join(root, 'askpass'), [`echo asked >> '${slashed(askpass)}'`])
    const server = createServer((_request, response) => response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="git"' }).end())
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    try {
      for (const each of [copy, work, blog]) git(each, 'remote', 'set-url', 'origin', `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/team/site.git`)
      await scriptWith({ GIT_ASKPASS: slashed(join(root, 'askpass')), SSH_ASKPASS: slashed(join(root, 'askpass')) }, name, ...args())
      expect(new Set(readFileSync(helper, 'utf8').trimEnd().split('\n').filter((line) => line !== ''))).toEqual(new Set(asks ? [] : ['never']))
      expect(existsSync(askpass)).toBe(asks)
    } finally {
      server.close()
    }
  })
})

describe('a collection of the copy whose folder is not in the repository', () => {
  /** A Project over a repository without a tickets folder; `docs`: what its Profile names besides the Tickets. */
  function ticketless(docs: object, qmd: Record<string, unknown> = {}): ReturnType<typeof repo> {
    const made = repo('client-a')
    git(made.work, 'rm', '-q', '-r', '.scratch')
    git(made.work, 'commit', '-q', '-m', 'no tickets')
    git(made.work, 'push', '-q', 'origin', 'main')
    register('site', [made.work], qmd)
    amend('site', { docs })
    return made
  }
  function addTicket(work: string): void {
    mkdirSync(join(work, '.scratch'), { recursive: true })
    writeFileSync(join(work, '.scratch', '02.md'), 'a later ticket\n')
    git(work, 'add', '-A')
    git(work, 'commit', '-q', '-m', 'a ticket')
    git(work, 'push', '-q', 'origin', 'main')
  }
  /** index.yml as an earlier version of the Harness left it: the collection of `site` first, one of the person below it. */
  function recorded(path = join(copy, 'work', 'tickets'), update = 'node "' + slashed(join(BIN, 'qmd-sync-main')) + '" site'): void {
    mkdirSync(join(root, 'notes'))
    writeFileSync(join(root, 'notes', 'mine.md'), 'mine\n')
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  site-tickets:\n    path: ${JSON.stringify(path)}\n    pattern: "**/*.md"\n    update: ${JSON.stringify(update)}\n  notes:\n    path: ${JSON.stringify(join(root, 'notes'))}\n    pattern: "**/*.md"\n`)
  }

  it.each([
    ['decisions', { adr_dir: 'docs/adr' }],
    ['nothing else', {}],
  ])('the Project is connected, and the Tickets that come later are found by the next update (the Profile names %s)', async (_name, docs) => {
    const { work } = ticketless(docs)
    const run = await script('qmd-collections', 'site')
    expect(run.code, run.stdout + run.stderr).toBe(0)
    expect(files()).toMatchObject({ 'site-tickets': [], 'site-memory': [] })
    expect(git(copy, 'status', '--porcelain')).toBe('')
    addTicket(work)
    expect((await qmdUpdate()).code).toBe(0)
    expect(files()['site-tickets']).toEqual(['02.md'])
  })

  it('the Tickets leave the main branch: this update and the next one reach their end', async () => {
    const { work } = repo('client-a')
    register('site', [work])
    expect((await script('qmd-collections', 'site')).code).toBe(0)
    expect(files()['site-tickets']).toEqual(['01.md'])
    git(work, 'rm', '-q', '-r', '.scratch')
    git(work, 'commit', '-q', '-m', 'no tickets')
    git(work, 'push', '-q', 'origin', 'main')
    for (let n = 0; n < 2; n++) {
      expect((await qmdUpdate()).code).toBe(0)
      expect(files()).toMatchObject({ 'site-tickets': [], 'site-memory': [] })
    }
  })

  it.each([
    ['qmd-refresh', 'qmd-refresh', () => ['--force', '--wait']],
    ['the update that qmd-mcp and the Stop hook start in the background', UPDATE_JOB, updateJob],
    ['qmd-collections of the Project', 'qmd-collections', () => ['site']],
    ['the connection of another Project', 'qmd-collections', () => ['blog']],
    ['the pull of another Project', 'qmd-sync-main', () => ['blog']],
    ['the pull of a Project that is not registered any more', 'qmd-sync-main', () => ['gone']],
  ])('an index.yml recorded before is mended by %s', async (_name, name, args) => {
    const { origin } = ticketless({}, { collections: ['site-tickets'] })
    clone(origin, copy)
    recorded()
    register('blog', [repo('client-b').work])
    // A Profile that cannot be read stops the mending of no other one.
    mkdirSync(join(harnessHome, 'projects', 'a-broken-one'))
    writeFileSync(profileOf('a-broken-one'), '{ "qmd": ')
    expect((await qmdUpdate()).code).toBe(1)
    const run = await script(name, ...args())
    expect(run.code, run.stdout + run.stderr).toBe(0)
    expect((await qmdUpdate()).code).toBe(0)
    expect(files()).toMatchObject({ 'site-tickets': [], notes: ['mine.md'] })
  })

  it('an index.yml recorded before is mended for a Project whose Profile has a byte order mark, as Notepad writes it', async () => {
    const { origin } = ticketless({}, { collections: ['site-tickets'] })
    clone(origin, copy)
    recorded()
    register('blog', [repo('client-b').work])
    writeFileSync(profileOf('site'), `\uFEFF${readFileSync(profileOf('site'), 'utf8')}`)
    expect((await qmdUpdate()).code).toBe(1)
    const run = await script('qmd-sync-main', 'blog')
    expect(run.code, run.stdout + run.stderr).toBe(0)
    expect((await qmdUpdate()).code).toBe(0)
    expect(files()).toMatchObject({ 'site-tickets': [], notes: ['mine.md'] })
  })

  it('a pull that fails keeps the folder too', async () => {
    const { origin } = ticketless({}, { collections: ['site-tickets'] })
    clone(origin, copy)
    recorded('~/.cache/qmd/site-main/work/tickets')
    git(copy, 'remote', 'set-url', 'origin', pathToFileURL(join(root, 'gone.git')).href)
    git(join(root, 'client-a'), 'remote', 'set-url', 'origin', pathToFileURL(join(root, 'gone.git')).href)
    expect((await script('qmd-sync-main', 'site')).stderr).toContain('SYNC FAILED')
    expect(existsSync(join(copy, 'work', 'tickets'))).toBe(true)
  })

  it('a folder that cannot be made leaves the update in the background as it was: qmd runs, and the lock is released', async () => {
    const { origin } = ticketless({}, { collections: ['site-tickets'] })
    clone(origin, copy)
    recorded()
    const log = join(dirname(copy), 'refresh.log')
    writeFileSync(join(copy, 'work'), 'a file in the place of the folder\n')
    expect(await script(UPDATE_JOB, ...updateJob())).toMatchObject({ code: 0, stderr: '' })
    // Windows answers for a folder below a file as for one that is not there, and qmd goes on.
    expect(readFileSync(log, 'utf8')).toContain(WINDOWS ? 'update rc=0\n' : 'update rc=1\n')
    // The copy is there: to clone it again would change nothing.
    expect(readFileSync(log, 'utf8')).toContain('remove the collection with: qmd collection remove site-tickets')
    writeFileSync(index, `collections:\n  mine: { path: /x, pattern: "**/*.md" }\n  notes:\n    path: ${JSON.stringify(join(root, 'notes'))}\n`)
    expect(await script(UPDATE_JOB, ...updateJob())).toMatchObject({ code: 0, stderr: '' })
    expect(readFileSync(log, 'utf8')).toMatch(/update rc=0\n/)
    expect(files()).toMatchObject({ notes: ['mine.md'] })
    expect(existsSync(join(dirname(copy), 'refresh.lock'))).toBe(false)
  })

  it('no folder is made where there is no copy, outside the copy, or for a line of the person', async () => {
    const { origin } = ticketless({}, { collections: ['site-tickets'] })
    recorded()
    expect((await script('qmd-sync-main', 'site')).code).toBe(0)
    expect(existsSync(copy)).toBe(false)
    mkdirSync(copy, { recursive: true }) // empty: a clone still takes it
    expect((await script('qmd-sync-main', 'site')).code).toBe(0)
    expect(readdirSync(copy)).toEqual([])
    clone(origin, copy)
    const elsewhere = join(home, 'elsewhere')
    for (const [path, update] of [[elsewhere, 'qmd-sync-main site'], [`${copy}-2`, 'qmd-sync-main site'], [join(copy, '.scratch'), 'git pull']] as const) {
      removeTestTree(join(root, 'notes'))
      recorded(path, update)
      expect((await script('qmd-sync-main', 'site')).code).toBe(0)
      expect(existsSync(path), path).toBe(false)
    }
    // Written inside the copy, but a link of the repository leads out of it.
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, join(copy, 'work'), 'junction')
    removeTestTree(join(root, 'notes'))
    recorded()
    expect((await script('qmd-sync-main', 'site')).code).toBe(0)
    expect(readdirSync(elsewhere)).toEqual([])
  })
})

describe('a collection whose folder is not there at all', () => {
  const line = (project: string): string => `node "${slashed(join(BIN, 'qmd-sync-main'))}" ${project}`
  /** The Project `site`, connected, and its copy deleted by a person (a cleaned ~/.cache). */
  async function withoutCopy(): Promise<ReturnType<typeof repo>> {
    const made = repo('client-a')
    register('site', [made.work])
    expect((await script('qmd-collections', 'site')).code).toBe(0)
    removeTestTree(copy)
    return made
  }
  /** One more commit in main with another decision. */
  function decide(work: string, text: string): void {
    writeFileSync(join(work, 'docs', 'adr', '0001.md'), `${text}\n`)
    git(work, 'commit', '-q', '-a', '-m', 'two')
    git(work, 'push', '-q', 'origin', 'main')
  }
  const gone = async (): Promise<{ name: string; text: string; command: string | null }[]> => JSON.parse((await script('qmd-collections', '--missing')).stdout) as { name: string; text: string; command: string | null }[]

  it('qmd-collections of the Project clones the copy again, and the next check of the Stop hook indexes it', async () => {
    await withoutCopy()
    writeFileSync(join(dirname(copy), 'last-index'), '')
    const run = await script('qmd-collections', 'site')
    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).toContain(`cloned the copy of main: ${copy}`)
    expect(adrOf(copy)).toBe('decision of client-a')
    expect([existsSync(join(dirname(copy), 'refresh.lock')), existsSync(join(dirname(copy), 'last-index')), kept(), await gone()]).toEqual([false, false, [], []])
    // Again: the copy is there, and nothing is cloned.
    expect((await script('qmd-collections', 'site')).stdout).not.toContain('cloned')
  })

  it('a run that is killed before its clone is whole leaves no copy, and the next run is not held up by what it left', async () => {
    await withoutCopy()
    expect((await cutAtRename('kill', 'qmd-collections')).code).toBe(9)
    expect([existsSync(copy), asides().length]).toEqual([false, 1])
    const run = await script('qmd-collections', 'site')
    expect(run.code, run.stderr).toBe(0)
    expect([adrOf(copy), kept()]).toEqual(['decision of client-a', []])
  })

  it('a folder named in qmd.mirror.path is filled again by the same rules', async () => {
    const mirror = join(root, 'mirror')
    register('site', [repo('client-a').work], { mirror: { path: mirror } })
    expect((await script('qmd-collections', 'site')).code).toBe(0)
    removeTestTree(mirror)
    mkdirSync(mirror) // empty: taken, and not kept under another name
    expect((await script('qmd-collections', 'site')).code).toBe(0)
    expect([adrOf(mirror), readdirSync(root).filter((entry) => entry.startsWith('mirror'))]).toEqual(['decision of client-a', ['mirror']])
  })

  it.each([
    ['the clone fails', (work: string) => git(work, 'remote', 'set-url', 'origin', pathToFileURL(join(root, 'gone.git')).href), 'failed: '],
    ['the repository has no origin', (work: string) => git(work, 'remote', 'remove', 'origin'), 'has no origin to clone the copy from'],
    ['files of a person are in the place of the copy', () => (mkdirSync(copy), writeFileSync(join(copy, 'mine.txt'), 'mine')), 'is not a git copy'],
    ['a file is in the place of the copy', () => writeFileSync(copy, 'mine'), 'cannot be made: '],
  ])('it cannot be cloned again: exit 1 with the reason, the lock let go (%s)', async (_name, spoil, reason) => {
    const { work } = await withoutCopy()
    spoil(work)
    const run = await script('qmd-collections', 'site')
    expect([run.code, run.stderr]).toEqual([1, expect.stringContaining(reason)])
    expect(run.stderr).not.toContain('    at ')
    expect(existsSync(join(dirname(copy), 'refresh.lock'))).toBe(false)
  })

  it('the copy that another run makes while this one waits for the end of an index update stays', async () => {
    await withoutCopy()
    const lock = join(dirname(copy), 'refresh.lock')
    mkdirSync(lock)
    writeFileSync(join(lock, 'pid'), String(process.pid))
    let ended = false
    const waiting = script('qmd-collections', 'site').finally(() => (ended = true))
    // A script that does not wait has cloned long before this.
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect([ended, existsSync(copy)]).toEqual([false, false])
    clone(join(root, 'client-a.git'), copy)
    writeFileSync(join(copy, 'mine.txt'), 'mine')
    removeTestTree(lock)
    const run = await waiting
    expect([run.code, run.stdout.includes('cloned the copy'), existsSync(join(copy, 'mine.txt'))]).toEqual([0, false, true])
  })

  it('the command clones the copy only where that brings the folder back', async () => {
    await withoutCopy()
    const [cloning, removing] = [expect.stringContaining('qmd-collections') as string, 'qmd collection remove site-docs']
    expect((await gone())[0]!.command).toEqual(cloning)
    amend('site', { mode: 'silent' }) // it reads the Workflow folder now
    expect((await gone())[0]!.command).toBe(removing)
    amend('site', { mode: 'full' })
    writeFileSync(index, readFileSync(index, 'utf8').replaceAll('site-main', 'an-older-folder'))
    expect((await gone())[0]!.command).toBe(removing)
  })

  it('a Profile that cannot be read: it is to be mended, and no command removes the collection', async () => {
    await withoutCopy()
    writeFileSync(profileOf('site'), '{ "qmd": ')
    expect((await gone())[0]).toEqual({ name: 'site-docs', text: expect.stringContaining(`mend the Profile ${profileOf('site')}, which cannot be read`) as string, command: null })
    expect((await gone())[0]!.text).not.toContain('remove')
  })

  it('a name of several words is quoted in the command', async () => {
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  My Notes:\n    path: ${JSON.stringify(join(root, 'notes'))}\n    update: git pull\n`)
    expect(await gone()).toMatchObject([{ name: 'My Notes', command: 'qmd collection remove "My Notes"' }])
  })

  it('a file in the place of the folder is named too', async () => {
    const { origin, work } = repo('client-a')
    register('site', [work], { collections: ['site-tickets'] })
    clone(origin, copy)
    writeFileSync(join(copy, 'tickets'), 'a file\n')
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  site-tickets:\n    path: ${JSON.stringify(join(copy, 'tickets'))}\n    update: ${JSON.stringify(line('site'))}\n`)
    expect(await gone()).toMatchObject([{ name: 'site-tickets', command: 'qmd collection remove site-tickets' }])
  })

  it('the copy of index.yml cannot be written: the log says so, qmd stops as it would have, the lock is let go', async () => {
    await withoutCopy()
    writeFileSync(join(dirname(copy), 'update-config'), 'a file in the place of the folder')
    await script(UPDATE_JOB, ...updateJob())
    expect(readFileSync(join(dirname(copy), 'refresh.log'), 'utf8')).toMatch(/cannot be written, so qmd stops[^]*update rc=1\n/)
    expect(existsSync(join(dirname(copy), 'refresh.lock'))).toBe(false)
  })

  it('collections a person made elsewhere get no copy they would not read', async () => {
    register('site', [repo('client-a').work], { collections: ['notes'] })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  notes:\n    path: ${JSON.stringify(join(root, 'notes'))}\n    pattern: "**/*.md"\n`)
    expect(await script('qmd-collections', 'site')).toMatchObject({ code: 0, stderr: '' })
    expect(existsSync(copy)).toBe(false)
  })

  /** `site` without its copy above `blog`, whose main branch has moved. `removed`: `site` is removed with --no-qmd. */
  async function above(removed: boolean): Promise<string> {
    await withoutCopy()
    const { work } = repo('client-b')
    clone(join(root, 'client-a.git'), copy)
    register('blog', [work])
    expect((await script('qmd-collections', 'blog')).code).toBe(0)
    if (removed) expect((await script('project-connect', '--remove', 'site', '--no-qmd')).code).toBe(0)
    removeTestTree(copy)
    decide(work, 'a later decision')
    expect((await qmdUpdate()).code).toBe(1)
    return readFileSync(index, 'utf8')
  }

  it.each([
    ['its Project is connected', false, 'qmd-refresh', () => ['--force', '--wait']],
    ['its Project was removed with --no-qmd', true, 'qmd-refresh', () => ['--force', '--wait']],
    ['its Project is connected; the update in the background', false, UPDATE_JOB, updateJob],
    ['its Project was removed; the update in the background', true, UPDATE_JOB, updateJob],
  ])('the other Projects are updated, and the log names the collection and the command (%s)', async (_name, removed, name, args) => {
    const before = await above(removed)
    await script(name, ...args())
    const log = readFileSync(join(dirname(copy), 'refresh.log'), 'utf8')
    expect(log).toMatch(/update rc=0\n/)
    expect(searched()).toEqual({ 'blog-docs': ['a later decision'] })
    expect(readFileSync(index, 'utf8')).toBe(before)
    expect(existsSync(copy)).toBe(false)
    const said = removed ? 'qmd collection remove site-docs' : `node "${join(BIN, 'qmd-collections')}" site`
    expect(log.split('\n').find((each) => each.startsWith('site-docs: '))).toBe((await gone())[0]!.text)
    expect(await gone()).toEqual(['site-docs', 'site-tickets'].map((each) => ({ name: each, text: expect.stringContaining(removed ? `qmd collection remove ${each}` : said) as string, command: removed ? `qmd collection remove ${each}` : said })))
  })

  it('the connection of another Project succeeds and says what was passed over', async () => {
    await above(true)
    register('shop', [repo('client-c').work])
    const run = await script('qmd-collections', 'shop')
    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).toContain('qmd-collections: site-docs: its folder ')
    expect(searched()).toEqual({ 'blog-docs': ['a later decision'], 'shop-docs': ['decision of client-c'] })
  })

  it('a collection of the person with a command of its own is passed over too, and comes back with its folder', async () => {
    const [notes, disk] = [join(root, 'notes'), join(root, 'disk')]
    mkdirSync(notes)
    writeFileSync(join(notes, 'mine.md'), 'mine\n')
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  disk:\n    path: ${JSON.stringify(disk)}\n    update: "echo ran > ran.md"\n  notes:\n    path: ${JSON.stringify(notes)}\n    update: printf %s "$QMD_INDEX_YML" > index-seen\n`)
    mkdirSync(dirname(copy), { recursive: true })
    await script(UPDATE_JOB, ...updateJob())
    // The scripts of the Harness that qmd starts read the real file.
    expect(readFileSync(join(notes, 'index-seen'), 'utf8')).toBe(index)
    expect(files()).toEqual({ disk: [], notes: ['mine.md'] })
    expect(await gone()).toMatchObject([{ name: 'disk', command: 'qmd collection remove disk' }])
    mkdirSync(disk)
    await script(UPDATE_JOB, ...updateJob())
    expect(files()).toEqual({ disk: ['ran.md'], notes: ['mine.md'] })
    expect(await gone()).toEqual([])
  })

  it('--missing only reads, and does not name a folder that the next update makes itself', async () => {
    const { origin, work } = repo('client-a')
    register('site', [work], { collections: ['site-tickets'] })
    expect(await gone()).toEqual([]) // no index.yml
    clone(origin, copy)
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  site-tickets:\n    path: ${JSON.stringify(join(copy, 'work', 'tickets'))}\n    update: ${JSON.stringify(line('site'))}\n`)
    expect(await gone()).toEqual([])
    expect(existsSync(join(copy, 'work'))).toBe(false)
  })
})

describe('the copy stays as it is', () => {
  it('when qmd-collections refuses for a collection of someone else: nothing changed', async () => {
    stale()
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, 'collections:\n  site-tickets:\n    path: /somewhere/else\n    pattern: "**/*.md"\n')
    expect(await script('qmd-collections', 'site')).toMatchObject({ code: 1, stderr: expect.stringContaining("someone else's, nothing changed") as string })
    expect(adrOf(copy)).toBe('decision of client-a')
  })

  it('while an index update holds the lock: qmd-sync-main says so, qmd-collections waits for its end', async () => {
    stale()
    const lock = join(home, '.cache', 'qmd', 'refresh.lock')
    mkdirSync(lock)
    writeFileSync(join(lock, 'pid'), String(process.pid))
    expect((await script('qmd-sync-main', 'site')).stderr).toContain(`an index update holds ${lock}`)
    expect([adrOf(copy), asides()]).toEqual(['decision of client-a', []])

    let ended = false
    const waiting = script('qmd-collections', 'site').finally(() => (ended = true))
    // A script that does not wait has replaced the copy long before this.
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect([ended, adrOf(copy), asides()]).toEqual([false, 'decision of client-a', []])
    rmSync(join(lock, 'pid'))
    removeTestTree(lock)
    expect(await waiting).toMatchObject({ code: 0 })
    expect(adrOf(copy)).toBe('decision of client-b')
  })

  it('when another run made the copy of the Project while this one waited for the lock: it is not cloned again', async () => {
    const { b } = stale()
    const lock = join(home, '.cache', 'qmd', 'refresh.lock')
    mkdirSync(lock)
    writeFileSync(join(lock, 'pid'), String(process.pid))
    const waiting = script('qmd-collections', 'site')
    await new Promise((resolve) => setTimeout(resolve, 1500))
    removeTestTree(copy)
    clone(b.origin, copy)
    writeFileSync(join(copy, 'notes.md'), 'of the other run\n')
    removeTestTree(lock)
    const run = await waiting
    expect(run.code, run.stderr).toBe(0)
    expect([run.stdout.includes('is cloned in its place'), existsSync(join(copy, 'notes.md')), kept()]).toEqual([false, true, []])
  })

  it.each([
    ['of one repository', []],
    ['of the second one of two', ['client-b']],
  ])('when the origin %s is not known: a new Project is refused, a connected one goes on', async (_name, known) => {
    const [a, b] = [repo('client-a'), repo('client-b')]
    clone(a.origin, copy)
    const alone = join(root, 'alone')
    mkdirSync(alone)
    git(alone, 'init', '-q', '-b', 'main')
    const matches = [...known.map(() => b.work), alone]
    register('site', matches)
    const run = await script('qmd-collections', 'site')
    expect(run).toMatchObject({ code: 1, stderr: `qmd-collections: ${copy} may be a copy of another repository, and ${alone} has no origin to clone its own copy from\n` })
    expect([existsSync(index), adrOf(copy)]).toEqual([false, 'decision of client-a'])
    // Connected: as before, the copy it has.
    register('site', matches, { collections: ['site-memory'] })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, 'collections:\n  site-memory:\n    path: /m\n    pattern: "**/*.md"\n')
    expect(await script('qmd-collections', 'site')).toMatchObject({ code: 0, stderr: '' })
    expect(await script('qmd-sync-main', 'site')).toMatchObject({ code: 0, stderr: '' })
    expect([adrOf(copy), kept()]).toEqual(['decision of client-a', []])
  })

  it.each([
    ['is not JSON', (): void => writeFileSync(profileOf('blog'), '{ "qmd": ')],
    ['has a path that is not text', (): void => register('blog', [join(root, 'client-a')], { mirror: { path: 5 } })],
  ])('when the Profile of another Project %s: refused with its name', async (_name, spoil) => {
    stale()
    register('blog', [join(root, 'client-a')])
    spoil()
    const says = 'the copy is not replaced: the profile of the project blog cannot be read, and it may name the folder'
    expect(await script('qmd-collections', 'site')).toMatchObject({ code: 1, stderr: expect.stringContaining(says) as string })
    expect((await script('qmd-sync-main', 'site')).stderr).toContain(says)
    expect([adrOf(copy), kept()]).toEqual(['decision of client-a', []])
    // --remove does not call the folder a leftover then, and says why.
    const removal = await script('project-connect', '--remove', 'site')
    expect([removal.code, (JSON.parse(removal.stdout) as { removed: { leftover: string[] } }).removed.leftover]).toEqual([0, []])
    expect(removal.stderr).toContain('is not named in leftover: the profile of the project blog cannot be read')
  })

  it.skipIf(WINDOWS)('when the Profile of another Project is a link to a disk that is not connected: refused with its name', async () => {
    stale()
    symlinkSync(join(root, 'not-connected'), join(harnessHome, 'projects', 'blog'))
    expect((await script('qmd-sync-main', 'site')).stderr).toContain('the profile of the project blog cannot be read')
    expect(adrOf(copy)).toBe('decision of client-a')
  })

  it.each([
    ['a collection with its fields on one line', '  mine: { path: /x, pattern: "**/*.md" }\n'],
    ['a path on the next line', '  mine:\n    path: >-\n      /x\n'],
    ['a path with a comment', '  mine:\n    path: /x # mine\n'],
    ['a path that goes on in the next line', '  mine:\n    path: /x\n      y\n'],
    ['another indentation', '    mine:\n        path: /x\n'],
    ['another indentation of the fields', '  mine:\n      path: /x\n'],
  ])('when index.yml has %s, and who reads the copy cannot be told', async (_name, lines) => {
    stale({ collections: ['site-docs'] })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n${lines}  site-docs:\n    path: ${JSON.stringify(copy)}\n    ignore:\n      - "x/**"\nmodels:\n  embed: e\n`)
    expect((await script('qmd-sync-main', 'site')).stderr).toMatch(/the copy is not replaced: line \d+ of .*index\.yml is not in the form qmd writes, so who reads the folder is not known/)
    expect(adrOf(copy)).toBe('decision of client-a')
  })

  it('when the clone fails: the reason without user and password, the old copy in place, nothing in index.yml', async () => {
    const { b } = stale()
    git(b.work, 'remote', 'set-url', 'origin', 'http://alice:s3cret@127.0.0.1:1/team/site.git')
    git(copy, 'remote', 'set-url', 'origin', 'https://bob:t0ken@git.example.com/team/old.git')
    const run = await script('qmd-collections', 'site')
    expect(run.code).toBe(1)
    expect(run.stderr).toContain(`${copy} is a copy of https://git.example.com/team/old.git, and the repository of site is http://127.0.0.1:1/team/site.git; the copy is not replaced: cloning http://127.0.0.1:1/team/site.git (main) failed: `)
    expect([existsSync(index), adrOf(copy), asides()]).toEqual([false, 'decision of client-a', []])

    const sync = await script('qmd-sync-main', 'site')
    expect(sync.code).toBe(0)
    expect(sync.stderr).toContain('SYNC FAILED')
    expect(marker()).toContain('the copy is not replaced')
    for (const text of [run.stderr, sync.stderr, marker()]) expect(text).not.toMatch(/alice|s3cret|bob|t0ken/)
    expect(existsSync(join(home, '.cache', 'qmd', 'refresh.lock'))).toBe(false)

    // The first clone, and the pull of a copy that is the Project's own: some versions of git name the user of the URL there.
    removeTestTree(copy)
    const first = await script('qmd-collections', 'site')
    expect(first.stderr).toContain(`the copy ${copy} cannot be made: cloning http://127.0.0.1:1/team/site.git (main) failed: `)
    clone(b.origin, copy)
    git(copy, 'remote', 'set-url', 'origin', 'http://127.0.0.1:1/team/site.git')
    const pull = await scriptWith({ NODE_OPTIONS: `--require ${slashed(join(root, 'at-remote.cjs'))}`, ASK_URL: 'http://alice:s3cret@127.0.0.1:1/team/site.git' }, 'qmd-sync-main', 'site')
    expect(pull.stderr).toContain('the index stays at')
    for (const text of [first.stderr, pull.stderr, marker()]) expect(text).toContain('http://127.0.0.1:1/team/site.git')
    for (const text of [first.stderr, pull.stderr, marker()]) expect(text).not.toMatch(/alice|s3cret/)
    removeTestTree(copy)
    clone(join(root, 'client-a.git'), copy)

    // git says this one in several lines, and project-connect passes on the last line only.
    git(b.work, 'remote', 'set-url', 'origin', pathToFileURL(join(root, 'gone.git')).href)
    const lines = (await script('qmd-collections', 'site')).stderr.trimEnd().split('\n')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^qmd-collections: .* is a copy of .*gone\.git.*Could not read from remote repository/)
  })

  it('when a person named its folder in qmd.mirror.path: both scripts refuse with the folder and both origins', async () => {
    const folder = join(root, 'my-copy')
    const { a, b } = stale({ mirror: { path: folder } }, folder)
    writeFileSync(join(folder, 'notes.md'), 'mine\n')
    const says = slashed(`${folder} is a copy of ${a.origin}, and the repository of site is ${b.origin}: qmd.mirror.path names this folder`)
    const run = await script('qmd-collections', 'site')
    expect(run.code).toBe(1)
    expect(slashed(run.stderr)).toContain(says)
    expect(slashed((await script('qmd-sync-main', 'site')).stderr)).toContain(says)
    expect([readFileSync(join(folder, 'notes.md'), 'utf8'), adrOf(folder), existsSync(index)]).toEqual(['mine\n', 'decision of client-a', false])
  })

  it.each([
    ['its copy is this folder', 'the project blog reads', (): void => register('blog', [join(root, 'client-a')], { mirror: { path: copy } })],
    ['its copy is a link to this folder', 'the project blog reads', (): void => {
      symlinkSync(copy, join(root, 'link'), 'junction')
      register('blog', [join(root, 'client-a')], { mirror: { path: join(root, 'link') } })
    }],
    ['its repository is not there now', 'the project blog reads', (): void => register('blog', [join(root, 'not-connected')], { mirror: { path: copy } })],
    ['its Profile names a collection in it', 'the project blog (collection shared) reads', (): void => {
      register('blog', [join(root, 'client-a')], { collections: ['shared'] })
      mkdirSync(dirname(index), { recursive: true })
      writeFileSync(index, `collections:\n  shared:\n    path: ${JSON.stringify(join(copy, 'docs'))}\n    pattern: "**/*.md"\n`)
    }],
    ['a collection of the person reads it', 'the collection mine reads', (): void => {
      mkdirSync(dirname(index), { recursive: true })
      writeFileSync(index, `collections:\n  mine:\n    path: ${JSON.stringify(copy)}\n    pattern: "**/*.md"\n`)
    }],
  ])('when another reader has the folder: %s', async (_name, says, reader) => {
    stale()
    reader()
    const run = await script('qmd-collections', 'site')
    expect(run.code).toBe(1)
    expect(run.stderr).toContain(`${says} the folder too`)
    expect((await script('qmd-sync-main', 'site')).stderr).toContain(says)
    expect(adrOf(copy)).toBe('decision of client-a')
    // Removing the Project does not call the folder a leftover either: someone reads it.
    const removal = await script('project-connect', '--remove', 'site')
    expect((JSON.parse(removal.stdout) as { removed: { leftover: string[] } }).removed.leftover).toEqual([])
  })

  it.each([
    ['https with a user and .git, ssh in the Project', `https://alice:t0ken@${GITHUB}/acme/site.git`, 'git@github.com:acme/site'],
    ['ssh by a name of ~/.ssh/config, https in the Project', 'git@github-work:acme/site.git', 'https://github.com/acme/site'],
    ['ssh over port 443, https in the Project', `ssh://git@ssh.${GITHUB}:443/acme/site.git`, 'https://github.com/Acme/Site/'],
  ])('when the origin is the same repository in another form: %s', async (_name, theirs, ours) => {
    const { b } = stale()
    git(copy, 'remote', 'set-url', 'origin', theirs)
    git(b.work, 'remote', 'set-url', 'origin', ours)
    const inode = statSync(copy).ino
    const run = await script('qmd-collections', 'site')
    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).not.toContain('cloned')
    expect([statSync(copy).ino, git(copy, 'remote', 'get-url', 'origin')]).toEqual([inode, theirs])
    expect((await script('qmd-sync-main', 'site')).stderr).toMatch(/transport '(?:https|ssh)' not allowed/u)
  })

  it('when it is of the second repository of a Project over several', async () => {
    const [a, b] = [repo('client-a'), repo('client-b')]
    clone(a.origin, copy)
    register('site', [b.work, a.work])
    expect(await script('qmd-sync-main', 'site')).toMatchObject({ code: 0, stderr: '' })
    expect(adrOf(copy)).toBe('decision of client-a')
  })
})

describe('project-connect --remove', () => {
  it('names no copy when the Project had none', async () => {
    register('site', [repo('client-a').work])
    const removal = await script('project-connect', '--remove', 'site')
    expect((JSON.parse(removal.stdout) as { removed: { leftover: string[] } }).removed.leftover).toEqual([])
  })
})

describe('sameRepository', () => {
  it.each([
    ['https://github.com/acme/site', 'https://github.com/acme/site.git/'],
    ['https://github.com/acme/site', `https://alice@${GITHUB}/acme/site`],
    [`https://alice:p%40ss@${GITHUB}/acme/site.git`, 'git@github.com:acme/site.git'],
    ['ssh://git@github.com/acme/site.git', 'git@github.com:acme/site'],
    ['ssh://git@github.com:22/acme/site.git', 'git@github.com:/acme/site'],
    ['ssh://git@git.example.com:2222/acme/site.git', 'https://git.example.com/acme/site'],
    ['https://GitHub.com:443/Acme/Site', 'https://github.com/acme/site'],
    [`git@altssh.${GITLAB}:acme/site`, 'https://gitlab.com/acme/site.git'],
    ['https://git.example.com/my%20team/site', 'https://git.example.com/my team/site'],
    ['git@github-work:acme/site.git', 'https://github.com/acme/site'],
    ['git@github-work:acme/site.git', `ssh://git@ssh.${GITHUB}:443/acme/site`],
    ['git@Github443:acme/site.git', 'git@github.com:acme/site'],
    ['git@other:acme/site.git', 'ssh://git@git.example.com:2222/acme/site'],
  ])('%s and %s are one', (one, other) => {
    expect([sameRepository(one, other), sameRepository(other, one)]).toEqual([true, true])
  })
  it.each([
    ['https://github.com/acme/site', 'https://github.com/acme/site2'],
    ['https://github.com/acme/site', 'https://github.com/other/site'],
    ['https://github.com/acme/site', 'https://gitlab.com/acme/site'],
    ['http://localhost:3000/acme/site', 'http://localhost:4000/acme/site'],
    ['https://github.com/acme/site', '/srv/git/acme/site.git'],
    ['https://git.example.com/a/site', 'https://git.example.com/b/a/site'],
    ['git@github-work:acme/site.git', 'https://gitlab.com/acme/site'],
    ['git@other:acme/site.git', 'ssh://git@git.example.com:3333/acme/site'],
  ])('%s and %s are two', (one, other) => {
    expect([sameRepository(one, other), sameRepository(other, one)]).toEqual([false, false])
  })
  it('ssh is asked only when the paths agree and the hosts do not, and never about a host that starts with -', () => {
    sameRepository('git@github.com:acme/site', 'https://github.com/acme/site')
    sameRepository('git@github-work:acme/site', 'https://github.com/acme/other')
    sameRepository('ssh://-oProxyCommand=x/acme/site', 'https://github.com/acme/site')
    expect(existsSync(join(root, 'ssh.log'))).toBe(false)
    vi.stubEnv('QMD_COPY_SSH', join(root, 'no-ssh'))
    expect(sameRepository('git@github-work:acme/site', 'https://github.com/acme/site')).toBe(false)
  })
  it('folders are compared as git finds them: file: and plain, with and without .git; a work tree and the bare one next to it are two', () => {
    const { origin, work } = repo('client-a')
    expect(sameRepository(origin, pathToFileURL(origin).href)).toBe(true)
    expect(sameRepository(join(work, '.git'), work)).toBe(true)
    expect(sameRepository(work, origin)).toBe(false)
    removeTestTree(work)
    expect(sameRepository(work, origin)).toBe(true)
  })
  it('withoutUser takes the user, the password and the token out of the URLs of a text', () => {
    expect(withoutUser(`fatal: unable to access 'https://alice:t0ken@${GITHUB}/a/b.git/': no\ngit@${GITHUB}: Permission denied; ssh://bob@h/x https://h/a.git?private_token=t0ken: no`)).toBe("fatal: unable to access 'https://github.com/a/b.git/': no\ngithub.com: Permission denied; ssh://h/x https://h/a.git no")
  })
})

describe('index.yml while another program writes it', () => {
  const lock = (): string => join(dirname(copy), 'refresh.lock')
  const names = (): string[] => [...readFileSync(index, 'utf8').matchAll(/^ {2}(\S+):$/gm)].map((found) => found[1]!)
  const three = (name: string): string[] => ['docs', 'tickets', 'memory'].map((each) => `${name}-${each}`)
  const named = (name: string): string[] => (JSON.parse(readFileSync(profileOf(name), 'utf8')) as { qmd: { collections: string[] } }).qmd.collections
  /** The code that puts a collection of its own under the name `name` at the end of index.yml. */
  const appending = (name: string): string => `require("node:fs").appendFileSync(${JSON.stringify(index)}, ${JSON.stringify(`  ${name}:\n    path: /somewhere/else\n    pattern: "**/*.md"\n`)})`
  /** The dated copies of index.yml that a write leaves. */
  const backups = (): string[] => readdirSync(dirname(index)).filter((entry) => entry.startsWith('index.yml.2'))
  /** Takes collections out of index.yml, as a write over a newer file does. */
  const lose = (...lost: string[]): void => {
    const blocks = readFileSync(index, 'utf8').split(/\n(?= {2}\S)/)
    writeFileSync(index, `${blocks.filter((block) => !lost.some((name) => block.startsWith(`  ${name}:`))).join('\n').trimEnd()}\n`)
  }
  async function connected(): Promise<void> {
    register('site', [repo('client-a').work])
    register('blog', [repo('client-b').work])
    for (const name of ['site', 'blog']) expect(await script('qmd-collections', name)).toMatchObject({ code: 0, stderr: '' })
    expect(names()).toEqual([...three('site'), ...three('blog')])
  }

  it('a Project connected while another one waits for its clone: both keep their collections and are searched', async () => {
    register('site', [repo('client-a').work])
    register('blog', [repo('client-b').work])
    const other = join(root, 'other.json')
    const run = await collectAt(
      'clone',
      `const run = require("node:child_process").spawnSync(process.execPath, ${JSON.stringify([join(BIN, 'qmd-collections'), 'blog'])}, { encoding: "utf8" })
      require("node:fs").writeFileSync(${JSON.stringify(other)}, JSON.stringify([run.status, run.stderr]))`,
    )
    expect(run.code, run.stderr).toBe(0)
    expect(JSON.parse(readFileSync(other, 'utf8'))).toEqual([0, ''])
    expect(names()).toEqual([...three('blog'), ...three('site')])
    expect([named('site'), named('blog')]).toEqual([three('site'), three('blog')])
    expect(searched()).toEqual({ 'site-docs': ['decision of client-a'], 'blog-docs': ['decision of client-b'] })
    expect(existsSync(lock())).toBe(false)
  })

  it.each([
    ['of a Project being connected', [] as string[]],
    ['of a connected Project, whose update: line it brings up to date', ['site-docs']],
  ])('the write %s is made over the file as it is under the lock, which is held to the end of it', async (_name, collections) => {
    const { origin, work } = repo('client-a')
    clone(origin, copy)
    register('site', [work], { collections })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, collections.length === 0 ? 'collections:\n' : `collections:\n  site-docs:\n    path: ${JSON.stringify(copy)}\n    pattern: "docs/adr/**/*.md"\n    update: qmd-sync-main site\n`)
    expect((await collectAt('lock', appending('notes'))).code).toBe(0)
    expect(names()).toEqual(collections.length === 0 ? ['notes', ...three('site')] : ['site-docs', 'notes'])
    expect(readFileSync(index, 'utf8')).toContain('qmd-sync-main\\" site"')

    const seen = join(root, 'seen')
    writeFileSync(index, readFileSync(index, 'utf8').replaceAll(/update: .*/g, 'update: qmd-sync-main site'))
    expect((await collectAt('write', `require("node:fs").writeFileSync(${JSON.stringify(seen)}, String(require("node:fs").readFileSync(${JSON.stringify(join(lock(), 'pid'))}, "utf8") === String(process.pid)))`)).code).toBe(0)
    expect([readFileSync(seen, 'utf8'), existsSync(lock())]).toEqual(['true', false])
  })

  it.each(['clone', 'lock'] as const)('a collection of someone else that comes under a name of the Project meanwhile (%s) is refused, nothing changed', async (moment) => {
    register('site', [repo('client-a').work])
    mkdirSync(dirname(index), { recursive: true })
    const before = 'collections:\n  notes:\n    path: /m\n'
    writeFileSync(index, before)
    const profile = readFileSync(profileOf('site'), 'utf8')
    const run = await collectAt(moment, appending('site-tickets'))
    expect(run).toMatchObject({ code: 1, stderr: expect.stringContaining("site-tickets in") as string })
    expect(run.stderr).toContain("someone else's, nothing changed")
    expect([readFileSync(index, 'utf8'), readFileSync(profileOf('site'), 'utf8')]).toEqual([`${before}  site-tickets:\n    path: /somewhere/else\n    pattern: "**/*.md"\n`, profile])
    expect([backups(), existsSync(lock())]).toEqual([[], false])
  })

  it('an index.yml that is no longer in the block form under the lock: refused, and the lock is let go', async () => {
    register('site', [repo('client-a').work])
    const run = await collectAt('lock', `const fs = require("node:fs"); fs.mkdirSync(${JSON.stringify(dirname(index))}, { recursive: true }); fs.writeFileSync(${JSON.stringify(index)}, "collections: [a]\\n")`)
    expect(run).toMatchObject({ code: 1, stderr: expect.stringContaining('holds an inline value') as string })
    expect([readFileSync(index, 'utf8'), existsSync(lock())]).toEqual(['collections: [a]\n', false])
  })

  it('a run killed while it held the lock does not hold up the next one', async () => {
    register('site', [repo('client-a').work])
    expect((await collectAt('write', 'process.kill(process.pid, "SIGKILL")')).code).not.toBe(0)
    expect([existsSync(lock()), existsSync(index)]).toEqual([true, false])
    const run = await script('qmd-collections', 'site')
    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).toContain('was left by a holder that is gone: taken')
    expect([names(), existsSync(lock())]).toEqual([three('site'), false])
  })

  it('nothing to write: the lock of a running update is not waited for', async () => {
    await connected()
    mkdirSync(lock())
    writeFileSync(join(lock(), 'pid'), String(process.pid))
    expect((await script('qmd-collections', 'site')).stdout).toContain('nothing to change')
    expect(readFileSync(join(lock(), 'pid'), 'utf8')).toBe(String(process.pid))
  })

  it.each([
    ['all three', three('site'), false],
    ['one of them', ['site-docs'], false],
    ['all three, and the copy is gone', three('site'), true],
    ['one of them, and the copy is gone', ['site-tickets'], true],
  ])('a connected Project whose collections index.yml lost gets them back, a second run changes nothing: %s', async (_name, lost, withoutCopy) => {
    await connected()
    lose(...lost)
    if (withoutCopy) removeTestTree(copy)
    const profile = readFileSync(profileOf('site'), 'utf8')
    const run = await script('qmd-collections', 'site')
    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).toContain(`added to ${index}: ${lost.join(', ')}`)
    expect(names().sort()).toEqual([...three('site'), ...three('blog')].sort())
    expect(searched()).toEqual({ 'site-docs': ['decision of client-a'], 'blog-docs': ['decision of client-b'] })
    expect(readFileSync(profileOf('site'), 'utf8')).toBe(profile)

    const [after, copies] = [readFileSync(index, 'utf8'), backups()]
    expect((await script('qmd-collections', 'site')).stdout).toContain('nothing to change')
    expect([readFileSync(index, 'utf8'), readFileSync(profileOf('site'), 'utf8'), backups()]).toEqual([after, profile, copies])
  })

  it('only the collections the Profile names come back, and the others stay as the person has them', async () => {
    await connected()
    amend('site', { qmd: { collections: ['site-docs', 'site-memory'], covers: 'mine' } })
    lose('site-docs', 'site-tickets')
    const text = readFileSync(index, 'utf8')
    writeFileSync(index, text.replace(/( {2}site-memory:\n {4}path: ).*/, '$1/moved/by/hand'))
    const run = await script('qmd-collections', 'site')
    expect(run.code, run.stderr).toBe(0)
    expect(names()).toEqual(['site-memory', ...three('blog'), 'site-docs'])
    expect(readFileSync(index, 'utf8')).toContain('path: /moved/by/hand')
    expect([named('site'), readFileSync(profileOf('site'), 'utf8').includes('"covers":"mine"')]).toEqual([['site-docs', 'site-memory'], true])
  })

  it('the memory collection follows the Claude folder of the run when another one comes back, and qmd.covers with it', async () => {
    await connected()
    lose('site-docs')
    const covers = (): string => (JSON.parse(readFileSync(profileOf('site'), 'utf8')) as { qmd: { covers: string } }).qmd.covers
    const [work, before] = [join(home, 'work'), covers()]
    const run = await scriptWith({ CLAUDE_CONFIG_DIR: work }, 'qmd-collections', 'site')
    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).toContain('site-memory now reads ')
    expect([before.includes(join(home, '.claude', 'projects')), covers()]).toEqual([true, before.replace(join(home, '.claude', 'projects'), join(work, 'projects'))])
  })

  const lines = (...text: string[]): string => `${text.join('\n')}\n`
  it.each([
    ['a comment behind the name', lines('collections:', '  site-docs: # my notes', '    path: /m')],
    ['a quoted name and key of the block', lines('"collections":', '  notes:', '    path: /m', "  'site-docs' :", '    path: /m')],
  ])('a collection that is in index.yml in a form of a person is not given back beside itself: nothing to change: %s', async (_name, text) => {
    register('site', [repo('client-a').work], { collections: ['site-docs'] })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, text)
    const run = await script('qmd-collections', 'site')
    expect(run).toMatchObject({ code: 0, stderr: '', stdout: expect.stringContaining('nothing to change') as string })
    expect([readFileSync(index, 'utf8'), backups()]).toEqual([text, []])
  })

  it.each([
    ['an indent of 4', ['site-docs'], 2, lines('collections:', '    site-docs:', '        path: /m')],
    ['an anchor before the name', ['site-docs'], 4, lines('collections:', '  notes:', '    path: /m', '  &a site-docs:', '    path: /m')],
    ['at the first connection', [], 2, lines('collections:', '    notes:', '        path: /m')],
  ])('a line that may be any collection: refused before the clone and under the lock, nothing changed: %s', async (_name, collections, line, text) => {
    register('site', [repo('client-a').work], { collections })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, text)
    const refused = { code: 1, stderr: expect.stringContaining(`line ${line} of ${index} is not in the form qmd writes`) as string }
    const run = await script('qmd-collections', 'site')
    expect(run).toMatchObject(refused)
    expect(run.stderr).toContain('nothing changed')
    expect([readFileSync(index, 'utf8'), existsSync(copy), backups()]).toEqual([text, false, []])

    // The same when it comes while the script waits for the lock.
    writeFileSync(index, 'collections:\n')
    const late = await collectAt('lock', `require("node:fs").writeFileSync(${JSON.stringify(index)}, ${JSON.stringify(text)})`)
    expect(late).toMatchObject(refused)
    expect([readFileSync(index, 'utf8'), backups(), existsSync(lock())]).toEqual([text, [], false])
  })

  it('a memory collection comes back without a copy that no collection reads; one the Profile does not name keeps its folder', async () => {
    register('site', [repo('client-a').work], { collections: ['notes', 'site-memory'] })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  notes:\n    path: ${JSON.stringify(join(root, 'notes'))}\n`)
    const run = await script('qmd-collections', 'site')
    expect(run.code, run.stderr).toBe(0)
    expect([names(), existsSync(copy)]).toEqual([['notes', 'site-memory'], false])

    amend('site', { qmd: { collections: ['notes'] } })
    const text = readFileSync(index, 'utf8')
    expect((await scriptWith({ CLAUDE_CONFIG_DIR: join(home, 'work') }, 'qmd-collections', 'site')).stdout).toContain('nothing to change')
    expect(readFileSync(index, 'utf8')).toBe(text)
  })

  it.each([
    ['a collection of the person', { collections: ['site-docs', 'notes'] }, {}, 'site-docs, notes'],
    ['the docs of a Profile that names none any more', { collections: ['site-docs'] }, { docs: {} }, 'site-docs'],
  ])('a missing collection it cannot make is refused, nothing changed: %s', async (_name, qmd, fields, missing) => {
    register('site', [repo('client-a').work], qmd)
    amend('site', fields)
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, 'collections: {}\n')
    const run = await script('qmd-collections', 'site')
    expect(run).toMatchObject({ code: 1, stderr: expect.stringContaining(`the profile names collections that ${index} does not have: ${missing} — nothing changed`) as string })
    expect([readFileSync(index, 'utf8'), existsSync(copy)]).toEqual(['collections: {}\n', false])
  })
})

describe('index.yml in a form of a person: qmd reads every other collection as before, or the file stays', () => {
  // The parser of electron-builder: the Harness has none, and qmd's own is not here.
  const { load } = ['app-builder-lib', 'js-yaml'].reduce((from, name) => createRequire(from.resolve(name)), createRequire(require.resolve('electron-builder')))('js-yaml') as { load: (text: string) => Record<string, unknown> | undefined }
  const notes = '  notes:\n    path: /m\n    pattern: "**/*.md"\n'
  const models = 'models:\n  embed: e\n'

  it.each<[string, string, line: number]>([
    ['a byte order mark', `\uFEFFcollections:\n${notes}`, 1],
    ['a byte order mark before a comment', `\uFEFF# mine\ncollections:\n${notes}`, 1],
    ['a root with an indent', ' collections:\n   notes:\n     path: /m\n', 1],
    ['JSON', '{"collections": {"notes": {"path": "/m"}}}\n', 1],
    ['JSON over several lines', '{\n  "collections": {\n    "notes": {"path": "/m"}\n  }\n}\n', 1],
    ['JSON behind ---', '--- {collections: {notes: {path: /m}}}\n', 1],
    ['an anchor before the key', `&c collections:\n${notes}`, 1],
    ['a tag before a name', `collections:\n  !!str notes:\n    path: /m\n`, 2],
    ['a name with ?', `collections:\n  ? notes\n  : path: /m\n`, 2],
    ['a key with ?', `? collections\n:\n${notes}`, 1],
    ['an escape in the key', `"\\x63ollections":\n${notes}`, 1],
    ['an indent of 4', `${models}collections:\n    notes:\n        path: /m\n`, 4],
    ['an indent of 1', 'collections:\n notes:\n  path: /m\n', 2],
    ['two documents', `collections:\n${notes}---\n${models}`, 5],
    ['the end of a document', `collections:\n${notes}...\n`, 5],
    ['--- and no collections', `---\n${models}`, 1],
    ['a value that keeps the lines behind it', `collections:\n${notes}    update: |+\n      git pull\n\n${models}`, 5],
    ['a value up to the end of the file', `collections:\n${notes}    update: |\n      git pull`, 5],
    ['line ends of the old Mac behind a comment', '# mine\rcollections:\r  notes:\r    path: /m\r', 1],
    ['a second collections:', `collections:\n${notes}collections:\n`, 5],
  ])('refused with the line, the file is as it was: %s', async (_name, text, line) => {
    const run = await connect(text)
    expect(run).toMatchObject({ code: 1, stderr: expect.stringContaining(`line ${line} of ${index} `) as string })
    expect([run.stderr.includes('nothing changed'), run.stderr.includes('byte order mark'), run.stderr.includes('begins a text that takes in')]).toEqual([true, text.startsWith('\uFEFF'), /update: \|/.test(text)])
    expect([readFileSync(index, 'utf8'), readdirSync(dirname(index)), existsSync(join(home, '.cache', 'qmd', 'refresh.lock'))]).toEqual([text, ['index.yml'], false])
  })

  it.each([
    ['as qmd writes it', `collections:\n${notes}${models}`],
    ['no file text', ''],
    ['no collections', `# mine\n${models}`],
    ['collections: {}', `---\ncollections: {}\n${models}`],
    ['a space before the colon', `collections :\n${notes}`],
    ['the key in quotes', `"collections":\n${notes}`],
    ['a comment behind the key', `collections: # mine\n${notes}`],
    ['a comment behind a name', 'collections:\n  notes: # mine\n    path: /m # there\n'],
    ['a name in quotes', `collections:\n  'my notes':\n    path: /m\n`],
    ['a collection on one line', `collections:\n  mine: { path: /x }\n${notes}`],
    ['fields with an indent of 6', 'collections:\n  notes:\n      path: /m\n'],
    ['an update: of several lines, as qmd writes it', `collections:\n${notes}    update: |-\n      git pull\n\n      # then\n      ./build: all\n${models}`],
    ['the same at the end, without a last line end', `collections:\n${notes}    update: |-\n      git pull\n      ./build`],
    ['a plain value that goes on', `collections:\n${notes}    update: git pull &&\n      ./build\n`],
    ['lists of a person', `ignore:\n- a\n- b: c\ncollections:\n${notes}    ignore:\n    - "x/**"\n`],
    ['text that looks like the key', `about: |\n  collections:\n    notes:\ncollections:\n${notes}`],
    ['line ends of Windows', `collections:\n${notes}${models}`.replaceAll('\n', '\r\n')],
    ['a text whose last line is one nbsp', `collections:\n${notes}    context: |-\n      mine\n      \u00A0\n`],
    ['no last line end', `collections:\n${notes}`.trimEnd()],
  ])('written, and the rest is read as before: %s', async (_name, text) => {
    const run = await connect(text)
    expect(run.code, run.stderr).toBe(0)
    const [before, after] = [load(text) ?? {}, load(readFileSync(index, 'utf8'))!]
    const own = Object.fromEntries(['site-docs', 'site-tickets', 'site-memory'].map((name) => [name, { path: expect.any(String) as string, pattern: expect.any(String) as string }]))
    expect(after).toEqual({ ...before, collections: { ...(before.collections as object | undefined), ...own } })
  })

  it('a collection of the Project itself that is left there: someone else\'s, not a second one of its name', async () => {
    const text = 'collections:\n  site-docs: # old\n    path: >-\n      /old\n'
    expect(await connect(text)).toMatchObject({ code: 1, stderr: expect.stringContaining("site-docs in") as string })
    expect(readFileSync(index, 'utf8')).toBe(text)
  })

  it('an update: of the Project itself that goes on in the next line is a command of the person: not written over', async () => {
    const text = 'collections:\n  site-tickets:\n    path: /m\n    update: qmd-sync-main site\n      && ./build\n'
    const run = await connect(text, ['site-tickets'])
    expect(run).toMatchObject({ code: 0, stderr: '', stdout: expect.stringContaining('nothing to change') as string })
    expect(readFileSync(index, 'utf8')).toBe(text)
  })

  it('a text that keeps the empty lines behind it does not hide who reads a folder', async () => {
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n  mine:\n    path: ${JSON.stringify(join(root, 'gone'))}\n    update: git pull\n    context: |+\n      a\n\n`)
    register('site', [root])
    expect((await script('qmd-collections', '--missing')).stdout).toContain('mine: its folder')
  })

  /** qmd-collections of a Silent mode Project that is not connected yet, or has `collections`, over index.yml with `text`: no copy, and a qmd that does nothing. */
  async function connect(text: string, collections: string[] = []): Promise<Run> {
    const folder = join(root, 'workflow')
    mkdirSync(folder)
    mkdirSync(join(root, 'work'))
    register('site', [join(root, 'work')], { collections })
    amend('site', { mode: 'silent', workflow: { folder } })
    writeFileSync(join(root, 'bin', 'qmd'), '#!/usr/bin/env node\n', { mode: 0o755 })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, text)
    return script('qmd-collections', 'site')
  }
})
