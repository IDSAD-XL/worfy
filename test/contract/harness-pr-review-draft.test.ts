// The writer of an Agent review (harness/bin/pr-review-draft, worfy-pr-review ticket 08): the Session of an Agent review
// writes the review draft of someone else's PR — comments on lines, the summary, the suggested verdict, the end — only
// through this script, into <Profile folder>/state/pr-review/<owner>-<name>-<N>.json, the file main keeps
// (src/main/github/pr-review-draft.ts, ticket 07). It changes only what the agent wrote (`by: 'agent'`), the summary only
// while it is empty or the agent's, and refuses without a draft, on a draft being submitted or submitted, and after
// Stop / Take over. The last case races it with main: both write the same file 200 times at once, and no change is lost.
// The lines of a comment are read before the lock is taken, however slow git is, and a lock lost all the same writes nothing
// (review round 1 of worfy-polish ticket 372). In a scheduled run (worfy-polish ticket 372) it writes only a draft that run started and has not finished.
// Every run gets a temporary HARNESS_HOME, HOME and project; the texts are invented.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LOCK_STALE_MS, LOCK_WAIT_MS, PrReviewDrafts, REFUSED_MS } from '../../src/main/github/pr-review-draft'
import { reviewDraftSchema, submitPending, UNCONFIRMED, type ReviewDraft } from '../../src/shared/ipc/pr-review'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { withoutSessionVariables } from '../session-variables'
import { ms } from '../time-scale'

const CLI = join(process.cwd(), 'harness', 'bin', 'pr-review-draft')
const REPO = 'example-org/app'
const PR = 118
const SLUG = `${REPO}#${PR}`

let root: string
let home: string
let harnessHome: string
let repo: string
let profileDir: string
let folder: string
let file: string
let head: string

const CART = ['export function cart() {', '  const items = []', '  for (let i = 0; i < 3; i++) {', '    items.push(i)', '  }', '  return items', '}', ''].join('\n')

beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'pr-review-draft-')))
  home = join(root, 'home')
  harnessHome = join(root, 'hh')
  repo = join(root, 'repo')
  for (const dir of [home, join(harnessHome, 'gate'), join(harnessHome, 'projects', 'fp'), join(repo, 'src')]) mkdirSync(dir, { recursive: true })
  const git = (...args: string[]): string => {
    const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-C', repo, ...args], { encoding: 'utf8' })
    expect(run.status, run.stderr).toBe(0)
    return run.stdout.trim()
  }
  git('init', '-q')
  writeFileSync(join(repo, 'src', 'cart.ts'), CART)
  git('add', '.')
  git('commit', '-q', '-m', 'cart')
  head = git('rev-parse', 'HEAD')
  const entry = { key: 'fp', match: repo, profile: 'fp', pm: 'npm', root: {}, workspace: {} }
  writeFileSync(join(harnessHome, 'gate', 'config.json'), JSON.stringify({ repos: [entry] }))
  writeFileSync(join(harnessHome, 'projects', 'fp', 'profile.json'), JSON.stringify({ schema: 2, name: 'fp', mode: 'full', attribution: 'on', tickets: { root: '.scratch/' } }))
  profileDir = join(harnessHome, 'projects', 'fp')
  folder = join(profileDir, 'state', 'pr-review')
  file = join(folder, 'example-org-app-118.json')
})

afterAll(() => {
  removeTestTree(root)
})

interface Run {
  status: number | null
  stdout: string
  stderr: string
}

function env(): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, HARNESS_HOME: harnessHome, EVAL_HARNESS_HOME: '' }
  // The gate runs the tests with CLAUDE_GATE_CONFIG naming the registry of this machine; the scripts would read
  // that one instead of the temporary HARNESS_HOME.
  for (const name of ['CLAUDE_GATE_CONFIG', 'CLAUDE_GATE_RESOLVE', 'CLAUDE_PROFILES_DIR', 'CLAUDE_PROFILE_BIN', 'CLAUDE_TICKET_BIN']) delete out[name]
  return withoutSessionVariables(out)
}

function draftCli(args: string[], input?: string, extra: NodeJS.ProcessEnv = {}, cwd = repo): Run {
  const run = spawnSync(scriptNode(), [CLI, ...args], { cwd, encoding: 'utf8', env: { ...env(), ...extra }, ...(input === undefined ? {} : { input }) })
  return { status: run.status, stdout: run.stdout, stderr: run.stderr }
}

