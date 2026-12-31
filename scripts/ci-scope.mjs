#!/usr/bin/env node
// Decides which jobs of the CI workflow (.github/workflows/ci.yml) a run needs, before anything is
// installed:
//
//   EVENT=<github.event_name> JOB=<input "job"> BASE=<commit> node scripts/ci-scope.mjs
//
// The answer is the step output `expect`: a JSON object with one key per job of ci.yml — but for
// `changes`, the job that runs this script, and `ci-ok`, the job that reads the answer — and `true`
// for each job the run needs. The jobs run on `fromJSON(needs.changes.outputs.expect)['<job>']`, and
// ci-ok (scripts/ci-ok.mjs) holds every job to it: a job the run needs must succeed, any other must
// be skipped. A job added to ci.yml without a key here turns ci-ok red.
//
// - pull_request and push: the files that differ between BASE and HEAD. When every one of them is a
//   document (isDocument), only lint-typecheck runs: lint is the check that reads documents
//   (HANDOFF.md, the lessons, Cyrillic in code) and it takes a minute. Otherwise a push to main runs
//   every job but mobile, the whole suite in each. A pull request runs the Linux and Windows jobs and only the
//   macOS jobs its diff asks for: the free plan runs 5 macOS jobs at a time, and pull requests
//   waited 26 to 67 minutes in that queue. macos-package runs when it changes a build input
//   (isBuildInput) or a path whose packaged branch only the @packaged tests run (isPackagedPath,
//   PACKAGED_PATHS), macos-e2e when it changes the app (isAppPath, the Harness the app carries too),
//   macos-tests when it touches a macOS path (isMacosPath: a macOS-only test file, a path named
//   for macOS, a path of MACOS_PATHS) or adds or changes a unit or contract test file
//   (changedTestFiles), with the macOS-only test files of a macOS path (darwinTestFiles) and the
//   changed test files (the second output `macos-tests-files`; empty means every file), in one part;
//   every file runs in three (MACOS_TESTS_SHARDS, output `macos-tests-shards`). The changed test files
//   whose changed lines name a test are also the output `changed-tests`: linux-tests runs those tests
//   again and again, and `--repeated` fails the step when -t matched no test of one of them
//   (worfy-dev-speed ticket 17). The Harness shell test files run in steps of their own and are no
//   changed test file here. A diff that cannot be read, a
//   BASE of zeros (a new branch) and an empty diff run every job, the whole suite in each: when in
//   doubt, test. windows-e2e runs whenever macos-e2e does. windows-e2e runs only the spec files the
//   diff asks for (e2eSpecs: a changed spec file, the spec files scripts/e2e-specs.table.json gives a
//   path of src/ or harness/, every spec file for anything else), the output `e2e-files` (empty means
//   every spec file). macos-e2e runs the smoke list of that table and, beside it, the changed spec
//   files, the chosen spec files whose every test skips on Windows (0 s in its column of
//   test/e2e/timings.json), the chosen spec files of the layout list of that table (readLayoutSpecs:
//   tests that measure text on the font of the system, worfy-dev-speed ticket 17) and the spec files
//   the same rules give the macOS paths of the diff (macosE2e, the output `macos-e2e-files`; a macOS
//   path that asks for every spec file runs them all): every other spec file runs on macOS on the push
//   to main (worfy-dev-speed ticket 01). When
//   every chosen spec file skips on Windows, windows-e2e does not run. The outputs `macos-e2e-shards` / `windows-e2e-shards`: fewer
//   shards for fewer files; macos-e2e of a pull request splits in 2 when its tests take more than
//   7 min by the macOS times (macosPullRequestShards, the owner's decision of 2026-12-21). A push, a run by hand and a pull request that asks for every spec file
//   get the full shards.
//   linux-tests and windows run on a pull request only the unit and contract test files its diff
//   touches: the output `tests-base` is the commit BASE names, and each of their jobs runs
//   `node scripts/affected-tests.mjs <tests-base> HEAD` after its install (that script needs the
//   dependencies; this one runs before them). Every other run — a push, a run by hand, a diff that
//   cannot be read, no file changed — leaves `tests-base` empty: the whole suite.
//   harness-standalone runs on a pull request only when it changes a path of isStandalonePath
//   (harness/, package.json, ci.yml); a push runs it with every other job.
//   mobile runs on a pull request only when it changes a path of isMobilePath (the phone app in mobile/,
//   the code it shares with worfy, the link it talks to, the scripts of its checks, package.json, ci.yml),
//   and on no push. mobile-ios, its macOS job, only for a path of isMobileIosPath: what the Simulator and
//   the real Hermes check, or its own job of ci.yml. The app is no part of worfy: a pull request whose
//   code is in mobile/ alone runs these two and lint-typecheck, and with other files beside it the jobs of
//   the window are chosen by those files.
// - workflow_dispatch: JOB=check runs lint-typecheck and linux-tests, as the batch run of a Wave did
//   before CI ran on pull requests; JOB=full-macos runs lint-typecheck and the macOS jobs.
//
// The answer is also printed, with the files that decided it. `--darwin-tests` only prints the
// macOS-only test files (darwinTestFiles) of the working tree; `--documents` only says whether the
// paths on stdin are documents (the exit code). Any other event or JOB is refused with
// exit code 1. Only Node's own modules and git are used: the script runs on the Node the runner
// image ships.

import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { listSpecs, readTimings } from './e2e-shard.mjs'

const JOBS = ['lint-typecheck', 'linux-tests', 'macos-tests', 'macos-e2e', 'macos-package', 'windows', 'windows-e2e', 'harness-standalone', 'mobile', 'mobile-ios']
const MACOS = ['macos-tests', 'macos-e2e', 'macos-package']
// The jobs of the phone app (mobile/).
const MOBILE = ['mobile', 'mobile-ios']
// What a push to main runs: every job but those two, which every pull request with such a change ran before
// it; a push takes all the 20 Linux and Windows jobs the free plan runs at a time, and its 8 macOS jobs wait
// for the 5 places there are.
const PUSH = JOBS.filter((name) => !MOBILE.includes(name))

// The paths whose change makes a pull request run harness-standalone, the Harness installed without the
// app on three systems (worfy-harness-standalone ticket 02): the Harness with its practice project
// (harness/), package.json (the job installs the Claude Code of the Agent SDK it pins) and the
// workflow itself. Any other change leaves the job and its three runners, one of them macOS, alone.
export const isStandalonePath = (path) => path.startsWith('harness/') || path === 'package.json' || path === '.github/workflows/ci.yml'

// The phone app, a program of its own that no part of worfy is built from.
const isPhoneApp = (path) => path.startsWith('mobile/')
// What both jobs of the phone app take besides it: the list of expressions they check, and the link of worfy
// their tests start.
const isMobileInput = (path) => path === 'scripts/hermes-expressions.mjs' || path === 'test/contract/link-bench.ts' || path.startsWith('src/main/link/')

// The paths whose change makes a pull request run mobile: the types, the tests in Node and the bundle of the
// phone app, and the check that Hermes, its engine, takes the regular expressions of the shared code
// (worfy-mobile tickets 01 and 24). Besides the app: that code, the script, package.json (the versions of the
// compiler and of the packages the shared code imports) and the workflow.
const MOBILE_FILES = ['scripts/hermes-check.mjs', 'package.json', '.github/workflows/ci.yml']
const isMobilePath = (path) => isPhoneApp(path) || isMobileInput(path) || path.startsWith('src/shared/') || MOBILE_FILES.includes(path)

// The paths whose change makes a pull request run mobile-ios: the app but for its tests in Node, and the
// shared code whose answers mobile/hermes/check.mjs compares with those of Node. A pull request with any other
// file of src/shared/ runs mobile alone, which checks its expressions: a runner with macOS is one of five.
// A new import of mobile/hermes/both.ts belongs here: test/contract/ci-workflow.test.ts asks for it.
const COMPARED = ['masking', 'terminal', 'terminal-ai', 'polls', 'transcript', 'agent-turn', 'markdown'].map((folder) => `src/shared/${folder}/`)
// The contracts it reads, and the code the folders above lean on for what they find in a transcript.
const COMPARED_FILES = ['exec-all.ts', 'ipc/asks.ts', 'ipc/claude-home.ts', 'ipc/link.ts', 'ipc/projects.ts', 'agent/hook-calls.ts', 'vendors/claude/events.ts', 'workflow/verdict.mjs'].map((file) => `src/shared/${file}`)
const isMobileIosPath = (path) =>
  (isPhoneApp(path) && !path.startsWith('mobile/test/')) || isMobileInput(path) || COMPARED.some((folder) => path.startsWith(folder)) || COMPARED_FILES.includes(path)

