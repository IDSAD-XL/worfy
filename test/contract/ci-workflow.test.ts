// The CI workflow (.github/workflows/ci.yml) checks every pull request and every push to main with
// what gate full runs on the Mac — lint, typecheck, pnpm test on Linux, macOS and Windows, pnpm
// test:e2e and pnpm test:package on macOS — and reports one check, ci-ok, that a merge reads. Here:
// the triggers and limits of the workflow, the job that decides what a run needs
// (scripts/ci-scope.mjs) and the verdict of ci-ok (scripts/ci-ok.mjs). The project has no YAML
// parser, so the workflow is read as text, the way windows-tests-workflow.test.ts reads its
// workflow: block style, one key per line, `#` only at the start of comment lines.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { atOnce, fileEnds, HARNESS_SCRIPTS_FILES, inFile, inPart, MEASURED_SECONDS, parsePart, shareOf, shellTests, SHELL_TESTS_AT_ONCE, startOrder, UNMEASURED_SECONDS, type Part } from '../harness-shell-tests'
import { gitBash } from '../git-bash'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const REPO = join(__dirname, '..', '..')
const WORKFLOW = join(REPO, '.github', 'workflows', 'ci.yml')
const SCOPE = join(REPO, 'scripts', 'ci-scope.mjs')
const OK = join(REPO, 'scripts', 'ci-ok.mjs')
const { workflowParts, E2E_SHARDS, MACOS_TESTS_SHARDS, MACOS_PATHS, MACOS_TESTS_CHECKED_OTHERWISE, MACOS_NAME, PACKAGED_PATHS, HARNESS_SCRIPTS_FILE, changedTestNames, globRegExp, isAppPath, isMacosPath, isPackagedPath, unmatchedFiles } = (await import(pathToFileURL(SCOPE).href)) as {
  workflowParts: (text: string) => { parts: Map<string, string[]>; anchored: boolean }
  changedTestNames: (text: string, changed: number[]) => string[]
  HARNESS_SCRIPTS_FILE: RegExp
  unmatchedFiles: (report: { testResults?: Array<{ name: string; assertionResults?: Array<{ ancestorTitles?: string[]; title: string; status?: string }> }> }, pattern: string) => string[]
  E2E_SHARDS: Record<'macos-e2e' | 'windows-e2e', number>
  MACOS_TESTS_SHARDS: number
  MACOS_PATHS: Array<{ paths: string[]; why: string }>
  PACKAGED_PATHS: Array<{ paths: string[]; why: string }>
  isPackagedPath: (path: string) => boolean
  MACOS_TESTS_CHECKED_OTHERWISE: Record<string, string>
  MACOS_NAME: RegExp
  globRegExp: (glob: string) => RegExp
  isAppPath: (path: string) => boolean
  isMacosPath: (path: string, darwin: string[]) => boolean
}

/** A workflow file without its comment lines and blank lines. */
const codeOf = (file: string): string[] =>
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.trimStart().startsWith('#'))

/** ci.yml without its comment lines and blank lines. */
const code = (): string[] => codeOf(WORKFLOW)

const indent = (line: string): number => line.length - line.trimStart().length

/** The lines nested under the line that reads exactly `header`; there must be one such line. */
function under(lines: string[], header: string): string[] {
  expect(lines.filter((line) => line === header), `lines that read "${header}"`).toHaveLength(1)
  const nested: string[] = []
  for (const line of lines.slice(lines.indexOf(header) + 1)) {
    if (indent(line) <= indent(header)) break
    nested.push(line)
  }
  return nested
}

/** The keys one level down in a block: its least indented lines, up to the colon. */
function keys(block: string[]): string[] {
  const least = Math.min(...block.map(indent))
  return block.filter((line) => indent(line) === least).map((line) => line.trim().replace(/:.*$/, ''))
}

/** The value of `key:` among the direct children of a block. */
function value(block: string[], key: string): string | undefined {
  const least = Math.min(...block.map(indent))
  const line = block.find((l) => indent(l) === least && l.trim().startsWith(`${key}:`))
  return line?.trim().slice(key.length + 1).trim()
}

/** The items of a block list (`- a`), without the dash. */
const items = (block: string[]): string[] => block.map((line) => line.trim().replace(/^- /, ''))

const JOBS = ['changes', 'lint-typecheck', 'linux-tests', 'macos-tests', 'macos-e2e', 'macos-package', 'windows', 'windows-e2e', 'harness-standalone', 'mobile', 'mobile-ios', 'ci-ok']
/** The jobs that ci-scope.mjs decides on: every job but itself and ci-ok. */
const DECIDED = JOBS.filter((name) => name !== 'changes' && name !== 'ci-ok')

/**
 * The four steps that take the Electron binary from actions/cache (worfy-polish 74), line by line as
 * they stand in every job that starts Electron, right after the install: the version node_modules
 * holds (the lockfile's), the restore under electron-<os>-<arch>-<version>, scripts/download-electron.mjs
 * (install.js of electron, up to 3 attempts) with electron_config_cache on the restored folder, and on
 * a miss the save at once.
 */
const ELECTRON_STEPS = [
  '      - name: Read the Electron version',
  '        id: electron',
  `        run: node -e "require('fs').appendFileSync(process.env.GITHUB_OUTPUT, 'version=' + require('electron/package.json').version + '\\n')"`,
  '      - name: Restore the Electron download',
  '        id: electron-cache',
  '        uses: actions/cache/restore@v6',
  '        with:',
  '          path: ${{ runner.temp }}/electron-cache',
  '          key: electron-${{ runner.os }}-${{ runner.arch }}-${{ steps.electron.outputs.version }}',
  '      - name: Download the Electron binary',
  '        env:',
  '          electron_config_cache: ${{ runner.temp }}/electron-cache',
  "          DEBUG: '@electron/get:*'",
  '        run: node scripts/download-electron.mjs',
  '      - name: Save the Electron download',
  "        if: steps.electron-cache.outputs.cache-hit != 'true'",
  '        uses: actions/cache/save@v6',
  '        with:',
  '          path: ${{ runner.temp }}/electron-cache',
  '          key: ${{ steps.electron-cache.outputs.cache-primary-key }}',
]
/** The commands of those steps, as runs() reads them. */
const ELECTRON_RUNS = ELECTRON_STEPS.filter((line) => /^\s*run: /.test(line)).map((line) => line.trim().replace(/^run: /, ''))

const job = (name: string): string[] => under(under(code(), 'jobs:'), `  ${name}:`)

/** The commands of a job's `run:` lines, one-line form only. */
const runs = (name: string): string[] =>
  job(name)
    .filter((line) => /^\s*(- )?run: /.test(line))
    .map((line) => line.trim().replace(/^(- )?run: /, ''))

/** The values of `shard` in a job's matrix, as written. */
const matrix = (name: string): string[] => items(under(under(under(job(name), '    strategy:'), '      matrix:'), '        shard:'))

/** The shards of a job's matrix whose value is `<prefix><i>/<n>`, which must be 1/n … n/n. */
function shards(name: string, prefix = ''): string[] {
  const list = matrix(name).filter((entry) => entry.startsWith(prefix) && /^\d+\/\d+$/.test(entry.slice(prefix.length)))
  const count = list.length
  expect(list, `${name}: shards`).toEqual(Array.from({ length: count }, (_, at) => `${prefix}${at + 1}/${count}`))
  expect(value(under(job(name), '    strategy:'), 'fail-fast'), `${name}: every shard runs to its end`).toBe('false')
  return list
}

