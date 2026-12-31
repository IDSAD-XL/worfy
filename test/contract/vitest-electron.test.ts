// scripts/vitest-electron.mjs (worfy-windows ticket 02) is `pnpm test`: it runs vitest under Electron's
// Node with ELECTRON_RUN_AS_NODE set for the child. Gate and CI read only its exit code, so the code
// of vitest must come through: a red run that exits 0 would turn every check green.
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { NO_GIT_MAINTENANCE } from '../git-env'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const REPO = join(__dirname, '..', '..')
const SCRIPT = join(REPO, 'scripts', 'vitest-electron.mjs')

const run = (...args: string[]) =>
  spawnSync(scriptNode(), [SCRIPT, ...args], { cwd: REPO, encoding: 'utf8', timeout: ms(120_000) })

describe('scripts/vitest-electron.mjs', () => {
  it('passes the exit code of vitest on: a filter that matches no test file exits 1', () => {
    const result = run('test/contract/no-such-file-zz-vitest-electron.test.ts')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1)
  }, ms(120_000))

  it('passes the exit code of vitest on: a green file exits 0 and prints the summary', () => {
    const result = run('test/contract/postinstall.test.ts')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(stripVTControlCharacters(result.stdout)).toMatch(/^\s*Test Files\s+\d+ passed/m)
    expect(result.stderr).not.toContain(NO_SUMMARY)
  }, ms(120_000))

  it('is the test script of package.json', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts.test).toBe('node scripts/vitest-electron.mjs')
  })
})

// A copy of the wrapper next to a stand-in vitest: a run that exits 0 but never printed vitest's
// summary (a worker that hung and was closed, Electron started as a GUI app) must not read as green.
// The stand-in replaces node_modules/vitest/vitest.mjs and electron resolves to the Node running the
// test, so the wrapper runs unchanged.
const NO_SUMMARY = 'vitest ended without its summary'

const STAND_IN = `
const mode = process.env.STAND_IN_MODE
const out = (text) => process.stdout.write(text)
const summary = (files, tests) =>
  out('\\n \\x1b[2mTest Files\\x1b[22m  ' + files + '\\n      \\x1b[2mTests\\x1b[22m  ' + tests + '\\n   Start at  02:00:00\\n')
out('ARGS ' + JSON.stringify(process.argv.slice(2)) + '\\n RUN  v5.0.3 /stand-in\\n')
out('LIST ' + JSON.stringify(process.env.WORFY_TEST_FILES ?? null) + '\\n')
out('ENV ' + JSON.stringify([process.env.PATH, process.env.WORFY_INSIGHTS_URL ?? null, process.env.STAND_IN_KEEP ?? null]) + '\\n')
// The length of this process's command line as Windows sees it: the program and its arguments, one space apart.
out('CMDLEN ' + [process.execPath, ...process.argv.slice(1)].join(' ').length + '\\n')
if (mode === 'no-summary') process.exit(0)
if (mode === 'no-summary-code-3') process.exit(3)
if (mode === 'summary') { summary('\\x1b[32m1 passed\\x1b[39m (1)', '\\x1b[32m2 passed\\x1b[39m (2)'); process.exit(0) }
if (mode === 'skipped') { summary('1 skipped (1)', '2 skipped (2)'); process.exit(0) }
if (mode === 'failed') { summary('\\x1b[31m1 failed\\x1b[39m (1)', '\\x1b[31m1 failed\\x1b[39m | 1 passed (2)'); process.exit(1) }
if (mode === 'no-files') { out('No test files found, exiting with code 0\\n'); process.exit(0) }
if (mode === 'json') { out('{"numTotalTests":1}\\n'); process.exit(0) }
if (mode === 'split') {
  // The summary arrives in pieces cut inside its lines, and the last line has no line break.
  out('\\n Test Fi')
  setTimeout(() => { out('les  1 passed (1)\\n      Te'); setTimeout(() => { out('sts  1 passed (1)'); process.exit(0) }, 50) }, 50)
}
if (mode === 'summary-then-hang-notice') {
  summary('1 passed (1)', '1 passed (1)')
  process.stderr.write('close timed out after 10000ms\\n')
  out('Tests closed successfully but something prevents 2 Vite servers from exiting\\n')
  process.exit(0)
}
// Half a summary, or lines that only mention its words, is not a summary.
const NOTICE = 'Tests closed successfully but something prevents 2 Vite servers from exiting\\n'
if (mode === 'notice-only') { out(NOTICE); process.exit(0) }
if (mode === 'test-files-and-notice') { out(' Test Files  1 passed (1)\\n' + NOTICE); process.exit(0) }
if (mode === 'test-files-only') { out(' Test Files  1 passed (1)\\n'); process.exit(0) }
if (mode === 'tests-only') { out('      Tests  1 passed (1)\\n'); process.exit(0) }
if (mode === 'tests-and-test-files-mention') { out(' ✓ test/a.test.ts > Test Files are listed\\n      Tests  1 passed (1)\\n'); process.exit(0) }
`