// Folders whose every file counts as code, Markdown included: the app, the tests, the Harness, the
// scripts, the design spec and the push server. Tests read Markdown from them: test/contract/harness-evals-outcome.test.ts
// reads scripts/eval-outcome/README.md, test/unit/kind-tokens.test.ts reads docs/design/F-SPEC.md,
// test/contract/push-server.test.ts reads push-server/README.md.
const CODE_FOLDERS = ['src/', 'test/', 'harness/', 'scripts/', 'docs/design/', 'push-server/']
// Single documents outside those folders that a test reads: test/contract/node-version.test.ts reads
// README.md, test/unit/check-lessons.test.ts the lessons index, test/unit/map-of-worfy-svg.test.tsx
// the two SVG files of the Map of worfy in README.md.
const READ_BY_TESTS = new Set(['README.md', 'docs/lessons/README.md', 'docs/images/map-of-worfy-light.svg', 'docs/images/map-of-worfy-dark.svg'])

/** A path (from the repository root, forward slashes) whose change needs no test run. */
function isDocument(path) {
  if (READ_BY_TESTS.has(path) || CODE_FOLDERS.some((folder) => path.startsWith(folder))) return false
  return path.startsWith('.scratch/') || path.startsWith('docs/') || path.endsWith('.md')
}

// The files a pull request packages the app for (the job macos-package, `pnpm test:package`), two
// kinds of them:
// - build inputs: the dependencies and their install (postinstall rebuilds node-pty for Electron),
//   the configs of the build and of electron-builder, the build version, the icons in build/, the
//   scripts electron-builder copies into the .app, and ci.yml where it packages the app or runs the
//   e2e tests (ciPackaging); windows-tests.yml and any other workflow package nothing;
// - the files the @packaged tests read that no other job checks: their spec files (packaged.spec.ts,
//   and terminal.spec.ts with its test of node-pty from app.asar.unpacked), the helpers that find
//   the packaged app, scripts/install-stable.mjs, which they install, the fuse helper
//   (test/e2e/fuses.ts) and scripts/check-fuses.mjs, which `pnpm test:package` runs last, and the
//   Playwright config.
// A change of the app's code packages it too when the path is in PACKAGED_PATHS below: code whose
// packaged branch only the @packaged tests check. Any other change of src/main, harness/ or
// anything else is not checked by packaging on a pull request: the push to main packages the app
// whatever it changed, and catches it there.
const BUILD_FILES = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'electron-builder.yml',
  'electron.vite.config.ts',
  'scripts/build-version.ts',
  'scripts/postinstall.mjs',
  'scripts/statusline-bridge.sh',
  'scripts/statusline-bridge.mjs',
  'scripts/install-stable.mjs',
  'scripts/check-fuses.mjs',
  'playwright.config.ts',
  'test/e2e/packaged.spec.ts',
  'test/e2e/terminal.spec.ts',
  'test/e2e/helpers.ts',
  'test/e2e/fuses.ts',
  // Only when it changes what packages the app or runs the e2e tests: pullRequest drops it otherwise.
  '.github/workflows/ci.yml',
])
const BUILD_FOLDERS = ['build/']

/** A path whose change a pull request checks by packaging the app. */
const isBuildInput = (path) => BUILD_FILES.has(path) || BUILD_FOLDERS.some((folder) => path.startsWith(folder))

// The paths of the app whose code the @packaged tests run (test/e2e/packaged.spec.ts and the one
// in test/e2e/terminal.spec.ts) where no other job of a pull request does: the branch a packaged
// build takes (app.isPackaged, process.resourcesPath, app.asar.unpacked), or code that only a
// packaged build reaches. macos-e2e runs the unpacked out/ build, a dev build, and never that
// branch. PR #1898 changed src/main/workflow/, ran without macos-package, and the test of the
// Harness chip failed on main (worfy-throughput 67). Globs as in SPEC_TABLE, each row with the
// reason it is here; a glob matches a file of this repository, a path without `*` is one
// (test/contract/ci-workflow.test.ts checks both). A row is added only for code a @packaged test
// runs; when in doubt, leave the path out: the push to main still packages the app.
export const PACKAGED_PATHS = [
  {
    paths: ['src/main/workflow/**', 'src/main/ipc/workflow.ts'],
    why: "reads the Project's main branch and fetches its origin while a window shows the Project (ADR-0107; ipc/workflow.ts wires that fetch into the hub): the @packaged test of the Harness chip opens two clones of worfy and checks that their refs stay as it set them and nothing is fetched; PR #1898 changed this folder and that test failed on main",
  },
  {
    paths: ['src/main/autopilot/harness-drift.ts', 'src/main/ipc/autopilot.ts', 'src/renderer/canvas/actions/AutopilotAction.tsx'],
    why: 'the chip "Harness in main is newer than the Stable copy" on the Autopilot action: only a packaged build compares its Harness with origin/main (harnessDriftWatch with packaged true, wired in ipc/autopilot.ts), so only the @packaged test renders the chip and checks that it stays inside the header and covers none of its buttons',
  },
  {
    paths: ['src/main/harness/bundled.ts', 'src/main/harness/install.ts', 'src/main/ipc/harness.ts'],
    why: 'the Harness copy of a packaged build in Resources/harness, its version, and the Install a packaged build alone offers (installOffered): the @packaged test of the Harness copy reads "Harness not installed" and Install',
  },
  {
    paths: ['src/main/storage/paths.ts'],
    why: 'the data folder of a packaged build, worfy, apart from worfy-dev of a dev run: the @packaged test of the data folder',
  },
  {
    paths: ['src/main/window.ts'],
    why: 'a packaged build loads out/renderer/index.html from app.asar and ignores ELECTRON_RENDERER_URL: the @packaged test of that variable',
  },
  {
    paths: ['src/main/terminal/pty.ts', 'src/main/terminal/cursor-answers.ts'],
    why: 'node-pty and @xterm/headless out of app.asar.unpacked in a packaged build: the @packaged test of the Terminal in terminal.spec.ts',
  },
  {
    paths: ['harness/.claude-plugin/**'],
    why: 'plugin.json named worfy and marketplace.json named worfy-harness, which the @packaged test of the Harness copy reads from the packaged build',
  },
]

/** A path of the app whose code only the @packaged tests run on a pull request (PACKAGED_PATHS). */
export const isPackagedPath = (path) => PACKAGED_PATHS.some((row) => row.paths.some((glob) => globRegExp(glob).test(path)))

// The files a pull request runs the e2e tests for (the job macos-e2e, `pnpm test:e2e`): the build
// inputs above, the app (all of src/, card-runtime too: src/main serves it), the e2e tests, the files
// outside test/e2e that they import or read (test/contract/ci-workflow.test.ts checks that every
// such import is here, and every folder of test/fixtures they read: E2E_FIXTURES), the configs electron-vite builds with, the scripts the build and the job
// run, and harness/: the build copies it to out/harness, the app ships and reads that copy, and e2e
// tests (harness-install, harness-migrate, first-run, projects-connect) run it. The parts of harness/
// the build leaves out (HARNESS_NOT_BUNDLED, the same list as in electron.vite.config.ts) are not the
// app. A change of test/unit or test/contract, of another script or of a document runs no e2e on a
// pull request: the push to main runs them all, and catches it there.
const APP_FILES = new Set([
  'tsconfig.json',
  'tsconfig.base.json',
  'tsconfig.node.json',
  'tsconfig.web.json',
  'scripts/dev-bundle.ts',
  'scripts/ci-display.js',
  'scripts/e2e-shard.mjs',
  'test/harness-node.ts',
  'test/zsh.ts',
  'test/windows-profile.ts',
  'test/big-transcript.ts',
  'test/quarantine.ts',
  'test/flaky.ts',
  'test/failure-records.ts',
  'test/time-scale.ts',
  'test/claude-home-legacy.ts',
  'test/update-stub.ts',
  'test/autopilot-invariants.ts',
  // The heavy-user fixture and the budget's meter of worfy-perf ticket 01, which test/e2e/frame-budget.spec.ts
  // runs (ticket 02); scratch-gen.ts writes the fixture's Workflow folder.
  'test/contract/perf/budget.ts',
  'test/contract/perf/heavy-user.ts',
  // The big turn of the `sequence` part (worfy-agent-turn ticket 11).
  'test/contract/perf/big-turn.ts',
  'test/contract/scratch-gen.ts',
])
// The folders of test/fixtures that the e2e tests and their helpers read. The others (eval-stub,
// sdk-messages, …) only unit and contract tests read: a pull request that changes one of them runs no
// e2e test.
const E2E_FIXTURES = ['agent-scripts', 'browser', 'claude-home', 'claude-home-legacy', 'code-story-answers', 'codex-app-server', 'codex-scripts', 'e2e-shell', 'evidence-clip', 'first-run-tools', 'flight-recorder', 'gh', 'integrations', 'jira', 'update', 'worfy-mvp-epic']
const APP_FOLDERS = ['src/', 'test/e2e/', 'test/quarantine/', ...E2E_FIXTURES.map((name) => `test/fixtures/${name}/`)]
// test/contract/ci-workflow.test.ts checks that this is HARNESS_NOT_BUNDLED of electron.vite.config.ts.
const HARNESS_NOT_BUNDLED = ['bin/tests', 'hooks/tests', 'evals', 'evals-outcome']