describe('ci.yml: every pull request and every push to main, one check for the merge', () => {
  it('runs on pull requests, on pushes to main and by hand, never on pull_request_target or a timer', () => {
    const on = under(code(), 'on:')
    expect(keys(on)).toEqual(['pull_request', 'push', 'workflow_dispatch'])
    expect(items(under(under(on, '  pull_request:'), '    types:'))).toEqual(['opened', 'synchronize', 'reopened', 'ready_for_review'])
    expect(keys(under(on, '  push:'))).toEqual(['branches'])
    expect(items(under(under(on, '  push:'), '    branches:'))).toEqual(['main'])
    // pull_request_target runs a pull request's code with the base's token and secrets.
    expect(code().join('\n')).not.toMatch(/pull_request_target|schedule|secrets\./)
  })

  it('takes a job input for a run by hand: check by default, or full-macos', () => {
    const input = under(under(under(code(), 'on:'), '    inputs:'), '      job:')
    expect(value(input, 'type')).toBe('choice')
    expect(value(input, 'default')).toBe('check')
    expect(items(under(input, '        options:'))).toEqual(['check', 'full-macos'])
  })

  // GitHub rejects a workflow that is not valid YAML before any job starts: the run ends failure with no job ("a workflow
  // file issue"), and no ci-ok ever reports. An unquoted value may not hold `: ` (head ed4d75f72 of PR #2933 had
  // `run: … || echo 'cannot be read: a cancelled …'`, and every run of its branch failed so).
  it('is valid YAML in the lines a text check can see: no unquoted value holds ": "', () => {
    expect(plainScalarProblems(readFileSync(WORKFLOW, 'utf8').split(/\r?\n/))).toEqual([])
    const sample = ["        run: gh api x || echo 'cannot be read: stays red'", '      - name: a: b', '      - uses: a@1 # v6: pinned', '        run: |', '          echo "a: b"', "        run: 'quoted: fine'"]
    expect(plainScalarProblems(sample)).toEqual(["1: run: gh api x || echo 'cannot be read: stays red'", '2: - name: a: b'])
  })

  it('may only read the repository: permissions are contents: read and nothing else, but ci-ok also reads the jobs of its run', () => {
    // The one job-level block is ci-ok's (the describe of the macOS jobs of a push): contents: read and actions: read.
    expect(code().filter((line) => /permissions/.test(line))).toEqual(['permissions:', '    permissions:'])
    expect(under(code(), 'permissions:')).toEqual(['  contents: read'])
    expect(under(job('ci-ok'), '    permissions:')).toEqual(['      contents: read', '      actions: read'])
  })

  it('runs one run per pull request and cancels the older one; a push to main has a group of its own commit', () => {
    const group = under(code(), 'concurrency:')
    // GitHub keeps one waiting run per group and cancels the older waiting one, so pushes to main that
    // shared a group could cancel the run of a merged pull request before it started; github.sha in
    // the group of a push keeps every push to main in a group of its own.
    expect(value(group, 'group')).toBe(
      "ci-${{ github.event.pull_request.number || github.ref }}-${{ inputs.job || github.event_name }}${{ github.event_name == 'push' && format('-{0}', github.sha) || '' }}",
    )
    expect(value(group, 'cancel-in-progress')).toBe("${{ github.event_name == 'pull_request' }}")
  })

  it('pins the third-party action pnpm/action-setup by the commit of its tag v6, the same in every job', () => {
    const lines = code().filter((line) => line.includes('pnpm/action-setup'))
    expect(lines).toHaveLength(['lint-typecheck', 'linux-tests', 'macos-tests', 'macos-e2e', 'macos-package', 'windows-e2e', 'mobile', 'mobile-ios'].length)
    for (const line of lines) expect(line.trim()).toMatch(/^- uses: pnpm\/action-setup@[0-9a-f]{40} # v6$/)
    expect(new Set(lines.map((line) => line.trim())).size).toBe(1)
  })

  it('keeps no token in .git/config: every checkout of every workflow sets persist-credentials: false', () => {
    const folder = dirname(WORKFLOW)
    const files = readdirSync(folder).filter((name) => /\.ya?ml$/.test(name))
    expect(files).toEqual(expect.arrayContaining(['ci.yml', 'windows-tests.yml']))
    for (const file of files) {
      const lines = codeOf(join(folder, file))
      const checkouts = lines.flatMap((line, at) => (/^\s*- uses: actions\/checkout@/.test(line) ? [at] : []))
      expect(checkouts.length, file).toBeGreaterThan(0)
      for (const at of checkouts) {
        const step: string[] = []
        for (const line of lines.slice(at + 1)) {
          if (indent(line) <= indent(lines[at] ?? '')) break
          step.push(line.trim())
        }
        expect(step, `${file}: checkout number ${checkouts.indexOf(at) + 1}`).toContain('persist-credentials: false')
      }
    }
  })

  it('has the jobs of gate full, each run only when the job changes says the run needs it', () => {
    expect(keys(under(code(), 'jobs:'))).toEqual(JOBS)
    for (const name of DECIDED) {
      expect(value(job(name), 'needs'), name).toBe('changes')
      expect(value(job(name), 'if'), name).toBe(`fromJSON(needs.changes.outputs.expect)['${name}']`)
    }
    expect(value(job('changes'), 'runs-on')).toBe('ubuntu-26.04')
    expect(value(job('lint-typecheck'), 'runs-on')).toBe('ubuntu-26.04')
    expect(value(job('linux-tests'), 'runs-on')).toBe('ubuntu-26.04')
    for (const name of ['macos-tests', 'macos-e2e', 'macos-package']) expect(value(job(name), 'runs-on'), name).toBe('macos-latest')
    expect(value(job('windows-e2e'), 'runs-on')).toBe('windows-latest')
  })

  it('runs the commands of gate full: lint, typecheck, test on three systems, test:e2e and test:package on macOS', () => {
    expect(runs('lint-typecheck')).toEqual(['pnpm install --frozen-lockfile', 'pnpm lint', 'pnpm typecheck'])
    // lint-typecheck checks out two commits: the privacy check in pnpm lint diffs against HEAD^1 on GitHub Actions.
    expect(under(under(job('lint-typecheck'), '      - uses: actions/checkout@v7'), '        with:')).toEqual(['          fetch-depth: 2', '          persist-credentials: false'])
    expect(runs('linux-tests')).toContain('pnpm test "--shard=$SHARD" --sequence.shuffle.files')
    // The test files ci-scope.mjs names, none (every file) but on a pull request; then the Harness
    // shell tests, one part. Both steps are pinned below (the describe of the macos-tests parts).
    expect(runs('macos-tests')).toEqual(['pnpm install --frozen-lockfile', ...ELECTRON_RUNS, 'pnpm test "--shard=$SHARD" $FILES', '|'])
    // The shard's spec files come from scripts/e2e-shard.mjs (split by measured time), not --shard.
    expect(runs('macos-e2e')).toEqual([
      'pnpm install --frozen-lockfile',
      ...ELECTRON_RUNS,
      'osascript -l JavaScript scripts/ci-display.js',
      'node scripts/e2e-shard.mjs "$SHARD" $E2E_FILES',
      'pnpm test:e2e $FILES',
    ])
    expect(job('macos-e2e')).toContain('          FILES: ${{ steps.shard.outputs.files }}')
    expect(job('macos-e2e')).toContain('        id: shard')
    // On a pull request the smoke list and the spec files of its macOS paths (worfy-dev-speed ticket 01).
    expect(job('macos-e2e')).toContain('          E2E_FILES: ${{ needs.changes.outputs.macos-e2e-files }}')
    // electron-builder needs the binary that Electron downloads only on its first require: the
    // Electron steps (see the test of them below) put it in place.
    expect(runs('macos-package')).toEqual(['pnpm install --frozen-lockfile', ...ELECTRON_RUNS, 'pnpm test:package'])
    // Windows: the job full-suite of windows-tests.yml, which runs pnpm test with the shard it is
    // given (its own contract test), once per shard of the matrix.
    const windows = job('windows')
    expect(value(windows, 'uses')).toBe('./.github/workflows/windows-tests.yml')
    expect(under(windows, '    with:')).toEqual(['      mode: full', '      shard: ${{ matrix.shard }}', '      tests-base: ${{ needs.changes.outputs.tests-base }}'])
    // windows-e2e too takes the spec files of its shard from scripts/e2e-shard.mjs, by the Windows
    // times of test/e2e/timings.json, and hands Playwright no --shard (worfy-dev-speed ticket 01).
    expect(runs('windows-e2e')).toEqual([
      'pnpm install --frozen-lockfile',
      ...ELECTRON_RUNS,
      '$e2e = @(-split $env:E2E_FILES | Where-Object { $_ }); node scripts/e2e-shard.mjs --system windows $env:SHARD @e2e',
      '$files = @(-split $env:FILES | Where-Object { $_ }); pnpm test:e2e @files',
    ])
    expect(job('windows-e2e').join('\n')).not.toMatch(/--shard/)
    expect(job('windows-e2e')).toContain('          FILES: ${{ steps.shard.outputs.files }}')
    expect(job('windows-e2e')).toContain('        id: shard')
    // The same spec files as before on a pull request: the ones changes picks for it.
    expect(job('windows-e2e')).toContain('          E2E_FILES: ${{ needs.changes.outputs.e2e-files }}')
  })

  it('takes the Electron binary from actions/cache in every job that starts Electron: the same four steps right after the install', () => {
    // GitHub releases answered 504 for the Electron zip on 2026-11-08, and every job that starts
    // Electron failed before its first test. A job starts Electron when it runs pnpm test (test:e2e
    // and test:package too) or scripts/vitest-electron.mjs; lint-typecheck, changes and ci-ok do not.
    const starts = /pnpm test\b|vitest-electron\.mjs/
    const withElectron: string[] = []
    for (const file of [WORKFLOW, join(dirname(WORKFLOW), 'windows-tests.yml')]) {
      const all = under(codeOf(file), 'jobs:')
      for (const name of keys(all)) {
        const lines = under(all, `  ${name}:`)
        const at = lines.indexOf('      - run: pnpm install --frozen-lockfile')
        const block = at === -1 ? [] : lines.slice(at + 1, at + 1 + ELECTRON_STEPS.length)
        const has = block.join('\n') === ELECTRON_STEPS.join('\n')
        expect(has, `${file}: ${name}`).toBe(starts.test(lines.join('\n')))
        // Once per job: a second copy would restore and save twice. Other caches of a job (the zsh
        // packages of linux-tests, worfy-polish 107) have paths of their own.
        expect(lines.filter((line) => line.trim() === 'path: ${{ runner.temp }}/electron-cache'), `${file}: ${name}`).toHaveLength(has ? 2 : 0)
        if (has) withElectron.push(name)
      }
    }
    expect(withElectron).toEqual(['linux-tests', 'macos-tests', 'macos-e2e', 'macos-package', 'windows-e2e', 'listed-tests', 'full-suite'])
    // The version in the key is the one the lockfile pins: pnpm install --frozen-lockfile wrote
    // node_modules/electron from it, and the first step reads that package.json.
    const version = (JSON.parse(readFileSync(join(REPO, 'node_modules', 'electron', 'package.json'), 'utf8')) as { version: string }).version
    expect(readFileSync(join(REPO, 'pnpm-lock.yaml'), 'utf8').split(/\r?\n/)).toContain(`  electron@${version}:`)
    const script = /^node -e "(.*)"$/.exec(ELECTRON_RUNS[0] ?? '')?.[1]
    expect(script).toBeDefined()
    const scratch = mkdtempSync(join(tmpdir(), 'worfy-ci-electron-'))
    try {
      const output = join(scratch, 'output')
      writeFileSync(output, 'before=1\n')
      const result = spawnSync(scriptNode(), ['-e', script ?? ''], { cwd: REPO, env: { ...process.env, GITHUB_OUTPUT: output }, encoding: 'utf8', timeout: ms(30_000) })
      expect(result.status, result.stderr).toBe(0)
      // Appended as one line of its own: the step output version that the key reads.
      expect(readFileSync(output, 'utf8')).toBe(`before=1\nversion=${version}\n`)
    } finally {
      removeTestTree(scratch)
    }
  })

  it('runs the Windows e2e tests under PowerShell: Git Bash would enable the backup and restore privileges for every process it starts', () => {
    // With them the app under test reads and writes a folder its user is denied (icacls /deny), and
    // linked-add-project.spec.ts and linked-machines.spec.ts turn red on the runner.
    const steps = job('windows-e2e')
    const e2e = steps.findIndex((line) => line.trim() === '- name: Run the e2e tests, one shard')
    expect(e2e).toBeGreaterThan(-1)
    const step: string[] = []
    for (const line of steps.slice(e2e + 1)) {
      if (indent(line) <= indent(steps[e2e] ?? '')) break
      step.push(line.trim())
    }
    expect(step).toEqual([
      'timeout-minutes: 42',
      'shell: pwsh',
      'env:',
      'FILES: ${{ steps.shard.outputs.files }}',
      'TEMP: ${{ runner.temp }}',
      'TMP: ${{ runner.temp }}',
      'run: $files = @(-split $env:FILES | Where-Object { $_ }); pnpm test:e2e @files',
    ])
    expect(steps.join('\n')).not.toMatch(/shell: bash/)
    // The step that picks the shard's files runs under PowerShell too: it splats the list the same way.
    const pick = steps.findIndex((line) => line.trim() === '- name: Pick the spec files of this shard')
    expect(pick).toBeGreaterThan(-1)
    expect(steps[pick + 2]?.trim()).toBe('shell: pwsh')
  })

  it('puts the temporary folder of the Windows e2e tests on the runner\'s local disk, not on C: (worfy-polish 47)', () => {
    // Every app under test keeps its data folder and Chromium profile in os.tmpdir(), which Node on
    // Windows reads from TEMP and TMP. The runner's TEMP is on C:, a network disk whose latency rose to
    // 0.1-0.34 s for minutes some 8 minutes after the machine started, and the app stopped answering;
    // runner.temp is on D:, the machine's own NVMe disk, which stayed at 0 ms (run 42259996872).
    const steps = job('windows-e2e')
    const e2e = steps.findIndex((line) => line.trim() === '- name: Run the e2e tests, one shard')
    const env = under(steps.slice(e2e), '        env:').map((line) => line.trim())
    expect(env).toContain('TEMP: ${{ runner.temp }}')
    expect(env).toContain('TMP: ${{ runner.temp }}')
  })

  // The command of that step under PowerShell, with pnpm a function that prints each argument in its
  // own <>: an array expression in place of `@files` reaches a function, or a PowerShell script shim
  // of pnpm (pnpm.ps1), as one argument holding every name (run 40939802575, the same pattern in windows-tests.yml).
  // PowerShell ships on the Windows and Linux runners; a machine without it skips these cases.
  let pwsh: string | null | undefined
  const findPwsh = (): string | null => {
    pwsh ??= ['pwsh', 'pwsh.exe'].find((name) => spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status === 0) ?? null
    return pwsh
  }
  it.for([
    ['no spec file: every spec file', '', 'node <scripts/e2e-shard.mjs> <--system> <windows> <2/8>'],
    ['one spec file', 'test/e2e/a.spec.ts', 'node <scripts/e2e-shard.mjs> <--system> <windows> <2/8> <test/e2e/a.spec.ts>'],
    ['two spec files, each its own argument', 'test/e2e/a.spec.ts  test/e2e/b.spec.ts', 'node <scripts/e2e-shard.mjs> <--system> <windows> <2/8> <test/e2e/a.spec.ts> <test/e2e/b.spec.ts>'],
  ] as const)('windows-e2e hands scripts/e2e-shard.mjs the shard and the spec files of a pull request under PowerShell: %s', ([, list, printed], { skip }) => {
    const shell = findPwsh()
    if (shell === null) return skip('no PowerShell on this machine')
    const run = runs('windows-e2e').at(-2) ?? ''
    expect(run).toMatch(/node scripts\/e2e-shard\.mjs/)
    const stub = 'function node { "node " + (($args | ForEach-Object { "<$_>" }) -join " ") }'
    const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', [stub, run].join('\n')], { encoding: 'utf8', env: { ...process.env, SHARD: '2/8', E2E_FILES: list } })
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout.trim()).toBe(printed)
  })

  it.for([
    ['one spec file', 'test/e2e/a.spec.ts', 'pnpm <test:e2e> <test/e2e/a.spec.ts>'],
    ['two spec files, each its own argument', 'test/e2e/a.spec.ts test/e2e/b.spec.ts', 'pnpm <test:e2e> <test/e2e/a.spec.ts> <test/e2e/b.spec.ts>'],
  ] as const)('windows-e2e hands playwright the spec files of its shard under PowerShell: %s', ([, list, printed], { skip }) => {
    const shell = findPwsh()
    if (shell === null) return skip('no PowerShell on this machine')
    const run = runs('windows-e2e').at(-1) ?? ''
    expect(run).toMatch(/pnpm test:e2e/)
    const stub = 'function pnpm { "pnpm " + (($args | ForEach-Object { "<$_>" }) -join " ") }'
    const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', [stub, run].join('\n')], { encoding: 'utf8', env: { ...process.env, FILES: list } })
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout.trim()).toBe(printed)
  })

  it('splits the tests into shards that together cover every file', () => {
    // Three Linux shards, not four: the fourth gave its place to the third Windows part of the shell
    // tests under the limit of 20 Linux and Windows jobs (worfy-dev-speed ticket 13; a Linux shard
    // took 4-5 min, the median Windows part 11-14).
    expect(shards('linux-tests')).toHaveLength(3)
    // One Windows job ran the heavy contract files side by side on one runner; three shards share them out.
    expect(shards('windows')).toHaveLength(3)
    // The Harness shell tests (354-617 s on Windows as one file) run beside them in three jobs of their
    // own, each a third of them by measured seconds; nothing else is in the matrix. In two parts the
    // longer one was the job that ended last in 117 of the 365 code runs of pull requests of
    // 2026-11-30 … 12-07 (worfy-dev-speed ticket 13).
    expect(shards('windows', 'harness-scripts ')).toHaveLength(3)
    // The shards of macos-tests, macos-e2e and windows-e2e come from scripts/ci-scope.mjs: see the
    // describes of the macos-tests parts and of the e2e spec files of a pull request below.
    for (const name of ['linux-tests', 'macos-tests', 'macos-e2e', 'windows-e2e']) {
      expect(job(name), name).toContain('          SHARD: ${{ matrix.shard }}')
    }
  })

  it('holds nothing but its shards in each matrix that lists them: a value shards() skips would still run a job', () => {
    // shards() reads only the values of the form <prefix><i>/<n>; an extra value such as `all` would
    // pass it unseen, so each listed matrix is compared whole. Only windows has a second, prefixed set.
    expect(matrix('linux-tests')).toEqual(shards('linux-tests'))
    expect(matrix('windows')).toEqual([...shards('windows'), ...shards('windows', 'harness-scripts ')])
  })

  // The free plan runs 20 Linux and Windows jobs at a time across the account; a run that asks for more
  // leaves the rest queued until one of its own jobs ends. changes ends before any other job starts and
  // ci-ok starts after every other has ended, so neither adds to the jobs that run at once. mobile runs on
  // no push. A pull request that asks for it and for every other job has one job more than the limit: one
  // of them waits for the first to end, about a minute.
  it('asks for at most 20 Linux and Windows jobs in one push, counted at their largest; a pull request may ask for mobile besides', () => {
    const LIMIT = 20
    // xcode-27 is the label of the macOS runner with Xcode 27.
    const macos = (os: string): boolean => os.startsWith('macos') || os.startsWith('xcode')
    const count = (name: string): number => {
      const lines = job(name)
      const runsOn = value(lines, 'runs-on')
      if (runsOn === '${{ matrix.os }}') return items(under(under(under(lines, '    strategy:'), '      matrix:'), '        os:')).filter((os) => !macos(os)).length
      // windows calls windows-tests.yml, whose job full-suite runs on windows-latest.
      if (runsOn !== undefined && macos(runsOn)) return 0
      if (!lines.includes('    strategy:')) return 1
      const shard = value(under(under(lines, '    strategy:'), '      matrix:'), 'shard')
      // A matrix from scripts/ci-scope.mjs: at most the shards of a full run.
      if (shard === '${{ fromJSON(needs.changes.outputs.windows-e2e-shards) }}') return E2E_SHARDS['windows-e2e']
      expect(shard, `${name}: a matrix this test does not count`).toBe('')
      return matrix(name).length
    }
    const counted = Object.fromEntries(JOBS.filter((name) => name !== 'changes' && name !== 'ci-ok').map((name) => [name, count(name)]))
    expect(counted).toEqual({ 'lint-typecheck': 1, 'linux-tests': 3, 'macos-tests': 0, 'macos-e2e': 0, 'macos-package': 0, windows: 6, 'windows-e2e': 8, 'harness-standalone': 2, mobile: 1, 'mobile-ios': 0 })
    expect(Object.entries(counted).reduce((sum, [name, n]) => sum + (name === 'mobile' ? 0 : n), 0)).toBeLessThanOrEqual(LIMIT)
  })

  it('runs the whole macOS suite in three parts of one job, each to its end, under the same 45 min', () => {
    // worfy-polish ticket 195 (2026-12-02): in one job the suite took 41-45 min of the 45 and was once
    // cancelled at the limit. The limit stays; the parts come from scripts/ci-scope.mjs, so a pull
    // request that hands a list still asks for one macOS job (the outputs are checked below).
    expect(MACOS_TESTS_SHARDS).toBe(3)
    const strategy = under(job('macos-tests'), '    strategy:')
    expect(value(strategy, 'fail-fast')).toBe('false')
    expect(under(strategy, '      matrix:')).toEqual(['        shard: ${{ fromJSON(needs.changes.outputs.macos-tests-shards) }}'])
    expect(value(under(job('changes'), '    outputs:'), 'macos-tests-shards')).toBe('${{ steps.scope.outputs.macos-tests-shards }}')
    expect(value(job('macos-tests'), 'timeout-minutes')).toBe('45')
    // ci-ok waits for every part: it needs the job, and GitHub gives a matrix job one result, red when
    // any part failed or was cancelled.
    expect(items(under(job('ci-ok'), '    needs:'))).toContain('macos-tests')
  })

  it('runs a full macos-e2e in three shards of one Playwright worker each: two workers on the runner were measured flaky', () => {
    // worfy-throughput ticket 59 (2026-10-30): one shard in two workers took 1340 s, over the 20 min
    // allowed one job; two shards in two workers went red once and brought 7 flaky tests in three
    // runs, against none in one worker. playwright.config.ts keeps CI at one worker, and the job
    // passes no --workers of its own (its run lines are pinned above). worfy-polish ticket 168
    // (2026-11-27): two shards took 35-37 min against the 40 min globalTimeout, and one ran into it;
    // three shards of about 19 min of tests each, the limit unchanged.
    expect(E2E_SHARDS['macos-e2e']).toBe(3)
    expect(readFileSync(join(REPO, 'playwright.config.ts'), 'utf8')).toMatch(/^const E2E_WORKERS = process\.platform === 'darwin' && !process\.env\.CI \? 3 : 1$/m)
  })

  it.each(['macos-e2e', 'windows-e2e'])('ends a stuck %s run in its own step, after the globalTimeout of Playwright and before the limit of the job', (name) => {
    // worfy-polish ticket 265: a job cancelled at its own limit skips the step that keeps test-results/ (if: failure()),
    // while a step that ran out of time is a failed one. The 45 min of the job stay as they are. windows-e2e: ticket 285.
    const e2e = job(name)
    const step = e2e.slice(e2e.indexOf('      - name: Run the e2e tests, one shard'))
    const stepMinutes = Number(step.find((line) => /^ {8}timeout-minutes: /.test(line))?.split(': ')[1])
    const globalMinutes = Number(/globalTimeout: process\.env\.CI \? (\d+) \* 60_000 : 0/.exec(readFileSync(join(REPO, 'playwright.config.ts'), 'utf8'))?.[1])
    const jobMinutes = Number(e2e.find((line) => /^ {4}timeout-minutes: /.test(line))?.split(': ')[1])
    expect(jobMinutes).toBe(45)
    // The step also builds the app before Playwright starts its clock (17–84 s measured on macOS), the job sets up
    // before it (36–121 s there, 57–117 s on Windows).
    expect(stepMinutes).toBeGreaterThanOrEqual(globalMinutes + 2)
    expect(stepMinutes).toBeLessThanOrEqual(jobMinutes - 3)
    expect(step.findIndex((line) => line.includes('if: failure()'))).toBeGreaterThan(step.findIndex((line) => /^ {8}timeout-minutes: /.test(line)))
  })

  it('pastes no expression into a command: values reach the shell through env', () => {
    for (const line of code().filter((l) => /^\s*(- )?run: /.test(l))) expect(line).not.toContain('${{')
  })

  it('lets electron-builder sign the app ad hoc in a pull request, with no certificate', () => {
    expect(under(job('macos-package'), '    env:')).toEqual(["      CSC_FOR_PULL_REQUEST: 'true'"])
    expect(readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')).toMatch(/^\s+identity: '-'/m)
  })

  it('keeps the trace and screenshots of a failed e2e or packaged run', () => {
    for (const name of ['macos-e2e', 'macos-package', 'windows-e2e']) {
      const text = job(name).join('\n')
      expect(text, name).toMatch(/- if: failure\(\)\n\s+uses: actions\/upload-artifact@v\d+/)
      expect(text, name).toContain('path: test-results/')
    }
  })

  it('keeps the shots of the macOS e2e run on a green run too, for a look on the pull request (worfy-mcp-live ticket 10)', () => {
    const text = job('macos-e2e').join('\n')
    expect(text).toMatch(/- if: success\(\)\n\s+uses: actions\/upload-artifact@v\d+\n\s+with:\n\s+name: e2e-snapshots-\$\{\{ strategy\.job-index \}\}-\$\{\{ github\.run_attempt \}\}\n\s+path: test-results\/e2e\/snapshots\/\n/)
    // Where the shots are written: test.info().project.outputDir of playwright.config.ts, then snapshots/.
    expect(readFileSync(join(REPO, 'playwright.config.ts'), 'utf8')).toMatch(/^const OUTPUT_DIR = 'test-results\/e2e'$/m)
    expect(readFileSync(join(REPO, 'test/e2e/snapshots.ts'), 'utf8')).toContain("join(test.info().project.outputDir, 'snapshots', name)")
  })

  it('ci-ok needs every other job, runs whatever happened before it, and asks scripts/ci-ok.mjs', () => {
    const ok = job('ci-ok')
    expect(items(under(ok, '    needs:'))).toEqual(JOBS.filter((name) => name !== 'ci-ok'))
    expect(value(ok, 'if')).toBe('always()')
    expect(ok).toContain('          NEEDS: ${{ toJSON(needs) }}')
    // The tip of main and the jobs of the run first, for a superseded macOS job of a push (the describe of the macOS jobs of a push).
    expect(runs('ci-ok')).toEqual([
      'echo "sha=$(git ls-remote origin refs/heads/main | cut -f1)" >>"$GITHUB_OUTPUT"',
      'gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?filter=latest&per_page=100" >"$RUNNER_TEMP/ci-jobs.json" || echo \'The jobs of this run cannot be read, so a cancelled macOS job stays red\'',
      'node scripts/ci-ok.mjs',
    ])
  })

  it('mobile checks the phone app on Linux: both installs without scripts, the expressions, the types, the tests, the bundle (worfy-mobile tickets 24 and 01)', () => {
    expect(value(job('mobile'), 'runs-on')).toBe('ubuntu-26.04')
    expect(job('mobile')).not.toContain('    strategy:')
    expect(runs('mobile')).toEqual([
      'pnpm install --frozen-lockfile --ignore-scripts',
      'npm ci --ignore-scripts --prefix mobile',
      'node scripts/hermes-check.mjs',
      'npm run check --prefix mobile',
      // The vitest of the root in plain Node: nothing here downloads Electron.
      'node node_modules/vitest/vitest.mjs run --config mobile/vitest.config.ts',
      'npm run bundle --prefix mobile',
    ])
  })

  it('mobile-ios runs the shared code in the real Hermes and the app in a Simulator, on the one runner with Xcode 27 (worfy-mobile ticket 01)', () => {
    const ios = job('mobile-ios')
    expect(value(ios, 'runs-on')).toBe('xcode-27')
    // Each part builds the app and runs one of the two files of mobile/uitests.
    const strategy = under(ios, '    strategy:')
    expect(value(strategy, 'fail-fast')).toBe('false')
    expect(under(strategy, '      matrix:')).toEqual(['        tests: [made-up, simulator]'])
    expect(readdirSync(join(REPO, 'mobile', 'uitests')).filter((name) => name.endsWith('.test.ts')).sort()).toEqual(['made-up.test.ts', 'simulator.test.ts'])
    expect(ios.filter((line) => line.trim() === "if: matrix.tests == 'made-up'")).toHaveLength(2)
    expect(runs('mobile-ios')).toEqual([
      'pnpm install --frozen-lockfile --ignore-scripts',
      'npm ci --ignore-scripts --prefix mobile',
      'node mobile/hermes/check.mjs',
      'swift test --package-path mobile/modules/worfy-link',
      'echo "SIMULATOR=$(xcrun simctl create worfy "iPhone 17")" >>"$GITHUB_ENV"',
      'node mobile/scripts/install.mjs --simulator "$SIMULATOR"',
      'node node_modules/vitest/vitest.mjs run --config mobile/uitests/vitest.config.ts "mobile/uitests/$TESTS.test.ts"',
    ])
    // Nothing is signed: no account, no key and no secret of a person reaches a public log.
    expect(ios.join('\n')).not.toMatch(/secrets\.|teamId|DEVELOPMENT_TEAM|--device/i)
  })

  it('harness-standalone installs the Harness without the app on Linux, macOS and Windows in Git Bash, with the Claude Code of the app\'s Agent SDK', () => {
    const standalone = job('harness-standalone')
    // needs and if: the test of every job ci-scope.mjs decides, above.
    expect(value(standalone, 'runs-on')).toBe('${{ matrix.os }}')
    const strategy = under(standalone, '    strategy:')
    expect(value(strategy, 'fail-fast')).toBe('false')
    expect(items(under(under(strategy, '      matrix:'), '        os:'))).toEqual(['ubuntu-26.04', 'macos-latest', 'windows-latest'])
    // Git Bash on Windows, the shell the Harness asks for there.
    expect(under(under(standalone, '    defaults:'), '      run:')).toEqual(['        shell: bash'])
    // Node only: no pnpm install of the app, no Electron, no secret, no sign-in.
    expect(standalone.join('\n')).not.toMatch(/pnpm|electron|secrets\.|ANTHROPIC_|OAUTH_TOKEN/i)
    expect(runs('harness-standalone')).toEqual([
      `node -e "require('fs').appendFileSync(process.env.GITHUB_OUTPUT, 'version=' + require('./package.json').dependencies['@anthropic-ai/claude-agent-sdk'] + '\\n')"`,
      '|',
      '|',
      // The repository root, not harness/: the install goes through the root manifest
      // .claude-plugin/marketplace.json (plugin source ./harness), the channel of ADR-0122
      // (worfy-harness-standalone ticket 01, item 3). harness/ as a source, the app's local
      // marketplace of ADR-0040, stays checked by test/contract/harness-install.test.ts.
      'bash harness/bin/tests/fixtures/standalone-project/check.sh . "$WORK"',
      '|',
    ])
    // qmd without the app (worfy-harness-standalone ticket 08), the last step: every folder it writes under
    // runner.temp; without qmd, qmd-install --no and qmd-mcp name grep; the pinned qmd with no model; then
    // qmd-mcp names grep again, for want of the consent to the models.
    const qmd = under(standalone, '      - name: Install qmd with qmd-install and no models; without qmd the Harness answers with grep')
    expect(standalone.filter((line) => line.startsWith('      - name: ')).at(-1)).toBe('      - name: Install qmd with qmd-install and no models; without qmd the Harness answers with grep')
    expect(qmd).toContain('          QMD_WORK: ${{ runner.temp }}/qmd')
    expect(qmd).toContain('          export HOME="$QMD_WORK/home" USERPROFILE="$QMD_WORK/home" HARNESS_HOME="$QMD_WORK/harness-home" npm_config_prefix="$QMD_WORK/npm-global"')
    expect(qmd).toContain('          node harness/bin/qmd-install --no >"$QMD_WORK/no.txt"')
    expect(qmd).toContain(`          grep -qF 'the search of the Harness goes through grep' "$QMD_WORK/no.txt" || { echo "qmd-install --no does not say grep"; exit 1; }`)
    expect(qmd).toContain(`          [ "$code" = 127 ] && grep -qF 'qmd.fallback_grep' "$QMD_WORK/mcp.err" || { echo "qmd-mcp without qmd: exit $code, not 127 with the grep fallback"; exit 1; }`)
    expect(qmd).toContain('          node harness/bin/qmd-install --yes --no-models >"$QMD_WORK/install.txt"')
    expect(qmd).toContain(`          pinned="$(node -p 'require("./harness/lib/qmd-common.cjs").QMD_VERSION')"`)
    expect(qmd).toContain('          [ "$(cat "$HARNESS_HOME/qmd-models")" = skipped ] || { echo "the answer is not skipped"; exit 1; }')
    expect(qmd).toContain(`          [ "$code" = 3 ] && grep -qF 'qmd.fallback_grep' "$QMD_WORK/mcp.err" || { echo "qmd-mcp without the models: exit $code, not 3 with the grep fallback"; exit 1; }`)
    // Never the models: no `--yes` without `--no-models` and no `qmd pull` in the step.
    expect(qmd.join('\n')).not.toMatch(/--yes(?! --no-models)|qmd pull/)
    // machine-check (worfy-harness-standalone ticket 07) with the runner's tools and that Claude Code on
    // the PATH, before the plugin is installed. A runner has no gh sign-in, so the step wants exit 1
    // with the gh sign-in as the one failed row and no row that could not be checked.
    const names = standalone.filter((line) => line.startsWith('      - name: ')).map((line) => line.replace('      - name: ', ''))
    expect(names.indexOf('Check the machine with machine-check')).toBe(names.indexOf('Install the Claude Code of that Agent SDK') + 1)
    const machine = under(standalone, '      - name: Check the machine with machine-check')
    expect(machine).toContain('          CLAUDE_BIN: ${{ runner.temp }}/claude-code/node_modules/.bin')
    expect(machine).toContain('          OUT: ${{ runner.temp }}/machine-check.txt')
    expect(machine).toContain('          PATH="$bin:$PATH" node harness/bin/machine-check >"$OUT" || code=$?')
    expect(machine).toContain('          [ "$code" = 1 ] || { echo "machine-check exited $code, not 1"; exit 1; }')
    expect(machine).toContain(`          [ "$(grep -c '^fail ' "$OUT")" = 1 ] || { echo "a row other than the gh sign-in failed"; exit 1; }`)
    expect(machine).toContain(`          grep -qxF 'fail    GitHub accounts: not signed in to any GitHub host' "$OUT" || { echo "the failed row is not the gh sign-in"; exit 1; }`)
    expect(machine).toContain(`          if grep -q '^unknown ' "$OUT"; then echo "a row could not be checked"; exit 1; fi`)
    // The Claude Code that the Agent SDK of package.json carries (its claudeCodeVersion), so the job
    // installs the plugin with the Claude Code the app runs; the pin must be one exact version.
    const sdk = (JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies['@anthropic-ai/claude-agent-sdk']
    expect(sdk).toMatch(/^\d+\.\d+\.\d+$/)
    expect(standalone).toContain('          SDK: ${{ steps.sdk.outputs.version }}')
    expect(standalone).toContain('          version="$(npm view "@anthropic-ai/claude-agent-sdk@$SDK" claudeCodeVersion)"')
    expect(standalone).toContain('          npm install --prefix "$PREFIX" --no-audit --no-fund "@anthropic-ai/claude-code@$version"')
    expect(standalone).toContain('          CLAUDE: ${{ runner.temp }}/claude-code/node_modules/.bin/claude')
    expect(standalone).toContain('          WORK: ${{ runner.temp }}/harness-standalone')
  })

  it('the job changes hands the event, the input and the base to scripts/ci-scope.mjs through env', () => {
    const changes = job('changes')
    expect(value(under(changes, '    outputs:'), 'expect')).toBe('${{ steps.scope.outputs.expect }}')
    expect(value(under(changes, '    outputs:'), 'macos-tests-files')).toBe('${{ steps.scope.outputs.macos-tests-files }}')
    expect(changes).toContain('          fetch-depth: 2')
    expect(changes).toContain('          EVENT: ${{ github.event_name }}')
    expect(changes).toContain('          JOB: ${{ inputs.job }}')
    expect(changes).toContain("          BASE: ${{ github.event_name == 'pull_request' && 'HEAD^1' || github.event.before }}")
    expect(runs('changes')).toEqual(['node scripts/ci-scope.mjs'])
  })
})

// Every unit and contract test file runs in exactly one Windows job of ci.yml, and so does every shell
// test of the Harness that the files test/contract/harness-scripts-<n>.test.ts run. The jobs are the
// matrix of the job windows; what one of them runs follows from the step of windows-tests.yml that runs
// the suite, pinned below: a value `<i>/<n>` runs vitest shard i of n of every file but the ones in
// WORFY_TEST_EXCLUDE (vitest.config.ts), a value `harness-scripts <i>/<n>` runs the harness-scripts
// files alone, with part i of n of the shell tests (HARNESS_SCRIPTS_PART, test/harness-shell-tests.ts). Which file a
// shard gets is vitest's own answer (its BaseSequencer, the hash of the path), not a copy of it.
const WINDOWS_TESTS = join(REPO, '.github', 'workflows', 'windows-tests.yml')

/** The env and run lines of the step of windows-tests.yml that reads the input shard, trimmed. */
function suiteStep(): string[] {
  const lines = codeOf(WINDOWS_TESTS)
  const env = lines.findIndex((line) => line.trim() === 'SHARD: ${{ inputs.shard }}')
  expect(env, 'the step that reads the input shard').toBeGreaterThan(-1)
  let start = env
  while (start > 0 && !(lines[start] ?? '').trimStart().startsWith('- ')) start -= 1
  const step = [(lines[start] ?? '').trim().replace(/^- /, '')]
  for (const line of lines.slice(start + 1)) {
    if (indent(line) <= indent(lines[start] ?? '')) break
    step.push(line.trim())
  }
  return step
}

/** The files a shard job leaves out and a job of their own runs: the value of HARNESS_SCRIPTS in that step, if any. */
const ownJobFiles = (): string[] =>
  suiteStep()
    .filter((line) => line.startsWith('HARNESS_SCRIPTS: '))
    .flatMap((line) => line.slice('HARNESS_SCRIPTS: '.length).split(' '))

const HARNESS_SCRIPTS = HARNESS_SCRIPTS_FILES
const isHarnessScripts = (file: string): boolean => HARNESS_SCRIPTS.includes(file)

/** The test files of vitest.config.ts's projects: *.test.ts and *.test.tsx under test/unit and test/contract. */
const testFiles = (): string[] =>
  ['test/unit', 'test/contract']
    .flatMap((dir) =>
      readdirSync(join(REPO, dir), { recursive: true, encoding: 'utf8' }).map((name) => `${dir}/${name.split(sep).join('/')}`),
    )
    .filter((file) => /\.test\.tsx?$/.test(file))
    .sort()

type WindowsJob = { name: string; files: string[]; shellTests: string[] }

const listed = new Map<string, string[]>()

/**
 * The test files vitest finds for `pnpm test <filters>`: `vitest list --filesOnly` with WORFY_TEST_EXCLUDE
 * as windows-tests.yml sets it (unset when empty), so vitest.config.ts decides what a job leaves out.
 * vitest 5.0.3's list ignores --shard: vitest's own sequencer cuts the shard below. Listed once per key.
 */
function vitestFiles(filters: readonly string[], exclude: readonly string[]): string[] {
  const key = JSON.stringify([filters, exclude])
  const known = listed.get(key)
  if (known !== undefined) return known
  // The variables vitest sets for the run around this test stay out of the child vitest.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITEST') && name !== 'WORFY_TEST_EXCLUDE'))
  if (exclude.length > 0) env.WORFY_TEST_EXCLUDE = exclude.join(' ')
  const list = spawnSync(scriptNode(), [join(REPO, 'node_modules', 'vitest', 'vitest.mjs'), 'list', '--filesOnly', ...filters], { cwd: REPO, env, encoding: 'utf8', timeout: ms(60_000) })
  if (list.status !== 0) throw new Error(`vitest list --filesOnly ${filters.join(' ')}: exit ${list.status}\n${list.stdout}\n${list.stderr}`)
  // A line is `[<project>] <file>`, the file relative to the repository.
  const files = [...new Set(list.stdout.split(/\r?\n/).flatMap((line) => /^\[[^\]]+\] (.+)$/.exec(line.trim())?.[1]?.replaceAll('\\', '/') ?? []))].sort()
  // A shard of a pull request's list may leave out every file of it; the whole suite never names none.
  if (files.length === 0 && filters.length === 0) throw new Error(`vitest list --filesOnly named no file:\n${list.stdout}\n${list.stderr}`)
  listed.set(key, files)
  return files
}

/**
 * What each value of the matrix runs, by the step of windows-tests.yml; `exclude` is what a shard leaves
 * out, `list` the test files of a pull request (TEST_FILES; none: every file).
 */
async function windowsJobs(values: readonly string[], exclude: readonly string[], list?: readonly string[]): Promise<WindowsJob[]> {
  const { BaseSequencer } = await import('vitest/node')
  const shell = shellTests(join(REPO, 'harness'))
  const root = REPO.split(sep).join('/')
  // Each harness-scripts file in the job runs its share, as test/harness-scripts-suite.ts asks for it on Windows.
  const shellOf = (files: string[], part?: Part): string[] =>
    HARNESS_SCRIPTS.flatMap((file, at) => (files.includes(file) ? shareOf(shell, at + 1, HARNESS_SCRIPTS.length, part, MEASURED_SECONDS.windows) : []))
  return Promise.all(
    values.map(async (name): Promise<WindowsJob> => {
      const own = /^harness-scripts (.+)$/.exec(name)
      if (own) {
        // A list without any of the files: the job runs nothing.
        if (list !== undefined && !list.some(isHarnessScripts)) return { name, files: [], shellTests: [] }
        // `pnpm test <the files>`: vitest takes each path as a filter, a part of the name.
        const files = vitestFiles(HARNESS_SCRIPTS, [])
        return { name, files, shellTests: shellOf(files, parsePart(own[1])) }
      }
      const shard = parsePart(name)
      if (!shard) throw new Error(`no job runs the whole suite in CI: ${name}`)
      const sequencer = new BaseSequencer({ config: { root, shard } } as never)
      // WORFY_TEST_FILES: the list goes to vitest as file filters (scripts/vitest-electron.mjs), and
      // vitest shards what they match.
      const specs = vitestFiles(list ?? [], exclude).map((file) => ({ moduleId: `${root}/${file}` }))
      const files = (await sequencer.shard(specs as never)).map((spec) => spec.moduleId.slice(root.length + 1))
      return { name, files, shellTests: shellOf(files) }
    }),
  )
}