let standInRepo = ''
beforeAll(() => {
  standInRepo = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-vitest-electron-')))
  mkdirSync(join(standInRepo, 'scripts'))
  copyFileSync(SCRIPT, join(standInRepo, 'scripts', 'vitest-electron.mjs'))
  mkdirSync(join(standInRepo, 'node_modules', 'vitest'), { recursive: true })
  writeFileSync(join(standInRepo, 'node_modules', 'vitest', 'vitest.mjs'), STAND_IN)
  mkdirSync(join(standInRepo, 'node_modules', 'electron'), { recursive: true })
  writeFileSync(join(standInRepo, 'node_modules', 'electron', 'package.json'), '{"name":"electron","main":"index.js"}')
  writeFileSync(join(standInRepo, 'node_modules', 'electron', 'index.js'), 'module.exports = process.execPath\n')
})
afterAll(() => removeTestTree(standInRepo))

const runStandInWith = (env: NodeJS.ProcessEnv, mode: string, ...args: string[]) =>
  spawnSync(scriptNode(), [join(standInRepo, 'scripts', 'vitest-electron.mjs'), ...args], {
    cwd: standInRepo,
    encoding: 'utf8',
    timeout: ms(30_000),
    env: { ...process.env, ...env, STAND_IN_MODE: mode },
  })
const runStandIn = (mode: string, ...args: string[]) => runStandInWith({}, mode, ...args)

