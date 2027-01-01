// The runs of the paid evals (pnpm eval:harness, eval:outcome, eval:pilot, eval:review) start without the variables
// worfy gives its own Sessions (worfy-polish ticket 257): SESSION_VARIABLES of scripts/eval-run-env.mjs, which cleanEnv
// takes out, names each of them. This test finds a new one: it reads every source file of src/main and src/shared with
// the TypeScript parser and lists the names WORFY_* the code can set — a string constant, a key of an object literal,
// the target of an assignment. Each is in SESSION_VARIABLES, or in NOT_OF_A_SESSION below with who gets it.
//
// Not covered: a name built at run time (`WORFY_${…}`), and a variable of another prefix (TMPDIR, GH_TOKEN, GIT_*; the
// list has GIT_CONFIG_PARAMETERS and GIT_NO_LAZY_FETCH, named in harness-evals-outcome.test.ts).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const REPO = join(import.meta.dirname, '..', '..')
const NAME = /^WORFY_[A-Z0-9_]+$/

/** The names the code sets that no Session gets, each with the process it is for. */
const NOT_OF_A_SESSION: Readonly<Record<string, string>> = {
  // The second worfy of a check, whose Sessions run on the stand-in agent.
  ...Object.fromEntries(
    [
      'AGENT', 'AGENT_SCRIPT', 'AGENT_SCRIPTS', 'ASSISTANT_OFFER_AUTO', 'CHECK_COPY', 'CLAUDE', 'CLAUDE_HOME', 'CODEX', 'DATA_DIR', 'FIRST_RUN_AUTO',
      'GETTING_STARTED_AUTO', 'GH', 'KEEP_PAINTING', 'LINK_BONJOUR', 'LINK_HOST', 'OPEN_ON', 'QUIET_WINDOWS', 'TAILSCALE',
    ].map((name) => [`WORFY_${name}`, 'the second worfy of a check (src/main/acceptance/check-copy-env.ts)']),
  ),
  WORFY_CODEX_SCRIPTS: 'the fake Codex of the tests (src/main/vendors/codex/launch.ts)',
  WORFY_GIT_TOKEN: "one git command of worfy's own over the network, under the GitHub account of the Project (src/main/github/account-git.ts)",
  WORFY_PROCESS_IDS: 'the PowerShell that reads the processes on Windows (src/main/claude-home/registry.ts)',
  WORFY_REGISTRY_HIVE: 'the PowerShell that reads the registry on Windows (src/main/agent/env.ts)',
  WORFY_REGISTRY_STAND_IN: 'only read: the registry of an e2e sandbox (src/main/agent/env.ts)',
  WORFY_REGISTRY_SUBKEY: 'the PowerShell that reads the registry on Windows (src/main/agent/env.ts)',
  WORFY_RUN_COMMAND: 'the shell of a Terminal (src/main/terminal/pty.ts)',
  WORFY_SHELL_NONCE: 'the shell of a Terminal (src/main/terminal/shell-integration.ts)',
  WORFY_STABLE_PREBUILT: 'the script that installs an update of worfy (src/main/update/restart.ts)',
  WORFY_STARTUP_DIALOG: 'only read: how worfy shows a failed start (src/main/startup-failure.ts)',
  WORFY_UPDATE_API: "worfy's own client of the update check (src/main/ipc/update.ts)",
  WORFY_USER_ZDOTDIR: 'the shell of a Terminal (src/main/terminal/shell-integration.ts)',
}

/** The names WORFY_* a source text can set; a comment and a plain read (`env.WORFY_X`, `env['WORFY_X']`) do not count. */
function namesSet(text: string, file = 'source.ts'): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const names = new Set<string>()
  const add = (name: string): void => void (NAME.test(name) && names.add(name))
  // Any assignment: `=`, and `??=` or `||=`, which set a name that has no value yet.
  const assigned = (node: ts.Node): boolean =>
    ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      const read = ts.isElementAccessExpression(node.parent) && !assigned(node.parent)
      if (!read) add(node.text)
    } else if (ts.isPropertyAccessExpression(node) && assigned(node)) add(node.name.text)
    else if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && ts.isIdentifier(node.name)) add(node.name.text)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return [...names].sort()
}

/** The names WORFY_* the code under src/main and src/shared can set. */
function namesOfTheApp(): string[] {
  const names = new Set<string>()
  for (const folder of [join(REPO, 'src', 'main'), join(REPO, 'src', 'shared')]) {
    for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile() || !/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(entry.name)) continue
      const text = readFileSync(join(entry.parentPath, entry.name), 'utf8')
      if (text.includes('WORFY_')) for (const name of namesSet(text, entry.name)) names.add(name)
    }
  }
  return [...names].sort()
}

describe('the variables worfy gives its Sessions and the eval runs', () => {
  it('finds a name in a constant, an object key and an assignment, and none in a comment or a read', () => {
    expect(namesSet("export const NEW_VARIABLE = 'WORFY_NEW'")).toEqual(['WORFY_NEW'])
    expect(namesSet("const env = { ...base, WORFY_KEY: '1', ['WORFY_COMPUTED']: '1', 'WORFY_QUOTED': '1' }")).toEqual(['WORFY_COMPUTED', 'WORFY_KEY', 'WORFY_QUOTED'])
    expect(namesSet("env.WORFY_DOT = '1'; env['WORFY_BRACKET'] = '1'")).toEqual(['WORFY_BRACKET', 'WORFY_DOT'])
    expect(namesSet("env.WORFY_NULLISH ??= '1'; env['WORFY_OR'] ||= '1'")).toEqual(['WORFY_NULLISH', 'WORFY_OR'])
    expect(namesSet("// WORFY_COMMENT=1\nif (env.WORFY_READ === '1' || env['WORFY_READ_TOO']) throw new Error('WORFY_TEXT is set')")).toEqual([])
  })

  it('has every one of them in SESSION_VARIABLES: a new name in src/main goes there, or into NOT_OF_A_SESSION with its reason', async () => {
    const { SESSION_VARIABLES } = (await import(pathToFileURL(join(REPO, 'scripts', 'eval-run-env.mjs')).href)) as { SESSION_VARIABLES: string[] }
    const names = namesOfTheApp()
    expect(SESSION_VARIABLES.filter((name) => name.startsWith('WORFY_')).sort()).toEqual(names.filter((name) => !(name in NOT_OF_A_SESSION)))
    // Nothing stays in NOT_OF_A_SESSION after the code stopped naming it.
    expect(Object.keys(NOT_OF_A_SESSION).filter((name) => !names.includes(name))).toEqual([])
  })
})