/** The jobs that run each test file, and each shell test (as `harness/<path>`) in place of the harness-scripts files. */
function jobsPerTest(jobs: WindowsJob[]): Map<string, string[]> {
  const shell = shellTests(join(REPO, 'harness')).map((name) => `harness/${name}`)
  const per = new Map([...testFiles().filter((file) => !isHarnessScripts(file)), ...shell].map((test): [string, string[]] => [test, []]))
  for (const job of jobs) {
    for (const file of job.files) if (!isHarnessScripts(file)) per.get(file)?.push(job.name)
    for (const name of job.shellTests) per.get(`harness/${name}`)?.push(job.name)
  }
  return per
}

const inJobs = (per: Map<string, string[]>, count: (n: number) => boolean): string[] =>
  [...per].filter(([, jobs]) => count(jobs.length)).map(([test]) => test)

describe('Windows CI: every unit and contract test file, and every Harness shell test, runs in exactly one job', () => {
  it('reads the step that runs the suite as pinned: a shard leaves the harness-scripts files out, a job of their own runs them with its part', () => {
    expect(suiteStep()).toEqual([
      'name: Run the unit and contract suite, or a part of it',
      "if: steps.tests.outputs.run != 'none'",
      'env:',
      'SHARD: ${{ inputs.shard }}',
      `HARNESS_SCRIPTS: ${HARNESS_SCRIPTS.join(' ')}`,
      'TEST_FILES: ${{ steps.tests.outputs.files }}',
      'TEMP: ${{ runner.temp }}',
      'TMP: ${{ runner.temp }}',
      'run: |',
      "if ($env:SHARD -match '^harness-scripts (.+)$') { $env:HARNESS_SCRIPTS_PART = $Matches[1]; if ($env:TEST_FILES -and -not ((-split $env:TEST_FILES) | Where-Object { (-split $env:HARNESS_SCRIPTS) -contains $_ })) { 'The list has no harness-scripts file: nothing to run' } else { $files = -split $env:HARNESS_SCRIPTS; pnpm test @files } }",
      'elseif ($env:SHARD) { $env:WORFY_TEST_EXCLUDE = $env:HARNESS_SCRIPTS; $env:WORFY_TEST_FILES = $env:TEST_FILES; pnpm test "--shard=$env:SHARD" }',
      "else { $env:HARNESS_SCRIPTS_PART = '1/1'; pnpm test }",
    ])
    for (const file of HARNESS_SCRIPTS) {
      expect(testFiles()).toContain(file)
      // Each filter names its one file: no other test file has its path in its own.
      expect(testFiles().filter((other) => other.includes(file))).toEqual([file])
    }
  })

  it('runs each test file in exactly one Windows job, and each Harness shell test in exactly one', async () => {
    const per = jobsPerTest(await windowsJobs(matrix('windows'), ownJobFiles()))
    expect(per.size).toBeGreaterThan(400)
    expect([...per.keys()].filter((test) => test.startsWith('harness/')).length).toBeGreaterThanOrEqual(8)
    expect(inJobs(per, (n) => n === 0), 'in no Windows job').toEqual([])
    expect(inJobs(per, (n) => n > 1), 'in two Windows jobs or more').toEqual([])
  })

  it('runs the harness-scripts files in jobs of their own, with no other file, and in no shard of the suite', async () => {
    const jobs = await windowsJobs(matrix('windows'), ownJobFiles())
    const own = jobs.filter((job) => job.files.some(isHarnessScripts))
    expect(own.map((job) => job.name)).toEqual(['harness-scripts 1/3', 'harness-scripts 2/3', 'harness-scripts 3/3'])
    for (const job of own) expect(job.files, job.name).toEqual([...HARNESS_SCRIPTS].sort())
    // Each job of its own runs a part, not every shell test.
    for (const job of own) expect(job.shellTests.length, job.name).toBeLessThan(shellTests(join(REPO, 'harness')).length)
  })

  it('finds a file that runs in no Windows job and a file that runs in two', async () => {
    const real = matrix('windows')
    const exclude = HARNESS_SCRIPTS
    const none = async (values: string[], left: string[]) => inJobs(jobsPerTest(await windowsJobs(values, left)), (n) => n === 0)
    const twice = async (values: string[], left: string[]) => inJobs(jobsPerTest(await windowsJobs(values, left)), (n) => n > 1)
    const shell = shellTests(join(REPO, 'harness')).map((name) => `harness/${name}`)

    // A shard missing from the matrix: its files run nowhere.
    const noSecond = await none(real.filter((entry) => entry !== '2/3'), exclude)
    expect(noSecond.length).toBeGreaterThan(50)
    expect(noSecond.every((test) => test.startsWith('test/'))).toBe(true)
    // A shard twice: its files run twice.
    expect((await twice([...real, '1/3'], exclude)).length).toBeGreaterThan(50)
    // The jobs of its own gone while the shards still leave the file out: no shell test runs.
    expect(await none(real.filter((entry) => !entry.startsWith('harness-scripts ')), exclude)).toEqual(shell)
    // The shards no longer leave it out: every shell test runs in a shard and in a job of its own.
    expect(await twice(real, [])).toEqual(shell)
    // A part missing or repeated.
    const firstPart = inPart(shellTests(join(REPO, 'harness')), { index: 1, count: 3 }, MEASURED_SECONDS.windows)
      .map((name) => `harness/${name}`)
      .sort()
    expect(firstPart.length).toBeGreaterThan(0)
    expect(await none(real.filter((entry) => entry !== 'harness-scripts 1/3'), exclude)).toEqual(firstPart)
    expect(await twice([...real, 'harness-scripts 1/3'], exclude)).toEqual(firstPart)
  })

  it('runs each file of a pull request\'s list in exactly one Windows job, and no other file', async () => {
    const shell = shellTests(join(REPO, 'harness')).map((name) => `harness/${name}`)
    const all = testFiles()
    // Every seventh file, with and without the harness-scripts files, one of them alone, and a list of one file.
    const some = all.filter((file, at) => at % 7 === 0 && !isHarnessScripts(file))
    const third = HARNESS_SCRIPTS[2] ?? ''
    for (const list of [some, [...some, ...HARNESS_SCRIPTS], [...HARNESS_SCRIPTS], [third], [some[0] ?? '']]) {
      const per = jobsPerTest(await windowsJobs(matrix('windows'), ownJobFiles(), list))
      // A job of the shell tests runs every harness-scripts file once the list has one: all shell tests run.
      const expected = [...list.filter((file) => !isHarnessScripts(file)), ...(list.some(isHarnessScripts) ? shell : [])].sort()
      expect(inJobs(per, (n) => n === 1).sort(), list.join(' ')).toEqual(expected)
      expect(inJobs(per, (n) => n > 1), list.join(' ')).toEqual([])
    }
  })
})

/**
 * The lines (`<number>: <trimmed text>`) whose unquoted value is not valid YAML: it holds `: ` before any ` #` comment.
 * Comment lines and the lines of a block scalar (`run: |`) are left out.
 */
