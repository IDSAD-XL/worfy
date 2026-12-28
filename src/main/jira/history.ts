// The past changes of a Project for Research (worfy-jira ticket 05): from `git log` of its folder, what each change was
// called, when it came, and how many lines of source code and of tests it changed. The model takes its ranges from this
// table, and the code the ratio of tests (testsOf in src/shared/jira/scoping.ts).
//
// Git only reads (src/main/changes/git.ts), and fetches nothing a partial clone lacks. It has a bound on the changes, the
// time and the output; what came before the bound is used. The output is read in turns, so main never stands still
// (ADR-0116). A Project without git, or git that fails, gives an empty table: Research goes on without it.
import { spawn } from 'node:child_process'
import { setImmediate as turn } from 'node:timers/promises'
import { isLockFile } from '../../shared/changes/parse'
import type { PastChange } from '../../shared/jira/scoping'
import { changesGitRunner, type SpawnGit } from '../changes/git'

/** The most changes read, the last ones. */
export const MAX_CHANGES = 400
/** How long git may run. */
const GIT_LIMIT_MS = 20_000
/** The most git may print: a change of 100 000 files is no measure for an epic. */
const MAX_BYTES = 8 * 1024 * 1024
/** How long the reading goes on before other work gets its turn. */
const TURN_MS = 50
/** A longer title is left out, not cut: Masking knows a value only whole. */
const MAX_TITLE = 300

/** A program or its form (evals of the trials, report 08): what is in none of these counts as neither source nor test. */
const CODE = /\.(?:[jt]sx?|[cm][jt]s|vue|svelte|java|kts?|scala|groovy|py[ix]?|go|rs|rb|php|cs|swift|m|mm|c|cc|cpp|cxx|cu|h|hh|hpp|hxx|inl|sh|bash|zsh|ps1|cmake|proto|thrift|css|s[ac]ss|less|html|sql|g4|feature|ftl|ipynb|y|l|dart|ex|exs|erl|hs|lua|pl|r|jl|clj)$/iu
const CODE_NAMES = /^(?:CMakeLists\.txt|Dockerfile.*|Makefile)$/u
const TEST_FOLDERS = new Set(['test', 'tests', 'testing', 'testutil', 'testutils', '__tests__', 'spec', 'specs', 'e2e', 'integration-test', 'integration-tests', 'integration_test', 'integration_tests', 'integrationtest', 'testfixtures', 'system_test', 'system_tests', 'testdata', 'test-data', 'fixtures', 'cypress'])
const TEST_NAMES = /(?:^test_[^/]*\.py|^conftest\.py|[-_](?:i?test|itest)(?:-base|-util)?\.(?:go|py|cc|cpp|h|rb|exs)|_spec\.rb|\.(?:test|spec)\.[cm]?[jt]sx?|\.(?:feature|test)|(?:Tests?|TestCase|IT|Suite|Spec|TestBase|TestUtils?)\.(?:java|kt|scala|groovy|cs|swift|cpp|h|cc)|^Test[A-Z][^/]*\.java)$/u
const NOT_OURS = new Set(['node_modules', 'vendor', 'third_party', 'thirdparty', 'generated', 'dist', 'doc', 'docs'])
const NOT_OURS_NAMES = /\.min\.(?:js|css)$/u

/** What the lines of the file at `path` count as; null for neither: documents, data, lock files, code of others. */
export function kindOf(path: string): 'source' | 'tests' | null {
  const folders = path.split('/')
  const name = folders.pop() ?? ''
  if (isLockFile(path) || NOT_OURS_NAMES.test(name) || folders.some((folder) => NOT_OURS.has(folder))) return null
  if (TEST_NAMES.test(name)) return 'tests'
  if (!CODE.test(name) && !CODE_NAMES.test(name)) return null
  return folders.some((folder) => TEST_FOLDERS.has(folder.toLowerCase())) ? 'tests' : 'source'
}

/** The parents are there to tell a change that has none. \x01 before a change, \x1f between its parts; `-z` puts a \0 after each part of the list, and git keeps none in a title. */
const FORMAT = '%x01%h%x1f%cs%x1f%p%x1f%s'
/** Of a merge what it brought to the branch: a pull request is one change, however many commits it had. */
const LOG = ['log', '-z', '--first-parent', '--diff-merges=first-parent', '-M', '--numstat', `--max-count=${MAX_CHANGES}`, `--format=${FORMAT}`, 'HEAD', '--', '.']

/** `LOG` as rows; `whole`: git printed all of it. Of the last change of a part some files may lack, so it is left out. */
export async function rowsOf(output: string, whole: boolean): Promise<PastChange[]> {
  if (output === '') return []
  const rows: PastChange[] = []
  let since = performance.now()
  const rest = async (): Promise<void> => {
    if (performance.now() - since < TURN_MS) return
    await turn()
    since = performance.now()
  }
  // The first change has no other before it.
  const changes = output.slice(1).split('\0\x01')
  if (!whole) changes.pop()
  for (const change of changes) {
    const headEnd = change.indexOf('\0')
    const [commit = '', date = '', parents = '', title = ''] = (headEnd === -1 ? change : change.slice(0, headEnd)).split('\x1f')
    // With no change before it, it counts as adding the whole repository: the first one, and in a shallow clone the last that was fetched.
    if (parents === '') continue
    const row: PastChange = { commit, date, source: 0, tests: 0, title: title.length > MAX_TITLE ? '(a long title)' : title }
    // A renamed file has three fields: its counts with no name, the old name, the new one.
    const fields = headEnd === -1 ? [] : change.slice(headEnd + 1).split('\0')
    for (let at = 0; at < fields.length; at++) {
      const [, added = '', deleted = '', name = ''] = /^\n?(\d+|-)\t(\d+|-)\t(.*)$/su.exec(fields[at] ?? '') ?? []
      if (added === '') continue
      const path = name === '' ? (fields[(at += 2)] ?? '') : name
      const kind = kindOf(path)
      if (kind !== null && added !== '-') row[kind] += Number(added) + Number(deleted)
      if (at % 100 === 0) await rest()
    }
    rows.push(row)
    await rest()
  }
  return rows
}

/** The last changes of the branch that is checked out in `folder`, the newest first. Never throws; `signal` stops git. */
export async function pastChanges(folder: string, signal: AbortSignal, start: SpawnGit = spawn): Promise<PastChange[]> {
  const git = changesGitRunner('git', (command, args, options) => start(command, args, { ...options, signal, env: { ...options.env, GIT_NO_LAZY_FETCH: '1' } }))
  const { code, stdout } = await git(folder, LOG, { timeoutMs: GIT_LIMIT_MS, maxBytes: MAX_BYTES })
  // Stopped at a bound, git has no code, and what it printed holds. Any other end is a failure.
  if (signal.aborted || (code !== 0 && code !== null)) return []
  return rowsOf(stdout, code === 0)
}
