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
const { sameRepository, withoutUser } = createRequire(import.meta.url)(join(REPO, 'harness', 'lib', 'qmd-copy.cjs')) as {
  sameRepository: (one: string, other: string) => boolean
  withoutUser: (text: string) => string
}

/** `qmd update`: each `update:` line as `bash -c <line>` in the folder of its collection, then the documents there. */
const QMD = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), { spawnSync } = require("node:child_process")
const q = require(process.env.STAND_IN_LIB)
const file = q.indexYml(), args = process.argv.slice(2)
const blocks = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\\n(?=  \\S)/).slice(1) : []
const name = (block) => /^  (\\S+):/.exec(block)[1]
const field = (block, key) => q.unquote((new RegExp("^    " + key + ":(.*)$", "m").exec(block) || ["", ""])[1])
if (args[0] === "--version") console.log("qmd 2.8.3")
if (args[0] === "collection") {
  const left = blocks.filter((block) => name(block) !== args[2])
  fs.writeFileSync(file, left.length > 0 ? ["collections:", ...left].join("\\n") : "collections: {}\\n")
}
if (args[0] === "update") {
  const read = {}
  for (const block of blocks) {
    const cwd = field(block, "path"), update = field(block, "update")
    if (!fs.existsSync(cwd)) continue
    if (update) {
      const run = spawnSync("bash", ["-c", update], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      fs.appendFileSync(process.env.STAND_IN_OUT + ".log", run.stdout + run.stderr)
      if (run.status !== 0) process.exit(1)
    }
    const adr = path.join(cwd, "docs", "adr")
    if (fs.existsSync(adr)) read[name(block)] = fs.readdirSync(adr).map((each) => fs.readFileSync(path.join(adr, each), "utf8").trim())
  }
  fs.writeFileSync(process.env.STAND_IN_OUT, JSON.stringify(read))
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
  vi.stubEnv('QMD_COPY_SSH', join(root, 'ssh'))
  vi.stubEnv('STAND_IN_SSH_LOG', join(root, 'ssh.log'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  removeTestTree(root)
})

/** Nothing of the machine's own qmd, Harness and git settings, and no variable of a surrounding hook. */
function env(): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|GH_|GITHUB_|CLAUDE_|QMD_|XDG_|HARNESS_|EVAL_|PROJECT_CONNECT_|ELECTRON_RUN_AS_NODE$)/i.test(key)))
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
function scriptWith(extra: NodeJS.ProcessEnv, name: string, ...args: string[]): Promise<Run> {
  return new Promise((done, reject) => {
    const child = spawn(NODE, [join(BIN, name), ...args], { cwd: root, env: { ...env(), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] })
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
/** git on Windows writes the folder it cloned from with `/`: compared without the difference. */
const slashed = (text: string): string => text.replaceAll('\\', '/')
const adrOf = (folder: string): string => readFileSync(join(folder, 'docs', 'adr', '0001.md'), 'utf8').trim()
/** What the last `qmd update` read, by collection. */
const searched = (): Record<string, string[]> => JSON.parse(readFileSync(join(root, 'read.json'), 'utf8')) as Record<string, string[]>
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

  it("takes the token of the Profile's account, and no message has it", async () => {
    const { b } = stale()
    const profile = join(harnessHome, 'projects', 'site', 'profile.json')
    writeFileSync(profile, JSON.stringify({ ...(JSON.parse(readFileSync(profile, 'utf8')) as object), github: { account: 'octo' } }))
    shellStub(join(root, 'bin', 'gh'), ['[ "$*" = "auth token --user octo" ] && echo s3cret-token'])
    const seen: (string | undefined)[] = []
    const server = createServer((request, response) => {
      seen.push(request.headers.authorization)
      response.writeHead(request.headers.authorization === undefined ? 401 : 403, { 'WWW-Authenticate': 'Basic realm="git"' }).end()
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    try {
      git(b.work, 'remote', 'set-url', 'origin', `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/team/site.git`)
      const run = await script('qmd-collections', 'site')
      expect(run.code).toBe(1)
      expect(seen).toContain(`Basic ${Buffer.from('x-access-token:s3cret-token').toString('base64')}`)
      expect(run.stdout + run.stderr).not.toContain('s3cret-token')
    } finally {
      server.close()
    }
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
    expect(run).toMatchObject({ code: 1, stderr: `qmd-collections: ${alone} has no origin to clone the copy from\n` })
    expect([existsSync(index), adrOf(copy)]).toEqual([false, 'decision of client-a'])
    // Connected: as before, the copy it has.
    register('site', matches, { collections: ['site-memory'] })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, 'collections:\n  site-memory:\n    path: /m\n    pattern: "**/*.md"\n')
    expect(await script('qmd-collections', 'site')).toMatchObject({ code: 0, stderr: '' })
    expect(await script('qmd-sync-main', 'site')).toMatchObject({ code: 0, stderr: '' })
    expect([adrOf(copy), kept()]).toEqual(['decision of client-a', []])
  })

  const profileOf = (name: string): string => join(harnessHome, 'projects', name, 'profile.json')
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
  ])('when index.yml has %s, and who reads the copy cannot be told', async (_name, lines) => {
    stale({ collections: ['site-docs'] })
    mkdirSync(dirname(index), { recursive: true })
    writeFileSync(index, `collections:\n${lines}  site-docs:\n    path: ${JSON.stringify(copy)}\n    ignore:\n      - "x/**"\nmodels:\n  embed: e\n`)
    expect((await script('qmd-sync-main', 'site')).stderr).toMatch(/the copy is not replaced: line \d+ of .*index\.yml is not in the form qmd writes/)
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