function plainScalarProblems(lines: string[]): string[] {
  const problems: string[] = []
  // the indent of the key whose block scalar the deeper lines below it belong to, -1 outside one
  let block = -1
  lines.forEach((line, at) => {
    const text = line.trim()
    if (block >= 0 && (text === '' || indent(line) > block)) return
    block = -1
    if (text === '' || text.startsWith('#')) return
    const entry = text.startsWith('- ') ? text.slice(2).trimStart() : text
    const colon = entry.endsWith(':') && !entry.includes(': ') ? entry.length - 1 : entry.indexOf(': ')
    const value = (colon >= 0 && !/^['"]/.test(entry) ? entry.slice(colon + 1) : entry).trim()
    if (value === '' || /^['"[{&*!]/.test(value)) return
    if (/^[|>]/.test(value)) {
      block = indent(line)
      return
    }
    // a comment after the value (` # v6` after a pinned action) is valid YAML: only the part before it counts
    const plain = value.split(' #')[0] ?? ''
    if (plain.includes(': ') || plain.endsWith(':')) problems.push(`${at + 1}: ${text}`)
  })
  return problems
}

/** The lines of the step named `name` of a job's lines, trimmed, the `- ` of its first line removed. */
function stepOf(lines: string[], name: string): string[] {
  const at = lines.findIndex((line) => line.trim() === `- name: ${name}`)
  expect(at, name).toBeGreaterThan(-1)
  const step = [`name: ${name}`]
  for (const line of lines.slice(at + 1)) {
    if (indent(line) <= indent(lines[at] ?? '')) break
    step.push(line.trim())
  }
  return step
}

// A pull request runs only the unit and contract test files its diff touches in linux-tests and in the
// Windows jobs: each job after its install runs scripts/affected-tests.mjs from the base ci-scope.mjs
// names (tests-base), and hands the list to vitest. A push to main and a run by hand have no base:
// the step is skipped and the whole suite runs.
describe('ci.yml and windows-tests.yml: a pull request runs the test files its diff touches', () => {
  const PICK = 'Pick the test files the pull request touches'
  /**
   * The step of linux-tests that runs the Harness shell tests after the shard, with nothing beside
   * them: part <shard> of them, and only when a pull request's list has one of their files.
   */
  const LINUX_SHELL_STEP = 'Run the Harness shell tests, one part'
  const LINUX_SHELL = [
    'run=; [ -n "$TEST_FILES" ] || run=yes; for file in $TEST_FILES; do case " $HARNESS_SCRIPTS " in *" $file "*) run=yes ;; esac; done',
    'if [ -z "$run" ]; then echo \'The list has no harness-scripts file: nothing to run\'; else HARNESS_SCRIPTS_PART="$SHARD" pnpm test $HARNESS_SCRIPTS; fi',
  ]
  const pick = (base: string) => [
    `name: ${PICK}`,
    'id: tests',
    `if: ${base} != ''`,
    ...(base.startsWith('inputs.') ? ['shell: bash'] : []),
    'env:',
    `BASE: \${{ ${base} }}`,
    'run: node scripts/affected-tests.mjs "$BASE" HEAD --github-output',
  ]

  it('the job changes hands its base on as the output tests-base, and windows gets it as an input', () => {
    expect(value(under(job('changes'), '    outputs:'), 'tests-base')).toBe('${{ steps.scope.outputs.tests-base }}')
    expect(value(under(job('windows'), '    with:'), 'tests-base')).toBe('${{ needs.changes.outputs.tests-base }}')
  })

  it('linux-tests picks the list after its install, with two commits checked out, and runs no vitest for an empty one', () => {
    const lines = job('linux-tests')
    expect(stepOf(lines, PICK)).toEqual(pick('needs.changes.outputs.tests-base'))
    expect(stepOf(lines, 'Run unit and contract tests, one shard')).toEqual([
      'name: Run unit and contract tests, one shard',
      "if: steps.tests.outputs.run != 'none'",
      'env:',
      'SHARD: ${{ matrix.shard }}',
      'WORFY_TEST_FILES: ${{ steps.tests.outputs.files }}',
      `WORFY_TEST_EXCLUDE: ${HARNESS_SCRIPTS_FILES.join(' ')}`,
      'run: pnpm test "--shard=$SHARD" --sequence.shuffle.files',
    ])
    expect(stepOf(lines, LINUX_SHELL_STEP)).toEqual([
      `name: ${LINUX_SHELL_STEP}`,
      "if: steps.tests.outputs.run != 'none'",
      'env:',
      'SHARD: ${{ matrix.shard }}',
      `HARNESS_SCRIPTS: ${HARNESS_SCRIPTS_FILES.join(' ')}`,
      'TEST_FILES: ${{ steps.tests.outputs.files }}',
      'run: |',
      ...LINUX_SHELL,
    ])
    const order = ['- run: pnpm install --frozen-lockfile', `- name: ${PICK}`, '- name: Run unit and contract tests, one shard', `- name: ${LINUX_SHELL_STEP}`].map((line) =>
      lines.findIndex((l) => l.trim() === line),
    )
    expect(order.every((at, i) => at > -1 && (i === 0 || at > (order[i - 1] ?? 0))), order.join(' ')).toBe(true)
    expect(under(under(lines, '      - uses: actions/checkout@v7'), '        with:')).toEqual(['          fetch-depth: 2', '          persist-credentials: false'])
  })

  // The step under bash, with pnpm a function that prints each argument in its own <>: what a shard
  // of linux-tests runs of the Harness shell tests, with and without a pull request's list.
  it.for([
    ['without a list', '2/4', '', `pnpm ${['test', ...HARNESS_SCRIPTS_FILES].map((arg) => `<${arg}>`).join(' ')} part=[2/4] files=[]`],
    ['the list has one of the files', '4/4', 'test/unit/a.test.ts test/contract/harness-scripts-3.test.ts', `pnpm ${['test', ...HARNESS_SCRIPTS_FILES].map((arg) => `<${arg}>`).join(' ')} part=[4/4] files=[]`],
    ['the list has none of them', '1/4', 'test/unit/a.test.ts test/contract/harness-scripts.test.ts test/unit/harness-scripts-1.test.ts.md', 'The list has no harness-scripts file: nothing to run'],
  ] as const)('linux-tests runs the Harness shell tests of its part after its shard, %s', ([, shard, list, printed]) => {
    const stub = 'pnpm() { printf "pnpm"; printf " <%s>" "$@"; printf " part=[%s] files=[%s]\\n" "$HARNESS_SCRIPTS_PART" "${WORFY_TEST_FILES-}"; }'
    const env: NodeJS.ProcessEnv = { ...process.env, SHARD: shard, HARNESS_SCRIPTS: HARNESS_SCRIPTS_FILES.join(' '), TEST_FILES: list }
    for (const name of ['WORFY_TEST_FILES', 'HARNESS_SCRIPTS_PART']) delete env[name]
    const result = spawnSync(gitBash(), ['-e', '-c', [stub, ...LINUX_SHELL].join('\n')], { encoding: 'utf8', env })
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout.trim()).toBe(printed)
  })

  it('the Windows job full-suite picks the list after its install, with two commits checked out, and runs no vitest for an empty one', () => {
    const lines = under(under(codeOf(WINDOWS_TESTS), 'jobs:'), '  full-suite:')
    expect(stepOf(lines, PICK)).toEqual(pick('inputs.tests-base'))
    expect(suiteStep()[1]).toBe("if: steps.tests.outputs.run != 'none'")
    const order = ['- run: pnpm install --frozen-lockfile', `- name: ${PICK}`, '- name: Run the unit and contract suite, or a part of it'].map((line) => lines.findIndex((l) => l.trim() === line))
    expect(order.every((at, i) => at > -1 && (i === 0 || at > (order[i - 1] ?? 0))), order.join(' ')).toBe(true)
    expect(under(under(lines, '      - uses: actions/checkout@v7'), '        with:')).toEqual(['          fetch-depth: 2', '          persist-credentials: false'])
    const call = under(under(under(codeOf(WINDOWS_TESTS), 'on:'), '  workflow_call:'), '    inputs:')
    expect(under(call, '      tests-base:')).toEqual(['        required: false', '        type: string', "        default: ''"])
  })
})

// The whole suite on macOS (a push to main, a run by hand) in parts 1/n … n/n, n = MACOS_TESTS_SHARDS:
// vitest shard i/n of every file but the harness-scripts files, then those files alone with part i/n of
// the shell tests. A pull request that hands a list runs it in the one part 1/1. windowsJobs() models
// these two kinds of step, so its values `<i>/<n>` and `harness-scripts <i>/<n>` stand for them here.
describe('ci.yml: the parts of macos-tests', () => {
  const SUITE = 'Run unit and contract tests, one part'
  const SHELL = 'Run the Harness shell tests, one part'
  const EXCLUDE = 'WORFY_TEST_EXCLUDE: '
  const excluded = (): string[] =>
    stepOf(job('macos-tests'), SUITE)
      .filter((line) => line.startsWith(EXCLUDE))
      .flatMap((line) => line.slice(EXCLUDE.length).split(' '))
  const steps = (count: number): string[] => Array.from({ length: count }, (_, at) => [`${at + 1}/${count}`, `harness-scripts ${at + 1}/${count}`]).flat()

  it('each part runs its vitest shard without the harness-scripts files, then its part of the shell tests', () => {
    const lines = job('macos-tests')
    expect(stepOf(lines, SUITE)).toEqual([
      `name: ${SUITE}`,
      'env:',
      'SHARD: ${{ matrix.shard }}',
      'FILES: ${{ needs.changes.outputs.macos-tests-files }}',
      `WORFY_TEST_EXCLUDE: ${HARNESS_SCRIPTS_FILES.join(' ')}`,
      'run: pnpm test "--shard=$SHARD" $FILES',
    ])
    // The script is that of linux-tests word for word; its cases above run it.
    expect(stepOf(lines, SHELL)).toEqual([
      `name: ${SHELL}`,
      'env:',
      'SHARD: ${{ matrix.shard }}',
      `HARNESS_SCRIPTS: ${HARNESS_SCRIPTS_FILES.join(' ')}`,
      'TEST_FILES: ${{ needs.changes.outputs.macos-tests-files }}',
      'run: |',
      ...stepOf(job('linux-tests'), SHELL).slice(-2),
    ])
  })

  it('runs each test file in exactly one part of the whole suite, and each Harness shell test in exactly one', async () => {
    const parts = await windowsJobs(steps(MACOS_TESTS_SHARDS), excluded())
    const per = jobsPerTest(parts)
    expect(per.size).toBeGreaterThan(400)
    expect(inJobs(per, (n) => n === 0), 'in no part').toEqual([])
    expect(inJobs(per, (n) => n > 1), 'in two parts or more').toEqual([])
    // Every part has work of both kinds.
    for (const part of parts) expect(part.name.startsWith('harness-scripts') ? part.shellTests.length : part.files.length, part.name).toBeGreaterThan(0)
  })

  it('can fail: a missing part leaves its files out, and without the exclude a shell test runs twice', async () => {
    expect(inJobs(jobsPerTest(await windowsJobs(steps(MACOS_TESTS_SHARDS).slice(0, -2), excluded())), (n) => n === 0).length).toBeGreaterThan(0)
    expect(inJobs(jobsPerTest(await windowsJobs(steps(MACOS_TESTS_SHARDS), [])), (n) => n > 1).length).toBeGreaterThan(0)
  })

  it('a pull request runs its list whole in the one part 1/1, and no other file', async () => {
    const darwin = spawnSync(scriptNode(), [SCOPE, '--darwin-tests'], { cwd: REPO, encoding: 'utf8' })
    expect(darwin.status, darwin.stderr).toBe(0)
    const list = darwin.stdout.split(/\r?\n/).filter((line) => line !== '')
    expect(list.length).toBeGreaterThan(10)
    const per = jobsPerTest(await windowsJobs(steps(1), excluded(), list))
    expect(inJobs(per, (n) => n === 1).sort()).toEqual([...list].sort())
    expect(inJobs(per, (n) => n > 1)).toEqual([])
  })
})

describe('test/harness-shell-tests.ts: the part of the Harness shell tests one Windows job runs', () => {
  it('reads <index>/<count>, no part when unset or empty, and refuses anything else', () => {
    expect(parsePart(undefined)).toBeUndefined()
    expect(parsePart('')).toBeUndefined()
    expect(parsePart('1/2')).toEqual({ index: 1, count: 2 })
    expect(parsePart('2/2')).toEqual({ index: 2, count: 2 })
    for (const wrong of ['3/2', '0/2', '1/0', '1', '1/2 ', 'a/b', '-1/2', '1/2/3']) expect(() => parsePart(wrong), wrong).toThrow(/HARNESS_SCRIPTS_PART/)
  })

  it('puts every name in exactly one part, by measured seconds, whatever order it is given in', () => {
    // Each part runs five at once. a (50 s) ends part 1 at 50 s whatever runs beside it; the others, 100 s
    // in all, end part 2 at 40 s, its longest: by count (a, c, e and b, d) part 1 would end at 50 and part 2
    // at 40 too, but with 30 s more in part 1.
    const measured = { a: 50, b: 40, c: 30, d: 20, e: 10 }
    for (const names of [['e', 'a', 'd', 'b', 'c'], ['a', 'b', 'c', 'd', 'e']]) {
      expect(inPart(names, { index: 1, count: 2 }, measured), names.join('')).toEqual(['a'])
      expect(inPart(names, { index: 2, count: 2 }, measured), names.join('')).toEqual(['b', 'c', 'd', 'e'])
    }
    // Equal seconds: a part runs five at once, so five names end it as soon as one does; the sixth ends
    // part 1 later and goes to part 2, the lowest index of those that end first.
    const equal = Object.fromEntries([...'abcdef'].map((name) => [name, 10]))
    expect([1, 2, 3].map((index) => inPart(Object.keys(equal), { index, count: 3 }, equal))).toEqual([['a', 'b', 'c', 'd', 'e'], ['f'], []])
    const names = ['e', 'a', 'd', 'b', 'c']
    for (const count of [1, 2, 3, 7]) {
      const parts = Array.from({ length: count }, (_, at) => inPart(names, { index: at + 1, count }, measured))
      expect(parts.flat().sort(), String(count)).toEqual([...names].sort())
    }
  })

  it('splits the real shell tests into parts that end together: no two further apart than the longest shell test', () => {
    const shell = shellTests(join(REPO, 'harness'))
    for (const [platform, seconds] of Object.entries(MEASURED_SECONDS)) {
      const longest = Math.max(...shell.map((name) => seconds[name] ?? UNMEASURED_SECONDS))
      const partEnds = (count: number): number[] =>
        Array.from({ length: count }, (_, at) => fileEnds(inPart(shell, { index: at + 1, count }, seconds).map((name) => seconds[name] ?? UNMEASURED_SECONDS), SHELL_TESTS_AT_ONCE))
      for (const count of [2, 3, 4]) {
        const ends = partEnds(count)
        expect(Math.max(...ends) - Math.min(...ends), `${platform} ${count}: ${ends.join(' ')}`).toBeLessThanOrEqual(longest)
        // A job of a part that runs no shell test is red (harnessScripts): every part has one.
        expect(Math.min(...ends), `${platform} ${count}: ${ends.join(' ')}`).toBeGreaterThan(0)
      }
    }
    // The Windows jobs of ci.yml: their longest part ends sooner than the longer of two parts did.
    const windows = MEASURED_SECONDS.windows
    const partsOf = (count: number): number => Math.max(...Array.from({ length: count }, (_, at) => fileEnds(inPart(shell, { index: at + 1, count }, windows).map((name) => windows[name] ?? UNMEASURED_SECONDS), SHELL_TESTS_AT_ONCE)))
    expect(partsOf(shards('windows', 'harness-scripts ').length)).toBeLessThan(partsOf(2))
  })

  it('starts the longest measured first, an unmeasured one at UNMEASURED_SECONDS, equal seconds by name, without losing or repeating one', () => {
    const measured = { a: 5, b: 30, c: 5, d: UNMEASURED_SECONDS + 1 }
    expect(startOrder(['a', 'b', 'c', 'd', 'e'], measured)).toEqual(['b', 'd', 'e', 'a', 'c'])
    expect(startOrder(['c', 'a'], measured)).toEqual(['a', 'c'])
    expect(startOrder([], measured)).toEqual([])
  })

  it('splits the names across the files by measured seconds, not by count, each name in exactly one file', () => {
    // Four files that run 2, 1, 1, 1 at once. Ten equal names: file 1 runs two at once, so it gets twice
    // the names of each other file, and all four end at 20 s.
    const equal = Object.fromEntries([...'abcdefghij'].map((name) => [name, 10]))
    expect([1, 2, 3, 4].map((file) => inFile(Object.keys(equal), file, 4, equal))).toEqual([['a', 'b', 'f', 'g'], ['c', 'h'], ['d', 'i'], ['e', 'j']])
    // One long name against seven short ones: by count each file would get two names; the long one
    // ends file 1 at 40 s whatever runs beside it, so the short ones go to the files that end sooner.
    const measured = { long: 40, s1: 10, s2: 10, s3: 10, s4: 10, s5: 10, s6: 10, s7: 10 }
    const names = ['s1', 's2', 'long', 's3', 's4', 's5', 's6', 's7']
    expect([1, 2, 3, 4].map((file) => inFile(names, file, 4, measured))).toEqual([['long'], ['s1', 's4', 's7'], ['s2', 's5'], ['s3', 's6']])
    expect(fileEnds([40, 10, 10, 10], 2)).toBe(40)
    expect(fileEnds([40, 30, 20], 2)).toBe(45)
    expect(fileEnds([], 1)).toBe(0)
    const shell = shellTests(join(REPO, 'harness'))
    for (const [platform, seconds] of Object.entries(MEASURED_SECONDS)) {
      for (const count of [1, 2, 4, 5]) {
        const files = Array.from({ length: count }, (_, at) => inFile(shell, at + 1, count, seconds))
        expect(files.flat().sort(), `${platform} ${count}`).toEqual(shell)
        // Longest first to the file that would end first: no two files end (fileEnds) further apart than
        // the longest shell test.
        const ends = files.map((names, at) => fileEnds(names.map((name) => seconds[name] ?? UNMEASURED_SECONDS), atOnce(at + 1, count, undefined)))
        const longest = Math.max(...shell.map((name) => seconds[name] ?? UNMEASURED_SECONDS))
        expect(Math.max(...ends) - Math.min(...ends), `${platform} ${count}: ${ends.join(' ')}`).toBeLessThanOrEqual(longest)
      }
    }
  })

  it('runs every real shell test exactly once: in the files of a local run, and across the parts of each CI job (linux-tests, Windows and macOS 1/3…3/3, a Windows dispatch 1/1)', () => {
    const shell = shellTests(join(REPO, 'harness'))
    const count = HARNESS_SCRIPTS_FILES.length
    for (const [platform, seconds] of Object.entries(MEASURED_SECONDS)) {
      const local = Array.from({ length: count }, (_, at) => shareOf(shell, at + 1, count, undefined, seconds)).flat()
      expect([...local].sort(), `${platform}, no part`).toEqual(shell)
      for (const parts of [4, 3, 2, 1]) {
        const job = Array.from({ length: parts }, (_, part) =>
          Array.from({ length: count }, (_, at) => shareOf(shell, at + 1, count, { index: part + 1, count: parts }, seconds)).flat(),
        ).flat()
        expect([...job].sort(), `${platform}, ${parts} parts`).toEqual(shell)
      }
    }
  })

  it('runs at most five shell tests at once in a run: the files of a local run share them, the one file of a CI part has all five', () => {
    expect(SHELL_TESTS_AT_ONCE).toBe(5)
    const count = HARNESS_SCRIPTS_FILES.length
    const local = Array.from({ length: count }, (_, at) => atOnce(at + 1, count, undefined))
    // The four files of a local run (`pnpm test`, the gate) run on workers of their own at the same time.
    expect(local).toEqual([2, 1, 1, 1])
    for (const files of [1, 2, 3, 4, 5]) {
      const shares = Array.from({ length: files }, (_, at) => atOnce(at + 1, files, undefined))
      expect(shares.reduce((sum, n) => sum + n, 0), `${files} files`).toBe(SHELL_TESTS_AT_ONCE)
      expect(Math.min(...shares), `${files} files`).toBeGreaterThanOrEqual(1)
    }
    expect(() => atOnce(1, 6, undefined)).toThrow(/cannot share 5/)
    // A CI job of a part: file 1 runs the whole part alone, five at once, as before the split.
    for (const part of [{ index: 1, count: 3 }, { index: 3, count: 3 }, { index: 1, count: 2 }, { index: 2, count: 2 }, { index: 1, count: 1 }]) expect(atOnce(1, count, part), JSON.stringify(part)).toBe(5)
  })

  it('gives a file its share in start order without a part, and the whole part to file 1 alone with one', () => {
    const measured = { a: 1, b: 9, c: 5, d: 7 }
    const names = ['a', 'b', 'c', 'd']
    // Two files run 3 and 2 at once: file 1 ends with b (9 s) whatever runs beside it, file 2 gets the rest.
    expect(shareOf(names, 1, 2, undefined, measured)).toEqual(['b'])
    expect(shareOf(names, 2, 2, undefined, measured)).toEqual(['d', 'c', 'a'])
    // Part 2 of 2, five at once each: b (9 s) ends part 1 alone, so the rest goes to part 2, in start order.
    expect(shareOf(names, 1, 2, { index: 2, count: 2 }, measured)).toEqual(['d', 'c', 'a'])
    expect(shareOf(names, 1, 2, { index: 1, count: 2 }, measured)).toEqual(['b'])
    expect(shareOf(names, 2, 2, { index: 2, count: 2 }, measured)).toEqual([])
  })
})

describe('test/harness-scripts-sequencer.ts: a run starts the harness-scripts files first', () => {
  const root = REPO.split(sep).join('/')
  // Test files as vitest's sequencer sees them, all of the project contract, with their sizes in bytes;
  // the harness-scripts files are the smallest, as they are (three lines).
  const sizes: Record<string, number> = {
    'test/contract/a-big.test.ts': 90_000,
    [HARNESS_SCRIPTS_FILES[2] ?? '']: 80,
    'test/contract/b-small.test.ts': 2_000,
    [HARNESS_SCRIPTS_FILES[0] ?? '']: 70,
    'test/contract/c-mid.test.ts': 30_000,
    [HARNESS_SCRIPTS_FILES[3] ?? '']: 60,
    [HARNESS_SCRIPTS_FILES[1] ?? '']: 75,
  }
  const contract = { name: 'contract', config: { sequence: { groupOrder: 0 }, isolate: true } }
  const specs = Object.keys(sizes).map((file) => ({ moduleId: `${root}/${file}`, project: contract }))
  // A run without a results cache (a fresh worktree, every CI checkout): vitest compares the file sizes.
  const ctx = { config: { root }, cache: { getFileTestResults: () => undefined, getFileStats: (key: string) => ({ size: sizes[key.slice('contract:'.length)] ?? 0 }) } }
  const order = (sorted: Array<{ moduleId: string }>): string[] => sorted.map((spec) => spec.moduleId.slice(root.length + 1))
  const others = ['test/contract/a-big.test.ts', 'test/contract/c-mid.test.ts', 'test/contract/b-small.test.ts']

  it('vitest\'s own order puts them last without a results cache: the larger file first', async () => {
    const { BaseSequencer } = await import('vitest/node')
    expect(order(await new BaseSequencer(ctx as never).sort(specs as never))).toEqual([...others, HARNESS_SCRIPTS_FILES[2], HARNESS_SCRIPTS_FILES[1], HARNESS_SCRIPTS_FILES[0], HARNESS_SCRIPTS_FILES[3]])
  })

  it('moves HARNESS_SCRIPTS_FILES to the front, file 1 first, and keeps vitest\'s order of the others', async () => {
    const { HarnessScriptsFirst } = await import('../harness-scripts-sequencer')
    expect(order(await new HarnessScriptsFirst(ctx as never).sort(specs as never))).toEqual([...HARNESS_SCRIPTS_FILES, ...others])
    // No harness-scripts file in the run: vitest's order as it is.
    expect(order(await new HarnessScriptsFirst(ctx as never).sort(specs.slice(0, 1) as never))).toEqual(['test/contract/a-big.test.ts'])
  })

  it('leaves a shuffled run to vitest, which then shuffles and prints the seed; vitest.config.ts sets the sequencer by the argv of the run', async () => {
    const { HarnessScriptsFirst, sequencerFor } = await import('../harness-scripts-sequencer')
    expect(sequencerFor(['electron', 'vitest.mjs', 'run'])).toBe(HarnessScriptsFirst)
    expect(sequencerFor(['electron', 'vitest.mjs', 'run', '--reporter=json', '--outputFile.json=r.json'])).toBe(HarnessScriptsFirst)
    expect(sequencerFor(['electron', 'vitest.mjs', 'run', '--shard=2/4', '--sequence.shuffle.files'])).toBeUndefined()
    expect(sequencerFor(['electron', 'vitest.mjs', 'run', '--sequence.shuffle'])).toBeUndefined()
    expect(readFileSync(join(REPO, 'vitest.config.ts'), 'utf8')).toContain('sequence: { sequencer: sequencerFor(process.argv) },')
  })
})

describe('scripts/ci-scope.mjs', () => {
  let scratch = ''
  let repo = ''
  let base = ''

  // One repository for all cases: repeated, they make thousands of objects, and git would clean up while the next case commits.
  const git = (...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'maintenance.auto=false', ...args], { cwd: repo, encoding: 'utf8' }).trim()

  /** A commit on top of `base` that changes the given files (to `texts[file]`, if given); HEAD is left on it. */
  function commitOnBase(files: string[], texts: Record<string, string> = {}): void {
    git('checkout', '-q', '--detach', base)
    for (const file of files) {
      mkdirSync(join(repo, dirname(file)), { recursive: true })
      writeFileSync(join(repo, file), `${texts[file] ?? ''}changed ${Math.random()}\n`)
    }
    // By their names, not -A: a commit then holds these files and nothing a case before it left in the folder.
    if (files.length > 0) git('--literal-pathspecs', 'add', '--', ...files)
    git('commit', '-q', '--allow-empty', '-m', 'change')
  }

  /**
   * A commit on top of `from` (the base by default) that writes each file exactly as given (null
   * deletes it); HEAD is left on it, and its name is returned.
   */
  function commitTexts(texts: Record<string, string | null>, from = base): string {
    git('checkout', '-q', '--detach', from)
    for (const [file, text] of Object.entries(texts)) {
      if (text === null) {
        git('rm', '-q', file)
        continue
      }
      mkdirSync(join(repo, dirname(file)), { recursive: true })
      writeFileSync(join(repo, file), text)
    }
    git('add', '-A')
    git('commit', '-q', '--allow-empty', '-m', 'change')
    return git('rev-parse', 'HEAD')
  }

  let outputs = 0
  const scope = (env: Record<string, string>) => {
    const output = join(scratch, `output-${++outputs}`)
    writeFileSync(output, '')
    // core.quotePath is pinned to git's default, which the runner keeps: with it git quotes a path
    // that has bytes outside ASCII, a double quote or a control character, whatever this machine sets.
    const quotePath = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.quotePath', GIT_CONFIG_VALUE_0: 'true' }
    const result = spawnSync(scriptNode(), [SCOPE], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...quotePath, GITHUB_OUTPUT: output, EVENT: '', JOB: '', BASE: '', ...env } })
    const text = readFileSync(output, 'utf8')
    const written = /^expect=(.*)$/m.exec(text)?.[1]
    const files = /^macos-tests-files=(.*)$/m.exec(text)?.[1]
    const parts = /^macos-tests-shards=(.*)$/m.exec(text)?.[1]
    return {
      testsBase: /^tests-base=(.*)$/m.exec(text)?.[1],
      changed: /^changed-tests=(.*)$/m.exec(text)?.[1],
      names: /^changed-test-names=(.*)$/m.exec(text)?.[1],
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      expect: written === undefined ? undefined : (JSON.parse(written) as Record<string, boolean>),
      files: files === undefined ? undefined : files.split(' ').filter((name) => name !== ''),
      parts: parts === undefined ? undefined : (JSON.parse(parts) as string[]),
    }
  }

  const ALL = Object.fromEntries(DECIDED.map((name) => [name, true]))
  const ONLY_LINT = Object.fromEntries(DECIDED.map((name) => [name, name === 'lint-typecheck']))
  /** The two jobs of the phone app, which check pull requests alone. */
  const NO_MOBILE = { mobile: false, 'mobile-ios': false }
  /** A push that changes code: every job but those two. */
  const PUSHED = { ...ALL, ...NO_MOBILE }
  // The shapes of a pull request below change no path of harness/, package.json or ci.yml, so they run
  // no harness-standalone; withStandalone(shape) is the same pull request with such a path. They change no
  // path of src/shared/ or mobile/ either, so they run no job of the phone app.
  const NO_PACKAGE = { ...ALL, 'macos-package': false, 'harness-standalone': false, ...NO_MOBILE }
  /** A pull request that changes the app but no build input and no macOS path: the e2e tests, no macos-package and no macos-tests. */
  const APP_ONLY = { ...NO_PACKAGE, 'macos-tests': false }
  /** A pull request that changes code but no app path: the Linux and Windows tests, no macOS job and no e2e on Windows. */
  const NO_MACOS = { ...ALL, 'macos-tests': false, 'macos-e2e': false, 'macos-package': false, 'windows-e2e': false, 'harness-standalone': false, ...NO_MOBILE }
  const withStandalone = (shape: Record<string, boolean>): Record<string, boolean> => ({ ...shape, 'harness-standalone': true })
  /** The same pull request with a change of ci.yml, which defines both jobs. */
  const withWorkflow = (shape: Record<string, boolean>): Record<string, boolean> => ({ ...withStandalone(shape), mobile: true })
  /** A pull request that changes a macOS path outside the app: the macOS-only test files, no e2e. */
  const TESTS_ONLY = { ...NO_MACOS, 'macos-tests': true }
  // Test files of the base: two with a macOS-only test or assertion, one with a Windows-only test,
  // one with none. macos-tests on a pull request runs the first two alone.
  const DARWIN_FILES = ['test/unit/mac-only.test.ts', 'test/contract/mac-menu.test.tsx']
  // The guards are put together here, so that this file holds none: ci-scope.mjs would list it.
  const DARWIN = "'darwin'"
  const MAC_ONLY = `describe.skipIf(process.platform !== ${DARWIN})('x', () => {})\n`
  // A small ci.yml of the base, with every job of the real one: which of its parts a pull request
  // changes decides whether the workflow asks for macos-package and every e2e spec file.
  const CI_YML = [
    'name: CI',
    '# what the workflow does',
    'on:',
    '  pull_request:',
    'jobs:',
    '  changes:',
    '    runs-on: ubuntu-26.04',
    '    steps:',
    '      - run: node scripts/ci-scope.mjs',
    '  lint-typecheck:',
    '    runs-on: ubuntu-26.04',
    '  linux-tests:',
    '    runs-on: ubuntu-26.04',
    '  macos-tests:',
    '    runs-on: macos-latest',
    '  macos-e2e:',
    '    runs-on: macos-latest',
    '    steps:',
    '      - run: |',
    '          echo one',
    '          # a line of the script',
    '          echo two',
    '  macos-package:',
    '    runs-on: macos-latest',
    '  windows:',
    '    uses: ./.github/workflows/windows-tests.yml',
    '  windows-e2e:',
    '    runs-on: windows-latest',
    '  ci-ok:',
    '    runs-on: ubuntu-26.04',
    '',
  ].join('\n')
  const CI_PATH = '.github/workflows/ci.yml'
  /** ci.yml of the base with the line `after` put right after the line `line`. */
  const ciWith = (line: string, after: string): string => CI_YML.replace(`${line}\n`, `${line}\n${after}\n`)
  const BASE_FILES: Record<string, string> = {
    [CI_PATH]: CI_YML,
    '.github/workflows/windows-tests.yml': 'name: windows\non:\n  workflow_call:\n',
    'test/unit/mac-only.test.ts': MAC_ONLY,
    'test/contract/mac-menu.test.tsx': `const file = process.platform === ${DARWIN.replaceAll("'", '"')} ? 'fileMenu' : 'File'\n`,
    'test/unit/windows-only.test.ts': "describe.runIf(process.platform === 'win32')('x', () => {})\n",
    'test/unit/plain.test.ts': "it('x', () => {})\n",
    // Not a test file: a helper that names the platform is not run by itself. Its name is not one
    // named for macOS (MACOS_NAME), so a change of it is no macOS path.
    'test/unit/platform-helper.ts': `export const mac = process.platform === ${DARWIN}\n`,
  }

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'worfy-ci-scope-'))
    repo = join(scratch, 'repo')
    mkdirSync(repo)
    git('init', '-q')
    writeFileSync(join(repo, 'package.json'), '{}\n')
    for (const [file, text] of Object.entries(BASE_FILES)) {
      mkdirSync(join(repo, dirname(file)), { recursive: true })
      writeFileSync(join(repo, file), text)
    }
    git('add', '-A')
    git('commit', '-q', '-m', 'base')
    base = git('rev-parse', 'HEAD')
  })

  afterAll(() => {
    removeTestTree(scratch)
  })

  it('names every job of ci.yml but changes and ci-ok, and a change of code pushed to main runs them all but the two of the phone app', () => {
    commitOnBase(['src/main/index.ts'])
    const result = scope({ EVENT: 'push', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(PUSHED)
    expect(result.stdout).toContain('code changed: src/main/index.ts\n')
    // No list: macos-tests runs every test file, in its three parts.
    expect(result.files).toEqual([])
    expect(result.parts).toEqual(['1/3', '2/3', '3/3'])
  })

  it('a pull request runs harness-standalone only when it changes harness/, package.json or ci.yml (worfy-harness-standalone ticket 02)', () => {
    const needs = (files: string[]): boolean | undefined => {
      commitOnBase(files)
      const result = scope({ EVENT: 'pull_request', BASE: base })
      expect(result.status, result.stderr).toBe(0)
      return result.expect?.['harness-standalone']
    }
    // The app alone, the tests of the app, the other scripts: no runner for the Harness.
    expect(needs(['src/renderer/App.tsx'])).toBe(false)
    expect(needs(['src/main/index.ts', 'test/unit/plain.test.ts', 'scripts/other.mjs'])).toBe(false)
    // The Harness, its practice project, the Agent SDK version the job reads, the workflow itself.
    expect(needs(['harness/bin/ticket'])).toBe(true)
    expect(needs(['harness/README.md'])).toBe(true)
    expect(needs(['harness/bin/tests/fixtures/standalone-project/check.sh'])).toBe(true)
    expect(needs(['src/renderer/App.tsx', 'package.json'])).toBe(true)
    commitTexts({ [CI_PATH]: ciWith('# what the workflow does', '# one more comment') })
    expect(scope({ EVENT: 'pull_request', BASE: base }).expect?.['harness-standalone']).toBe(true)
    // A change of documents only, and a run by hand, run no harness-standalone; a push runs it.
    expect(needs(['README.md'])).toBe(false)
    expect(scope({ EVENT: 'workflow_dispatch', JOB: 'check' }).expect?.['harness-standalone']).toBe(false)
    commitOnBase(['src/renderer/App.tsx'])
    expect(scope({ EVENT: 'push', BASE: base }).expect?.['harness-standalone']).toBe(true)
  })

  it('mobile runs for a pull request that changes src/shared/, its script, package.json or ci.yml, and for no push (worfy-mobile ticket 24)', () => {
    const needs = (files: string[], event = 'pull_request'): boolean | undefined => {
      commitOnBase(files)
      const result = scope({ EVENT: event, BASE: base })
      expect(result.status, result.stderr).toBe(0)
      return result.expect?.['mobile']
    }
    const checked = ['src/shared/masking/detectors.ts', 'scripts/hermes-check.mjs', 'scripts/hermes-expressions.mjs', 'src/main/link/service.ts', 'test/contract/link-bench.ts', 'mobile/src/App.tsx', 'package.json', CI_PATH]
    for (const file of checked) expect(needs(['src/main/index.ts', file]), file).toBe(true)
    expect(needs(checked, 'push')).toBe(false)
    for (const file of ['src/main/index.ts', 'src/sharedx/a.ts', 'src/renderer/shared/a.ts', 'test/unit/plain.test.ts', 'scripts/other.mjs', 'harness/bin/ticket', 'mobile/README.md', 'mobiles/a.ts', 'README.md']) {
      expect(needs([file]), file).toBe(false)
    }
    commitOnBase(['scripts/other.mjs'])
    expect(scope({ EVENT: 'pull_request', BASE: base }).stdout).toContain('no path of the phone app or of the code it shares, so no mobile')
    commitOnBase([])
    expect(scope({ EVENT: 'push', BASE: base }).expect?.['mobile']).toBe(false)
    for (const job of ['check', 'full-macos']) expect(scope({ EVENT: 'workflow_dispatch', JOB: job }).expect?.['mobile'], job).toBe(false)
  })

  it('mobile-ios runs for a pull request that changes the app or what it compares in Hermes, and for no push (worfy-mobile ticket 01)', () => {
    const needs = (files: string[], event = 'pull_request'): boolean | undefined => {
      commitOnBase(files)
      const result = scope({ EVENT: event, BASE: base })
      expect(result.status, result.stderr).toBe(0)
      return result.expect?.['mobile-ios']
    }
    const checked = [
      'mobile/src/App.tsx',
      'mobile/app.config.ts',
      'mobile/package-lock.json',
      'mobile/modules/worfy-link/ios/Link/Socket.swift',
      'mobile/plugins/push-extension.ts',
      'mobile/targets/push/NotificationService.swift',
      'mobile/targets/push/Info.plist',
      'mobile/hermes/check.mjs',
      'mobile/uitests/simulator.test.ts',
      'src/shared/masking/detectors.ts',
      'src/shared/terminal/snippet.ts',
      'src/shared/terminal-ai/redact.ts',
      'src/shared/transcript/parse.ts',
      'src/shared/polls/round.ts',
      'src/shared/agent-turn/model.ts',
      'src/shared/markdown/visible-text.ts',
      'src/shared/exec-all.ts',
      'src/shared/vendors/claude/events.ts',
      'src/shared/agent/hook-calls.ts',
      'src/shared/workflow/verdict.mjs',
      'src/main/link/service.ts',
      'scripts/hermes-expressions.mjs',
      'test/contract/link-bench.ts',
    ]
    // And whatever else the comparison imports itself.
    const compared = [...readFileSync(join(REPO, 'mobile/hermes/both.ts'), 'utf8').matchAll(/ from '\.\.\/\.\.\/(src\/shared\/[^']+)'/g)].map(([, path]) => `${path}.ts`)
    expect(compared.length).toBeGreaterThan(5)
    for (const file of compared) expect(existsSync(join(REPO, file)), file).toBe(true)
    checked.push(...compared)
    for (const file of checked) expect(needs([file]), file).toBe(true)
    expect(needs(checked, 'push')).toBe(false)
    // The rest of the shared code and the tests in Node: mobile on Linux checks them, and a macOS runner stays free.
    for (const file of ['src/shared/ipc/channels.ts', 'src/shared/shortcuts.ts', 'mobile/test/transport.test.ts', 'mobile/README.md', 'src/main/index.ts', 'scripts/hermes-check.mjs', 'package.json']) {
      expect(needs([file]), file).toBe(false)
    }
  })

  it('a pull request that changes the phone app alone runs lint and the two jobs of the app, and none of the window (worfy-mobile ticket 01)', () => {
    commitOnBase(['mobile/src/App.tsx', 'mobile/uitests/Tests/darwin.swift', 'mobile/test/transport.test.ts', '.scratch/worfy-mobile/issues/01.md'])
    const app = scope({ EVENT: 'pull_request', BASE: base })
    expect(app.status, app.stderr).toBe(0)
    expect(app.expect).toEqual({ ...ONLY_LINT, mobile: true, 'mobile-ios': true })
    expect(app.stdout).toContain('only the phone app changed, so no job of the window')
    // A test in Node alone: no Mac either.
    commitOnBase(['mobile/test/transport.test.ts'])
    expect(scope({ EVENT: 'pull_request', BASE: base }).expect).toEqual({ ...ONLY_LINT, mobile: true })
    // Its README is a document: no test reads it.
    commitOnBase(['mobile/README.md'])
    expect(scope({ EVENT: 'pull_request', BASE: base }).expect).toEqual(ONLY_LINT)
    // With a file of the window beside it, the window is tested as for that file alone.
    commitOnBase(['mobile/src/App.tsx', 'src/renderer/App.tsx'])
    expect(scope({ EVENT: 'pull_request', BASE: base }).expect).toEqual({ ...APP_ONLY, mobile: true, 'mobile-ios': true })
  })

  it('a pull request that changes the job mobile-ios of ci.yml runs it; another change of ci.yml does not (worfy-mobile ticket 01)', () => {
    const job = '  mobile-ios:\n    runs-on: xcode-27\n'
    commitTexts({ [CI_PATH]: `${CI_YML}${job}` })
    expect(scope({ EVENT: 'pull_request', BASE: base }).expect).toEqual({ ...withWorkflow(NO_MACOS), 'mobile-ios': true })
    commitTexts({ [CI_PATH]: ciWith('  windows:', '    timeout-minutes: 5') })
    expect(scope({ EVENT: 'pull_request', BASE: base }).expect).toEqual(withWorkflow(NO_MACOS))
  })

  it('a pull request that hands macos-tests a list asks for one part of it; without a list the whole suite runs in three', () => {
    commitOnBase(['src/main/menu.ts'])
    const listed = scope({ EVENT: 'pull_request', BASE: base })
    expect(listed.files).toEqual(DARWIN_FILES)
    expect(listed.parts).toEqual(['1/1'])
    // The same change pushed to main, a run by hand and a diff that cannot be read run every file.
    const wholeRuns: Array<Record<string, string>> = [{ EVENT: 'push', BASE: base }, { EVENT: 'workflow_dispatch', JOB: 'full-macos' }, { EVENT: 'pull_request', BASE: '0'.repeat(40) }]
    for (const env of wholeRuns) {
      const whole = scope(env)
      expect(whole.files, env.EVENT).toEqual([])
      expect(whole.parts, env.EVENT).toEqual(['1/3', '2/3', '3/3'])
    }
  })

  it('--documents tells a change of documents only by isDocument, for the docs_only rule of bin/land', () => {
    // The paths on stdin and the exit code: 0 — documents only, 1 — code, or no path at all.
    const cases: Array<[string, number]> = [
      ['.scratch/e/issues/01.md\ndocs/adr/0001-x.md\nCONTEXT.md\n', 0],
      ['docs/features/x.md\r\n', 0],
      ['docs/features/x.md\nharness/skills/epic-wave/SKILL.md\n', 1],
      ['README.md\n', 1],
      ['src/main/index.ts\n', 1],
      ['', 1],
    ]
    for (const [input, status] of cases) {
      const result = spawnSync(scriptNode(), [SCOPE, '--documents'], { cwd: REPO, input, encoding: 'utf8' })
      expect(result.status, `${JSON.stringify(input)}: ${result.stderr}`).toBe(status)
    }
  })

  it('chooses windows-e2e by the files as it chooses macos-e2e; a run by hand never asks for it', () => {
    // The event, the files and whether the e2e tests run, on macOS and on Windows alike.
    const cases: Array<[string, string[], boolean]> = [
      ['pull_request', ['src/main/index.ts'], true],
      ['pull_request', ['src/main/index.ts', 'package.json'], true],
      ['pull_request', ['harness/bin/profile'], true],
      ['pull_request', ['docs/adr/0001-a.md'], false],
      // Code outside the app: no e2e on either system.
      ['pull_request', ['test/unit/plain.test.ts'], false],
      ['pull_request', ['scripts/agent-cost.mjs', 'harness/bin/tests/profile.test.sh'], false],
      ['push', ['src/main/index.ts'], true],
      ['push', ['test/unit/plain.test.ts'], true],
      ['push', ['HANDOFF.md'], false],
    ]
    for (const [event, files, e2e] of cases) {
      commitOnBase(files)
      const result = scope({ EVENT: event, BASE: base })
      expect(result.status, result.stderr).toBe(0)
      expect(result.expect?.['macos-e2e'], `${event} ${files.join(' ')}`).toBe(e2e)
      expect(result.expect?.['windows-e2e'], `${event} ${files.join(' ')}`).toBe(e2e)
    }
    for (const job of ['check', 'full-macos']) expect(scope({ EVENT: 'workflow_dispatch', JOB: job }).expect?.['windows-e2e'], job).toBe(false)
  })

  it.each([
    ['the app', ['src/main/index.ts', 'src/renderer/App.tsx']],
    // A changed unit or contract test file asks for macos-tests (worfy-dev-speed ticket 17): a helper of them here.
    ['tests the package does not use', ['test/e2e/canvas.spec.ts', 'test/contract/plain-helper.ts']],
    ['look-alikes of build inputs', ['src/build/x.ts', 'buildx/a.ts', 'test/package.json', 'scripts/statusline-bridge.test.mjs']],
    // Words that only start like mac: no path named for macOS.
    ['look-alikes of names for macOS', ['src/main/machine.ts', 'src/renderer/macro/a.ts', 'src/main/stomach-darwinia.ts']],
    // Next to the paths of PACKAGED_PATHS, or named like them, but not them: the packaged tests do
    // not run their code where no other job does.
    ['look-alikes of packaged paths', ['src/main/workflows.ts', 'src/renderer/workflow/useWorkflow.ts', 'src/main/ipc/tickets.ts', 'src/renderer/canvas/actions/AutopilotActions.tsx', 'harness/claude-plugin/plugin.json', 'src/main/storage/paths-old.ts']],
  ])('a pull request that changes the app but no build input, no packaged path and no macOS path (%s) runs every job but macos-package and macos-tests', (_name, files) => {
    commitOnBase(files)
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    // A look-alike of a packaged path inside harness/ is still a path of the Harness: harness-standalone runs.
    expect(result.expect).toEqual(files.some((file) => file.startsWith('harness/')) ? withStandalone(APP_ONLY) : APP_ONLY)
    expect(result.files).toEqual([])
    expect(result.stdout).toContain('no build input and no packaged path, so no macos-package; no macOS path, so no macos-tests')
    // The same change pushed to main runs every job, macos-tests with every file.
    const push = scope({ EVENT: 'push', BASE: base })
    expect(push.expect).toEqual(PUSHED)
    expect(push.files).toEqual([])
  })

  it('a pull request that changes the app and a script the macOS-only tests check runs every job but macos-package, macos-tests with the macOS-only files', () => {
    commitOnBase(['test/e2e/canvas.spec.ts', 'scripts/ci-scope.mjs', 'test/contract/ci-workflow.test.ts'])
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(NO_PACKAGE)
    // The changed test file after the macOS-only ones (worfy-dev-speed ticket 17).
    expect(result.files).toEqual([...DARWIN_FILES, 'test/contract/ci-workflow.test.ts'])
    expect(result.stdout).toContain(
      'no build input and no packaged path, so no macos-package; scripts/ci-scope.mjs is a macOS path, so macos-tests runs the 2 macOS-only test files and the 1 test files the pull request changes; no path of harness/, package.json or ci.yml, so no harness-standalone; no path of the phone app or of the code it shares, so no mobile; no path the Simulator or the real Hermes checks, so no mobile-ios; the changed lines of test/contract/ci-workflow.test.ts name no test, so linux-tests repeats none of it\n',
    )
  })

  // Each build input with whether it is a macOS path too: the dependencies and the packaging of the
  // .app are, the configs and tests of the packaged run only package the app (macos-package).
  it.each([
    ['package.json', true],
    ['pnpm-lock.yaml', true],
    ['pnpm-workspace.yaml', true],
    ['electron-builder.yml', true],
    ['electron.vite.config.ts', false],
    ['scripts/build-version.ts', false],
    ['build/icon.icns', true],
    ['build/brand/logo.svg', true],
    ['scripts/postinstall.mjs', true],
    ['scripts/statusline-bridge.sh', false],
    ['scripts/statusline-bridge.mjs', false],
    // The @packaged tests install the packaged app with it.
    ['scripts/install-stable.mjs', true],
    ['playwright.config.ts', false],
    ['test/e2e/packaged.spec.ts', false],
    // Holds the @packaged test of node-pty unpacked from app.asar.
    ['test/e2e/terminal.spec.ts', false],
    // packagedBuild, packagedExecutable and packagedResources of the @packaged tests.
    ['test/e2e/helpers.ts', false],
  ])('a pull request that changes the build input %s runs every job, macos-package too (macos-tests: %s)', (file, macos) => {
    commitOnBase([file])
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    // harness-standalone reads the Agent SDK version of package.json, mobile takes the compiler of Hermes from it; the other
    // build inputs leave both alone.
    expect(result.expect).toEqual({ ...ALL, 'macos-tests': macos, 'harness-standalone': file === 'package.json', mobile: file === 'package.json', 'mobile-ios': false })
    expect(result.files).toEqual(macos ? DARWIN_FILES : [])
  })

  // PR #1898 (worfy-polish 118) changed no build input, so it ran without macos-package, and the
  // @packaged test of the Harness chip failed on main (worfy-throughput 67): its fetch of the
  // Project's origin while a window shows it rewrote the refs that test sets.
  it('a pull request with the files of PR #1898, which reads the workflow from main, packages the app (src/main/workflow/ is a packaged path)', () => {
    commitOnBase([
      'src/main/docs/watch.ts',
      'src/main/index.ts',
      'src/main/ipc/docs.ts',
      'src/main/ipc/tickets.ts',
      'src/main/ipc/workflow.ts',
      'src/main/workflow/fetch.ts',
      'src/main/workflow/folder.ts',
      'src/main/workflow/main-ref.ts',
      'src/main/workflow/profile.ts',
      'src/main/workflow/reader.ts',
      'src/main/workflow/release.ts',
      'src/main/workflow/watch.ts',
      'src/renderer/shell/sidebar/EpicsSection.tsx',
      'src/renderer/workflow/useWorkflow.ts',
      'src/shared/workflow/types.ts',
      'test/contract/workflow-read-from-main.test.ts',
      'test/setup-no-remote-fetch.ts',
      'test/unit/workflow-fetch-schedule.test.ts',
      'test/unit/workflow-source-line.test.tsx',
      'vitest.config.ts',
    ])
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect?.['macos-package']).toBe(true)
    // The first packaged path of the diff, in git's order: the file that wires the fetch into the hub.
    expect(result.stdout).toContain('src/main/ipc/workflow.ts is a packaged path, so macos-package runs')
    // One file of the table alone is enough.
    commitOnBase(['src/main/workflow/fetch.ts'])
    const fetchOnly = scope({ EVENT: 'pull_request', BASE: base })
    expect(fetchOnly.expect?.['macos-package']).toBe(true)
    expect(fetchOnly.stdout).toContain('src/main/workflow/fetch.ts is a packaged path, so macos-package runs')
  })

  // Every path of PACKAGED_PATHS, written by hand: a row or a path dropped from the table, or one
  // added without a look here, fails the first case; a path that stops matching fails the second.
  const PACKAGED_EXPECTED = [
    'src/main/workflow/**',
    'src/main/ipc/workflow.ts',
    'src/main/autopilot/harness-drift.ts',
    'src/main/ipc/autopilot.ts',
    'src/renderer/canvas/actions/AutopilotAction.tsx',
    'src/main/harness/bundled.ts',
    'src/main/harness/install.ts',
    'src/main/ipc/harness.ts',
    'src/main/storage/paths.ts',
    'src/main/window.ts',
    'src/main/terminal/pty.ts',
    'src/main/terminal/cursor-answers.ts',
    'harness/.claude-plugin/**',
  ]
  it('PACKAGED_PATHS holds exactly the paths written here by hand', () => {
    expect(PACKAGED_PATHS.flatMap((row) => row.paths).sort()).toEqual([...PACKAGED_EXPECTED].sort())
  })
  it.each(PACKAGED_EXPECTED.map((glob) => glob.replace('**', 'x.ts')))('%s is a packaged path', (path) => {
    expect(isPackagedPath(path)).toBe(true)
  })

  // A path written by hand for each glob of PACKAGED_PATHS, a file of this repository: a typo in the
  // glob makes its case red.
  const PACKAGED_GLOB_EXAMPLES: Record<string, string> = {
    'src/main/workflow/**': 'src/main/workflow/fetch.ts',
    'harness/.claude-plugin/**': 'harness/.claude-plugin/plugin.json',
  }
  const packagedPaths = PACKAGED_PATHS.flatMap((row) => row.paths.map((glob) => [glob.includes('*') ? (PACKAGED_GLOB_EXAMPLES[glob] ?? `no example for ${glob}`) : glob, row.why] as const))
  it.each(packagedPaths)('a pull request that changes the packaged path %s (%s) packages the app; the same path is no build input', (file) => {
    expect(isPackagedPath(file), file).toBe(true)
    commitOnBase([file])
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect?.['macos-package'], file).toBe(true)
    expect(result.stdout).toContain(`${file} is a packaged path, so macos-package runs`)
  })

  it('PACKAGED_PATHS: every row has a reason, every path without a glob is a file of this repository, every glob matches one and has its example', () => {
    expect(PACKAGED_PATHS.length).toBeGreaterThan(0)
    // -z: git quotes non-ASCII names without it (8 bytes per Cyrillic letter), and the list outgrew the 1 MB default buffer.
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter((path) => path !== '')
    for (const row of PACKAGED_PATHS) {
      expect(row.why.length, row.paths.join(' ')).toBeGreaterThan(10)
      expect(row.paths.length, row.why).toBeGreaterThan(0)
      for (const path of row.paths) {
        if (!path.includes('*')) {
          expect(existsSync(join(REPO, path)), path).toBe(true)
          continue
        }
        expect(tracked.filter((file) => globRegExp(path).test(file)), `files of ${path}`).not.toEqual([])
      }
    }
    const globs = PACKAGED_PATHS.flatMap((row) => row.paths.filter((path) => path.includes('*')))
    expect(Object.keys(PACKAGED_GLOB_EXAMPLES).sort()).toEqual(globs.sort())
    for (const [glob, example] of Object.entries(PACKAGED_GLOB_EXAMPLES)) {
      expect(globRegExp(glob).test(example), `${example} is not matched by ${glob}`).toBe(true)
      expect(existsSync(join(REPO, example)), example).toBe(true)
    }
  })

  // ci.yml is a build input only where it runs the package and the e2e tests: the job changes, which
  // decides what they run, the jobs macos-e2e, macos-package and windows-e2e, and what comes before
  // `jobs:` (the triggers, the env of every job). Comments and blank lines are not code.
  it.each([
    ['the job changes', ciWith('    runs-on: ubuntu-26.04\n    steps:\n      - run: node scripts/ci-scope.mjs', '      - run: echo more')],
    ['the job macos-e2e', ciWith('  macos-e2e:', '    timeout-minutes: 40')],
    ['the job macos-package', ciWith('  macos-package:', '    timeout-minutes: 40')],
    ['the job windows-e2e', ciWith('  windows-e2e:', '    timeout-minutes: 40')],
    ['the triggers before jobs:', ciWith('  pull_request:', '  push:')],
    ['a new top-level key', ciWith('  pull_request:', 'env:\n  A: b')],
    ['the whole file, rewritten', 'changed\n'],
    // A top-level key after the jobs is not part of the last job.
    ['a top-level key after jobs:', `${CI_YML}env:\n  A: b\n`],
    // In a block scalar a line that starts with # and a blank line are data, not comments.
    ['a # line of a block scalar of macos-e2e', CI_YML.replace('          # a line of the script', '          # another line of the script')],
    ['a blank line in a block scalar of macos-e2e', ciWith('          echo one', '')],
    // An anchor or an alias ties parts together: a change of one may change another.
    ['an anchor or an alias', CI_YML.replace('  lint-typecheck:\n    runs-on: ubuntu-26.04', '  lint-typecheck:\n    runs-on: &linux ubuntu-26.04')],
  ])('a pull request that changes %s of ci.yml runs every job, macos-package and every e2e spec file too', (_name, text) => {
    commitTexts({ [CI_PATH]: text })
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    // mobile-ios is none of what packages the app: it runs for its own job of ci.yml, and when the jobs cannot be told apart.
    expect(result.expect).toEqual({ ...ALL, 'mobile-ios': /YAML anchors|on both sides/.test(result.stdout) })
    expect(result.files).toEqual(DARWIN_FILES)
    expect(result.stdout).toContain(`${CI_PATH} changes what packages the app or runs the e2e tests (`)
  })

  it('a pull request that deletes ci.yml runs every job: when in doubt, test', () => {
    commitTexts({ [CI_PATH]: null })
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(ALL)
  })

  it.each([
    ['only its comments and blank lines', ciWith('  macos-e2e:', '    # why this job waits\n').replace('# what the workflow does', '# what it does now')],
    ['the job lint-typecheck', ciWith('  lint-typecheck:', '    timeout-minutes: 5')],
    ['the job linux-tests', ciWith('  linux-tests:', '    timeout-minutes: 5')],
    ['the job windows', ciWith('  windows:', '    with:\n      files: x')],
    ['the job ci-ok', ciWith('  ci-ok:', '    timeout-minutes: 5')],
    // A comment after a block scalar, less indented than its key, is a comment again.
    ['a comment and a blank line after a block scalar', ciWith('          echo two', '\n    # after the script')],
    // A comment after a job key does not hide the job.
    ['a comment after the key of macos-e2e', CI_YML.replace('  macos-e2e:\n', '  macos-e2e: # e2e on macOS\n')],
  ])('a pull request that changes %s of ci.yml asks for no macOS job and no e2e', (_name, text) => {
    commitTexts({ [CI_PATH]: text })
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    // Any change of ci.yml runs harness-standalone and mobile.
    expect(result.expect).toEqual(withWorkflow(NO_MACOS))
    expect(result.stdout).toContain(`${CI_PATH} changes nothing that packages the app or runs the e2e tests`)
  })

  it('a pull request that changes the job macos-tests of ci.yml runs macos-tests with the macOS-only files, and no e2e', () => {
    commitTexts({ [CI_PATH]: ciWith('  macos-tests:', '    timeout-minutes: 30') })
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(withWorkflow(TESTS_ONLY))
    expect(result.files).toEqual(DARWIN_FILES)
  })

  // The first commit gives ci.yml a form of its own; the pull request is the second, on top of it.
  it.each([
    ['a comment after the key', '  macos-e2e: # e2e on macOS\n'],
    ['an anchor after the key', '  macos-e2e: &e2e\n'],
    ['a key in double quotes', '  "macos-e2e":\n'],
    ['a key in single quotes', "  'macos-e2e':\n"],
  ])('a pull request that changes only the body of macos-e2e, written with %s, runs every job', (_name, key) => {
    const keyed = CI_YML.replace('  macos-e2e:\n', key)
    const first = commitTexts({ [CI_PATH]: keyed })
    commitTexts({ [CI_PATH]: keyed.replace('          echo two', '          echo three') }, first)
    const result = scope({ EVENT: 'pull_request', BASE: first })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual({ ...ALL, 'mobile-ios': key.includes('&') })
  })

  // The first commit gives ci.yml a form of its own; the pull request changes `from` to `to` in it.
  it.each([
    ['a key of macos-e2e in double quotes', CI_YML.replace('  macos-e2e:\n', '  "macos-e2e":\n'), '  lint-typecheck:\n', '  lint-typecheck:\n    timeout-minutes: 5\n'],
    ['a key of macos-e2e in single quotes', CI_YML.replace('  macos-e2e:\n', "  'macos-e2e':\n"), '  lint-typecheck:\n', '  lint-typecheck:\n    timeout-minutes: 5\n'],
    ['a comment after jobs:', CI_YML.replace('jobs:\n', 'jobs: # what runs\n'), '  lint-typecheck:\n', '  lint-typecheck:\n    timeout-minutes: 5\n'],
    // After `- run: |` the script is what is indented more than the key `run`, not more than the dash.
    ['a comment at the column of the dash after a block scalar', ciWith('          echo two', '      # after the script'), '# after the script', '# after it'],
    ['a comment at the column of the key after a block scalar', ciWith('          echo two', '        # after the script'), '# after the script', '# after it'],
  ])('on a ci.yml with %s, a pull request that changes no job that packages the app or runs the e2e tests asks for no macOS job and no e2e', (_name, form, from, to) => {
    const first = commitTexts({ [CI_PATH]: form })
    commitTexts({ [CI_PATH]: form.replace(from, to) }, first)
    const result = scope({ EVENT: 'pull_request', BASE: first })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(withWorkflow(NO_MACOS))
  })

  it('a pull request that changes a job written on one line, {runs-on: …, steps: […]}, runs every job: its body is not read', () => {
    const flow = CI_YML.replace('  macos-package:\n    runs-on: macos-latest\n', '  macos-package: {runs-on: macos-latest, steps: [{run: pnpm package}]}\n')
    const first = commitTexts({ [CI_PATH]: flow })
    commitTexts({ [CI_PATH]: flow.replace('pnpm package', 'pnpm package --dir') }, first)
    const result = scope({ EVENT: 'pull_request', BASE: first })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(ALL)
  })

  it('a pull request on a ci.yml with an anchor on the key after a `- run: |` block runs every job', () => {
    const anchored = ciWith('  lint-typecheck:', '    steps:\n      - run: |\n          pnpm lint\n        shell: &sh bash')
    const first = commitTexts({ [CI_PATH]: anchored })
    commitTexts({ [CI_PATH]: anchored.replace('pnpm lint', 'pnpm lint --quiet') }, first)
    const result = scope({ EVENT: 'pull_request', BASE: first })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(ALL)
  })

  it('a pull request that changes only the anchor an alias of macos-e2e reads runs every job', () => {
    const anchored = CI_YML.replace('  lint-typecheck:\n    runs-on: ubuntu-26.04', '  lint-typecheck:\n    runs-on: &os ubuntu-26.04').replace(
      '  macos-e2e:\n    runs-on: macos-latest',
      '  macos-e2e:\n    runs-on: *os',
    )
    const first = commitTexts({ [CI_PATH]: anchored })
    commitTexts({ [CI_PATH]: anchored.replace('&os ubuntu-26.04', '&os ubuntu-24.04') }, first)
    const result = scope({ EVENT: 'pull_request', BASE: first })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(ALL)
    expect(result.stdout).toContain('YAML anchors or aliases')
  })

  it('a pull request on a ci.yml in which a job that packages or runs e2e cannot be found runs every job: when in doubt, test', () => {
    // No job macos-e2e on either side: the change of lint-typecheck cannot be told apart from one of it.
    const without = CI_YML.replace(/ {2}macos-e2e:\n(?: {4,}.*\n)+/, '')
    expect(without).not.toContain('macos-e2e')
    const first = commitTexts({ [CI_PATH]: without })
    commitTexts({ [CI_PATH]: without.replace('  lint-typecheck:\n', '  lint-typecheck:\n    timeout-minutes: 5\n') }, first)
    const result = scope({ EVENT: 'pull_request', BASE: first })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(ALL)
    expect(result.stdout).toContain('no job macos-e2e')
  })

  it('reads every job of the real ci.yml as a part of its own, with no anchor or alias', () => {
    const { parts, anchored } = workflowParts(readFileSync(WORKFLOW, 'utf8'))
    expect([...parts.keys()].sort()).toEqual(['', ...JOBS].sort())
    expect(anchored).toBe(false)
    for (const name of JOBS) expect(parts.get(name)?.length, name).toBeGreaterThan(0)
  })

  it('a pull request that changes only windows-tests.yml, which packages nothing, asks for no macOS job and no e2e', () => {
    commitOnBase(['.github/workflows/windows-tests.yml'])
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(NO_MACOS)
    expect(result.stdout).toContain('no build input and no packaged path, so no macos-package')
  })

  it.each([
    ['tickets and docs', ['.scratch/epic/issues/01-a.md', 'docs/adr/0001-a.md', 'docs/research/chart.png']],
    ['Markdown at the root and in other folders', ['HANDOFF.md', 'CONTEXT.md', 'docs/lessons/process.md', '.github/notes.md']],
  ])('a change of documents only (%s) runs lint-typecheck alone', (_name, files) => {
    commitOnBase(files)
    for (const event of ['pull_request', 'push']) {
      const result = scope({ EVENT: event, BASE: base })
      expect(result.status, result.stderr).toBe(0)
      expect(result.expect, event).toEqual(ONLY_LINT)
      expect(result.stdout).toMatch(/^documents only: /)
    }
  })

  // git quotes these names by default (core.quotePath); the last two are not valid file names on Windows.
  const ODD_NAMES: Array<[string, string, boolean]> = [
    ['a ticket with a Cyrillic name', '.scratch/worfy-windows/issues/113-уведомления-молчат.md', false],
    ['a document with a space in its name', 'docs/research/two words.md', false],
    ['a document with a double quote in its name', 'docs/research/say "hi".md', true],
    ['a document with a newline in its name', 'docs/research/two\nlines.md', true],
  ]
  it.each(ODD_NAMES.filter(([, , unixOnly]) => !unixOnly || process.platform !== 'win32'))(
    'a change of documents only, %s, runs lint-typecheck alone and names the file as it is',
    (_name, file) => {
      commitOnBase([file])
      const result = scope({ EVENT: 'pull_request', BASE: base })
      expect(result.status, result.stderr).toBe(0)
      expect(result.expect).toEqual(ONLY_LINT)
      expect(result.stdout).toContain(`documents only: ${file}\n`)
    },
  )

  it('a source file with a Cyrillic name runs the tests: every job on a push, every job but the macOS tests and package on a pull request', () => {
    commitOnBase(['docs/adr/0001-a.md', 'src/main/уведомления.ts'])
    const push = scope({ EVENT: 'push', BASE: base })
    expect(push.status, push.stderr).toBe(0)
    expect(push.expect).toEqual(PUSHED)
    expect(push.stdout).toContain('code changed: src/main/уведомления.ts\n')
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual(APP_ONLY)
    expect(pr.stdout).toContain('code changed: src/main/уведомления.ts; no build input and no packaged path, so no macos-package; no macOS path, so no macos-tests')
  })

  it.each([
    ['Markdown under src/', 'src/renderer/notes.md', APP_ONLY],
    // The e2e tests read test/fixtures/worfy-mvp-epic/.
    ['Markdown under a fixture folder the e2e tests read', 'test/fixtures/worfy-mvp-epic/spec.md', APP_ONLY],
    // Only the contract tests of the evals read test/fixtures/eval-stub/, harness-evals-run.test.ts on macOS only among them.
    ['a fixture no e2e test reads', 'test/fixtures/eval-stub/claude.cjs', TESTS_ONLY],
    ['a fixture neither the e2e tests nor a macOS-only test reads', 'test/fixtures/sdk-messages/a.json', NO_MACOS],
    // The build copies harness/ into the app.
    ['Markdown under harness/', 'harness/skills/x/SKILL.md', withStandalone(APP_ONLY)],
    // test/contract/harness-evals-outcome.test.ts reads the README files of scripts/eval-outcome/.
    ['Markdown under scripts/, which a test reads', 'scripts/eval-outcome/README.md', NO_MACOS],
    ['any Markdown under scripts/', 'scripts/notes.md', NO_MACOS],
    // test/unit/kind-tokens.test.ts reads docs/design/F-SPEC.md.
    ['the design spec, which a test reads', 'docs/design/F-SPEC.md', NO_MACOS],
    ['any file under docs/design/', 'docs/design/F-1.dc.html', NO_MACOS],
    ['README.md, which a test reads', 'README.md', NO_MACOS],
    // It runs at Cloudflare, so it is no part of the app; test/contract/push-server.test.ts reads its README.
    ['the README of the push server, which a test reads', 'push-server/README.md', NO_MACOS],
    ['the code of the push server', 'push-server/src/index.ts', NO_MACOS],
    ['the lessons index, which a test reads', 'docs/lessons/README.md', NO_MACOS],
    // test/unit/map-of-worfy-svg.test.tsx compares them with the output of scripts/map-of-worfy-svg.mjs.
    ['the light SVG of the Map of worfy, which a test reads', 'docs/images/map-of-worfy-light.svg', NO_MACOS],
    ['the dark SVG of the Map of worfy, which a test reads', 'docs/images/map-of-worfy-dark.svg', NO_MACOS],
    ['ci.yml, rewritten', '.github/workflows/ci.yml', ALL],
    ['a workflow that packages nothing', '.github/workflows/windows-tests.yml', NO_MACOS],
    ['package.json', 'package.json', { ...ALL, 'mobile-ios': false }],
  ])('%s next to documents runs the tests: every job on a push, the macOS jobs its path asks for on a pull request', (_name, file, pullRequest) => {
    commitOnBase(['docs/adr/0001-a.md', file])
    const push = scope({ EVENT: 'push', BASE: base })
    expect(push.status, push.stderr).toBe(0)
    expect(push.expect).toEqual(PUSHED)
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual(pullRequest)
  })

  it.each([
    ['a test helper neither the e2e tests nor MACOS_PATHS name', ['test/harness-shell-tests.ts']],
    ['a helper next to a macOS-only test file', ['test/unit/platform-helper.ts']],
    // Scripts and parts of the Harness the app does not carry, that no macOS-only test checks on macOS.
    ['scripts and Harness tests', ['scripts/agent-cost.mjs', 'harness/bin/tests/profile.test.sh', 'harness/evals/cases/a.json']],
  ])('a pull request that changes no app path and no macOS path (%s) asks for no macOS job', (_name, files) => {
    commitOnBase(files)
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual(files.some((file) => file.startsWith('harness/')) ? withStandalone(NO_MACOS) : NO_MACOS)
    expect(pr.files).toEqual([])
    expect(pr.stdout).toContain('no app path, so no macos-e2e and no windows-e2e; no macOS path, so no macos-tests')
    // The same change pushed to main runs every job, macos-tests with every file.
    const push = scope({ EVENT: 'push', BASE: base })
    expect(push.expect).toEqual(PUSHED)
    expect(push.files).toEqual([])
  })

  // worfy-dev-speed ticket 17: the push to main runs a changed test on macOS, Linux and Windows, so its
  // pull request does too. PR #2317 changed a test that passed on Linux and Windows and hung in the
  // push run on every system.
  it('a pull request that changes unit and contract test files and no macOS path runs macos-tests with those files alone, and names in changed-tests those whose changed lines hold a test', () => {
    const changed = ['test/contract/ci-workflow.test.ts', 'test/unit/plain.test.ts', 'test/unit/windows-only.test.ts']
    commitOnBase(['test/unit/windows-only.test.ts', 'test/unit/plain.test.ts', 'test/contract/ci-workflow.test.ts'], { 'test/unit/plain.test.ts': "it('is new', () => {})\n" })
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual(TESTS_ONLY)
    expect(pr.files).toEqual(changed)
    expect(pr.parts).toEqual(['1/1'])
    expect([pr.changed, pr.names]).toEqual(['test/unit/plain.test.ts', 'is new'])
    expect(pr.stdout).toContain('no app path, so no macos-e2e and no windows-e2e; no macOS path, so macos-tests runs only the 3 test files the pull request changes')
    // The other two hold no test: the note says so, as it does for a title on the line after `it(`.
    expect(pr.stdout).toContain('the changed lines of test/contract/ci-workflow.test.ts test/unit/windows-only.test.ts name no test, so linux-tests repeats none of it')
    // The same change pushed to main runs every file everywhere, and repeats nothing.
    const push = scope({ EVENT: 'push', BASE: base })
    expect(push.expect).toEqual(PUSHED)
    expect([push.files, push.changed, push.names]).toEqual([[], '', ''])
  })

  it('a pull request that changes a macOS path and a test file runs the macOS-only files and the changed one, each once', () => {
    commitOnBase(['src/main/menu.ts', 'test/unit/plain.test.ts', 'test/unit/mac-only.test.ts'], { 'test/unit/mac-only.test.ts': `${MAC_ONLY}it('on macOS', () => {})\n`, 'test/unit/plain.test.ts': "it('plain', () => {})\n" })
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.files).toEqual([...DARWIN_FILES, 'test/unit/plain.test.ts'])
    expect([pr.changed, pr.names]).toEqual(['test/unit/mac-only.test.ts test/unit/plain.test.ts', 'on macOS|plain'])
    expect(pr.stdout).toContain('src/main/menu.ts is a macOS path, so macos-tests runs the 2 macOS-only test files and the 1 test files the pull request changes')
  })

  it.each([
    ['a deleted test file', { 'test/unit/plain.test.ts': null }],
    ['a helper beside the test files', { 'test/unit/platform-helper.ts': 'export const x = 1\n' }],
    ['a file under test/unit that only ends like a test', { 'test/unit/notes.test.ts.md': 'x\n' }],
    ['a test of the Harness, which vitest does not run', { 'harness/hooks/tests/gate.test.mjs': 'x\n' }],
    ['an e2e spec file', { 'test/e2e/x.test.ts': 'x\n' }],
  ])('%s is no changed test file: no macos-tests, nothing to repeat', (_name, texts) => {
    commitTexts(texts)
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect?.['macos-tests']).toBe(false)
    expect([pr.files, pr.changed, pr.names]).toEqual([[], '', ''])
  })

  it('a changed test file whose name the shell would split: macos-tests runs every file, and nothing is repeated', () => {
    const odd = 'test/unit/two words.test.ts'
    commitOnBase([odd])
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect?.['macos-tests']).toBe(true)
    expect(pr.files).toEqual([])
    expect(pr.parts).toEqual(['1/3', '2/3', '3/3'])
    expect([pr.changed, pr.names]).toEqual(['', ''])
    expect(pr.stdout).toContain('a test file the pull request changes has a name the shell would split, so macos-tests runs every file')
  })

  it('names in changed-test-names the tests the diff adds or changes, as a pattern of vitest -t, and none of the tests it leaves alone', () => {
    const before = ["it('stays as it was', () => {", '  expect(1).toBe(1)', '})', '', "it('changes (a body) of 1.5 * 2', () => {", '  expect(2).toBe(2)', '})', ''].join('\n')
    const first = commitTexts({ 'test/unit/plain.test.ts': before })
    const after = before.replace('expect(2).toBe(2)', 'expect(3).toBe(3)') + ["it('is new', () => {})", ''].join('\n')
    commitTexts({ 'test/unit/plain.test.ts': after }, first)
    const pr = scope({ EVENT: 'pull_request', BASE: first })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.changed).toBe('test/unit/plain.test.ts')
    expect(pr.names).toBe('changes \\(a body\\) of 1\\.5 \\* 2|is new')
    const pattern = new RegExp(pr.names ?? '')
    expect(['changes (a body) of 1.5 * 2', 'is new'].every((title) => pattern.test(title))).toBe(true)
    expect(pattern.test('stays as it was')).toBe(false)
    expect(pr.stdout).not.toContain('name no test')
    // A change outside every test names none, and nothing is repeated; the note says so.
    commitTexts({ 'test/unit/plain.test.ts': `import { it } from 'vitest'\n${before}` }, first)
    const outside = scope({ EVENT: 'pull_request', BASE: first })
    expect([outside.changed, outside.names]).toEqual(['', ''])
    expect(outside.stdout).toContain('the changed lines of test/unit/plain.test.ts name no test, so linux-tests repeats none of it')
  })

  // The Harness shell test files run in steps of their own, which leave them out of a list
  // (WORFY_TEST_EXCLUDE): in macos-tests a list of one of them alone left vitest no file, and the job
  // failed with "No test files found".
  it('a changed Harness shell test file goes neither into macos-tests nor into the repeat, and the note says where it runs', () => {
    commitOnBase(['test/contract/harness-scripts-2.test.ts'], { 'test/contract/harness-scripts-2.test.ts': "it('is new', () => {})\n" })
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect?.['macos-tests']).toBe(false)
    expect([pr.files, pr.changed, pr.names]).toEqual([[], '', ''])
    expect(pr.stdout).toContain('test/contract/harness-scripts-2.test.ts: Harness shell tests, which run in their own steps on Linux and Windows, not in macos-tests and not again')
    // With a macOS path: the macOS-only files alone.
    commitOnBase(['src/main/menu.ts', 'test/contract/harness-scripts-2.test.ts'])
    const mac = scope({ EVENT: 'pull_request', BASE: base })
    expect(mac.status, mac.stderr).toBe(0)
    expect(mac.files).toEqual(DARWIN_FILES)
  })

  it('HARNESS_SCRIPTS_FILE names the Harness shell test files the jobs leave out of a list, and no other test file', () => {
    for (const file of HARNESS_SCRIPTS_FILES) expect(HARNESS_SCRIPTS_FILE.test(file), file).toBe(true)
    for (const file of ['test/contract/harness-scripts.test.ts', 'test/unit/harness-scripts-1.test.ts', 'test/contract/harness-scripts-1.test.ts.md', 'test/contract/harness-scripts-x.test.ts']) expect(HARNESS_SCRIPTS_FILE.test(file), file).toBe(false)
  })

  it('a pull request that changes a macOS-only test file runs macos-tests with the macOS-only files, and no e2e', () => {
    commitOnBase(['test/unit/mac-only.test.ts', 'test/remove.ts'], { 'test/unit/mac-only.test.ts': MAC_ONLY })
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual(TESTS_ONLY)
    expect(pr.files).toEqual(DARWIN_FILES)
  })

  it.each([
    // The Harness the app carries: the build copies it, the e2e tests install and run it.
    ['harness/bin/profile', withStandalone(APP_ONLY)],
    ['harness/agents/implementer.md', withStandalone(APP_ONLY)],
    ['harness/profiles/draft.schema.json', withStandalone(APP_ONLY)],
    ['harness/hooks/gate.mjs', withStandalone(APP_ONLY)],
    ['harness/evalsx/a.md', withStandalone(APP_ONLY)],
    // The parts of harness/ the build leaves out (HARNESS_NOT_BUNDLED): no macOS path.
    ['harness/bin/tests/profile.test.sh', withStandalone(NO_MACOS)],
    ['harness/hooks/tests/gate.test.mjs', withStandalone(NO_MACOS)],
    ['harness/evals/cases/a.json', withStandalone(NO_MACOS)],
    ['harness/evals-outcome/a.md', withStandalone(NO_MACOS)],
    // Scripts the macOS-only tests run on the real macOS: make-icons.test.ts with sips, hang-sample.test.ts with the ps of macOS.
    ['scripts/make-icons.mjs', TESTS_ONLY],
    ['scripts/hang-sample.mjs', TESTS_ONLY],
    ['scripts/agent-cost.mjs', NO_MACOS],
    ['scripts/ci-scope.mjs', TESTS_ONLY],
  ])('a pull request that changes %s asks for the macOS jobs that check it', (file, jobs) => {
    commitOnBase([file])
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual(jobs)
    expect(pr.files).toEqual(jobs['macos-tests'] ? DARWIN_FILES : [])
  })

  // A path named for macOS: the word darwin, mac, macos or osx as a folder or a part of a file name.
  it.each([
    ['src/main/darwin/dock.ts', APP_ONLY],
    ['src/main/menu-darwin.ts', APP_ONLY],
    ['src/main/macos/window.ts', APP_ONLY],
    ['src/renderer/MacOS.tsx', APP_ONLY],
    ['scripts/notarize-mac.mjs', NO_MACOS],
    ['scripts/osx_sign.sh', NO_MACOS],
    ['harness/bin/tests/mac.test.sh', withStandalone(NO_MACOS)],
  ])('a pull request that changes %s, a path named for macOS, runs macos-tests with the macOS-only files', (file, jobs) => {
    commitOnBase([file])
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual({ ...jobs, 'macos-tests': true })
    expect(pr.files).toEqual(DARWIN_FILES)
    expect(pr.stdout).toContain(`${file} is a macOS path, so macos-tests runs the 2 macOS-only test files`)
    // The same change pushed to main runs every job, macos-tests with every file.
    const push = scope({ EVENT: 'push', BASE: base })
    expect(push.expect).toEqual(PUSHED)
    expect(push.files).toEqual([])
  })

  // A path written by hand for each glob of MACOS_PATHS, one that no other macOS rule matches: a typo
  // in the glob makes its case red.
  const GLOB_EXAMPLES: Record<string, string> = {
    'build/**': 'build/icon.png',
    '**/*entitlements*': 'resources/app.entitlements.plist',
    '**/*notariz*': 'scripts/notarize.mjs',
    '**/*notaris*': 'tools/notarise-app.sh',
    'src/main/terminal/zsh/**': 'src/main/terminal/zsh/rc.d/10-history.zsh',
    'test/fixtures/eval-stub/**': 'test/fixtures/eval-stub/claude.cjs',
  }
  // Every path of MACOS_PATHS without a glob, and the example of each glob.
  const macosPaths = MACOS_PATHS.flatMap((row) => row.paths.map((glob) => [glob.includes('*') ? (GLOB_EXAMPLES[glob] ?? `no example for ${glob}`) : glob, row.why] as const))
  it('MACOS_PATHS: every glob has an example written by hand, which no other macOS rule matches', () => {
    const globs = MACOS_PATHS.flatMap((row) => row.paths.filter((path) => path.includes('*')))
    expect(Object.keys(GLOB_EXAMPLES).sort()).toEqual(globs.sort())
    const rules = MACOS_PATHS.flatMap((row) => row.paths)
    for (const [glob, example] of Object.entries(GLOB_EXAMPLES)) {
      expect(globRegExp(glob).test(example), `${example} is not matched by ${glob}`).toBe(true)
      expect(MACOS_NAME.test(example), `${example} is named for macOS`).toBe(false)
      const others = rules.filter((rule) => rule !== glob && globRegExp(rule).test(example))
      expect(others, `${example} is matched by other rules too`).toEqual([])
    }
  })
  it.each(macosPaths)('a pull request that changes %s (%s) runs macos-tests with the macOS-only files', (file) => {
    // ci.yml is rewritten here, so it packages the app (ciPackaging) and stays a macOS path.
    commitOnBase([file])
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect?.['macos-tests'], file).toBe(true)
    expect(pr.files).toEqual(DARWIN_FILES)
  })

  it('MACOS_PATHS: every row has a reason, and every path without a glob is a file of this repository', () => {
    expect(MACOS_PATHS.length).toBeGreaterThan(5)
    for (const row of MACOS_PATHS) {
      expect(row.why.length, row.paths.join(' ')).toBeGreaterThan(10)
      for (const path of row.paths.filter((glob) => !glob.includes('*'))) expect(existsSync(join(REPO, path)), path).toBe(true)
    }
  })

  it('leaves out of the app exactly the parts of harness/ that the build leaves out of its copy', () => {
    // electron.vite.config.ts: export const HARNESS_NOT_BUNDLED = [join('bin', 'tests'), …]
    const build = /HARNESS_NOT_BUNDLED = \[(.*)\]/.exec(readFileSync(join(REPO, 'electron.vite.config.ts'), 'utf8'))?.[1] ?? ''
    const built = build.split(/,\s*(?![^(]*\))/).map((item) => [...item.matchAll(/'([^']+)'/g)].map(([, part]) => part).join('/'))
    const listed = /HARNESS_NOT_BUNDLED = \[(.*)\]/.exec(readFileSync(SCOPE, 'utf8'))?.[1] ?? ''
    expect([...listed.matchAll(/'([^']+)'/g)].map(([, part]) => part)).toEqual(built)
    expect(built).toContain('bin/tests')
  })

  it('a pull request that adds a macOS-only test file runs it on macOS with the others', () => {
    const added = 'test/contract/new-mac.test.ts'
    commitOnBase([added], { [added]: `it.runIf(os.platform() === ${DARWIN})('x', () => {})\n` })
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.expect).toEqual({ ...NO_MACOS, 'macos-tests': true })
    expect(pr.files).toEqual([...DARWIN_FILES, added])
  })

  it('a pull request that changes a macOS-only test file whose name is not one for macOS runs macos-tests with it', () => {
    const guarded = 'test/unit/guarded.test.ts'
    commitOnBase([guarded], { [guarded]: MAC_ONLY })
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual(TESTS_ONLY)
    // test/unit first, then test/contract, each by name.
    expect(pr.files).toEqual([guarded, ...DARWIN_FILES])
    expect(pr.stdout).toContain(`${guarded} is a macOS path, so macos-tests runs the 3 macOS-only test files`)
  })

  it.each([
    // How the job runs vitest: a macOS path.
    ['vitest.config.ts', TESTS_ONLY],
    ['scripts/vitest-electron.mjs', TESTS_ONLY],
    // A module with code for macOS only, which a macOS-only test checks on the real macOS.
    ['src/main/menu.ts', { ...NO_PACKAGE, 'macos-tests': true }],
    ['src/main/terminal/zsh/rc.d/10-history.zsh', { ...NO_PACKAGE, 'macos-tests': true }],
    // The rest of the app: no macOS path.
    ['src/renderer/App.tsx', APP_ONLY],
    ['src/main/index.ts', APP_ONLY],
    ['src/preload/index.ts', APP_ONLY],
    ['src/shared/ipc/channels.ts', { ...APP_ONLY, mobile: true }],
    ['src/card-runtime/worfy-card.ts', APP_ONLY],
    // A module whose macOS branch takes the platform as an argument: Linux checks it.
    ['src/shared/shortcuts.ts', { ...APP_ONLY, mobile: true }],
  ])('a pull request that changes %s runs macos-tests only when it is a macOS path', (file, jobs) => {
    commitOnBase([file])
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual(jobs)
    expect(pr.files).toEqual(jobs['macos-tests'] ? DARWIN_FILES : [])
  })

  it.each([
    'test/e2e/canvas.spec.ts',
    'test/e2e/helpers.ts',
    'test/fixtures/worfy-mvp-epic/spec.md',
    'test/fixtures/agent-scripts/demo.jsonl',
    'test/quarantine/demo.json',
    'playwright.config.ts',
    'electron.vite.config.ts',
    'tsconfig.json',
    'tsconfig.web.json',
    'scripts/dev-bundle.ts',
    'scripts/build-version.ts',
    'scripts/ci-display.js',
    'scripts/e2e-shard.mjs',
    'test/e2e/timings.json',
  ])('a pull request that changes %s, which the e2e run builds or reads, runs macos-e2e', (file) => {
    commitOnBase([file])
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect?.['macos-e2e']).toBe(true)
  })

  it('every file outside test/e2e that the e2e tests import makes a pull request run macos-e2e', () => {
    const e2e = join(REPO, 'test', 'e2e')
    const imported = new Set<string>()
    for (const name of readdirSync(e2e, { recursive: true, encoding: 'utf8' })) {
      if (!/\.ts$/.test(name)) continue
      for (const [, from = ''] of readFileSync(join(e2e, name), 'utf8').matchAll(/from '(\.{1,2}\/[^']+)'/g)) {
        const path = relative(REPO, resolve(e2e, dirname(name), from)).split(sep).join('/')
        if (!path.startsWith('test/e2e/')) imported.add(/\.[cm]?[jt]sx?$/.test(path) ? path : `${path}.ts`)
      }
    }
    expect(imported.size).toBeGreaterThan(3)
    // Every import is an app path, read in this process. A run of the script for each of them (45 on
    // 65ff2437e), each with its git processes, ran past 45 s under the load of a full run on Windows
    // (worfy-polish 41); the script itself runs once, on a pull request that changes an import
    // outside src/, the folder the tests above already change.
    expect([...imported].filter((path) => !isAppPath(path))).toEqual([])
    const helper = [...imported].sort().find((path) => !path.startsWith('src/')) ?? ''
    commitOnBase([helper])
    expect(scope({ EVENT: 'pull_request', BASE: base }).expect?.['macos-e2e'], helper).toBe(true)
  })

  /**
   * The folders of test/fixtures that `entries` (files from the repository root) and every file they
   * import, at any depth, read; and each place that names a fixture in a way this cannot read (a name
   * in a variable), as "file: text". Comments are left out: a comment that names a fixture reads none.
   */
  function fixtureReads(entries: string[], root = REPO): { read: Set<string>; unread: string[] } {
    const texts = new Map<string, string>()
    const queue = [...entries]
    while (queue.length > 0) {
      const file = queue.pop() ?? ''
      if (texts.has(file)) continue
      const text = readFileSync(join(root, file), 'utf8')
        .replace(/(^|\s)\/\*[\s\S]*?\*\//g, '$1')
        .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
      texts.set(file, text)
      for (const [, from = ''] of text.matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g)) {
        const target = relative(root, resolve(root, dirname(file), from)).split(sep).join('/')
        const found = [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`].find((path) => /\.[cm]?[jt]sx?$/.test(path) && existsSync(join(root, path)))
        if (found !== undefined && !found.startsWith('..')) queue.push(found)
      }
    }
    const read = new Set<string>()
    const unread: string[] = []
    // A literal name, or anything else: a variable, a call, a template.
    const segment = (file: string, arg: string): void => {
      const literal = /^\s*['"]([\w.-]+)['"]\s*$/.exec(arg)
      if (literal?.[1] !== undefined) read.add(literal[1])
      else unread.push(`${file}: ${arg.trim()}`)
    }
    // The variables that hold the folder test/fixtures itself, in any file: join(…, 'fixtures') or a
    // path that ends in fixtures. An argument may be a call without arguments: app.getAppPath().
    const folderVars = new Set<string>()
    for (const text of texts.values()) {
      for (const [, name = ''] of text.matchAll(/\b(\w+)\s*=\s*(?:join|resolve)\((?:[^()]|\(\))*['"]fixtures['"]\s*\)/g)) folderVars.add(name)
      for (const [, name = ''] of text.matchAll(/\b(\w+)\s*=\s*['"`][^'"`\n]*\bfixtures\/?['"`]/g)) folderVars.add(name)
    }
    for (const [file, text] of texts) {
      // A path: test/fixtures/gh, ../fixtures/gh; with ${…} after fixtures/ the name is in a variable.
      for (const [, name = ''] of text.matchAll(/\bfixtures\/([\w.-]+)/g)) read.add(name)
      for (const [whole] of text.matchAll(/\bfixtures\/\$\{[^}]*\}/g)) unread.push(`${file}: ${whole}`)
      // Segments of a join: join(repoRoot, 'test', 'fixtures', 'gh'). 'fixtures' last is the folder itself: fine when a variable holds it.
      // A 'fixtures' outside a join or a resolve is no path (a commit message, say).
      for (const match of text.matchAll(/['"]fixtures['"]\s*(?:,([^,()]+)|\))/g)) {
        const before = text.slice(0, match.index)
        if (!/\b(?:join|resolve)\((?:[^()]|\(\))*$/.test(before)) continue
        if (match[1] !== undefined) segment(file, match[1])
        else if (!/\b\w+\s*=\s*(?:join|resolve)\((?:[^()]|\(\))*$/.test(before)) unread.push(`${file}: ${match[0]}`)
      }
      for (const name of folderVars) {
        for (const match of text.matchAll(new RegExp(`\\(\\s*${name}\\s*,([^,()]+)`, 'g'))) segment(file, match[1] ?? '')
        for (const match of text.matchAll(new RegExp(`\\$\\{${name}\\}/([\\w.-]+)`, 'g'))) read.add(match[1] ?? '')
      }
    }
    const fixtures = new Set(readdirSync(join(root, 'test', 'fixtures')))
    return { read: new Set([...read].filter((name) => fixtures.has(name))), unread }
  }

  /** The e2e files and the app: the files whose reads of test/fixtures the e2e tests see. */
  const e2eEntries = (): string[] =>
    ['test/e2e', 'src'].flatMap((folder) =>
      readdirSync(join(REPO, folder), { recursive: true, encoding: 'utf8' })
        .filter((name) => /\.[cm]?[jt]sx?$/.test(name))
        .map((name) => `${folder}/${name.split(sep).join('/')}`),
    )

  it('every fixture folder the e2e tests, their imports at any depth or the app read makes a pull request run macos-e2e', () => {
    const { read, unread } = fixtureReads(e2eEntries())
    // A name this cannot read: write the folder into the code as a literal, or into this test by hand.
    expect(unread, 'a fixture named by a variable: name the folder as a literal').toEqual([])
    expect([...read]).toEqual(expect.arrayContaining(['agent-scripts', 'browser', 'claude-home', 'e2e-shell', 'first-run-tools', 'gh', 'worfy-mvp-epic']))
    expect(read.has('eval-stub')).toBe(false)
    for (const name of read) {
      const path = `test/fixtures/${name}/changed.json`
      commitOnBase([path])
      expect(scope({ EVENT: 'pull_request', BASE: base }).expect?.['macos-e2e'], path).toBe(true)
    }
  })

  it('the look for fixture reads finds a folder under any variable, through an import two deep and in the app, and refuses a name in a variable', () => {
    const root = mkdtempSync(join(tmpdir(), 'worfy-fixture-reads-'))
    try {
      for (const name of ['qmd-stub', 'eval-stub']) mkdirSync(join(root, 'test', 'fixtures', name), { recursive: true })
      mkdirSync(join(root, 'test', 'e2e', 'deep'), { recursive: true })
      writeFileSync(join(root, 'test/e2e/a.spec.ts'), "import { b } from './deep/b'\nvoid b\n")
      writeFileSync(join(root, 'test/e2e/deep/b.ts'), "import { c } from '../../c'\nexport const b = c\n")
      // Two imports deep, the folder under a name of its own and a name in a comment, which reads nothing.
      writeFileSync(join(root, 'test/c.ts'), "const FIXTURE_DIR = join(root, 'test', 'fixtures')\n// test/fixtures/eval-stub\nexport const c = join(FIXTURE_DIR, 'qmd-stub')\n")
      writeFileSync(join(root, 'test/e2e/d.ts'), "export const d = (name: string) => join(root, 'fixtures', name)\n")
      const { read, unread } = fixtureReads(['test/e2e/a.spec.ts', 'test/e2e/d.ts'], root)
      expect([...read]).toEqual(['qmd-stub'])
      expect(unread).toEqual(['test/e2e/d.ts: name'])
      // The app reads one too: src/main/agent/app-registry.ts the scripts of the fake agent.
      expect(fixtureReads(['src/main/agent/app-registry.ts']).read.has('agent-scripts')).toBe(true)
    } finally {
      removeTestTree(root)
    }
  })

  /** The macOS-only test files ci-scope.mjs lists in `root`. */
  const darwinTests = (root: string): string[] =>
    execFileSync(scriptNode(), [SCOPE, '--darwin-tests'], { cwd: root, encoding: 'utf8' }).split('\n').filter((line) => line !== '')

  // Other ways to guard a test on macOS: a constant or a function named for the Mac in skipIf, runIf,
  // an if or a ?: — an isMac imported from a helper, which ci-scope.mjs cannot see through.
  const OTHER_GUARD = /(skipIf|runIf)\(\s*!?\s*\w*(mac|darwin)\w*\b|\bif\s*\(\s*!?\s*\w*(mac|darwin)\w*\s*[)&|]|\b\w*(mac|darwin)\w*\s*\?\s/i

  /** The test files of `root` that guard on macOS another way and that ci-scope.mjs does not list. */
  function unlisted(root: string): string[] {
    const listed = darwinTests(root)
    const found: string[] = []
    for (const folder of ['test/unit', 'test/contract']) {
      if (!existsSync(join(root, folder))) continue
      for (const name of readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })) {
        const path = `${folder}/${name.split(sep).join('/')}`
        if (/\.test\.tsx?$/.test(path) && OTHER_GUARD.test(readFileSync(join(root, path), 'utf8')) && !listed.includes(path)) found.push(path)
      }
    }
    return found.sort()
  }

  it('lists a test file that compares the other way round or switches on the platform', () => {
    const reversed = 'test/unit/reversed.test.ts'
    const switched = 'test/contract/switched.test.ts'
    commitOnBase([reversed, switched], {
      [reversed]: `if (${DARWIN} === process.platform) it('x', () => {})\n`,
      [switched]: `switch (process.platform) {\n  case ${DARWIN}:\n    it('x', () => {})\n}\n`,
    })
    // test/unit first, then test/contract, each by name.
    expect(darwinTests(repo)).toEqual(['test/unit/mac-only.test.ts', reversed, 'test/contract/mac-menu.test.tsx', switched])
  })

  it('the check of the test files finds a macOS guard that ci-scope.mjs does not list: an imported isMac', () => {
    const imported = 'test/unit/imported-mac.test.ts'
    const mac = 'isMac'
    commitOnBase([imported], { [imported]: `import { ${mac} } from './platform'\nit.runIf(${mac})('x', () => {})\n` })
    expect(unlisted(repo)).toEqual([imported])
  })

  it('every test file of this repository that guards on macOS is one ci-scope.mjs lists', () => {
    expect(darwinTests(REPO).length).toBeGreaterThan(10)
    expect(unlisted(REPO)).toEqual([])
  })

  // A macOS-only test file checks code on macOS: a pull request that changes that code must run it.
  it('every macOS-only test file of this repository is named in the reason of a MACOS_PATHS row, or checked otherwise with a reason', () => {
    const darwin = darwinTests(REPO)
    const byName = new Map(darwin.map((path) => [path.slice(path.lastIndexOf('/') + 1), path]))
    expect(byName.size, 'two macOS-only test files with one name').toBe(darwin.length)
    const named = new Set(MACOS_PATHS.flatMap((row) => [...row.why.matchAll(/[\w.-]+\.test\.tsx?/g)].map(([name]) => name)))
    // Every test a reason names is a macOS-only test file of this repository.
    for (const name of named) expect(byName.has(name), `${name} is named in MACOS_PATHS but is no macOS-only test file`).toBe(true)
    for (const [path, reason] of Object.entries(MACOS_TESTS_CHECKED_OTHERWISE)) {
      expect(darwin, `${path} is checked otherwise but is no macOS-only test file`).toContain(path)
      expect(reason.length, path).toBeGreaterThan(10)
    }
    const covered = (path: string) => named.has(path.slice(path.lastIndexOf('/') + 1)) || Object.hasOwn(MACOS_TESTS_CHECKED_OTHERWISE, path)
    expect(darwin.filter((path) => !covered(path))).toEqual([])
  })

  /**
   * The files under test/ but test files that `files` import with a static relative import (one
   * level deep), each with the test files that import it: from `root`, forward slashes.
   */
  function helpersOf(root: string, files: string[]): Map<string, string[]> {
    const helpers = new Map<string, string[]>()
    for (const file of files) {
      for (const [, from = ''] of readFileSync(join(root, file), 'utf8').matchAll(/^import\s[^;]*?\sfrom\s+'(\.{1,2}\/[^']+)'/gms)) {
        const bare = relative(root, resolve(root, dirname(file), from)).split(sep).join('/')
        const path = /\.[cm]?[jt]sx?$/.test(bare) ? bare : (['.ts', '.tsx', '.mjs', '.js', '/index.ts'].map((end) => `${bare}${end}`).find((name) => existsSync(join(root, name))) ?? bare)
        if (!path.startsWith('test/') || /\.test(?:\.tsx?)?$/.test(path)) continue
        helpers.set(path, [...(helpers.get(path) ?? []), file])
      }
    }
    return helpers
  }

  it('reads the relative imports of a test file, written on one line or on several, and resolves them to files', () => {
    const importer = 'test/unit/imports-helpers.test.ts'
    commitOnBase(['test/unit/one.ts', 'test/two.tsx', importer], {
      [importer]: "import { a } from './one'\nimport {\n  b,\n  c,\n} from '../two'\nimport { d } from '../../src/main/x'\nimport { e } from 'vitest'\nimport { f } from './other.test'\n",
    })
    expect([...helpersOf(repo, [importer]).keys()]).toEqual(['test/unit/one.ts', 'test/two.tsx'])
  })

  // A helper a macOS-only test imports changes what that test checks on macOS. The files of
  // MACOS_TESTS_CHECKED_OTHERWISE run their cases on Linux too, so their helpers are left out.
  it('every helper under test/ that a macOS-only test file imports is a macOS path', () => {
    const darwin = darwinTests(REPO).filter((path) => !Object.hasOwn(MACOS_TESTS_CHECKED_OTHERWISE, path))
    const helpers = helpersOf(REPO, darwin)
    expect(helpers.size).toBeGreaterThan(5)
    const missing = [...helpers].filter(([path]) => !isMacosPath(path, [])).map(([path, by]) => `${path} (imported by ${by.join(', ')})`)
    expect(missing).toEqual([])
  })

  it('a macOS-only test file whose name the shell would split: macos-tests runs every file', () => {
    const odd = 'test/unit/two words.test.ts'
    commitOnBase([odd, 'src/main/index.ts'], { [odd]: MAC_ONLY })
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.expect).toEqual(NO_PACKAGE)
    expect(pr.files).toEqual([])
    expect(pr.stdout).toContain('the macOS-only test files could not be listed, so macos-tests runs every file')
    expect(pr.parts).toEqual(['1/3', '2/3', '3/3'])
  })

  it.each([
    ['a base of zeros (a new branch)', '0000000000000000000000000000000000000000'],
    ['a base that does not exist', 'f'.repeat(40)],
    ['no base', ''],
  ])('runs every job, macos-package and macos-tests too, when the diff cannot be read: %s', (_name, missing) => {
    // A change of the app and no macOS path: with a readable diff a pull request skips macos-tests.
    commitOnBase(['docs/adr/0001-a.md', 'src/renderer/App.tsx'])
    expect(scope({ EVENT: 'pull_request', BASE: base }).expect).toEqual(APP_ONLY)
    for (const event of ['push', 'pull_request']) {
      const result = scope({ EVENT: event, BASE: missing })
      expect(result.status, result.stderr).toBe(0)
      expect(result.expect, event).toEqual(event === 'push' ? PUSHED : ALL)
      expect(result.files, event).toEqual([])
    }
  })

  it('names the base of the test files a pull request touches (tests-base); a push, a run by hand, documents only and no change leave it empty', () => {
    commitOnBase(['src/main/index.ts'])
    const pr = scope({ EVENT: 'pull_request', BASE: base })
    expect(pr.status, pr.stderr).toBe(0)
    expect(pr.testsBase).toBe(base)
    expect(pr.stdout).toContain(`\ntests: linux-tests and windows run the test files the diff touches since ${base}\n`)
    // The job changes names it HEAD^1; the output is the full commit, the same for every job of the run.
    expect(scope({ EVENT: 'pull_request', BASE: 'HEAD^1' }).testsBase).toBe(base)
    expect(scope({ EVENT: 'push', BASE: base }).testsBase).toBe('')
    expect(scope({ EVENT: 'workflow_dispatch', JOB: 'check' }).testsBase).toBe('')
    expect(scope({ EVENT: 'pull_request', BASE: '0000000000000000000000000000000000000000' }).testsBase).toBe('')
    commitOnBase(['docs/adr/0001-a.md'])
    expect(scope({ EVENT: 'pull_request', BASE: base }).testsBase).toBe('')
    commitOnBase([])
    expect(scope({ EVENT: 'pull_request', BASE: base }).testsBase).toBe('')
  })

  it('runs every job when no file changed', () => {
    commitOnBase([])
    const result = scope({ EVENT: 'pull_request', BASE: base })
    expect(result.status, result.stderr).toBe(0)
    expect(result.expect).toEqual(ALL)
  })

  it('a run by hand: job check runs lint and the Linux tests, job full-macos lint and the macOS jobs', () => {
    commitOnBase(['docs/adr/0001-a.md'])
    expect(scope({ EVENT: 'workflow_dispatch', JOB: 'check' }).expect).toEqual({ ...ONLY_LINT, 'linux-tests': true })
    const full = scope({ EVENT: 'workflow_dispatch', JOB: 'full-macos' })
    expect(full.expect).toEqual({ ...ONLY_LINT, 'macos-tests': true, 'macos-e2e': true, 'macos-package': true })
    expect(full.files).toEqual([])
  })

  it.each([
    ['an unknown job of a run by hand', { EVENT: 'workflow_dispatch', JOB: 'everything' }, /workflow_dispatch with job "everything"/],
    ['an event ci.yml does not have', { EVENT: 'pull_request_target', BASE: 'x' }, /event "pull_request_target"/],
    ['no event', {}, /event ""/],
  ])('refuses %s and writes no answer', (_name, env, reason) => {
    const result = scope(env)
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(reason)
    expect(result.expect).toBeUndefined()
  })
})