/** A path of harness/ that the build copies into the app. */
function isBundledHarness(path) {
  if (!path.startsWith('harness/')) return false
  const inside = path.slice('harness/'.length)
  return !HARNESS_NOT_BUNDLED.some((dir) => inside === dir || inside.startsWith(`${dir}/`))
}

/** A path whose change a pull request checks with the e2e tests on macOS. */
export const isAppPath = (path) =>
  isBuildInput(path) || APP_FILES.has(path) || APP_FOLDERS.some((folder) => path.startsWith(folder)) || isBundledHarness(path)

// Which e2e spec files a pull request that changes the app runs (e2eSpecs), on macOS and Windows
// alike. Each app path of the diff decides in this order:
// - a spec file (test/e2e/**/*.spec.ts) runs itself; a deleted one asks for nothing;
// - a quarantine entry (test/quarantine/<id>.json) runs the spec file its `file` names, before the
//   change and after it: only a spec that calls quarantined('<id>') reads it. An entry of a vitest
//   test (`runner: "vitest"`) runs none. A deleted entry, one that cannot be read, and one that
//   names no spec file or one that does not exist run every spec file;
// - any other app path outside src/ and harness/ (a helper of test/e2e, a fixture folder the e2e
//   tests read, the Playwright config, a build input, package.json, a tsconfig) runs every spec
//   file: they reach every test;
// - a path of src/ or harness/ runs the spec files the table SPEC_TABLE gives it, the union over
//   every rule whose glob matches it; a path no rule matches runs every spec file.
// The table is a JSON file: {"rules": [{"paths": [<glob>], "specs": [<spec file>], "why": <text>}]},
// globs from the repository root, `**` any number of folders (none too), `*` any characters but `/`.
// It is kept small on purpose: a rule that leaves out a spec file which does check that code lets a
// regression through to the push to main, which runs every spec file. A table that cannot be read or
// holds a wrong rule, and a rule that names a spec file that does not exist, run every spec file.
export const SPEC_TABLE = 'scripts/e2e-specs.table.json'
// Full runs: the shards of the e2e jobs on a push to main and on a pull request that runs every spec
// file. Both split by measured time (scripts/e2e-shard.mjs), each by the times of its own system in
// test/e2e/timings.json. macos-e2e has 3: in 2, a shard took 35-37 min against the 40 min
// globalTimeout of playwright.config.ts and one ran into it (worfy-polish ticket 168); the limit
// stays. windows-e2e has 8: about 363 s of tests each by the Windows times (the longest 433 s in the
// five measured runs) and at most 137 s of setup, within the 10 min of worfy-dev-speed ticket 01; in
// 4 shards of Playwright's --shard the last one ended 16-22 min into the run. Its 8 jobs share the
// limit of 20 Linux and Windows jobs at a time with the 6 of windows, the 4 of lint-typecheck and
// linux-tests and the 2 of harness-standalone: 20 in one run (test/contract/ci-workflow.test.ts).
export const E2E_SHARDS = { 'macos-e2e': 3, 'windows-e2e': 8 }
// Full runs: the parts of macos-tests when it runs every file — a push to main, a run by hand, a pull
// request whose list cannot be made. In one job the suite took 41-45 min of the job's 45 and once ran
// into that limit, which stays (worfy-polish ticket 195). vitest's --shard splits by the hash of the
// path, not by time: by the file times of a whole run on the owner's Mac (2026-12-02, the
// harness-scripts files left out) its 2 shards hold 64 and 36 % of the work, its 3 shards 45, 29 and
// 26 %, so a slow runner leaves two parts too close to the 30 min each may take. A push to main then
// asks for 7 macOS jobs and the free plan runs 5 at a time: two wait for the first to end.
export const MACOS_TESTS_SHARDS = 3
// A pull request: macos-e2e splits its spec files into 2 shards when their tests take more than this
// many seconds by the macOS times of test/e2e/timings.json (macosPullRequestShards; the owner's
// decision of 2026-12-21, the third option of worfy-dev-speed ticket 17). The layout list took
// macos-e2e (1/1) of a pull request that changes the app from about 6 min (the smoke list: 225 s of
// tests and 133 s of setup) to about 12 min (592 s of tests), and the median code run of a pull
// request from 15 to 15-16 min against the target of 15; in 2 shards each ends in about 7 min. The
// cost is a second macOS runner of the 5 the free plan runs at a time. The smoke list alone stays one
// shard.
export const MACOS_E2E_PULL_REQUEST_SPLIT_SECONDS = 7 * 60
/** The system whose times in test/e2e/timings.json split each e2e job. */
const E2E_SYSTEM = { 'macos-e2e': 'macos', 'windows-e2e': 'windows' }
const NARROWED = ['src/', 'harness/']
const SPEC_FILE = /^test\/e2e\/.+\.spec\.ts$/
const QUARANTINE_ENTRY = /^test\/quarantine\/[^/]+\.json$/

const escapeRegExp = (text) => text.replace(/[.+^${}()|[\]\\?]/g, '\\$&')

/** A glob of the table as a regular expression over the whole path (as in windows-verdict-scope.mjs). */
export function globRegExp(glob) {
  const source = glob
    .split('**/')
    .map((part) =>
      part
        .split('**')
        .map((piece) => piece.split('*').map(escapeRegExp).join('[^/]*'))
        .join('.*'),
    )
    .join('(?:.*/)?')
  return new RegExp(`^${source}$`)
}

/** The rules of the table in `root`, each with its globs as regular expressions. Throws an Error with a reason. */
export function readSpecTable(root) {
  const table = JSON.parse(readFileSync(resolve(root, SPEC_TABLE), 'utf8'))
  if (!Array.isArray(table?.rules)) throw new Error('no "rules" list')
  return table.rules.map((rule, at) => {
    const where = `rule ${at + 1}`
    const strings = (list) => Array.isArray(list) && list.length > 0 && list.every((item) => typeof item === 'string' && item !== '')
    if (!strings(rule?.paths)) throw new Error(`${where}: "paths" is not a list of globs`)
    if (!strings(rule.specs)) throw new Error(`${where}: "specs" is not a list of spec files`)
    const outside = rule.paths.find((glob) => !NARROWED.some((folder) => glob.startsWith(folder)))
    if (outside !== undefined) throw new Error(`${where}: ${outside} is outside ${NARROWED.join(' and ')}`)
    const odd = rule.specs.find((spec) => !SPEC_FILE.test(spec))
    if (odd !== undefined) throw new Error(`${where}: ${odd} is not a spec file under test/e2e`)
    return { paths: rule.paths, specs: rule.specs, matchers: rule.paths.map(globRegExp) }
  })
}

/** The list `key` of the table in `root` (its `<key>.specs`), sorted. Throws an Error with a reason when it cannot be read. */
function readSpecList(root, key) {
  const specs = JSON.parse(readFileSync(resolve(root, SPEC_TABLE), 'utf8'))?.[key]?.specs
  if (!Array.isArray(specs) || specs.length === 0 || !specs.every((spec) => typeof spec === 'string')) throw new Error(`no "${key}" list`)
  const odd = specs.find((spec) => !SPEC_FILE.test(spec))
  if (odd !== undefined) throw new Error(`${key}: ${odd} is not a spec file under test/e2e`)
  return [...specs].sort()
}

/**
 * The smoke list of the table in `root` (its `smoke.specs`): the spec files macos-e2e runs on every
 * pull request that changes the app. Throws an Error with a reason when it cannot be read.
 */
export const readSmokeSpecs = (root) => readSpecList(root, 'smoke')

