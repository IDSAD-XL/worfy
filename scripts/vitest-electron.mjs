#!/usr/bin/env node
// Runs vitest under Electron's Node (`pnpm test`, worfy-windows ticket 02):
//
//   node scripts/vitest-electron.mjs [<vitest args>…]     → electron node_modules/vitest/vitest.mjs run <args>
//
// The tests run in Electron's Node so that native modules (node-pty) load with Electron's ABI, as the
// app loads them. The script used to be `ELECTRON_RUN_AS_NODE=1 electron …`, but a `VAR=value`
// prefix is POSIX shell syntax and cmd.exe, which runs pnpm scripts on Windows, does not understand
// it (evidence of worfy-windows ticket 01, section 10). Here the variable is set for the child alone.
// The arguments after `pnpm test` go to `vitest run` as before; the exit code is vitest's, and
// Ctrl+C and TERM are passed on to it. On macOS the tests get the git itself first on their PATH, not
// the stand-in /usr/bin/git (gitFolder below); a test that needs a PATH without git sets its own.
//
// One exception to "the exit code is vitest's": a run that exits 0 without vitest's summary
// (`Test Files …` and `Tests …`) exits 1 with the line "vitest ended without its summary". The gate
// and CI read only the exit code, and a run cut short with code 0 — a worker that hung and was
// closed, Electron started as a GUI app — would otherwise read as green. The stdout of vitest is
// therefore piped through this script and copied out as it arrives; its stderr is not touched.
// A pipe is not a TTY, so in a terminal vitest's live progress line gives way to plain lines. The
// verdict waits for stdout to close, so a process that inherited vitest's stdout can delay the exit.
// Invocations that print no summary by design (--help, --version, a reporter such as json alone)
// are not checked.

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readlinkSync, statSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
// The electron package exports the path of its binary when required from Node.
const electron = createRequire(import.meta.url)('electron')
const vitest = join(REPO, 'node_modules', 'vitest', 'vitest.mjs')
// `pnpm test -- <file>` hands the `--` on. vitest takes everything after a `--` as extra options,
// not as file filters, so the filter was dropped and the whole suite ran. A leading `--` is removed.
const args = process.argv.slice(2)
if (args[0] === '--') args.shift()
// WORFY_TEST_FILES: the test files a CI job of a pull request runs (scripts/affected-tests.mjs), paths
// separated by spaces. They go to vitest as file filters after the other arguments: from the environment,
// not the command line of `pnpm test`, because cmd.exe, which runs it on Windows, stops at 8191
// characters. With --passWithNoTests: a shard of a short list may get no file, and a shard that leaves
// out the only listed file (WORFY_TEST_EXCLUDE) has none. Unset elsewhere.
// The files still end up on the command line of the vitest process started below, and Windows refuses
// to start a process whose command line is longer than 32 767 characters (spawn ENAMETOOLONG: CI run
// 47618127555, a list of 879 files in 33 075 characters). The whole suite's names took 42 493
// characters on 2026-12-06 (1147 files). So a list longer than LIST_LIMIT is dropped and the whole suite
// runs instead, on every system: a superset of the list, split by --shard and narrowed by
// WORFY_TEST_EXCLUDE as any whole run. The limit leaves the paths of electron and vitest and the other
// arguments half the command line. CI passes only options beside the list; a file filter given beside
// a long list would narrow the whole suite to that filter.
const LIST_LIMIT = 16_000
const listed = (process.env.WORFY_TEST_FILES ?? '').split(/\s+/).filter(Boolean)
const listLength = listed.join(' ').length
if (listLength > LIST_LIMIT) {
  process.stderr.write(
    `vitest-electron: WORFY_TEST_FILES names ${listed.length} files in ${listLength} characters, more than the ${LIST_LIMIT} ` +
      'the command line of Windows safely takes: the whole suite runs instead\n',
  )
} else if (listed.length > 0) args.push('--passWithNoTests', ...listed)

// The built-in reporters that end a run with the summary; any other (json, junit, a custom file)
// may print none, so a run that names only such reporters is not checked.
const SUMMARY_REPORTERS = new Set(['default', 'verbose', 'dot', 'tree'])
const reporters = args.flatMap((arg, index) => {
  if (arg.startsWith('--reporter=')) return [arg.slice('--reporter='.length)]
  if (arg === '--reporter' && index + 1 < args.length) return [args[index + 1]]
  return []
})
const expectsSummary =
  !args.some((arg) => ['--help', '-h', '--version', '-v'].includes(arg)) &&
  (reporters.length === 0 || reporters.some((name) => SUMMARY_REPORTERS.has(name)))