describe('scripts/ci-ok.mjs', () => {
  type Needs = Record<string, { result: string; outputs?: Record<string, string> }>

  const needs = (expect: Record<string, boolean>, results: Record<string, string>, changes = 'success'): Needs => ({
    changes: { result: changes, outputs: { expect: JSON.stringify(expect) } },
    ...Object.fromEntries(Object.entries(results).map(([name, result]) => [name, { result, outputs: {} }])),
  })

  const ok = (raw: string) => spawnSync(scriptNode(), [OK], { encoding: 'utf8', env: { ...process.env, NEEDS: raw } })

  const ALL = Object.fromEntries(DECIDED.map((name) => [name, true]))
  const ONLY_LINT = Object.fromEntries(DECIDED.map((name) => [name, name === 'lint-typecheck']))
  const results = (each: (name: string) => string) => Object.fromEntries(DECIDED.map((name) => [name, each(name)]))

  it('is green when every needed job succeeded', () => {
    const result = ok(JSON.stringify(needs(ALL, results(() => 'success'))))
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('windows: success (needed)')
  })

  it('is green when a change of documents skipped every job but lint-typecheck', () => {
    const result = ok(JSON.stringify(needs(ONLY_LINT, results((name) => (name === 'lint-typecheck' ? 'success' : 'skipped')))))
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('linux-tests: skipped (not needed)')
  })

  it('is green when a pull request with no build input skipped macos-package and the other jobs succeeded', () => {
    const result = ok(JSON.stringify(needs({ ...ALL, 'macos-package': false }, results((name) => (name === 'macos-package' ? 'skipped' : 'success')))))
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('macos-package: skipped (not needed)')
  })

  it('is green when a pull request that changes no app path skipped every macOS job and the other jobs succeeded', () => {
    const MACOS = ['macos-tests', 'macos-e2e', 'macos-package']
    const wanted = Object.fromEntries(DECIDED.map((name) => [name, !MACOS.includes(name)]))
    const result = ok(JSON.stringify(needs(wanted, results((name) => (MACOS.includes(name) ? 'skipped' : 'success')))))
    expect(result.status, result.stderr).toBe(0)
    for (const name of MACOS) expect(result.stdout).toContain(`${name}: skipped (not needed)`)
  })

  it.each([
    ['a needed macos-package failed', true, 'failure', /macos-package: failure, expected success/],
    ['a needed macos-package was skipped', true, 'skipped', /macos-package: skipped, expected success/],
    ['a macos-package that was not needed failed', false, 'failure', /macos-package: failure, expected skipped/],
  ])('is red when %s', (_name, needed, packageResult, reason) => {
    const result = ok(JSON.stringify(needs({ ...ALL, 'macos-package': needed }, results((name) => (name === 'macos-package' ? packageResult : 'success')))))
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(reason)
  })

  it.each([
    ['a failed job', ALL, (name: string) => (name === 'macos-e2e' ? 'failure' : 'success'), /macos-e2e: failure, expected success/],
    ['a cancelled job', ALL, (name: string) => (name === 'windows' ? 'cancelled' : 'success'), /windows: cancelled, expected success/],
    ['a needed job that was skipped', ALL, (name: string) => (name === 'linux-tests' ? 'skipped' : 'success'), /linux-tests: skipped, expected success/],
    ['a job that ran though not needed', ONLY_LINT, () => 'success', /linux-tests: success, expected skipped/],
  ])('is red on %s', (_name, expect_, each, reason) => {
    const result = ok(JSON.stringify(needs(expect_, results(each))))
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(reason)
  })

  // windows-e2e blocks like every other job since ten push runs on main in a row had it green.
  it.each(['failure', 'cancelled', 'skipped'])('is red when a needed windows-e2e ends %s', (windowsE2e) => {
    const result = ok(JSON.stringify(needs(ALL, results((name) => (name === 'windows-e2e' ? windowsE2e : 'success')))))
    expect(result.status).toBe(1)
    expect(result.stdout).toContain(`windows-e2e: ${windowsE2e} (needed)`)
    expect(result.stderr).toMatch(new RegExp(`windows-e2e: ${windowsE2e}, expected success`))
  })

  it('prints a green windows-e2e as any other green job', () => {
    const result = ok(JSON.stringify(needs(ALL, results(() => 'success'))))
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('windows-e2e: success (needed)\n')
  })

  it.each(['success', 'failure'])('is red when windows-e2e ran though the run did not need it (%s): the scope still holds', (windowsE2e) => {
    const result = ok(JSON.stringify(needs({ ...ALL, 'windows-e2e': false }, results((name) => (name === 'windows-e2e' ? windowsE2e : 'success')))))
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(new RegExp(`windows-e2e: ${windowsE2e}, expected skipped`))
  })

  // No job is left out of the verdict: a failure of any one of them turns ci-ok red.
  it.each(DECIDED)('is red when %s fails', (failed) => {
    const result = ok(JSON.stringify(needs(ALL, results((name) => (name === failed ? 'failure' : 'success')))))
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(new RegExp(`${failed}: failure, expected success`))
  })

  it('is red when the job changes did not succeed', () => {
    const result = ok(JSON.stringify(needs(ALL, results(() => 'skipped'), 'failure')))
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/changes: failure/)
  })

  it('is red when a job of the workflow is missing from the answer of ci-scope.mjs, or the other way round', () => {
    const extra = needs(ALL, { ...results(() => 'success'), 'new-job': 'success' })
    expect(ok(JSON.stringify(extra)).stderr).toMatch(/new-job: ci-ok needs it, but scripts\/ci-scope\.mjs does not name it/)
    const fewer = results(() => 'success')
    delete fewer.windows
    const missing = ok(JSON.stringify(needs(ALL, fewer)))
    expect(missing.status).toBe(1)
    expect(missing.stderr).toMatch(/windows: in "expect" of changes, but ci-ok does not need it/)
  })

  it.each([
    ['not JSON', 'nope', /NEEDS is not JSON/],
    ['empty', '', /NEEDS is not JSON/],
    ['without changes', JSON.stringify({ 'lint-typecheck': { result: 'success' } }), /no job "changes"/],
    ['with an answer of changes that is not JSON', JSON.stringify({ changes: { result: 'success', outputs: { expect: '' } } }), /"expect" of changes is not JSON/],
  ])('is red when NEEDS is %s', (_name, raw, reason) => {
    const result = ok(raw)
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(reason)
  })
})