/** The same, without blocking the test's own event loop: main writes meanwhile. */
function draftCliAsync(args: string[]): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(scriptNode(), [CLI, ...args], { cwd: repo, env: env(), stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

const personComment = (line: number, body: string) => ({ path: 'src/cart.ts', line, side: 'RIGHT' as const, body })

function draft(over: Partial<ReviewDraft> = {}): ReviewDraft {
  return {
    schema: 1,
    repo: REPO,
    pr: PR,
    startedOn: head,
    payload: { body: '', comments: [personComment(2, 'Why an array?')] },
    anchors: [{ text: '  const items = []', by: 'person' }],
    viewed: {},
    state: 'draft',
    agent: { sessionId: 'session-1', state: 'writing' },
    ...over,
  }
}

const reset = (content: ReviewDraft | string | null): void => {
  removeTestTree(folder)
  if (content === null) return
  mkdirSync(folder, { recursive: true })
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
}
const saved = (): ReviewDraft => reviewDraftSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
const leftovers = (): string[] => (existsSync(folder) ? readdirSync(folder).filter((name) => name !== 'example-org-app-118.json') : [])

describe('pr-review-draft', () => {
  it('the pull request named in another letter case than its draft: the same file is written, no second one (worfy-polish 489)', { timeout: ms(30_000) }, () => {
    reset(draft())
    const run = draftCli([`Example-Org/App#${PR}`, 'comment', 'src/cart.ts', '3', 'Three is a magic number here.'])
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(run.stdout).toBe(`pr-review-draft: wrote ${file}: a comment on src/cart.ts:3\n`)
    expect(saved()).toMatchObject({ repo: REPO, payload: { comments: [{ line: 2 }, { line: 3 }] } })
    expect(readdirSync(folder)).toEqual(['example-org-app-118.json'])
    // Another repository is still refused.
    reset(draft({ repo: 'example-org/app-x' }))
    expect(draftCli([SLUG, 'done']).status).toBe(2)
  })

  it('two drafts on a disk that tells the letter cases apart: each name writes its own (worfy-polish 489)', { timeout: ms(30_000) }, (test) => {
    reset(draft())
    const other = join(folder, 'Example-Org-App-118.json')
    test.skip(existsSync(other), 'the disk does not tell letter cases apart: there is one file')
    writeFileSync(other, JSON.stringify(draft({ repo: 'Example-Org/App' })))
    for (const [slug, path] of [[SLUG, file], [`Example-Org/App#${PR}`, other]] as const) expect(draftCli([slug, 'done']).stdout).toBe(`pr-review-draft: wrote ${path}: the end of the Agent review\n`)
  })

  it('comment: adds a comment of the agent with the text of its lines at the head, after the person’s, whose comments stay as they are', { timeout: ms(30_000) }, () => {
    reset(draft())
    const one = draftCli([SLUG, 'comment', 'src/cart.ts', '3', 'Three is a magic number here.'])
    expect(one.status, one.stdout + one.stderr).toBe(0)
    expect(one.stdout).toBe(`pr-review-draft: wrote ${file}: a comment on src/cart.ts:3\n`)
    const range = draftCli([SLUG, 'comment', 'src/cart.ts', '5', '--start-line', '3', '--side', 'RIGHT', '-'], 'The loop could be Array.from.\nNo hurry.')
    expect(range.status, range.stdout + range.stderr).toBe(0)
    // Lines the person commented on: the agent's comment goes beside, the person's stays.
    const beside = draftCli([SLUG, 'comment', 'src/cart.ts', '2', 'Typed array?'])
    expect(beside.status, beside.stdout + beside.stderr).toBe(0)
    expect(saved().payload.comments).toEqual([
      personComment(2, 'Why an array?'),
      { path: 'src/cart.ts', line: 3, side: 'RIGHT', body: 'Three is a magic number here.' },
      { path: 'src/cart.ts', start_line: 3, start_side: 'RIGHT', line: 5, side: 'RIGHT', body: 'The loop could be Array.from.\nNo hurry.' },
      { path: 'src/cart.ts', line: 2, side: 'RIGHT', body: 'Typed array?' },
    ])
    expect(saved().anchors).toEqual([
      { text: '  const items = []', by: 'person' },
      { text: '  for (let i = 0; i < 3; i++) {', by: 'agent' },
      { text: '  for (let i = 0; i < 3; i++) {\n    items.push(i)\n  }', by: 'agent' },
      { text: '  const items = []', by: 'agent' },
    ])
    expect(leftovers()).toEqual([])
  })

  it('comment: a line past the end of the file at the head is refused; a file the head does not have keeps an empty text', { timeout: ms(30_000) }, () => {
    reset(draft())
    const before = readFileSync(file, 'utf8')
    const past = draftCli([SLUG, 'comment', 'src/cart.ts', '40', 'Here?'])
    expect(past.status).toBe(1)
    expect(past.stderr).toContain(`line 40 is past the end of src/cart.ts at ${head} (7 lines): nothing written`)
    expect(readFileSync(file, 'utf8')).toBe(before)
    const gone = draftCli([SLUG, 'comment', 'src/old.ts', '4', '--side', 'LEFT', 'Removed on purpose?'])
    expect(gone.status, gone.stdout + gone.stderr).toBe(0)
    expect(saved().payload.comments.at(-1)).toEqual({ path: 'src/old.ts', line: 4, side: 'LEFT', body: 'Removed on purpose?' })
    expect(saved().anchors.at(-1)).toEqual({ text: '', by: 'agent' })
  })

  it('summary: written while empty or the agent’s, refused over the person’s', { timeout: ms(30_000) }, () => {
    reset(draft())
    expect(draftCli([SLUG, 'summary', 'Two small things.']).status).toBe(0)
    expect(saved().payload.body).toBe('Two small things.')
    expect(saved()).toMatchObject({ bodyBy: 'agent' })
    expect(draftCli([SLUG, 'summary', '-'], 'One small thing.\n').status).toBe(0)
    expect(saved().payload.body).toBe('One small thing.')

    reset(draft({ payload: { body: 'My own words.', comments: [personComment(2, 'Why an array?')] } }))
    const before = readFileSync(file, 'utf8')
    const refused = draftCli([SLUG, 'summary', 'Overwrite.'])
    expect(refused.status).toBe(1)
    expect(refused.stderr).toContain("the summary is the person's: nothing written")
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('verdict: only suggested, the event stays the person’s; done ends the agent’s writing', { timeout: ms(30_000) }, () => {
    reset(draft())
    expect(draftCli([SLUG, 'verdict', 'request_changes']).status).toBe(0)
    expect(saved().suggestedEvent).toBe('REQUEST_CHANGES')
    expect(saved().payload.event).toBeUndefined()
    expect(draftCli([SLUG, 'verdict', 'approve']).status).toBe(0)
    expect(saved().suggestedEvent).toBe('APPROVE')
    const bad = draftCli([SLUG, 'verdict', 'merge'])
    expect(bad.status).toBe(2)
    expect(bad.stderr).toContain('verdict must be comment, approve or request_changes')
    const done = draftCli([SLUG, 'done'])
    expect(done.status, done.stdout + done.stderr).toBe(0)
    expect(saved().agent).toEqual({ sessionId: 'session-1', state: 'done' })
    expect(saved().payload.comments).toEqual([personComment(2, 'Why an array?')])
  })

  it('refuses without a draft, on a draft being submitted or submitted, and after Stop; writes nothing then', { timeout: ms(30_000) }, () => {
    reset(null)
    const none = draftCli([SLUG, 'comment', 'src/cart.ts', '3', 'Hello.'])
    expect(none.status).toBe(1)
    expect(none.stderr).toContain(`there is no review draft of ${SLUG}`)
    expect(existsSync(folder)).toBe(false)
    for (const [over, words] of [
      [{ state: 'submitting' }, 'the review is submitting'],
      [{ state: 'submitted' }, 'the review is submitted'],
      [{ agent: { sessionId: 'session-1', state: 'stopped' } }, 'Agent review was stopped'],
    ] as const) {
      reset(draft(over))
      const before = readFileSync(file, 'utf8')
      for (const args of [['comment', 'src/cart.ts', '3', 'Hello.'], ['summary', 'Hi.'], ['verdict', 'comment'], ['done']]) {
        const run = draftCli([SLUG, ...args])
        expect(run.status, `${args[0]} on ${words}`).toBe(1)
        expect(run.stderr).toContain(words)
      }
      expect(readFileSync(file, 'utf8')).toBe(before)
    }
  })

  // The words are the app's own (UNCONFIRMED): changed there alone, the script would write into such a draft again.
  it('refuses a draft whose Submit GitHub did not confirm, by the rule of the app (submitPending); one GitHub refused is written (worfy-polish 499)', { timeout: ms(30_000) }, () => {
    const pending = draft({ agent: { sessionId: 'session-1', state: 'done' }, error: `${UNCONFIRMED}: gh: timed out` })
    expect(submitPending(pending)).toBe(true)
    reset(pending)
    const before = readFileSync(file, 'utf8')
    for (const args of [['comment', 'src/cart.ts', '3', 'Hello.'], ['summary', 'Hi.'], ['verdict', 'comment'], ['done']]) {
      const run = draftCli([SLUG, ...args])
      expect(run.status, args[0]).toBe(1)
      expect(run.stderr).toBe('pr-review-draft: GitHub did not confirm the review yet, so it may be there already and its texts stay as they went: nothing written. Tell the person: Submit in worfy looks for it on GitHub\n')
    }
    expect(readFileSync(file, 'utf8')).toBe(before)

    const refused = draft({ agent: { sessionId: 'session-1', state: 'done' }, error: 'GitHub refused the review: 422' })
    expect(submitPending(refused)).toBe(false)
    reset(refused)
    expect(draftCli([SLUG, 'comment', 'src/cart.ts', '3', 'Hello.'])).toMatchObject({ status: 0 })
  })

  it('in a scheduled run: only a draft this run started and still writes; any other stays as it is', { timeout: ms(60_000) }, () => {
    const RUN = { WORFY_SCHEDULED_RUN: '1', WORFY_SCHEDULED_RUN_ID: 'run-1' }
    const own = { sessionId: 'session-1', state: 'writing' as const, run: 'run-1' }
    reset(draft({ agent: own }))
    expect(draftCli([SLUG, 'comment', 'src/cart.ts', '3', 'Hello.'], undefined, RUN)).toMatchObject({ status: 0 })
    expect(draftCli([SLUG, 'done'], undefined, RUN)).toMatchObject({ status: 0 })
    expect(saved().agent).toEqual({ ...own, state: 'done' })

    const personal = draft()
    delete personal.agent
    const cases: [string, ReviewDraft, NodeJS.ProcessEnv][] = [
      ['a draft of the person', personal, RUN],
      ['an Agent review the person started', draft(), RUN],
      ['a draft of another run', draft({ agent: { ...own, run: 'run-0' } }), RUN],
      ['its own, done', draft({ agent: { ...own, state: 'done' } }), RUN],
      ['a run worfy gave no drafts', draft({ agent: { ...own, run: '' } }), { WORFY_SCHEDULED_RUN: '1' }],
    ]
    for (const [what, content, extra] of cases) {
      reset(content)
      const before = readFileSync(file, 'utf8')
      for (const args of [['comment', 'src/cart.ts', '3', 'Hello.'], ['summary', 'Hi.'], ['verdict', 'comment'], ['done']]) expect(draftCli([SLUG, ...args], undefined, extra).status, `${args[0]} on ${what}`).toBe(1)
      expect(readFileSync(file, 'utf8'), what).toBe(before)
    }
    reset(null)
    expect(draftCli([SLUG, 'done'], undefined, RUN).stderr).toContain('start it with the tool review_draft_start first')
  })

  // worfy-polish ticket 385: the parser quotes what it stopped at.
  it('names the draft file that is not JSON and its size, never its text', { timeout: ms(30_000) }, () => {
    reset('Private words of a comment')
    const run = draftCli([SLUG, 'done'])
    expect(run.status, run.stdout + run.stderr).toBe(2)
    expect(run.stderr).toBe(`pr-review-draft: the review draft ${file} is not JSON (26 characters): nothing written\n`)
    expect(run.stdout + run.stderr).not.toMatch(/Private|words/u)
  })

  it('refuses a broken draft file, a draft of another PR, bad arguments and a folder of no project', { timeout: ms(30_000) }, () => {
    reset('{ half')
    expect(draftCli([SLUG, 'done']).stderr).toContain('is not JSON')
    reset(draft({ pr: 7 }))
    const other = draftCli([SLUG, 'done'])
    expect(other.status).toBe(2)
    expect(other.stderr).toContain('is of example-org/app#7')
    reset(draft())
    for (const args of [[], ['app#1', 'done'], [SLUG], [SLUG, 'post'], [SLUG, 'comment', 'src/cart.ts', 'x', 'Hi'], [SLUG, 'comment', 'src/cart.ts', '3', '--start-line', '3', 'Hi'], [SLUG, 'comment', 'src/cart.ts', '3', '']])
      expect(draftCli(args).status, args.join(' ')).toBe(2)
    const outside = join(root, 'outside')
    mkdirSync(outside, { recursive: true })
    const stray = draftCli(['-C', outside, SLUG, 'done'])
    expect(stray.status).toBe(2)
    expect(stray.stderr).toContain('is not a registered project')
    expect(leftovers()).toEqual([])
  })

  it('a rename Windows refuses for a moment (main reads the file) is retried; one refused for good writes nothing and leaves no lock', { timeout: ms(30_000) }, () => {
    // Loaded into the script before it runs: its first FAIL_RENAMES renames fail with EPERM, as on Windows while
    // another process has the target open.
    const preload = join(root, 'refuse-renames.cjs')
    writeFileSync(
      preload,
      "const fs = require('node:fs'); const rename = fs.renameSync; let left = Number(process.env.FAIL_RENAMES);\n" +
        "fs.renameSync = (from, to) => { if (left-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); return rename(from, to) }\n",
    )
    const refusing = (n: number): NodeJS.ProcessEnv => ({ NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, FAIL_RENAMES: String(n) })
    reset(draft())
    const run = draftCli([SLUG, 'comment', 'src/cart.ts', '3', 'Why three?'], undefined, refusing(5))
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(saved().payload.comments.map((each) => each.body)).toEqual(['Why an array?', 'Why three?'])
    const before = readFileSync(file, 'utf8')
    const refused = draftCli([SLUG, 'comment', 'src/cart.ts', '4', 'And here?'], undefined, refusing(1000))
    expect(refused.status).toBe(2)
    expect(refused.stderr).toContain('cannot write the review draft')
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(leftovers()).toEqual([])
  })

  it('a lock a full disk took no text into is removed; a folder that takes no file is named after a second of refusals, not as a lock of another writer; a shorter refusal is waited out', { timeout: ms(60_000) }, () => {
    // Loaded into the script before it runs: the text of its lock is refused as on a full APFS volume, or the lock itself.
    // Each try at the lock takes 50 ms of the script's clock, so a second of refusals is 21 tries on any machine.
    const preload = join(root, 'refuse-lock.cjs')
    writeFileSync(
      preload,
      "const fs = require('node:fs'); const { openSync, writeFileSync } = fs; const how = process.env.REFUSE_LOCK; let left = Number(process.env.REFUSE_TIMES); let lock;\n" +
        "const from = Date.now(); let spent = 0; Date.now = () => from + spent\n" +
        "const refuse = (code) => { throw Object.assign(new Error(code + ': refused by the test'), { code }) }\n" +
        "fs.openSync = (path, ...rest) => { const own = String(path).endsWith('.lock'); if (own) spent += 50; if (own && spent / 50 === Number(process.env.LOCK_COMES)) fs.closeSync(openSync(path, 'w')); if (own && spent / 50 === Number(process.env.LOCK_GOES)) fs.unlinkSync(path); if (own && how !== 'ENOSPC' && left-- > 0) refuse(how); const fd = openSync(path, ...rest); if (own) lock = fd; return fd }\n" +
        "fs.writeFileSync = (to, ...rest) => { if (how === 'ENOSPC' && to === lock) refuse(how); return writeFileSync(to, ...rest) }\n",
    )
    const refusing = (how: string, times = 0): NodeJS.ProcessEnv => ({ NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, REFUSE_LOCK: how, REFUSE_TIMES: String(times) })
    reset(draft())
    const before = readFileSync(file, 'utf8')
    for (const how of ['ENOSPC', 'EACCES', 'EPERM']) {
      const run = draftCli([SLUG, 'comment', 'src/cart.ts', '3', 'Why three?'], undefined, refusing(how, 1_000_000))
      expect(run.status, how).toBe(2)
      expect(run.stderr).toContain(`cannot lock the review draft ${file}: ${how}`)
      expect(readFileSync(file, 'utf8')).toBe(before)
      expect(leftovers()).toEqual([])
    }
    const long = draftCli([SLUG, 'comment', 'src/cart.ts', '3', 'Why three?'], undefined, refusing('EPERM', 21))
    expect(long.status, long.stdout + long.stderr).toBe(2)
    expect(readFileSync(file, 'utf8')).toBe(before)
    const run = draftCli([SLUG, 'comment', 'src/cart.ts', '3', 'Why three?'], undefined, refusing('EPERM', 20))
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(saved().payload.comments.map((each) => each.body)).toEqual(['Why an array?', 'Why three?'])
    // The lock of another writer is there from the 5th try to the 29th: the refusals meanwhile are not the folder's, and
    // the ones after it are counted anew.
    const held = draftCli([SLUG, 'comment', 'src/cart.ts', '4', 'And here?'], undefined, { ...refusing('EPERM', 40), LOCK_COMES: '5', LOCK_GOES: '30' })
    expect(held.status, held.stdout + held.stderr).toBe(0)
    expect(leftovers()).toEqual([])
  })

  it('waits for the lock as long as main does, by the same three numbers', () => {
    const source = readFileSync(CLI, 'utf8')
    const number = (name: string): number => Number(new RegExp(`^const ${name} = ([\\d_]+)\\r?$`, 'mu').exec(source)?.[1]?.replaceAll('_', ''))
    expect({ wait: number('LOCK_WAIT_MS'), stale: number('LOCK_STALE_MS'), refused: number('REFUSED_MS') }).toEqual({ wait: LOCK_WAIT_MS, stale: LOCK_STALE_MS, refused: REFUSED_MS })
  })

  /**
   * The script runs with stand-ins. Its git is node itself: `node -C <dir> show <sha>:<file>` runs the file `show` of the
   * folder the script stands in, on Windows too, where a script has no `#!` line. So the profile is a stand-in as well.
   */
  function withGit(show: string): { cwd: string; extra: NodeJS.ProcessEnv } {
    const cwd = mkdtempSync(join(root, 'git-'))
    writeFileSync(join(cwd, 'show'), show)
    writeFileSync(join(cwd, 'profile.cjs'), `process.stdout.write(${JSON.stringify(profileDir)})\n`)
    return { cwd, extra: { EVAL_GIT: scriptNode(), CLAUDE_PROFILE_BIN: join(cwd, 'profile.cjs') } }
  }
  const FILE = (): string => JSON.stringify(file)
  /** Main saves a comment of the person: what of the draft file `show` does while git reads the lines. */
  const PERSON_SAVES = (): string =>
    `const draft = JSON.parse(fs.readFileSync(${FILE()}, 'utf8')); draft.payload.comments.push({ path: 'src/cart.ts', line: 6, side: 'RIGHT', body: 'Mine.' }); draft.anchors.push({ text: '  return items', by: 'person' }); fs.writeFileSync(${FILE()}, JSON.stringify(draft));\n`

  it('a slow git holds no lock: main writes meanwhile, and both comments are there', { timeout: ms(30_000) }, () => {
    const { cwd, extra } = withGit(
      `const fs = require('node:fs'); fs.writeFileSync('locked', String(fs.existsSync(${FILE()} + '.lock')));\n${PERSON_SAVES()}process.stdout.write('one\\ntwo\\nthree\\n')\n`,
    )
    reset(draft())
    const run = draftCli(['-C', repo, SLUG, 'comment', 'src/cart.ts', '3', 'Why three?'], undefined, extra, cwd)
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(readFileSync(join(cwd, 'locked'), 'utf8')).toBe('false')
    expect(saved().payload.comments.map((each) => each.body)).toEqual(['Why an array?', 'Mine.', 'Why three?'])
    expect(saved().anchors.at(-1)).toEqual({ text: 'three', by: 'agent' })
    expect(leftovers()).toEqual([])
  })

  it('a draft that moved to another commit while git read the lines: they are read again at that commit', { timeout: ms(30_000) }, () => {
    const next = 'b'.repeat(40)
    // Named by the commit asked for: the last argument is <sha>:<file>.
    const { cwd, extra } = withGit(
      `const fs = require('node:fs'); const sha = process.argv.at(-1).split(':')[0]; fs.appendFileSync('asked', sha + '\\n');\n` +
        `const draft = JSON.parse(fs.readFileSync(${FILE()}, 'utf8')); draft.anchoredOn = ${JSON.stringify(next)}; fs.writeFileSync(${FILE()}, JSON.stringify(draft)); process.stdout.write('line of ' + sha + '\\n')\n`,
    )
    reset(draft())
    expect(draftCli(['-C', repo, SLUG, 'comment', 'src/cart.ts', '1', 'Why?'], undefined, extra, cwd)).toMatchObject({ status: 0 })
    expect(readFileSync(join(cwd, 'asked'), 'utf8').trim().split('\n')).toEqual([head, next])
    expect(saved().anchors.at(-1)).toEqual({ text: `line of ${next}`, by: 'agent' })

    // A Stop meanwhile is seen under the lock.
    const stopped = withGit(`const fs = require('node:fs'); const draft = JSON.parse(fs.readFileSync(${FILE()}, 'utf8')); draft.agent.state = 'stopped'; fs.writeFileSync(${FILE()}, JSON.stringify(draft)); process.stdout.write('x\\n')\n`)
    reset(draft())
    const refused = draftCli(['-C', repo, SLUG, 'comment', 'src/cart.ts', '1', 'Why?'], undefined, stopped.extra, stopped.cwd)
    expect(refused).toMatchObject({ status: 1, stderr: expect.stringContaining('was stopped') as string })
    expect(saved().payload.comments).toHaveLength(1)
    expect(leftovers()).toEqual([])
  })

  it('a draft that moves each time git reads the lines: given up after five tries, with nothing written', { timeout: ms(30_000) }, () => {
    // Each read of git leaves the draft on a commit of its own.
    const { cwd, extra } = withGit(
      `const fs = require('node:fs'); fs.appendFileSync('asked', 'x'); const n = fs.readFileSync('asked', 'utf8').length;\n` +
        `const draft = JSON.parse(fs.readFileSync(${FILE()}, 'utf8')); draft.anchoredOn = String(n % 10).repeat(40); fs.writeFileSync(${FILE()}, JSON.stringify(draft)); if (n > 20) process.exit(1); process.stdout.write('one\\n')\n`,
    )
    reset(draft())
    const run = draftCli(['-C', repo, SLUG, 'comment', 'src/cart.ts', '1', 'Why?'], undefined, extra, cwd)
    expect(run).toMatchObject({ status: 2, stderr: expect.stringContaining('changed each time it was written: nothing written, try again') as string })
    expect(readFileSync(join(cwd, 'asked'), 'utf8')).toHaveLength(5)
    expect(saved().payload.comments).toHaveLength(1)
    expect(leftovers()).toEqual([])
  })

  it('a lock another writer took over before the rename: nothing of the old copy is written, that lock stays, and the change is made anew', { timeout: ms(30_000) }, () => {
    // Loaded into the script: as it writes its temporary file, main takes the lock over and saves a comment of the person;
    // it lets go of the lock when the script asks for it again.
    const preload = join(root, 'take-lock.cjs')
    writeFileSync(
      preload,
      `const fs = require('node:fs'); const { openSync, writeFileSync } = fs; const lock = ${FILE()} + '.lock'; let state = 'before';\n` +
        `fs.writeFileSync = (to, ...rest) => { const written = writeFileSync(to, ...rest); if (state === 'before' && String(to).endsWith('.tmp')) { state = 'taken'; writeFileSync(lock, '1\\n'); fs.writeFileSync = writeFileSync; ${PERSON_SAVES().trim()} } return written }\n` +
        `fs.openSync = (path, ...rest) => { if (state === 'taken' && String(path).endsWith('.lock')) { state = 'over'; writeFileSync(process.env.SEEN, fs.existsSync(lock) ? fs.readFileSync(lock, 'utf8') : 'gone'); fs.rmSync(lock, { force: true }) } return openSync(path, ...rest) }\n`,
    )
    const seen = join(root, 'lock-seen')
    reset(draft())
    const run = draftCli([SLUG, 'comment', 'src/cart.ts', '3', 'Why three?'], undefined, { NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, SEEN: seen })
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(readFileSync(seen, 'utf8')).toBe('1\n')
    expect(saved().payload.comments.map((each) => each.body)).toEqual(['Why an array?', 'Mine.', 'Why three?'])
    expect(leftovers()).toEqual([])
  })

  it('races main: main saves 200 comments of the person while the script writes 200 of the agent; none is lost, the file always parses', { timeout: ms(240_000) }, async () => {
    reset(draft({ payload: { body: '', comments: [] }, anchors: [] }))
    // A clock that jumps 1 s a call: main writes each change at once, never waits out its 500 ms.
    let clock = 0
    const drafts = new PrReviewDrafts({ profileDir: async () => ({ dir: profileDir, reason: null }), now: () => (clock += 1000), warn: () => undefined })
    const N = 200
    let reads = 0
    const broken: string[] = []
    let racing = true
    const reader = (async () => {
      while (racing) {
        let text: string | null = null
        try {
          text = readFileSync(file, 'utf8')
        } catch (error) {
          // Windows refuses an open for a moment while a rename replaces the file: no read, not a broken file.
          if (!['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) broken.push(String(error))
        }
        if (text !== null) {
          try {
            reviewDraftSchema.parse(JSON.parse(text))
            reads++
          } catch (error) {
            broken.push(String(error))
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 1))
      }
    })()
    const main = (async () => {
      for (let i = 0; i < N; i++) {
        const answer = await drafts.saveComment(repo, REPO, PR, { head, comment: personComment(1 + (i % 7), `person ${i}`), anchor: CART.split('\n')[i % 7] ?? '' })
        expect(answer.problem).toBeNull()
        await new Promise((resolve) => setTimeout(resolve, i % 3))
      }
    })()
    const agent = (async () => {
      let next = 0
      const lane = async (): Promise<void> => {
        while (next < N) {
          const i = next++
          const run = await draftCliAsync([SLUG, 'comment', 'src/cart.ts', String(1 + (i % 7)), `agent ${i}`])
          expect(run.status, run.stdout + run.stderr).toBe(0)
        }
      }
      await Promise.all(Array.from({ length: 8 }, lane))
    })()
    await Promise.all([main, agent])
    await drafts.flush()
    racing = false
    await reader
    expect(broken).toEqual([])
    expect(reads).toBeGreaterThan(0)
    const final = saved()
    const bodies = final.payload.comments.map((each) => each.body)
    const expected = [...Array.from({ length: N }, (_, i) => `person ${i}`), ...Array.from({ length: N }, (_, i) => `agent ${i}`)]
    expect([...bodies].sort()).toEqual([...expected].sort())
    expect(final.anchors.filter((anchor) => anchor.by === 'agent')).toHaveLength(N)
    expect(final.anchors.filter((anchor) => anchor.by === 'person')).toHaveLength(N)
    expect(leftovers()).toEqual([])
  })
})

describe('the write at quit (flushSync) and the lock', () => {
  const lock = (): string => `${file}.lock`
  const bodies = (): string[] => saved().payload.comments.map((each) => each.body)
  /**
   * Main with 'First.' written and 'Second.' waiting for its write: its clock goes an hour back after the first write,
   * so the timer of the second never fires within the test and only flushSync writes it.
   */
  async function oneWaiting(): Promise<PrReviewDrafts> {
    let clock = 0
    const drafts = new PrReviewDrafts({ profileDir: async () => ({ dir: profileDir, reason: null }), now: () => clock, warn: () => undefined })
    for (const body of ['First.', 'Second.']) {
      expect((await drafts.saveComment(repo, REPO, PR, { head, comment: personComment(4, body), anchor: '    items.push(i)' })).problem).toBeNull()
      clock = -3_600_000
    }
    return drafts
  }

  it('does not wait for the lock its own write of this process holds: written at once, once', { timeout: ms(60_000) }, async () => {
    reset(draft())
    let release = (): void => undefined
    let blocked = false
    const drafts = new PrReviewDrafts({
      profileDir: async () => ({ dir: profileDir, reason: null }),
      warn: () => undefined,
      // The write of main stops after it took the lock and read the file, before the rename: a quit comes now.
      writeFile: async (path, text) => {
        blocked = true
        await new Promise<void>((resolve) => (release = resolve))
        writeFileSync(path, text)
      },
    })
    const save = drafts.saveComment(repo, REPO, PR, { head, comment: personComment(4, 'Why push?'), anchor: '    items.push(i)' })
    while (!blocked) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(existsSync(lock())).toBe(true)
    const started = Date.now()
    drafts.flushSync()
    expect(Date.now() - started).toBeLessThan(1000)
    expect(bodies()).toEqual(['Why an array?', 'Why push?'])
    release()
    expect((await save).problem).toBeNull()
    expect(bodies()).toEqual(['Why an array?', 'Why push?'])
    expect(existsSync(lock())).toBe(false)
    expect(leftovers()).toEqual([])
  })

  it('waits when another process took over the lock of its own write (stale meanwhile), then writes and leaves no lock', { timeout: ms(60_000) }, async () => {
    reset(draft())
    let release = (): void => undefined
    let blocked = false
    const drafts = new PrReviewDrafts({
      profileDir: async () => ({ dir: profileDir, reason: null }),
      warn: () => undefined,
      writeFile: async (path, text) => {
        blocked = true
        await new Promise<void>((resolve) => (release = resolve))
        writeFileSync(path, text)
      },
    })
    const save = drafts.saveComment(repo, REPO, PR, { head, comment: personComment(4, 'Why push?'), anchor: '    items.push(i)' })
    while (!blocked) await new Promise((resolve) => setTimeout(resolve, 5))
    // The script found the lock stale and took it over: the lock now names its process, which lets it go in 300 ms.
    const holder = spawn(scriptNode(), ['-e', "require('fs').writeFileSync(process.argv[1], process.pid + '\\n'); process.stdout.write('ready\\n'); setTimeout(() => require('fs').unlinkSync(process.argv[1]), 300)", lock()], { stdio: ['ignore', 'pipe', 'inherit'] })
    const gone = new Promise((resolve) => holder.on('close', resolve))
    await new Promise((resolve) => holder.stdout.once('data', resolve))
    const started = Date.now()
    drafts.flushSync()
    expect(Date.now() - started).toBeGreaterThanOrEqual(150)
    await gone
    expect(bodies()).toEqual(['Why an array?', 'Why push?'])
    expect(existsSync(lock())).toBe(false)
    release()
    await save
    expect(existsSync(lock())).toBe(false)
    expect(leftovers()).toEqual([])
  })

  it('waits for the lock of another writer, then writes and leaves no lock', { timeout: ms(60_000) }, async () => {
    reset(draft())
    const drafts = await oneWaiting()
    expect(bodies()).toEqual(['Why an array?', 'First.'])
    // Another process holds the lock and lets it go 300 ms after it says it is running.
    writeFileSync(lock(), '1\n')
    const holder = spawn(scriptNode(), ['-e', "process.stdout.write('ready\\n'); setTimeout(() => require('fs').unlinkSync(process.argv[1]), 300)", lock()], { stdio: ['ignore', 'pipe', 'inherit'] })
    const gone = new Promise((resolve) => holder.on('close', resolve))
    await new Promise((resolve) => holder.stdout.once('data', resolve))
    const started = Date.now()
    drafts.flushSync()
    expect(Date.now() - started).toBeGreaterThanOrEqual(150)
    await gone
    expect(bodies()).toEqual(['Why an array?', 'First.', 'Second.'])
    expect(existsSync(lock())).toBe(false)
    expect(leftovers()).toEqual([])
  })

  it('takes over a lock left by a writer that died (older than 10 s) at once', { timeout: ms(60_000) }, async () => {
    reset(draft())
    const drafts = await oneWaiting()
    writeFileSync(lock(), '1\n')
    const old = new Date(Date.now() - 20_000)
    utimesSync(lock(), old, old)
    const started = Date.now()
    drafts.flushSync()
    expect(Date.now() - started).toBeLessThan(1000)
    expect(bodies()).toEqual(['Why an array?', 'First.', 'Second.'])
    expect(existsSync(lock())).toBe(false)
  })
})