/**
 * The layout list of the table in `root` (its `layout.specs`): the spec files whose tests measure
 * text on the font of the system (a heading on one line, a label cut with «…», a chip that gives way
 * in a narrow column). Such a spec passes on Windows, whose font is narrower, and fails on macOS:
 * product-session.spec.ts did on PR #2615 (worfy-dev-speed ticket 17). When a pull request runs one
 * of them in windows-e2e, macos-e2e runs it too. Throws an Error with a reason when it cannot be read.
 */
export const readLayoutSpecs = (root) => readSpecList(root, 'layout')

/**
 * The e2e spec files for the changed `paths` (only app paths count), given every spec file of the
 * tree (`specs`), the rules of the table (`rules`, or an Error when it cannot be read) and what a
 * quarantine entry names (`quarantined`: path → its spec files before and after the change, or null
 * when they cannot be told): { files: null } — every spec file; { files: [] } — none; otherwise the
 * files, sorted. `why` says what decided it.
 */
export function e2eSpecs(paths, specs, rules, quarantined = () => null) {
  const existing = new Set(specs)
  const files = new Set()
  for (const path of paths.filter(isAppPath)) {
    if (SPEC_FILE.test(path)) {
      if (existing.has(path)) files.add(path)
      continue
    }
    if (QUARANTINE_ENTRY.test(path)) {
      const named = quarantined(path)
      if (named === null) return { files: null, why: `${path} is gone, cannot be read or names no spec file` }
      const missing = named.find((spec) => !existing.has(spec))
      if (missing !== undefined) return { files: null, why: `${path} names ${missing}, which does not exist` }
      for (const spec of named) files.add(spec)
      continue
    }
    if (!NARROWED.some((folder) => path.startsWith(folder))) return { files: null, why: `${path} reaches every e2e test` }
    if (rules instanceof Error) return { files: null, why: `${SPEC_TABLE} cannot be read (${rules.message})` }
    const matched = rules.filter((rule) => rule.matchers.some((matcher) => matcher.test(path)))
    if (matched.length === 0) return { files: null, why: `${path} is not in ${SPEC_TABLE}` }
    for (const rule of matched) {
      const missing = rule.specs.find((spec) => !existing.has(spec))
      if (missing !== undefined) return { files: null, why: `${SPEC_TABLE} names ${missing}, which does not exist` }
      for (const spec of rule.specs) files.add(spec)
    }
  }
  const list = [...files].sort()
  return { files: list, why: list.length === 0 ? 'only deleted spec files' : `${list.length} spec files by ${SPEC_TABLE}` }
}

/**
 * The shards, `i/n`, of an e2e job that runs `files` (null: every spec file) where a full run has
 * `full` shards: as many as keep each shard to about the time of a full shard by `seconds` (spec
 * file → seconds; a file it does not know counts as the slowest), at least 1, never more than the
 * files.
 */
export function e2eShards(files, specs, seconds, full) {
  let count = full
  if (files !== null) {
    const all = specSeconds(specs, seconds)
    const part = specSeconds(files, seconds)
    count = Math.min(full, files.length, Math.max(1, Math.ceil((full * part) / (all || 1))))
  }
  return shardList(count)
}

/** `i/n` for each of `count` shards. */
const shardList = (count) => Array.from({ length: count }, (_, at) => `${at + 1}/${count}`)

/** The seconds of the tests of `files` by `seconds` (spec file → seconds): a file it does not know counts as the slowest. */
export function specSeconds(files, seconds) {
  const known = Object.values(seconds)
  const slowest = known.length > 0 ? Math.max(...known) : 1
  return files.reduce((sum, file) => sum + (Object.hasOwn(seconds, file) ? seconds[file] : slowest), 0)
}

/**
 * The shards of macos-e2e on a pull request that runs `files` (a list, never every spec file): those of
 * e2eShards, and 2 rather than 1 when the tests of more than one file take more than
 * MACOS_E2E_PULL_REQUEST_SPLIT_SECONDS by the macOS `seconds`. scripts/e2e-shard.mjs splits the same
 * files by the same table, so the shards together run every one of them.
 */
export function macosPullRequestShards(files, specs, seconds) {
  const shards = e2eShards(files, specs, seconds, E2E_SHARDS['macos-e2e'])
  if (shards.length > 1 || files.length < 2) return shards
  return specSeconds(files, seconds) > MACOS_E2E_PULL_REQUEST_SPLIT_SECONDS ? shardList(2) : shards
}

// The job macos-tests on a pull request runs only the test files that check something on macOS that
// the Linux and Windows jobs do not: a test or a describe that runs on macOS only, or an assertion
// that differs there (darwinTestFiles). On the macOS runner they took 179 s of the 1131 s that all
// 462 files took (run 40744007856): the job ends in a few minutes instead of 11. It runs only when
// the pull request touches a macOS path (isMacosPath; the owner's decision of 2026-11-05, ticket
// worfy-throughput 61): one of those files, a path named for macOS (MACOS_NAME) or a path of
// MACOS_PATHS. A change of the app, scripts/ or harness/ elsewhere is checked on Linux and Windows
// before the merge; the push to main runs the whole suite on macOS, and catches what only macOS finds.
// A test file the pull request adds or changes runs there too, alone when no macOS path asks for
// the macOS-only files (changedTestFiles, worfy-dev-speed ticket 17).
//
// The paths besides those two, globs as in SPEC_TABLE, each row with the reason it is here. A glob
// without `*` is a file of this repository (test/contract/ci-workflow.test.ts checks it). The modules
// here have code that runs only on macOS and that a macOS-only test checks on the real macOS: a
// module whose macOS branch takes the platform as an argument is checked on Linux and is not here.
export const MACOS_PATHS = [
  // ci.yml counts only where it changes the job macos-tests, packages the app or runs the e2e tests
  // (ciPackaging): pullRequest drops it otherwise.
  { paths: ['.github/workflows/ci.yml', 'scripts/ci-scope.mjs'], why: 'the CI workflow and this script: what macos-tests runs' },
  { paths: ['vitest.config.ts', 'scripts/vitest-electron.mjs'], why: 'how the job runs vitest, with the git of Xcode on its PATH (vitest-electron.test.ts)' },
  { paths: ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'scripts/postinstall.mjs'], why: 'the dependencies: native packages are installed and built for macOS (node-pty for Electron, fsevents)' },
  { paths: ['build/**', 'electron-builder.yml', '**/*entitlements*', '**/*notariz*', '**/*notaris*'], why: 'packaging, signing and notarizing the .app' },
  { paths: ['scripts/make-icons.mjs'], why: 'renders the icon with sips and iconutil (make-icons.test.ts)' },
  { paths: ['scripts/hang-sample.mjs'], why: 'reads the ps and pgrep of macOS (hang-sample.test.ts)' },
  { paths: ['scripts/install-stable.mjs'], why: 'installs the .app and registers it with Launch Services (install-stable.test.ts, install-stable-functions.test.ts)' },
  { paths: ['scripts/dev-bundle.ts'], why: 'writes the Info.plist of the dev .app (dev-bundle.test.ts)' },
  { paths: ['scripts/eval-run-env.mjs'], why: 'the git of Xcode and ~/Library/Caches of the Harness evals (harness-evals-run.test.ts, harness-evals-outcome.test.ts)' },
  { paths: ['src/main/dock-icon.ts'], why: 'the Dock icon' },
  { paths: ['src/main/menu.ts'], why: 'the application menu of macOS (view-menu.test.ts)' },
  { paths: ['src/main/ipc/shell.ts'], why: 'Finder, firmlinks and alias files (shell.test.ts)' },
  {
    paths: ['src/main/agent/env.ts', 'src/main/agent/auto-approve/shell.ts', 'src/main/terminal/shell-integration.ts', 'src/main/terminal/zsh/**'],
    why: 'the login zsh of macOS (agent-env.test.ts, auto-approve-shell-sh.test.ts, terminal-shell-integration.test.ts)',
  },
  {
    paths: ['src/main/terminal/pty.ts', 'src/main/ipc/terminal.ts'],
    why: 'the terminal starts the real $SHELL -l of macOS (terminal.test.ts)',
  },
  {
    paths: ['src/main/cards/store.ts', 'src/main/workflow/watch.ts', 'src/main/workflow/folder-watch.ts', 'src/main/ipc/epic.ts', 'src/main/claude-home/registry.ts', 'src/main/link-safe-watch.ts', 'src/main/chokidar-close.ts'],
    why: 'chokidar watches through FSEvents on macOS (cards-watch-edits.test.ts, tickets-chokidar.test.ts), and a Project by folders alone (folder-watch.test.ts, unplugged-disk.test.ts)',
  },
  {
    paths: ['src/main/watch-gone.ts', 'src/main/docs/watch.ts', 'src/main/ipc/docs.ts'],
    why: 'the recursive fs.watch of Node and its rule for a root removed on macOS (docs-watch-root.test.ts, docs.test.ts)',
  },
  { paths: ['src/main/vendors/claude/options.ts'], why: "the SDK's platform package of macOS in a dev run (harness-install.test.ts)" },
  { paths: ['src/main/update/restart.ts'], why: 'the previous copy of worfy-stable.app (update-harness.test.ts)' },
  { paths: ['harness/hooks/gate-failures.mjs'], why: 'names the Mac computer of a failure record (gate-failures-cli.test.ts)' },
  // test/contract/ci-workflow.test.ts checks that every helper under test/ a macOS-only test file
  // imports (but those of MACOS_TESTS_CHECKED_OTHERWISE) is a macOS path.
  {
    paths: [
      'test/app-url.ts',
      'test/electron-quit.ts',
      'test/git-bash.ts',
      'test/quarantine.ts',
      'test/remove.ts',
      'test/script-node.ts',
      'test/shell-stub.ts',
      'test/time-scale.ts',
      'test/zsh.ts',
      'test/contract/counted-fs.ts',
      'test/contract/harness-evals-shared.ts',
      'test/contract/index-worker-bundle.ts',
      'test/contract/terminal-harness.ts',
      'test/contract/unplugged-disk-hub.ts',
      'test/unit/install-stable-harness.ts',
      'test/fixtures/eval-stub/**',
    ],
    why: 'helpers and fixtures the macOS-only tests use (terminal-shell-integration.test.ts, harness-evals-run.test.ts, install-stable.test.ts)',
  },
]
// The macOS-only test files (darwinTestFiles) that no row above names in its `why`, each with the
// reason a pull request needs no macos-tests for the code they check. test/contract/ci-workflow.test.ts
// holds every macOS-only test file of this repository to a row or to this list.
export const MACOS_TESTS_CHECKED_OTHERWISE = {
  'test/unit/console-request.test.ts': "its 'darwin' is a parameter of it.each: the case runs on Linux and Windows too",
  'test/unit/terminal-console.test.ts': "its 'darwin' is a parameter of it.each: the case runs on Linux and Windows too",
  'test/contract/ci-workflow.test.ts': 'its darwin is the text of a regular expression over playwright.config.ts: every case runs on Linux too',
}
// A path named for macOS: a folder or a file name with the word darwin, mac, macos or osx, between
// `/`, `.`, `-` and `_` (src/main/darwin/x.ts, scripts/notarize-mac.mjs, test/e2e/macos-menu.spec.ts).
export const MACOS_NAME = /(?:^|[/._-])(?:darwin|macos|mac|osx)(?=[/._-]|$)/i
const MACOS_MATCHERS = MACOS_PATHS.flatMap((row) => row.paths.map(globRegExp))