// The free plan runs 5 macOS jobs at a time and a push to main asks for 8; with a run per merge they
// queued for hours (push run 47429696673: macos-e2e (1/3) waited 4 h 17 min) and pull requests waited
// behind them. Each macOS job of a push now has a concurrency group of its own across all pushes to
// main: one runs, the newest waits, and GitHub cancels an older waiting one when a newer push comes;
// ci-ok of the older run takes that cancel as superseded (worfy-dev-speed ticket 14).
describe('ci.yml: a push to main runs the macOS jobs of its newest commit, not of every commit', () => {
  const MAIN_GROUP: Record<string, string> = {
    'macos-tests': "${{ github.event_name == 'push' && github.run_attempt == '1' && format('ci-push-macos-tests-{0}', matrix.shard) || format('ci-{0}-macos-tests-{1}', github.run_id, matrix.shard) }}",
    'macos-e2e': "${{ github.event_name == 'push' && github.run_attempt == '1' && format('ci-push-macos-e2e-{0}', matrix.shard) || format('ci-{0}-macos-e2e-{1}', github.run_id, matrix.shard) }}",
    'macos-package': "${{ github.event_name == 'push' && github.run_attempt == '1' && 'ci-push-macos-package' || format('ci-{0}-macos-package', github.run_id) }}",
    'harness-standalone':
      "${{ github.event_name == 'push' && github.run_attempt == '1' && matrix.os == 'macos-latest' && 'ci-push-harness-standalone-macos' || format('ci-{0}-harness-standalone-{1}', github.run_id, matrix.os) }}",
  }

  it('gives each macOS job of a push a group across pushes, one per shard, that never cancels a running job', () => {
    for (const [name, group] of Object.entries(MAIN_GROUP)) {
      const block = under(job(name), '    concurrency:')
      expect(value(block, 'group'), name).toBe(group)
      // false: the running job ends with its verdict; only a waiting one gives way to a newer push.
      expect(value(block, 'cancel-in-progress'), name).toBe('false')
      expect(keys(block), name).toEqual(['group', 'cancel-in-progress'])
    }
  })

  it('leaves every other job without a group of its own: Linux and Windows run on every push', () => {
    for (const name of JOBS.filter((each) => !(each in MAIN_GROUP))) expect(job(name), name).not.toContain('    concurrency:')
  })

  it('a pull request, a run by hand and a rerun get a group of their own run, so nothing waits for them', () => {
    // The fallback of each group names the run: no two runs share it, so it never queues a job.
    for (const [name, group] of Object.entries(MAIN_GROUP)) expect(group, name).toMatch(/\|\| format\('ci-\{0\}-[a-z0-9-]+(-\{1\})?', github\.run_id(, matrix\.(shard|os))?\) \}\}$/)
    // A shard's push group names it: three shards of one push never wait for each other.
    for (const name of ['macos-tests', 'macos-e2e']) expect(MAIN_GROUP[name], name).toContain('matrix.shard')
  })

  it('ci-ok reads the tip of main and the jobs of its own run on a push, and hands them, the event and the commit to scripts/ci-ok.mjs', () => {
    const lines = job('ci-ok')
    expect(stepOf(lines, 'The tip of main now')).toEqual([
      'name: The tip of main now',
      'id: tip',
      "if: github.event_name == 'push'",
      'run: echo "sha=$(git ls-remote origin refs/heads/main | cut -f1)" >>"$GITHUB_OUTPUT"',
    ])
    // The REST API list of the run's jobs, the latest attempt of each, all of them on one page; a failed read leaves the
    // file missing or not JSON, and scripts/ci-ok.mjs keeps the cancel red.
    expect(stepOf(lines, 'The jobs of this run')).toEqual([
      'name: The jobs of this run',
      "if: github.event_name == 'push'",
      'env:',
      'GH_TOKEN: ${{ github.token }}',
      'run: gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?filter=latest&per_page=100" >"$RUNNER_TEMP/ci-jobs.json" || echo \'The jobs of this run cannot be read, so a cancelled macOS job stays red\'',
    ])
    expect(stepOf(lines, 'Every job the run needs succeeded')).toEqual([
      'name: Every job the run needs succeeded',
      'env:',
      'NEEDS: ${{ toJSON(needs) }}',
      'CI_EVENT: ${{ github.event_name }}',
      'CI_SHA: ${{ github.sha }}',
      'CI_MAIN_TIP: ${{ steps.tip.outputs.sha }}',
      'CI_JOBS_FILE: ${{ runner.temp }}/ci-jobs.json',
      'run: node scripts/ci-ok.mjs',
    ])
  })

  it('ci-ok alone may read the runs of Actions, for the jobs of its own run', () => {
    expect(under(job('ci-ok'), '    permissions:')).toEqual(['      contents: read', '      actions: read'])
    for (const name of JOBS.filter((each) => each !== 'ci-ok')) expect(job(name), name).not.toContain('    permissions:')
  })

  type Needs = Record<string, { result: string; outputs?: Record<string, string> }>
  const ALL = Object.fromEntries(DECIDED.map((name) => [name, true]))
  const needs = (results: Record<string, string>): Needs => ({
    changes: { result: 'success', outputs: { expect: JSON.stringify(ALL) } },
    ...Object.fromEntries(DECIDED.map((name) => [name, { result: results[name] ?? 'success', outputs: {} }])),
  })
  const SHA = 'a'.repeat(40)
  const NEWER = 'b'.repeat(40)
  const BEHIND = { CI_EVENT: 'push', CI_SHA: SHA, CI_MAIN_TIP: NEWER }
  const AT = '2026-12-13T10:00:00Z'
  type Part = Record<string, unknown>
  // A job that ran: a runner took it and it has steps. A job that hit its timeout-minutes ends cancelled too, after it ran.
  const ran = (name: string, conclusion: string): Part => ({
    name,
    status: 'completed',
    conclusion,
    started_at: AT,
    runner_id: 7,
    runner_name: 'GitHub Actions 7',
    steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success', number: 1 }],
  })
  // A job its group cancelled while it waited: no runner, no step. Its started_at is filled all the same.
  const waited = (name: string): Part => ({ name, status: 'completed', conclusion: 'cancelled', started_at: AT, runner_id: null, runner_name: null, steps: [] })
  // The names the REST API gives the parts of each job: `<job> (<matrix value>)`, the bare name with no matrix.
  const PARTS: Record<string, string[]> = {
    'macos-tests': ['macos-tests (1/3)', 'macos-tests (2/3)', 'macos-tests (3/3)'],
    'macos-e2e': ['macos-e2e (1/3)', 'macos-e2e (2/3)', 'macos-e2e (3/3)'],
    'macos-package': ['macos-package'],
    'harness-standalone': ['harness-standalone (ubuntu-26.04)', 'harness-standalone (macos-latest)', 'harness-standalone (windows-latest)'],
  }
  // The part of each job whose waiting job a newer push cancels in the cases below.
  const WAITED: Record<string, string> = { 'macos-tests': 'macos-tests (2/3)', 'macos-e2e': 'macos-e2e (1/3)', 'macos-package': 'macos-package', 'harness-standalone': 'harness-standalone (macos-latest)' }
  /** The REST API answer for the jobs of a run: every part of every job above green but those `parts` names. */
  const listOf = (parts: Record<string, Part> = {}, extra: Partial<{ total_count: number }> = {}): string => {
    const jobs = [ran('ci-ok', 'success'), ...Object.values(PARTS).flat().map((name) => parts[name] ?? ran(name, 'success'))]
    jobs[0] = { ...jobs[0], status: 'in_progress', conclusion: null }
    return JSON.stringify({ total_count: jobs.length, jobs, ...extra })
  }
  let scratch = ''
  let files = 0
  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'worfy-ci-ok-'))
  })
  afterAll(() => {
    removeTestTree(scratch)
  })
  /** ci-ok over these results; `jobs` is the text of the file CI_JOBS_FILE names (undefined: no such file). */
  const ok = (results: Record<string, string>, env: Record<string, string>, jobs?: string) => {
    const file = join(scratch, `jobs-${(files += 1)}.json`)
    if (jobs !== undefined) writeFileSync(file, jobs)
    return spawnSync(scriptNode(), [OK], { encoding: 'utf8', env: { ...process.env, CI_EVENT: '', CI_SHA: '', CI_MAIN_TIP: '', CI_JOBS_FILE: file, NEEDS: JSON.stringify(needs(results)), ...env } })
  }

  it.each(Object.keys(MAIN_GROUP))('ci-ok is green when %s of a push was cancelled before it started and main is at a newer commit now', (name) => {
    const part = WAITED[name] ?? ''
    const result = ok({ [name]: 'cancelled' }, BEHIND, listOf({ [part]: waited(part) }))
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain(`${name}: cancelled (needed; superseded: main is at bbbbbbbb now, and its push run runs ${name}; never started: ${part})`)
  })

  it.each(Object.keys(MAIN_GROUP))('ci-ok is red when %s of a push was cancelled after it started (its timeout-minutes), though main is at a newer commit', (name) => {
    const part = WAITED[name] ?? ''
    const result = ok({ [name]: 'cancelled' }, BEHIND, listOf({ [part]: ran(part, 'cancelled') }))
    expect(result.status).toBe(1)
    expect(result.stdout).toContain(`${name}: cancelled (needed; not superseded: ${part} was cancelled after it started`)
    expect(result.stderr).toMatch(new RegExp(`${name}: cancelled, expected success`))
  })

  it('ci-ok is red when one shard of macos-e2e waited and another ran into its timeout', () => {
    const result = ok({ 'macos-e2e': 'cancelled' }, BEHIND, listOf({ 'macos-e2e (1/3)': waited('macos-e2e (1/3)'), 'macos-e2e (3/3)': ran('macos-e2e (3/3)', 'cancelled') }))
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('macos-e2e: cancelled (needed; not superseded: macos-e2e (3/3) was cancelled after it started')
  })

  it.each([
    ['its list is missing', undefined],
    ['its list is empty', ''],
    ['its list is not JSON', '{"jobs": ['],
    ['the API answered an error', '{"message":"Resource not accessible by integration","status":"403"}'],
    ['its list holds fewer jobs than the run has', listOf({ 'macos-e2e (1/3)': waited('macos-e2e (1/3)') }, { total_count: 140 })],
    ['its list has no part of macos-e2e', JSON.stringify({ total_count: 1, jobs: [ran('ci-ok', 'success')] })],
    ['its list has the waited part without its runner fields', listOf({ 'macos-e2e (1/3)': { name: 'macos-e2e (1/3)', status: 'completed', conclusion: 'cancelled' } })],
    ['its list has the waited part with no step but a runner', listOf({ 'macos-e2e (1/3)': { ...waited('macos-e2e (1/3)'), runner_name: 'GitHub Actions 7' } })],
    ['its list has the waited part with no step but a runner id', listOf({ 'macos-e2e (1/3)': { ...waited('macos-e2e (1/3)'), runner_id: 7 } })],
    ['its list has the waited part with no step and no runner fields', listOf({ 'macos-e2e (1/3)': { name: 'macos-e2e (1/3)', status: 'completed', conclusion: 'cancelled', steps: [] } })],
    ['its list has the waited part with no step and no runner_id', listOf({ 'macos-e2e (1/3)': { name: 'macos-e2e (1/3)', status: 'completed', conclusion: 'cancelled', runner_name: null, steps: [] } })],
  ])('ci-ok is red on a cancelled macos-e2e of a push behind main when the jobs of the run cannot be told: %s', (_name, jobs) => {
    const result = ok({ 'macos-e2e': 'cancelled' }, BEHIND, jobs)
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('macos-e2e: cancelled (needed; not superseded: ')
    expect(result.stderr).toMatch(/macos-e2e: cancelled, expected success/)
  })

  it('ci-ok is red when CI_JOBS_FILE names no file at all', () => {
    const result = ok({ 'macos-e2e': 'cancelled' }, { ...BEHIND, CI_JOBS_FILE: '' }, listOf({ 'macos-e2e (1/3)': waited('macos-e2e (1/3)') }))
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/macos-e2e: cancelled, expected success/)
  })

  // needs.harness-standalone.result is one result for the three parts: a Linux or Windows failure is never superseded.
  it.each([
    ['its Linux part failed', 'cancelled', { 'harness-standalone (ubuntu-26.04)': ran('harness-standalone (ubuntu-26.04)', 'failure') }, 'harness-standalone (ubuntu-26.04): failure'],
    ['its Windows part failed', 'cancelled', { 'harness-standalone (windows-latest)': ran('harness-standalone (windows-latest)', 'failure') }, 'harness-standalone (windows-latest): failure'],
    ['its Linux part was cancelled before it started', 'cancelled', { 'harness-standalone (ubuntu-26.04)': waited('harness-standalone (ubuntu-26.04)') }, 'harness-standalone (ubuntu-26.04) was cancelled before it started, but has no group across pushes'],
  ])('ci-ok is red on harness-standalone of a push behind main, its macOS part cancelled while it waited, when %s', (_name, aggregate, parts, why) => {
    const result = ok({ 'harness-standalone': aggregate }, BEHIND, listOf({ 'harness-standalone (macos-latest)': waited('harness-standalone (macos-latest)'), ...parts }))
    expect(result.status).toBe(1)
    expect(result.stdout).toContain(`harness-standalone: cancelled (needed; not superseded: ${why})`)
    expect(result.stderr).toMatch(/harness-standalone: cancelled, expected success/)
  })

  it('ci-ok is red when harness-standalone ends failure, its macOS part cancelled while it waited and its Linux part failed', () => {
    const result = ok({ 'harness-standalone': 'failure' }, BEHIND, listOf({ 'harness-standalone (macos-latest)': waited('harness-standalone (macos-latest)'), 'harness-standalone (ubuntu-26.04)': ran('harness-standalone (ubuntu-26.04)', 'failure') }))
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/harness-standalone: failure, expected success/)
  })

  it('ci-ok is red when a job was cancelled though no part of it was: the list explains no cancel', () => {
    const result = ok({ 'macos-package': 'cancelled' }, BEHIND, listOf())
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('macos-package: cancelled (needed; not superseded: no part of macos-package was cancelled while it waited)')
  })

  it.each([
    ['main is still at this commit', { CI_EVENT: 'push', CI_SHA: SHA, CI_MAIN_TIP: SHA }],
    ['the tip of main is not known', { CI_EVENT: 'push', CI_SHA: SHA, CI_MAIN_TIP: '' }],
    ['the run is of a pull request', { CI_EVENT: 'pull_request', CI_SHA: SHA, CI_MAIN_TIP: NEWER }],
    ['the run is by hand', { CI_EVENT: 'workflow_dispatch', CI_SHA: SHA, CI_MAIN_TIP: NEWER }],
  ])('ci-ok is red on a cancelled macos-e2e that never started when %s', (_name, env) => {
    const result = ok({ 'macos-e2e': 'cancelled' }, env, listOf({ 'macos-e2e (1/3)': waited('macos-e2e (1/3)') }))
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/macos-e2e: cancelled, expected success/)
  })

  it.each([
    ['a cancelled job with no group across pushes', { windows: 'cancelled' }, /windows: cancelled, expected success/],
    ['a failed macOS job', { 'macos-tests': 'failure' }, /macos-tests: failure, expected success/],
    ['a failed job beside a superseded one', { 'macos-e2e': 'cancelled', 'linux-tests': 'failure' }, /linux-tests: failure, expected success/],
  ])('ci-ok is red on a push behind main with %s', (_name, results, reason) => {
    const result = ok(results, BEHIND, listOf({ 'macos-e2e (1/3)': waited('macos-e2e (1/3)') }))
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(reason)
  })
})