// Lines of the summary as vitest prints them, colour codes removed: " Test Files  1 passed (1)" and
// "      Tests  2 passed (2)". "No test files found, exiting with code 0" (--passWithNoTests) is
// vitest's own last word for a run with nothing to run.
const TEST_FILES_LINE = /^\s*Test Files\s+.*\(\d+\)\s*$/
const TESTS_LINE = /^\s*Tests\s+.*\(\d+\)\s*$/
const NO_FILES_LINE = /^No test files found, exiting with code 0\s*$/
let sawTestFiles = false
let sawTests = false
let sawNoFiles = false
let partial = ''
const scan = (line) => {
  const plain = stripVTControlCharacters(line)
  if (TEST_FILES_LINE.test(plain)) sawTestFiles = true
  if (TESTS_LINE.test(plain)) sawTests = true
  if (NO_FILES_LINE.test(plain)) sawNoFiles = true
}

/** How long `xcrun` may take to name the git: it answers in 0.2 s, and without an answer the tests are only slower. */
const XCRUN_MS = 5000

/**
 * On macOS, a folder that holds nothing but a link to the git itself, to stand first on the PATH of the tests; else null.
 *
 * /usr/bin/git is a stand-in that finds the git of Xcode. With Xcode selected and a HOME it has not seen, as each test has
 * one, it starts `xcodebuild -license check` at every call: 270 ms instead of 20 ms (worfy-polish ticket 623). The folder of
 * the git itself is not put on the PATH: it holds the other programs of Xcode too. A PATH whose first git is another one,
 * or that has none, stays as it is, and so does any PATH when xcrun names no git: this only saves time, so it never fails
 * a run and says nothing.
 *
 * The folder is named after the git it links to and never changes, so runs at the same time share it, also through a
 * node_modules that is a link to that of another worktree, and no run leaves a new one behind.
 */
function gitFolder(path) {
  if (process.platform !== 'darwin' || !path) return null
  if (path.split(delimiter).find((dir) => existsSync(join(dir, 'git'))) !== '/usr/bin') return null
  const xcrun = spawnSync('xcrun', ['--find', 'git'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: XCRUN_MS,
    killSignal: 'SIGKILL',
  })
  const target = xcrun.status === 0 ? xcrun.stdout.trim() : ''
  if (!isAbsolute(target) || !statSync(target, { throwIfNoEntry: false })?.isFile()) return null
  const folder = join(REPO, 'node_modules', '.cache', 'git-of-tests', createHash('sha256').update(target).digest('hex').slice(0, 16))
  const link = join(folder, 'git')
  try {
    mkdirSync(folder, { recursive: true })
    symlinkSync(target, link)
  } catch {
    // An earlier run made it, or one that started at the same moment; or the folder cannot be written. The next line tells.
  }
  try {
    return readlinkSync(link) === target ? folder : null
  } catch {
    return null
  }
}

// The list stays out of the tests' environment: a test that starts this script again must not inherit it.
const env = { ...process.env }
delete env.WORFY_TEST_FILES
// Nor does the address of the insights server: a Session that worfy started hands it on, and a test must not know a real one.
delete env.WORFY_INSIGHTS_URL
const git = gitFolder(env.PATH)
if (git !== null) env.PATH = [git, env.PATH].join(delimiter)
const child = spawn(electron, [vitest, 'run', ...args], {
  stdio: ['inherit', 'pipe', 'inherit'],
  env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
})
// A reader that went away (`pnpm test | head`) must not stop the run: vitest keeps its output going
// and its exit code still decides.
process.stdout.on('error', () => {})
child.stdout.on('data', (chunk) => {
  process.stdout.write(chunk)
  const lines = (partial + chunk.toString('utf8')).split(/\r?\n|\r/)
  partial = lines.pop() ?? ''
  for (const line of lines) scan(line)
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (child.exitCode === null) child.kill(signal)
  })
}
child.on('error', (error) => {
  process.stderr.write(`vitest-electron: ${electron}: ${error.message}\n`)
  process.exitCode = 1
})
child.on('close', (code, signal) => {
  scan(partial)
  if (signal) process.stderr.write(`vitest-electron: vitest ended by ${signal}\n`)
  process.exitCode = typeof code === 'number' && code >= 0 ? code : 1
  if (process.exitCode === 0 && expectsSummary && !((sawTestFiles && sawTests) || sawNoFiles)) {
    process.stderr.write('vitest-electron: vitest ended without its summary\n')
    process.exitCode = 1
  }
})