/** A path whose change a pull request checks with macos-tests, given the macOS-only test files (`darwin`). */
export const isMacosPath = (path, darwin) => darwin.includes(path) || MACOS_NAME.test(path) || MACOS_MATCHERS.some((matcher) => matcher.test(path))

const TEST_FOLDERS = ['test/unit/', 'test/contract/']
// The guard of a test that runs on macOS only, or of an assertion that differs there:
// `process.platform === 'darwin'`, `!== "darwin"`, `platform() === 'darwin'`, `'darwin' ===
// process.platform` and `case 'darwin'`. test/contract/ci-workflow.test.ts fails on a test file that
// guards on macOS another way (an imported isMac in skipIf or runIf).
const DARWIN_GUARD = /platform(\(\))?\s*[!=]==?\s*['"]darwin['"]|['"]darwin['"]\s*[!=]==?\s*[\w.]*platform\b|case\s+['"]darwin['"]/
// The names the job hands to `pnpm test` unquoted, one word each.
const PLAIN_NAME = /^test\/(unit|contract)\/[A-Za-z0-9._-]+\.test\.tsx?$/

/** The test files of vitest that hold a darwin guard, or null when one cannot be read or named plainly. */
function darwinTestFiles() {
  const files = []
  for (const folder of TEST_FOLDERS) {
    let names
    try {
      names = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    } catch {
      return null
    }
    for (const name of names.sort()) {
      const path = `${folder}${name.split(sep).join('/')}`
      if (!/\.test\.tsx?$/.test(path)) continue
      let text
      try {
        text = readFileSync(path, 'utf8')
      } catch {
        return null
      }
      if (!DARWIN_GUARD.test(text)) continue
      if (!PLAIN_NAME.test(path)) return null
      files.push(path)
    }
  }
  return files
}

const only = (names) => Object.fromEntries(JOBS.map((name) => [name, names.includes(name)]))

// The CI workflow, and its parts that package the app or run the e2e tests: the job changes, which
// decides what they run, the jobs macos-e2e, macos-package and windows-e2e, and what comes before
// `jobs:` (the triggers, the env every job gets). A change of another job or of a comment does not
// ask for macos-package or for the e2e tests; a change of the job macos-tests asks for macos-tests.
const CI_WORKFLOW = '.github/workflows/ci.yml'
const PACKAGING_PARTS = ['', 'changes', 'macos-e2e', 'macos-package', 'windows-e2e']