describe('ci.yml: the e2e jobs run the spec files and shards that scripts/ci-scope.mjs gives them', () => {
  it('the job changes hands on the spec files and the shards of both e2e jobs', () => {
    const outputs = under(job('changes'), '    outputs:')
    for (const name of ['e2e-files', 'macos-e2e-files', 'macos-e2e-shards', 'windows-e2e-shards']) expect(value(outputs, name), name).toBe(`\${{ steps.scope.outputs.${name} }}`)
  })

  it('the job changes exports every output that a later job reads, and scripts/ci-scope.mjs writes each of them', () => {
    // An output a job reads but changes does not export is always empty: an empty macos-e2e-files ran
    // every spec file in the one smoke shard (review of worfy-dev-speed ticket 01).
    const read = [...new Set([...code().join('\n').matchAll(/needs\.changes\.outputs\.([A-Za-z0-9_-]+)/g)].map((match) => match[1] ?? ''))].sort()
    expect(read).toEqual(expect.arrayContaining(['e2e-files', 'expect', 'macos-e2e-files', 'macos-e2e-shards', 'macos-tests-files', 'macos-tests-shards', 'tests-base', 'windows-e2e-shards']))
    const scratch = mkdtempSync(join(tmpdir(), 'worfy-ci-scope-outputs-'))
    try {
      const output = join(scratch, 'output')
      writeFileSync(output, '')
      const result = spawnSync(scriptNode(), [SCOPE], { cwd: REPO, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output, EVENT: 'push', JOB: '', BASE: '0000000000000000000000000000000000000000' } })
      expect(result.status, result.stderr).toBe(0)
      const written = readFileSync(output, 'utf8').split('\n').filter((line) => line !== '').map((line) => line.slice(0, line.indexOf('=')))
      const outputs = under(job('changes'), '    outputs:')
      for (const name of read) {
        expect(written, name).toContain(name)
        expect(value(outputs, name), name).toBe(`\${{ steps.scope.outputs.${name} }}`)
      }
    } finally {
      removeTestTree(scratch)
    }
  })

  it('each e2e job takes its matrix of shards from the job changes, every shard to its end', () => {
    for (const name of ['macos-e2e', 'windows-e2e']) {
      const strategy = under(job(name), '    strategy:')
      expect(value(strategy, 'fail-fast'), name).toBe('false')
      expect(under(strategy, '      matrix:'), name).toEqual([`        shard: \${{ fromJSON(needs.changes.outputs.${name}-shards) }}`])
      expect(job(name), name).toContain('          SHARD: ${{ matrix.shard }}')
    }
  })

  it('each e2e job hands the spec files to its run through env, empty for every spec file', () => {
    // macOS: the smoke list and the spec files of the macOS paths; Windows: the spec files the diff asks for.
    expect(job('macos-e2e')).toContain('          E2E_FILES: ${{ needs.changes.outputs.macos-e2e-files }}')
    expect(job('windows-e2e')).toContain('          E2E_FILES: ${{ needs.changes.outputs.e2e-files }}')
    // scripts/e2e-shard.mjs splits the files given by their measured time, and every spec file when none is given.
    expect(runs('macos-e2e')).toContain('node scripts/e2e-shard.mjs "$SHARD" $E2E_FILES')
    // Windows: PowerShell cuts the list on its spaces and drops the empty string an empty list leaves.
    expect(runs('windows-e2e')).toContain('$e2e = @(-split $env:E2E_FILES | Where-Object { $_ }); node scripts/e2e-shard.mjs --system windows $env:SHARD @e2e')
  })

  it('never edits the Playwright config to pick spec files: it is a file only the Windows PC checks', () => {
    const text = readFileSync(join(REPO, 'scripts', 'windows-verdict-scope.mjs'), 'utf8')
    expect(text).toContain("'playwright.config.ts',")
    expect(readFileSync(join(REPO, 'playwright.config.ts'), 'utf8')).not.toMatch(/E2E_FILES|e2e-specs/)
  })

  it('a push to main writes the full shards: three for macos-e2e, eight for windows-e2e, and no list of spec files', () => {
    const output = join(mkdtempSync(join(tmpdir(), 'worfy-ci-scope-push-')), 'output')
    try {
      writeFileSync(output, '')
      const result = spawnSync(scriptNode(), [SCOPE], { cwd: REPO, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: output, EVENT: 'push', JOB: '', BASE: '0000000000000000000000000000000000000000' } })
      expect(result.status, result.stderr).toBe(0)
      const text = readFileSync(output, 'utf8')
      expect(text).toContain('\ne2e-files=\n')
      expect(text).toContain('\nmacos-e2e-files=\n')
      expect(text).toContain('macos-e2e-shards=["1/3","2/3","3/3"]\n')
      expect(text).toContain('windows-e2e-shards=["1/8","2/8","3/8","4/8","5/8","6/8","7/8","8/8"]\n')
    } finally {
      removeTestTree(dirname(output))
    }
  })
})