describe('scripts/vitest-electron.mjs with a stand-in vitest', () => {
  it('a leading -- (pnpm test -- <file>) is dropped, so the file filter reaches vitest run', () => {
    const result = runStandIn('summary', '--', 'test/unit/a.test.ts', '--project', 'node')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('ARGS ["run","test/unit/a.test.ts","--project","node"]')
  })

  it('WORFY_TEST_FILES (the files a CI job runs) goes to vitest as file filters after the arguments, with --passWithNoTests, and not to the tests', () => {
    const result = runStandInWith({ WORFY_TEST_FILES: ' test/unit/a.test.ts  test/contract/b.test.ts\n' }, 'summary', '--shard=2/4', '--sequence.shuffle.files')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('ARGS ["run","--shard=2/4","--sequence.shuffle.files","--passWithNoTests","test/unit/a.test.ts","test/contract/b.test.ts"]')
    // A test that starts this script again must not run the same list.
    expect(result.stdout).toContain('LIST null')
  })

  it('an empty or blank WORFY_TEST_FILES adds nothing: the whole suite, with no --passWithNoTests', () => {
    for (const value of ['', '  ']) {
      const result = runStandInWith({ WORFY_TEST_FILES: value }, 'summary', '--shard=1/4')
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
      expect(result.stdout).toContain('ARGS ["run","--shard=1/4"]')
    }
  })

  // Windows refuses to start a process whose command line is longer than 32 767 characters (spawn
  // ENAMETOOLONG, CI run 47618127555: a list of 879 files, 33 075 characters). A list longer than
  // LIST_LIMIT is dropped for the whole suite, a superset of it.
  const WINDOWS_COMMAND_LINE = 32_767
  const LIST_LIMIT = 16_000
  const commandLine = (stdout: string) => Number(/^CMDLEN (\d+)$/m.exec(stdout)?.[1])
  /** Test file names of `count` files, each `length` characters, so the list is count × (length + 1) - 1 long. */
  const synthetic = (count: number, length: number) =>
    Array.from({ length: count }, (_, i) => {
      const head = `test/unit/f${i}-`
      return `${head}${'x'.repeat(length - head.length - '.test.ts'.length)}.test.ts`
    })
  /** One more test file name of `length` characters, unlike any name of synthetic(). */
  const lastFile = (length: number) => `test/unit/${'z'.repeat(length - 'test/unit/.test.ts'.length)}.test.ts`
  const wholeSuite = () =>
    ['unit', 'contract'].flatMap((dir) =>
      readdirSync(join(REPO, 'test', dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.test\.tsx?$/.test(file))
        .map((file) => `test/${dir}/${file.split(sep).join('/')}`),
    )

  it('a list of the whole suite does not reach the command line: the whole suite runs, and stderr says why', () => {
    const files = wholeSuite()
    expect(files.join(' ').length).toBeGreaterThan(LIST_LIMIT)
    const result = runStandInWith({ WORFY_TEST_FILES: files.join(' ') }, 'summary', '--shard=1/3')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('ARGS ["run","--shard=1/3"]')
    expect(commandLine(result.stdout)).toBeLessThan(WINDOWS_COMMAND_LINE)
    expect(result.stderr).toContain(`WORFY_TEST_FILES names ${files.length} files in ${files.join(' ').length} characters`)
    expect(result.stdout).toContain('LIST null')
  })

  it('a synthetic list of 40 000 characters does not reach the command line either', () => {
    const files = synthetic(401, 99)
    expect(files.join(' ')).toHaveLength(40_099)
    const result = runStandInWith({ WORFY_TEST_FILES: ` ${files.join('  ')}\n` }, 'summary', '--shard=2/3', '--sequence.shuffle.files')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('ARGS ["run","--shard=2/3","--sequence.shuffle.files"]')
    expect(commandLine(result.stdout)).toBeLessThan(WINDOWS_COMMAND_LINE)
  })

  it(`a list of exactly ${LIST_LIMIT} characters still goes to vitest as it is; one character more runs the whole suite`, () => {
    const atLimit = [...synthetic(159, 99), lastFile(100)]
    expect(atLimit.join(' ')).toHaveLength(LIST_LIMIT)
    const kept = runStandInWith({ WORFY_TEST_FILES: atLimit.join(' ') }, 'summary', '--shard=1/3')
    expect(kept.status, `${kept.stdout}\n${kept.stderr}`).toBe(0)
    expect(kept.stdout).toContain(`ARGS ${JSON.stringify(['run', '--shard=1/3', '--passWithNoTests', ...atLimit])}`)
    expect(kept.stderr).not.toContain('WORFY_TEST_FILES names')
    expect(commandLine(kept.stdout)).toBeLessThan(WINDOWS_COMMAND_LINE)

    const over = [...atLimit.slice(0, -1), lastFile(101)]
    expect(over.join(' ')).toHaveLength(LIST_LIMIT + 1)
    const dropped = runStandInWith({ WORFY_TEST_FILES: over.join(' ') }, 'summary', '--shard=1/3')
    expect(dropped.status, `${dropped.stdout}\n${dropped.stderr}`).toBe(0)
    expect(dropped.stdout).toContain('ARGS ["run","--shard=1/3"]')
  })

  it('a -- that is not the first argument is passed on as it is', () => {
    const result = runStandIn('summary', '--project', 'node', '--', 'x')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('ARGS ["run","--project","node","--","x"]')
  })

  it('a run that exits 0 without the summary exits 1 with one line on stderr', () => {
    const result = runStandIn('no-summary', 'test/unit/a.test.ts')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1)
    expect(result.stderr.split('\n').filter((line) => line.includes(NO_SUMMARY))).toHaveLength(1)
    // The output of vitest still comes through, with the arguments after `run`.
    expect(result.stdout).toContain('ARGS ["run","test/unit/a.test.ts"]')
    expect(result.stdout).toContain('RUN  v5.0.3')
  })

  it('a run with the summary exits 0 as before, colours and all', () => {
    const result = runStandIn('summary')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('\x1b[32m2 passed\x1b[39m (2)')
    expect(result.stderr).not.toContain(NO_SUMMARY)
  })

  it('a run where every test is skipped has a summary too and exits 0', () => {
    const result = runStandIn('skipped')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
  })

  it('a summary cut into pieces across writes, without a final line break, is found', () => {
    const result = runStandIn('split')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout).toContain('Test Files  1 passed (1)\n      Tests  1 passed (1)')
  })

  it('notices that vitest prints after the summary do not hide it', () => {
    const result = runStandIn('summary-then-hang-notice')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
  })

  it('a failed run keeps its exit code and gets no extra line', () => {
    const result = runStandIn('failed')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1)
    expect(result.stderr).not.toContain(NO_SUMMARY)
  })

  it('a non-zero exit without the summary keeps its own code', () => {
    const result = runStandIn('no-summary-code-3')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(3)
    expect(result.stderr).not.toContain(NO_SUMMARY)
  })

  it('vitest\'s own "No test files found, exiting with code 0" ends a run without a summary', () => {
    const result = runStandIn('no-files', '--passWithNoTests')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
  })

  it.each([['--help'], ['-h'], ['--version'], ['-v'], ['--reporter=json'], ['--reporter', 'json'], ['--reporter=junit', '--outputFile=x.xml']])(
    'invocations that print no summary by design exit 0: %s',
    (...args: string[]) => {
      const result = runStandIn('json', ...args)
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    },
  )

  it.each([['notice-only'], ['test-files-and-notice'], ['test-files-only'], ['tests-only'], ['tests-and-test-files-mention']])(
    'half a summary, or a line that only mentions its words, is no summary: %s exits 1',
    (mode: string) => {
      const result = runStandIn(mode)
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1)
      expect(result.stderr).toContain(NO_SUMMARY)
    },
  )

  it.each([['--reporter=verbose'], ['--reporter', 'dot'], ['--reporter=tree'], ['--reporter=default', '--reporter=json']])(
    'a reporter that prints the summary is still checked: %s',
    (...args: string[]) => {
      const result = runStandIn('no-summary', ...args)
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(1)
      expect(result.stderr).toContain(NO_SUMMARY)
    },
  )
})