// A job key under `jobs:`: two spaces, the name (bare or in quotes), a colon, then nothing, a
// comment or an anchor. A job written on one line (`name: {runs-on: …}`) is no key here: its body
// would not be read, so the job counts as not found.
const JOB_KEY = /^ {2}(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))\s*:(?:\s*(?:#.*|&\S+.*))?$/
// A value that starts a block scalar (`run: |`, `- run: >-`): the lines after it that are indented
// more than its key, blank lines among them, are data, `#` lines too.
const BLOCK_SCALAR = /:\s*[|>][-+0-9]*\s*(?:#.*)?$/
// An anchor (&name), an alias (*name) or a merge key (<<:) of YAML: one part can then change another.
const ANCHOR = /(?:^|[\s[{,])[&*][A-Za-z0-9_-]+(?=$|[\s,\]}])|^\s*(?:- )?<<\s*:/

/**
 * The parts of a workflow, read as text the way the contract tests read it (block style, one key per
 * line): `parts` — '' for the top-level keys but `jobs:`, and one part per job, each its lines
 * without comments and blank lines (but inside a block scalar); `anchored` — whether a line outside a
 * block scalar holds a YAML anchor, alias or merge key.
 */
export function workflowParts(text) {
  const parts = new Map([['', []]])
  let part = ''
  let inJobs = false
  let anchored = false
  // The indent of the key whose block scalar is being read; -1 outside one.
  let block = -1
  const endBlock = () => {
    const lines = parts.get(part)
    while (lines.length > 0 && lines.at(-1).trim() === '') lines.pop()
    block = -1
  }
  for (const line of text.split(/\r?\n/)) {
    const indent = line.length - line.trimStart().length
    if (block >= 0) {
      if (line.trim() === '' || indent > block) {
        parts.get(part).push(line)
        continue
      }
      endBlock()
    }
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    if (ANCHOR.test(line)) anchored = true
    if (indent === 0) {
      inJobs = /^jobs:\s*(?:#.*)?$/.test(line)
      part = ''
      if (inJobs) continue
    } else if (inJobs && indent === 2) {
      const job = JOB_KEY.exec(line)
      if (job) {
        part = job[1] ?? job[2] ?? job[3]
        parts.set(part, [])
        continue
      }
    }
    parts.get(part).push(line)
    // In `- run: |` the key is past the dash: the script is what is indented more than the key.
    if (BLOCK_SCALAR.test(line)) block = indent + (/^-\s+/.exec(line.trimStart())?.[0].length ?? 0)
  }
  if (block >= 0) endBlock()
  return { parts, anchored }
}

/** The text of `path` at the commit `ref` names, or null when git cannot show it. */
function fileAt(ref, path) {
  const shown = spawnSync('git', ['show', `${ref}:${path}`], { encoding: 'utf8' })
  return shown.status === 0 ? shown.stdout : null
}

/**
 * The spec files the quarantine entry `path` names at `base` (when it is there) and at HEAD, or null
 * when HEAD has no such entry or one of them cannot be read or names no spec file. An entry of a
 * vitest test names none: it adds no spec file.
 */
function quarantinedSpecs(base, path) {
  const now = fileAt('HEAD', path)
  if (now === null) return null
  const before = fileAt(base, path)
  const specs = []
  for (const text of before === null ? [now] : [before, now]) {
    let entry
    try {
      entry = JSON.parse(text)
    } catch {
      return null
    }
    if (entry?.runner === 'vitest') continue
    const file = entry?.file
    if (typeof file !== 'string' || !SPEC_FILE.test(file)) return null
    specs.push(file)
  }
  return specs
}

/**
 * What a change of ci.yml between `base` and HEAD asks for: `packaging` — macos-package and every
 * e2e spec file, `macosTests` — macos-tests, `mobileIos` — mobile-ios, and a `note` that names the parts.
 * A ci.yml git cannot show on either side (added, deleted, unreadable) asks for everything: when in doubt,
 * test.
 */
function ciPackaging(base) {
  const before = fileAt(base, CI_WORKFLOW)
  const after = fileAt('HEAD', CI_WORKFLOW)
  const packaging = (why) => ({ packaging: true, macosTests: true, mobileIos: true, note: `${CI_WORKFLOW} changes what packages the app or runs the e2e tests (${why})` })
  if (before === null || after === null) return packaging('it is new, gone or unreadable')
  const [old, now] = [workflowParts(before), workflowParts(after)]
  if (old.anchored || now.anchored) return packaging('it uses YAML anchors or aliases, which tie its parts together')
  // A job this cannot find on one side: its lines went to another part, so no change of it shows.
  const missing = ['macos-tests', ...PACKAGING_PARTS].filter((name) => name !== '' && !(old.parts.has(name) && now.parts.has(name)))
  if (missing.length > 0) return packaging(missing.map((name) => `no job ${name} on both sides`).join(', '))
  const same = (name) => JSON.stringify(old.parts.get(name)) === JSON.stringify(now.parts.get(name))
  const changed = PACKAGING_PARTS.filter((name) => !same(name))
  const macosTests = !same('macos-tests')
  const mobileIos = !same('mobile-ios')
  if (changed.length > 0) {
    const named = changed.map((name) => (name === '' ? 'the keys before jobs:' : `the job ${name}`)).join(', ')
    return { packaging: true, macosTests, mobileIos, note: `${CI_WORKFLOW} changes what packages the app or runs the e2e tests (${named})` }
  }
  return { packaging: false, macosTests, mobileIos, note: `${CI_WORKFLOW} changes nothing that packages the app or runs the e2e tests` }
}

/** The files changed between `base` and HEAD, or null when git cannot tell. */
function changedFiles(base) {
  if (!base || /^0+$/.test(base)) return null
  const git = (...args) => spawnSync('git', args, { encoding: 'utf8' })
  // A push names the commit main was at; a shallow checkout does not have it yet.
  if (git('cat-file', '-e', `${base}^{commit}`).status !== 0) git('fetch', '--no-tags', '--depth=1', 'origin', base)
  // -z: NUL after each path, and no path is quoted. Without it git (core.quotePath, on by default)
  // prints a path with non-ASCII bytes, a double quote or a control character as an escaped string
  // in quotes, and a ticket file with a Cyrillic name no longer starts with .scratch/.
  const diff = git('diff', '--name-only', '-z', '--no-renames', base, 'HEAD')
  if (diff.status !== 0) return null
  return diff.stdout.split('\0').filter((path) => path !== '')
}

/** The full name of the commit `ref` names, or '' when git cannot name it. */
function commitOf(ref) {
  const named = spawnSync('git', ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], { encoding: 'utf8' })
  return named.status === 0 ? named.stdout.trim() : ''
}

function decide(env) {
  const event = env.EVENT ?? ''
  if (event === 'workflow_dispatch') {
    if (env.JOB === 'check') return { expect: only(['lint-typecheck', 'linux-tests']), why: 'dispatch, job check' }
    if (env.JOB === 'full-macos') return { expect: only(['lint-typecheck', ...MACOS]), why: 'dispatch, job full-macos' }
    return { error: `workflow_dispatch with job ${JSON.stringify(env.JOB ?? '')}: expected check or full-macos` }
  }
  if (event !== 'pull_request' && event !== 'push') return { error: `event ${JSON.stringify(event)}: expected pull_request, push or workflow_dispatch` }
  const every = only(event === 'push' ? PUSH : JOBS)
  const files = changedFiles(env.BASE ?? '')
  if (files === null) return { expect: every, why: `the files changed since ${JSON.stringify(env.BASE ?? '')} could not be read` }
  if (files.length === 0) return { expect: every, why: 'no file changed' }
  const code = files.filter((file) => !isDocument(file))
  if (code.length === 0) return { expect: only(['lint-typecheck']), why: `documents only: ${files.join(' ')}` }
  const why = `code changed: ${code.slice(0, 20).join(' ')}${code.length > 20 ? ` and ${code.length - 20} more` : ''}`
  if (event === 'push') return { expect: every, why }
  const window = code.filter((file) => !isPhoneApp(file))
  if (window.length === 0) {
    const app = MOBILE.filter((name) => name === 'mobile' || code.some(isMobileIosPath))
    return { expect: only(['lint-typecheck', ...app]), why: `${why}; only the phone app changed, so no job of the window` }
  }
  const ci = window.includes(CI_WORKFLOW) ? ciPackaging(env.BASE) : null
  const decided = pullRequest(window, ci, env.BASE)
  if (!code.some(isStandalonePath)) {
    decided.expect['harness-standalone'] = false
    decided.notes.push('no path of harness/, package.json or ci.yml, so no harness-standalone')
  }
  if (!code.some(isMobilePath)) {
    decided.expect.mobile = false
    decided.notes.push('no path of the phone app or of the code it shares, so no mobile')
  }
  if (!code.some(isMobileIosPath) && ci?.mobileIos !== true) {
    decided.expect['mobile-ios'] = false
    decided.notes.push('no path the Simulator or the real Hermes checks, so no mobile-ios')
  }
  const testsBase = commitOf(env.BASE)
  const tests = testsBase ? `linux-tests and windows run the test files the diff touches since ${testsBase}` : 'the base commit could not be named, so linux-tests and windows run every test file'
  const { names, named, unnamed } = changedTestPattern(env.BASE, decided.changed)
  if (unnamed.length > 0) decided.notes.push(`the changed lines of ${unnamed.join(' ')} name no test, so linux-tests repeats none of it`)
  return { expect: decided.expect, files: decided.files, changed: named, names, e2e: decided.e2e, testsBase, tests, why: [why, ...decided.notes].join('; ') }
}

/**
 * The macOS jobs of a pull request that changes `all` code: each only when the diff asks for it.
 * `ci` says what a change of ci.yml asks for (ciPackaging), null when the diff leaves it alone.
 */
function pullRequest(all, ci, base) {
  const expect = only(JOBS)
  const notes = []
  // ci.yml is a build input and an app path only when it changes what packages the app or runs the
  // e2e tests; otherwise it asks for macos-tests at most, when its job macos-tests changed.
  const code = ci === null || ci.packaging ? all : all.filter((path) => path !== CI_WORKFLOW)
  if (ci !== null) notes.push(ci.note)
  if (!code.some(isBuildInput)) {
    const packaged = code.find(isPackagedPath)
    if (packaged === undefined) {
      expect['macos-package'] = false
      notes.push('no build input and no packaged path, so no macos-package')
    } else {
      notes.push(`${packaged} is a packaged path, so macos-package runs`)
    }
  }
  const darwin = darwinTestFiles()
  let e2e = FULL_E2E
  if (!code.some(isAppPath)) {
    // windows-e2e runs the same e2e tests on Windows, so it follows macos-e2e.
    expect['macos-e2e'] = false
    expect['windows-e2e'] = false
    notes.push('no app path, so no macos-e2e and no windows-e2e')
  } else {
    // The macOS-only test files tell a macOS path too; when they cannot be listed, the paths named for
    // macOS and MACOS_PATHS still do.
    e2e = pullRequestE2e(code, base, darwin ?? [])
    if (e2e.none) {
      expect['macos-e2e'] = false
      expect['windows-e2e'] = false
    }
    if (e2e.windowsNone) {
      expect['windows-e2e'] = false
      notes.push('every spec file windows-e2e would run skips every test on Windows, so no windows-e2e')
    }
  }
  const changed = changedTestFiles(code)
  const shell = code.filter((path) => HARNESS_SCRIPTS_FILE.test(path))
  if (shell.length > 0) notes.push(`${shell.join(' ')}: Harness shell tests, which run in their own steps on Linux and Windows, not in macos-tests and not again`)
  if (darwin === null || darwin.length === 0) {
    // A test file the script cannot read or name plainly: when in doubt, the whole suite.
    notes.push('the macOS-only test files could not be listed, so macos-tests runs every file')
    return { expect, files: [], changed: changed ?? [], e2e, notes }
  }
  if (changed === null) {
    // A name the shell would split: macos-tests hands the list to pnpm test unquoted.
    notes.push('a test file the pull request changes has a name the shell would split, so macos-tests runs every file')
    return { expect, files: [], changed: [], e2e, notes }
  }
  // The job macos-tests of ci.yml changed: ci.yml stays in `code` only when it packages the app.
  const asked = ci?.macosTests ? CI_WORKFLOW : code.find((path) => isMacosPath(path, darwin))
  const own = changed.filter((file) => !darwin.includes(file))
  const also = own.length === 0 ? '' : ` and the ${own.length} test files the pull request changes`
  if (asked === undefined) {
    if (own.length === 0) {
      expect['macos-tests'] = false
      notes.push('no macOS path, so no macos-tests')
      return { expect, files: [], changed, e2e, notes }
    }
    notes.push(`no macOS path, so macos-tests runs only the ${own.length} test files the pull request changes`)
    return { expect, files: own, changed, e2e, notes }
  }
  notes.push(`${asked} is a macOS path, so macos-tests runs the ${darwin.length} macOS-only test files${also}`)
  return { expect, files: [...darwin, ...own], changed, e2e, notes }
}

// The unit and contract test files a pull request adds or changes: the push to main runs them on
// macOS, Linux and Windows, so the pull request does too, macos-tests beside the macOS-only files
// (worfy-dev-speed ticket 17). PR #2317 changed test/contract/harness-install.test.ts with a test that
// raced: green on Linux and Windows, it hung on every system of the push run. The output
// `changed-tests` names these files, and `changed-test-names` the tests in them that the diff adds or
// changes (changedTestNames): linux-tests runs those tests again and again.
const CHANGED_TEST = /^test\/(?:unit|contract)\/.+\.test\.tsx?$/
// The files of the Harness shell tests (test/harness-shell-tests.ts: HARNESS_SCRIPTS_FILES). The jobs
// leave them out of a list (WORFY_TEST_EXCLUDE) and run them in a step of their own, in parts; in
// macos-tests a list of one of them alone would leave vitest no file and fail the job. Linux and
// Windows run a changed one in those steps.
export const HARNESS_SCRIPTS_FILE = /^test\/contract\/harness-scripts-\d+\.test\.ts$/

/** The test files of vitest among the changed `code` that HEAD has, sorted; null when one has a name the shell would split. */
function changedTestFiles(code) {
  const files = code.filter((path) => CHANGED_TEST.test(path) && !HARNESS_SCRIPTS_FILE.test(path) && existsSync(path)).sort()
  return files.every((file) => PLAIN_NAME.test(file)) ? files : null
}

// A test with its title on the line, `it('…'`, `test.skipIf(x)("…"`, `it.each([…])(`…``, or the line
// that closes the table of a multi-line `it.each([` and gives the title: `])('…'`. Group 1 is the
// indent, 2 to 4 the title in single quotes, double quotes or backticks.
const TEST_TITLE = /^(\s*)(?:(?:it|test)\b[\w.]*(?:\([^()]*\))*|[\])]+)\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/
const TEST_OPENING = /^\s*(?:it|test)\b/
/** A piece of a title as the source of a regular expression that matches it as it is. */
const escapeTitle = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
// What a title fills in when it runs: the arguments of it.each (%s, %d, $name, $0) and the
// expressions of a template literal (${…}, with braces one level deep inside: ${f({ a })}). Each
// matches any text in the pattern. A deeper expression leaves a piece of itself in the pattern, which
// then matches no test: the step fails (--repeated), it does not pass on nothing.
const TITLE_HOLE = /%[sdifjoOpc#]|\$\{(?:[^{}]|\{[^{}]*\})*\}|\$\w+/g

/**
 * The titles of the tests of a test file (`text`) that hold one of the lines `changed` (numbers from 1),
 * each as the source of a regular expression for vitest's -t. A test runs from the line of `it(` (of
 * `it.each([` when its title closes the table) to the first line after it that is indented no deeper,
 * which counts when it closes the call (`})` as deep as `it(`). A changed line outside every test (an
 * import, a helper, a hook of a describe) names none.
 */
export function changedTestNames(text, changed) {
  const lines = text.split(/\r?\n/)
  const indent = (line) => line.length - line.trimStart().length
  const names = new Set()
  for (const [at, line] of lines.entries()) {
    const test = TEST_TITLE.exec(line)
    if (test === null) continue
    const depth = test[1].length
    let start = at
    // `])('title'`: the test starts at the `it.each([` above it, as deep as this line.
    if (!TEST_OPENING.test(line)) {
      start = lines.findLastIndex((above, row) => row < at && indent(above) === depth && above.trim() !== '' && TEST_OPENING.test(above))
      if (start < 0) continue
    }
    let end = lines.findIndex((below, row) => row > at && below.trim() !== '' && indent(below) <= depth)
    if (end < 0) end = lines.length - 1
    // The line that closes the call stands as deep as the test; a shallower one closes its describe.
    else if (indent(lines[end]) < depth || !/^[})]/.test(lines[end].trimStart())) end -= 1
    if (!changed.some((number) => number - 1 >= start && number - 1 <= end)) continue
    const title = (test[2] ?? test[3] ?? test[4]).replace(/\\(.)/g, '$1')
    // A title of holes alone (`'%s'` of an it.each) becomes `.*`, which matches every test of every
    // file the step runs: it would repeat them all. It names no test, like a title on the next line.
    if (title.replace(TITLE_HOLE, '').trim() === '') continue
    names.add(title.split(TITLE_HOLE).map(escapeTitle).join('.*'))
  }
  return [...names]
}