describe('pnpm lint', () => {
  // The job lint-typecheck runs pnpm lint on every pull request; the privacy check of the tickets root is its last step.
  it('ends with the privacy check of what the change adds to the tickets root', () => {
    const lint = (JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { scripts: { lint: string } }).scripts.lint
    expect(lint.endsWith(' && node harness/bin/evidence-check --changed --root .scratch'), lint).toBe(true)
  })
})

// worfy-dev-speed ticket 17: which tests of a changed test file linux-tests runs again (changedTestNames
// of scripts/ci-scope.mjs). A test holds the lines from its `it(` to the line that closes it.
describe('scripts/ci-scope.mjs: changedTestNames, the tests a diff adds or changes', () => {
  const FILE = [
    "import { describe, expect, it } from 'vitest'", // 1
    '', // 2
    'function helper(): number {', // 3
    '  return 1', // 4
    '}', // 5
    '', // 6
    "describe('a group', () => {", // 7
    '  beforeEach(() => {})', // 8
    "  it('first (one) of 2.5 * x | y', () => {", // 9
    '    expect(helper()).toBe(1)', // 10
    '  })', // 11
    '', // 12
    '  const between = 2', // 13
    '', // 14
    '  it.each([', // 15
    "    ['a', 1],", // 16
    "    ['b', 2],", // 17
    "  ])('row %s gives %d', (name, n) => {", // 18
    '    expect(name).toBeTruthy()', // 19
    '  })', // 20
    "  it.skipIf(process.platform === 'win32')(\"it's double\", () => {})", // 21
    '  it(`a template ${between} with $name`, () => {', // 22
    '    expect(between).toBe(2)', // 23
    '  })', // 24
    "  test('escaped \\'quote\\'', () => {})", // 25
    '})', // 26
    '', // 27
  ].join('\n')

  it.each([
    ['a line of the body', [10], ['first \\(one\\) of 2\\.5 \\* x \\| y']],
    ['the line that closes the test', [11], ['first \\(one\\) of 2\\.5 \\* x \\| y']],
    ['the line of its title', [9], ['first \\(one\\) of 2\\.5 \\* x \\| y']],
    ['a row of the table of it.each', [16], ['row .* gives .*']],
    ['the opening of it.each', [15], ['row .* gives .*']],
    ['a test on one line, in double quotes, with skipIf', [21], ["it's double"]],
    ['a template literal with an expression and a $ name', [23], ['a template .* with .*']],
    ['a title with escaped quotes', [25], ["escaped 'quote'"]],
    ['two tests', [19, 10], ['first \\(one\\) of 2\\.5 \\* x \\| y', 'row .* gives .*']],
    ['an import', [1], []],
    ['a helper above the tests', [4], []],
    ['a hook of the describe', [8], []],
    ['a line between two tests', [13], []],
    ['the end of the describe', [26], []],
    ['a blank line after a test', [12], []],
  ])('%s', (_name, lines, names) => {
    expect(changedTestNames(FILE, lines)).toEqual(names)
  })

  it('a new file names every test, and each pattern matches its title as vitest fills it in', () => {
    const lines = FILE.split('\n').map((_line, at) => at + 1)
    const names = changedTestNames(FILE, lines)
    expect(names).toHaveLength(5)
    const titles = ['first (one) of 2.5 * x | y', 'row a gives 1', "it's double", 'a template 2 with x', "escaped 'quote'"]
    for (const [at, title] of titles.entries()) expect(new RegExp(names[at] ?? '').test(title), title).toBe(true)
    // `.` and `*` are themselves, not any character.
    expect(new RegExp(names[0] ?? '').test('first (one) of 2x5  x | y')).toBe(false)
  })

  it('a template literal whose expression holds braces one level deep is one hole', () => {
    const names = changedTestNames('it(`calls ${run({ times: 2 })} in ${where}`, () => {})', [1])
    expect(names).toEqual(['calls .* in .*'])
    expect(new RegExp(names[0] ?? '').test('calls 2 in a row')).toBe(true)
  })

  // The repeat of PR #3171 ran every test of its changed files ten times: `'%s'` of an it.each became
  // `.*`, and a test that was not safe to repeat failed 18 times.
  it('a title of placeholders alone names no test: its pattern would match every test of every file', () => {
    const table = ['  it.each([', "    ['a', 1],", "  ])('%s', (name) => {", '    expect(name).toBeTruthy()', '  })'].join('\n')
    expect(changedTestNames(table, [2, 3, 4])).toEqual([])
    expect(changedTestNames('it(`${name}`, () => {})', [1])).toEqual([])
    expect(changedTestNames("it('%s %d', () => {})", [1])).toEqual([])
    // A placeholder beside text still names its test.
    expect(changedTestNames("it('%s gives', () => {})", [1])).toEqual(['.* gives'])
  })

  it('a title on the line after `it(` is not read: the file names no test, and the note of ci-scope says so', () => {
    expect(changedTestNames(['it(', "  'a long title',", '  () => {},', ')'].join('\n'), [1, 2, 3, 4])).toEqual([])
  })
})

// The repeat step of linux-tests reads vitest's JSON report: a title read wrong matches no test, vitest
// skips the file and exits 0, and the step would pass having repeated nothing.
describe('scripts/ci-scope.mjs --repeated: the step that repeats the changed tests fails when -t matched no test of a file', () => {
  const test = (title: string, ancestorTitles: string[] = [], status = 'skipped') => ({ ancestorTitles, title, status })
  const REPORT = {
    testResults: [
      { name: '/r/test/unit/a.test.ts', assertionResults: [test('first', ['a group'], 'passed'), test('other')] },
      // Matched, but skipped on this system (skipIf): -t still matched it.
      { name: '/r/test/unit/b.test.ts', assertionResults: [test('only on Windows', ['b'])] },
      { name: '/r/test/unit/c.test.ts', assertionResults: [test('a title of c'), test('another')] },
    ],
  }

  it.each([
    ['every file has a test -t matches', '^a group > first$|only on Windows|a title of c', []],
    ['the titles of the describes and the test joined by " > ", as vitest matches them', 'a group > first|on Windows|of c', []],
    ['a file none of whose tests -t matches', 'a group > first|only on Windows|a title read wrong', ['/r/test/unit/c.test.ts']],
    ['the describe and the test joined by a space, which vitest does not match', 'a group first|only on Windows|of c', ['/r/test/unit/a.test.ts']],
  ])('%s', (_name, pattern, unmatched) => {
    expect(unmatchedFiles(REPORT, pattern)).toEqual(unmatched)
  })

  it('a shard that got no file has nothing to match', () => {
    expect(unmatchedFiles({ testResults: [] }, 'x')).toEqual([])
  })

  it('exits 1 and names the file when -t matched no test of it, 0 when it matched one of each, 1 when the report cannot be read', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ci-scope-repeated-'))
    try {
      const report = join(dir, 'repeated.json')
      writeFileSync(report, JSON.stringify(REPORT))
      const run = (...args: string[]) => spawnSync(scriptNode(), [SCOPE, '--repeated', ...args], { encoding: 'utf8' })
      const red = run(report, 'a group > first|only on Windows')
      expect(red.status, red.stderr).toBe(1)
      expect(red.stderr).toContain('ci-scope: -t matched no test of /r/test/unit/c.test.ts, so none of it was repeated')
      const green = run(report, 'first|Windows|of c')
      expect([green.status, green.stderr]).toEqual([0, ''])
      const missing = run(join(dir, 'none.json'), 'x')
      expect(missing.status).toBe(1)
      expect(missing.stderr).toContain('ci-scope: the report of the repeated tests could not be read')
    } finally {
      removeTestTree(dir)
    }
  })
})

describe('ci.yml: linux-tests runs the tests a pull request adds or changes ten times (worfy-dev-speed ticket 17)', () => {
  const REPEAT = 'Run the changed tests again, one shard'
  const RUN = [
    'pnpm test "--shard=$SHARD" --repeats 9 -t "$NAMES" --reporter=default --reporter=github-actions --reporter=json "--outputFile.json=$RUNNER_TEMP/repeated.json"',
    'node scripts/ci-scope.mjs --repeated "$RUNNER_TEMP/repeated.json" "$NAMES"',
  ]

  it('runs after the shard and the Harness shell tests, only when the diff changes a test, with the files and the -t pattern of the job changes', () => {
    const lines = job('linux-tests')
    expect(stepOf(lines, REPEAT)).toEqual([
      `name: ${REPEAT}`,
      "if: needs.changes.outputs.changed-test-names != ''",
      'env:',
      'SHARD: ${{ matrix.shard }}',
      'WORFY_TEST_FILES: ${{ needs.changes.outputs.changed-tests }}',
      `WORFY_TEST_EXCLUDE: ${HARNESS_SCRIPTS_FILES.join(' ')}`,
      'NAMES: ${{ needs.changes.outputs.changed-test-names }}',
      "WORFY_TESTS_BY_NAME: 'yes'",
      'run: |',
      ...RUN,
    ])
    const order = ['- name: Run unit and contract tests, one shard', '- name: Run the Harness shell tests, one part', `- name: ${REPEAT}`].map((line) => lines.findIndex((l) => l.trim() === line))
    expect(order.every((at, i) => at > -1 && (i === 0 || at > (order[i - 1] ?? 0))), order.join(' ')).toBe(true)
    for (const name of ['changed-tests', 'changed-test-names']) expect(value(under(job('changes'), '    outputs:'), name), name).toBe(`\${{ steps.scope.outputs.${name} }}`)
  })

  it('hands the pattern to vitest and to the check as one argument, backticks, $ and spaces as they are, and checks only after a green run', () => {
    const stub = (name: string, code: number) => `${name}() { printf "${name}"; printf " <%s>" "$@"; printf "\\n"; return ${code}; }`
    const names = 'a `plugin enable` of $HOME \\(x\\)|two words'
    const env = { ...process.env, SHARD: '2/3', NAMES: names, RUNNER_TEMP: '/t' }
    const result = spawnSync(gitBash(), ['-e', '-c', [stub('pnpm', 0), stub('node', 0), ...RUN].join('\n')], { encoding: 'utf8', env })
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0)
    expect(result.stdout.trim().split('\n')).toEqual([
      `pnpm <test> <--shard=2/3> <--repeats> <9> <-t> <${names}> <--reporter=default> <--reporter=github-actions> <--reporter=json> <--outputFile.json=/t/repeated.json>`,
      `node <scripts/ci-scope.mjs> <--repeated> </t/repeated.json> <${names}>`,
    ])
    // A red run stops the step before the check (GitHub runs the step with `bash -e`), and a red check fails it.
    const red = spawnSync(gitBash(), ['-e', '-c', [stub('pnpm', 1), stub('node', 0), ...RUN].join('\n')], { encoding: 'utf8', env })
    expect([red.status, red.stdout.includes('node <')]).toEqual([1, false])
    const unmatched = spawnSync(gitBash(), ['-e', '-c', [stub('pnpm', 0), stub('node', 1), ...RUN].join('\n')], { encoding: 'utf8', env })
    expect(unmatched.status).toBe(1)
  })
})

// worfy-dev-speed ticket 17: with `node-version: 24` the runner image chose the patch, and Node 24.23.0
// came with an image, not a pull request: three code pushes to main in a row failed on a test their
// pull requests had passed (worfy-polish 237).
describe('ci.yml and windows-tests.yml: every setup-node step installs the one exact Node of .nvmrc', () => {
  it('.nvmrc names one exact version, and every setup-node step reads it and names no version of its own', () => {
    // One line: a Windows checkout ends it with \r\n (core.autocrlf), which setup-node reads as well.
    expect(readFileSync(join(REPO, '.nvmrc'), 'utf8')).toMatch(/^\d+\.\d+\.\d+\r?\n$/)
    for (const file of [WORKFLOW, WINDOWS_TESTS]) {
      const lines = codeOf(file)
      const steps = lines.flatMap((line, at) => (/^\s*- uses: actions\/setup-node@/.test(line) ? [at] : []))
      expect(steps.length, file).toBeGreaterThan(0)
      for (const at of steps) {
        const step = lines[at] ?? ''
        const body: string[] = []
        for (const line of lines.slice(at + 1)) {
          if (indent(line) <= indent(step)) break
          body.push(line.trim())
        }
        expect(body, `${file}:${step}`).toContain('node-version-file: .nvmrc')
        expect(body.filter((line) => /^node-version\s*:/.test(line)), `${file}:${step}`).toEqual([])
      }
    }
  })
})