// worfy-polish ticket 623. /usr/bin/git of macOS is a stand-in that finds the git of Xcode, and with a HOME it has not
// seen, as each test has one, it starts `xcodebuild` at every call. The run gets the git itself first on its PATH.
describe('scripts/vitest-electron.mjs: the environment of the tests', () => {
  const MAC = process.platform === 'darwin'
  const SYSTEM = '/usr/bin:/bin'
  const temps: string[] = []
  afterEach(() => {
    for (const dir of temps.splice(0)) removeTestTree(dir)
  })
  const tempDir = () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-vitest-electron-git-')))
    temps.push(dir)
    return dir
  }
  const program = (path: string, body: string) => {
    writeFileSync(path, `#!/bin/sh\n${body}\n`)
    chmodSync(path, 0o755)
    return path
  }
  /** A folder with an `xcrun` that notes each call in `asked` and then does `body`, and a stand-in for the git it may name. */
  const xcrun = (body: (git: string) => string) => {
    const dir = tempDir()
    const git = program(join(dir, 'real-git'), 'echo real git')
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    program(join(bin, 'xcrun'), `echo "$*" >>"${join(dir, 'asked')}"\n${body(git)}`)
    const asked = () => (existsSync(join(dir, 'asked')) ? readFileSync(join(dir, 'asked'), 'utf8') : '')
    return { bin, git, asked, PATH: [bin, SYSTEM].join(delimiter) }
  }
  /** What the tests of a run see: PATH, WORFY_INSIGHTS_URL and STAND_IN_KEEP. */
  const seen = (stdout: string) => {
    const [path, insights, keep] = JSON.parse(/^ENV (.*)$/m.exec(stdout)?.[1] ?? '[]') as (string | null)[]
    return { path, insights, keep }
  }

  it('leaves WORFY_INSIGHTS_URL of the caller out, and hands the other variables on', () => {
    const result = runStandInWith({ WORFY_INSIGHTS_URL: 'https://insights.example.com', STAND_IN_KEEP: 'kept' }, 'summary')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(seen(result.stdout)).toMatchObject({ insights: null, keep: 'kept' })
  })

  it.skipIf(!MAC)('on macOS a folder that holds nothing but the git xcrun names is first on the PATH, the same one in the next run', () => {
    const { PATH, git, asked } = xcrun((path) => `echo "${path}"`)
    const first = runStandInWith({ PATH }, 'summary')
    expect(first.status, `${first.stdout}\n${first.stderr}`).toBe(0)
    const path = seen(first.stdout).path ?? ''
    const folder = path.slice(0, path.indexOf(delimiter))
    expect(path).toBe([folder, PATH].join(delimiter))
    expect(folder.startsWith(join(standInRepo, 'node_modules', '.cache') + sep), folder).toBe(true)
    expect(readdirSync(folder)).toEqual(['git'])
    expect(readlinkSync(join(folder, 'git'))).toBe(git)
    expect(asked()).toBe('--find git\n')
    expect(seen(runStandInWith({ PATH }, 'summary').stdout).path).toBe(path)
    expect(first.stderr).toBe('')
  })

  it.skipIf(!MAC)('runs that start at the same moment all get the folder, each with the git its xcrun names', async () => {
    const [one, other] = [xcrun((path) => `echo "${path}"`), xcrun((path) => `echo "${path}"`)]
    const start = (PATH: string) =>
      new Promise<string>((resolve, reject) => {
        const child = spawn(scriptNode(), [join(standInRepo, 'scripts', 'vitest-electron.mjs')], {
          cwd: standInRepo,
          env: { ...process.env, PATH, STAND_IN_MODE: 'summary' },
          stdio: ['ignore', 'pipe', 'ignore'],
        })
        let out = ''
        child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
        child.on('error', reject)
        child.on('close', () => resolve(out))
      })
    const runs = await Promise.all([one, one, one, other, other].map(async ({ PATH, git }) => ({ git, path: seen(await start(PATH)).path ?? '' })))
    for (const { git, path } of runs) expect(realpathSync(join(path.slice(0, path.indexOf(delimiter)), 'git'))).toBe(git)
  }, ms(60_000))

  it.skipIf(!MAC).each<[string, (git: string) => string]>([
    ['refuses', () => 'echo "xcrun: error: invalid active developer path" >&2\nexit 1'],
    ['names a git and refuses', (git) => `echo "${git}"\nexit 69`],
    ['names no file', (git) => `echo "${git}-gone"`],
    ['names a folder', () => 'echo /usr/bin'],
    ['names a file by a relative path', () => 'echo scripts/vitest-electron.mjs'],
    ['answers nothing', () => 'exit 0'],
    ['does not answer in time', () => 'exec sleep 900'],
  ])('on macOS the PATH stays as it was, without a word, when xcrun %s', (_, body) => {
    const { PATH, asked } = xcrun(body)
    const result = runStandInWith({ PATH }, 'summary')
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(asked()).toBe('--find git\n')
    expect(seen(result.stdout).path).toBe(PATH)
    expect(result.stderr).toBe('')
  }, ms(30_000))

  it.skipIf(!MAC)('on macOS the PATH stays as it was when the folder holds another git than the one xcrun names', () => {
    const { PATH, git } = xcrun((path) => `echo "${path}"`)
    const path = seen(runStandInWith({ PATH }, 'summary').stdout).path ?? ''
    const link = join(path.slice(0, path.indexOf(delimiter)), 'git')
    expect(readlinkSync(link)).toBe(git)
    const another = program(join(tempDir(), 'git'), 'echo another git')
    for (const put of [() => symlinkSync(another, link), () => copyFileSync(another, link)]) {
      unlinkSync(link)
      put()
      const result = runStandInWith({ PATH }, 'summary')
      expect(seen(result.stdout).path).toBe(PATH)
      expect(result.stderr).toBe('')
    }
  })

  it.skipIf(!MAC)('on macOS a git of the caller that stands before /usr/bin/git stays the git of the run', () => {
    const { PATH, bin, asked } = xcrun((path) => `echo "${path}"`)
    program(join(bin, 'git'), 'echo git of the caller')
    expect(seen(runStandInWith({ PATH }, 'summary').stdout).path).toBe(PATH)
    expect(asked()).toBe('')
  })

  // On a Mac the script is told it runs elsewhere; elsewhere it runs as it is.
  it.each(MAC ? ['linux', 'win32'] : [process.platform])('on %s it asks no xcrun and leaves the PATH alone', (platform) => {
    const { PATH, asked } = xcrun((path) => `echo "${path}"`)
    const told = `data:text/javascript,Object.defineProperty(process,'platform',{value:'${platform}'})`
    const result = spawnSync(scriptNode(), [...(MAC ? ['--import', told] : []), join(standInRepo, 'scripts', 'vitest-electron.mjs')], {
      cwd: standInRepo,
      encoding: 'utf8',
      timeout: ms(30_000),
      env: { ...process.env, PATH, STAND_IN_MODE: 'summary' },
    })
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(seen(result.stdout).path).toBe(PATH)
    expect(asked()).toBe('')
  })

  // git runs many of its commands as programs of `git --exec-path`: a git started through a link must still find them.
  it.skipIf(!MAC)('the real git behind the link merges and adds a submodule', (context) => {
    if (spawnSync('xcrun', ['--find', 'git'], { stdio: 'ignore' }).status !== 0) context.skip('no developer tools of Apple here')
    const path = seen(runStandInWith({ PATH: SYSTEM }, 'summary').stdout).path ?? ''
    const work = tempDir()
    const git = (...args: string[]) => {
      const run = spawnSync('git', ['-c', 'protocol.file.allow=always', '-c', 'init.defaultBranch=main', ...args], {
        cwd: work,
        encoding: 'utf8',
        env: { ...NO_GIT_MAINTENANCE, PATH: path, HOME: work, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com' },
      })
      expect(run.status, `git ${args.join(' ')}: ${run.stderr}`).toBe(0)
      return run.stdout.trim()
    }
    expect(path.endsWith(`${delimiter}${SYSTEM}`), path).toBe(true)
    // The link was first, not /usr/bin/git, whose own answer would be the same.
    expect(spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8', env: { PATH: path } }).stdout.trim()).toBe(join(path.slice(0, path.indexOf(delimiter)), 'git'))
    expect(existsSync(join(git('--exec-path'), 'git-submodule'))).toBe(true)
    git('init', '-q', 'lib')
    git('-C', 'lib', 'commit', '-q', '--allow-empty', '-m', 'lib')
    git('init', '-q', 'app')
    git('-C', 'app', 'commit', '-q', '--allow-empty', '-m', 'first')
    git('-C', 'app', 'checkout', '-q', '-b', 'side')
    git('-C', 'app', 'submodule', 'add', join(work, 'lib'), 'lib')
    git('-C', 'app', 'commit', '-q', '-m', 'submodule')
    git('-C', 'app', 'checkout', '-q', 'main')
    git('-C', 'app', 'commit', '-q', '--allow-empty', '-m', 'second')
    git('-C', 'app', 'merge', '-q', '--no-ff', '-m', 'merge', 'side')
    expect(git('-C', 'app', 'submodule', 'status')).toMatch(/ lib /)
    expect(git('-C', 'app', 'log', '-1', '--format=%s %p')).toMatch(/^merge \w+ \w+$/)
  }, ms(60_000))
})