/** The numbers of the lines of `file` at HEAD that the diff since `base` adds or changes; null when git cannot tell. */
function changedLines(base, file) {
  const diff = spawnSync('git', ['diff', '-U0', '--no-color', '--no-ext-diff', base, 'HEAD', '--', file], { encoding: 'utf8' })
  if (diff.status !== 0) return null
  const numbers = []
  for (const [, from, count = '1'] of diff.stdout.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    for (let at = 0; at < Number(count); at += 1) numbers.push(Number(from) + at)
  }
  return numbers
}

/**
 * The tests the diff since `base` adds or changes in `files`: `names`, the pattern of vitest's -t (the
 * titles of changedTestNames, one alternative each); `named`, the files those titles come from; and
 * `unnamed`, the files whose changed lines name no test.
 * shortcut: a change of a helper, a hook or an import of a test file repeats no test (it still runs
 * once on all three systems), and neither does a test whose title starts on the line after `it(`;
 * the note names such a file. Redo when a race brought in that way turns a push run of main red.
 */
function changedTestPattern(base, files) {
  const names = new Set()
  const named = []
  const unnamed = []
  for (const file of files) {
    const lines = changedLines(base, file)
    const found = lines === null ? [] : changedTestNames(readFileSync(file, 'utf8'), lines)
    for (const name of found) names.add(name)
    if (found.length > 0) named.push(file)
    else unnamed.push(file)
  }
  return { names: [...names].sort().join('|'), named, unnamed }
}

/**
 * The test files of a vitest JSON report (`report`, its `testResults`) none of whose tests the -t
 * `pattern` matches, by path. vitest matches -t against the titles of the describes and the test
 * joined by ' > ', and the report lists the tests -t left out as skipped, so a test that skips on
 * this system still counts as matched.
 */
export function unmatchedFiles(report, pattern) {
  const matches = new RegExp(pattern)
  return (report.testResults ?? [])
    .filter((file) => !(file.assertionResults ?? []).some((test) => matches.test([...(test.ancestorTitles ?? []), test.title].join(' > '))))
    .map((file) => file.name)
}

const fullShards = (job) => e2eShards(null, [], {}, E2E_SHARDS[job])
/**
 * Every spec file, in the shards of a full run: a push, a run by hand, a pull request that asks for
 * all. `files` are the spec files of windows-e2e, `macosFiles` those of macos-e2e; empty: every one.
 */
const FULL_E2E = { files: [], macosFiles: [], shards: { 'macos-e2e': fullShards('macos-e2e'), 'windows-e2e': fullShards('windows-e2e') } }
const reason = (error) => (error instanceof Error ? error.message : String(error))

/** The parts, `i/n`, of macos-tests that runs `files`: one for a list, MACOS_TESTS_SHARDS for every file (none named). */
const macosTestsShards = (files) => (files.length > 0 ? ['1/1'] : e2eShards(null, [], {}, MACOS_TESTS_SHARDS))

/** The e2e spec files and shards of a pull request that changes the app, read from the working tree. */
function pullRequestE2e(code, base, darwin) {
  const root = process.cwd()
  let specs
  const seconds = {}
  try {
    specs = listSpecs(root)
    for (const [job, system] of Object.entries(E2E_SYSTEM)) seconds[job] = readTimings(root, system)
  } catch (error) {
    return { ...FULL_E2E, note: `the e2e spec files or their timings cannot be read (${reason(error)}), so every e2e spec file runs` }
  }
  let rules
  try {
    rules = readSpecTable(root)
  } catch (error) {
    rules = error instanceof Error ? error : new Error(String(error))
  }
  const quarantined = (path) => quarantinedSpecs(base, path)
  const chosen = e2eSpecs(code, specs, rules, quarantined)
  if (chosen.files !== null && chosen.files.length === 0) return { ...FULL_E2E, none: true, note: `${chosen.why}, so no macos-e2e and no windows-e2e` }
  const windows =
    chosen.files === null
      ? { files: [], shards: FULL_E2E.shards['windows-e2e'], note: `${chosen.why}, so windows-e2e runs every e2e spec file` }
      : { files: chosen.files, shards: e2eShards(chosen.files, specs, seconds['windows-e2e'], E2E_SHARDS['windows-e2e']), note: `windows-e2e runs ${chosen.why}: ${chosen.files.join(' ')}` }
  // A spec file whose every test skips on Windows (0 s in the Windows column) checks nothing in
  // windows-e2e, and a changed spec file is checked where it was written: macos-e2e runs both beside
  // its smoke list, so no spec the diff asks for goes untested on the pull request.
  const skipsOnWindows = (file) => seconds['windows-e2e'][file] === 0
  const besides = [...(chosen.files ?? specs).filter(skipsOnWindows), ...code.filter((path) => SPEC_FILE.test(path) && specs.includes(path))]
  const macos = macosE2e(code, darwin, specs, rules, quarantined, seconds['macos-e2e'], besides, chosen.files ?? specs)
  // windows-e2e is left out only when every chosen spec file skips on Windows and none is changed: the
  // 0 s comes from runs of main before the diff, which may have just removed a Windows skip.
  const windowsNone = chosen.files !== null && chosen.files.every((file) => skipsOnWindows(file) && !code.includes(file))
  return { files: windows.files, macosFiles: macos.files, windowsNone, shards: { 'macos-e2e': macos.shards, 'windows-e2e': windows.shards }, note: `${windows.note}; ${macos.note}` }
}

/**
 * The spec files and shards of macos-e2e on a pull request that changes the app: the smoke list of
 * the table, the spec files `besides` (changed, or skipping every test on Windows), the spec files of
 * the layout list among those windows-e2e runs (`windows`) and the spec files e2eSpecs gives the
 * macOS paths of the diff (isMacosPath, given the macOS-only test files `darwin`). A macOS path that
 * asks for every spec file, and a smoke or layout list that cannot be read or names a spec file that
 * does not exist, run every spec file.
 */
function macosE2e(code, darwin, specs, rules, quarantined, seconds, besides, windows) {
  const full = (why) => ({ files: [], shards: FULL_E2E.shards['macos-e2e'], note: `${why}, so macos-e2e runs every e2e spec file` })
  const lists = {}
  for (const [name, read] of [['smoke', readSmokeSpecs], ['layout', readLayoutSpecs]]) {
    try {
      lists[name] = read(process.cwd())
    } catch (error) {
      return full(`the ${name} list of ${SPEC_TABLE} cannot be read (${reason(error)})`)
    }
    const missing = lists[name].find((spec) => !specs.includes(spec))
    if (missing !== undefined) return full(`the ${name} list of ${SPEC_TABLE} names ${missing}, which does not exist`)
  }
  const { smoke } = lists
  const layout = lists.layout.filter((spec) => windows.includes(spec))
  const macosPaths = code.filter((path) => isMacosPath(path, darwin))
  const named = macosPaths.length === 1 ? `the macOS path ${macosPaths[0]}` : `the macOS paths ${macosPaths.join(' ')}`
  const asked = e2eSpecs(macosPaths, specs, rules, quarantined)
  if (asked.files === null) return full(`${named}: ${asked.why}`)
  const files = [...new Set([...smoke, ...besides, ...layout, ...asked.files])].sort()
  const extra = besides.some((spec) => !smoke.includes(spec)) ? ', the changed spec files and those that skip every test on Windows,' : ''
  // Named only for what it adds: a spec of the layout list that runs anyway goes unsaid.
  const added = layout.filter((spec) => !smoke.includes(spec) && !besides.includes(spec) && !asked.files.includes(spec))
  const measured = added.length > 0 ? ` the ${added.length} spec files of its layout list that windows-e2e runs,` : ''
  const what = asked.files.length === 0 ? 'and no spec file for a macOS path' : `and the spec files of ${named}`
  return { files, shards: macosPullRequestShards(files, specs, seconds), note: `macos-e2e runs the smoke list of ${SPEC_TABLE}${extra}${measured} ${what}: ${files.join(' ')}` }
}

// `node scripts/ci-scope.mjs --darwin-tests` prints the macOS-only test files of the working tree,
// one per line (exit 1 when they cannot be listed): the contract test compares them with its own look.
// `node scripts/ci-scope.mjs --documents` reads paths on stdin, one per line, and exits 0 when every
// one is a document (isDocument), 1 when one is code or no path is given: the docs_only rule of the
// Harness's bin/land, which merges a pull request of documents only while main is red.
function main() {
  if (process.argv[2] === '--documents') {
    const paths = readFileSync(0, 'utf8').split(/\r?\n/).filter((line) => line !== '')
    process.exitCode = paths.length > 0 && paths.every(isDocument) ? 0 : 1
    return
  }
  if (process.argv[2] === '--repeated') {
    // node scripts/ci-scope.mjs --repeated <vitest JSON report> <-t pattern>: the step of linux-tests
    // that repeats the changed tests fails when -t matched no test of a file it ran.
    let unmatched
    try {
      unmatched = unmatchedFiles(JSON.parse(readFileSync(process.argv[3] ?? '', 'utf8')), process.argv[4] ?? '')
    } catch (error) {
      process.stderr.write(`ci-scope: the report of the repeated tests could not be read: ${reason(error)}\n`)
      process.exitCode = 1
      return
    }
    for (const file of unmatched) process.stderr.write(`ci-scope: -t matched no test of ${file}, so none of it was repeated: changedTestNames read a title vitest does not run\n`)
    if (unmatched.length > 0) process.exitCode = 1
    return
  }
  const answer = process.argv[2] === '--darwin-tests' ? { darwin: darwinTestFiles() } : decide(process.env)
  if (answer.darwin !== undefined) {
    if (answer.darwin === null) process.exitCode = 1
    else process.stdout.write(answer.darwin.map((file) => `${file}\n`).join(''))
    return
  }
  if (answer.error) {
    process.stderr.write(`ci-scope: ${answer.error}\n`)
    process.exitCode = 1
    return
  }
  const e2e = answer.e2e ?? FULL_E2E
  const macosFiles = answer.files ?? []
  const lines = [
    `expect=${JSON.stringify(answer.expect)}`,
    // The test files macos-tests hands to `pnpm test`; empty: every file. And the parts of its matrix.
    `macos-tests-files=${macosFiles.join(' ')}`,
    `macos-tests-shards=${JSON.stringify(macosTestsShards(macosFiles))}`,
    // The spec files windows-e2e and macos-e2e run, plain names separated by spaces; empty: every
    // spec file. And the shards of each job's matrix, a JSON list of `i/n`.
    `e2e-files=${e2e.files.join(' ')}`,
    `macos-e2e-files=${e2e.macosFiles.join(' ')}`,
    `macos-e2e-shards=${JSON.stringify(e2e.shards['macos-e2e'])}`,
    `windows-e2e-shards=${JSON.stringify(e2e.shards['windows-e2e'])}`,
    // The base linux-tests and windows hand to scripts/affected-tests.mjs; empty: every test file.
    `tests-base=${answer.testsBase ?? ''}`,
    // The test files a pull request adds or changes, and the -t pattern of the tests the diff adds or
    // changes in them, which linux-tests runs again and again; empty: none.
    `changed-tests=${(answer.changed ?? []).join(' ')}`,
    `changed-test-names=${answer.names ?? ''}`,
  ].join('\n')
  // The e2e note of a pull request that changes the app, and the note on its unit and contract tests,
  // go on lines of their own.
  const note = `${answer.e2e?.note ? `e2e: ${answer.e2e.note}\n` : ''}${answer.tests ? `tests: ${answer.tests}\n` : ''}`
  process.stdout.write(`${answer.why}\n${note}${lines}\n`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
