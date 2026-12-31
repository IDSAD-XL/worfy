// scripts/hermes-check.mjs (worfy-mobile ticket 24): the regular expressions of the shared code, given to the compiler
// of Hermes, the JavaScript engine of the phone app. The CI job `mobile` runs it for every pull request that changes
// src/shared/. Here: what it takes, what it refuses and with which exit code, on made-up files and on the real ones.
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const REPO = join(__dirname, '..', '..')
const SCRIPT = join(REPO, 'scripts', 'hermes-check.mjs')
/** The one Linux build of the compiler is for x64: on another Linux the script says so and checks nothing. */
const COMPILER = process.platform !== 'linux' || process.arch === 'x64'

let folder: string
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'worfy-hermes-check-'))
})
afterAll(() => removeTestTree(folder))

/** A run of the script; `temporary` is the folder it makes its own in, else that of the system. */
function checkIn(temporary: string | null, files: readonly string[]) {
  const env = temporary === null ? process.env : { ...process.env, TMPDIR: temporary, TEMP: temporary, TMP: temporary }
  const { status, stdout, stderr } = spawnSync(scriptNode(), [SCRIPT, ...files], { cwd: REPO, encoding: 'utf8', env })
  return { status, stdout, stderr }
}
const check = (...files: string[]) => checkIn(null, files)

/** The check of one made-up module. */
function checked(name: string, text: string): ReturnType<typeof check> {
  const file = join(folder, `${name}.ts`)
  writeFileSync(file, text)
  return check(file)
}

describe.runIf(COMPILER)('scripts/hermes-check.mjs', () => {
  it('takes all of src/shared/ and of the app, and what they import', { timeout: ms(60_000) }, () => {
    const result = check()
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    const [, count, modules] = /^hermes-check: Hermes takes (\d+) regular expressions of (\d+) modules\n$/.exec(result.stdout) ?? []
    const shared = readdirSync(join(REPO, 'src', 'shared'), { recursive: true, encoding: 'utf8' }).filter((file) => /\.(?:ts|mjs)$/.test(file))
    expect(shared.length).toBeGreaterThan(200)
    // More modules than files of ours: the packages they import, zod for one.
    expect(Number(modules)).toBeGreaterThan(shared.length)
    expect(Number(count)).toBeGreaterThan(500)
  })

  it.each([
    ['a literal', 'literal', 'export const WORD: RegExp = /(?i:port)/\n'],
    ['a literal in a function nobody calls', 'uncalled', 'export function word(): RegExp {\n  return /(?i:port)/\n}\n'],
    ['the text of new RegExp', 'built', "const WORD: string = '(?i:port)'\nexport const PORT = new RegExp(WORD, 'dg')\n"],
    ['the text of RegExp without new', 'called', "export const PORT = RegExp('(?i:port)')\n"],
  ])('refuses (?i:...) in %s', { timeout: ms(30_000) }, (_where, name, text) => {
    const result = checked(name, text)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Invalid regular expression')
    expect(result.stderr).toContain('(?i:port)')
    expect(result.stderr).toContain(`${name}.ts`)
  })

  it('names every refused expression, with the module it stands in, also one the given file only imports', { timeout: ms(30_000) }, () => {
    writeFileSync(join(folder, 'imported.ts'), 'export const A = /(?i:first)/\nexport const B = new RegExp(`(?i:${"second"})`)\nexport const GOOD = /third/i\n')
    const result = checked('importing', "import { GOOD } from './imported'\nexport const C = /(?-i:fourth)/\nexport const word = (text: string): boolean => GOOD.test(text)\n")
    expect(result.status).toBe(1)
    const refused = result.stderr.split('\n').filter((line) => line.includes('.ts: '))
    expect(refused).toHaveLength(3)
    for (const [file, expression] of [['imported.ts', '/(?i:first)/'], ['imported.ts', '/(?i:second)/'], ['importing.ts', '/(?-i:fourth)/']] as const) {
      expect(refused.filter((line) => line.includes(`${file}: ${expression}`)), expression).toHaveLength(1)
    }
    expect(result.stderr).toContain('3 of 4 regular expressions')
  })

  it('takes what Hermes knows: the i flag, named groups, a look behind, the indices of a match, letters of Unicode', { timeout: ms(30_000) }, () => {
    const result = checked('known', "export const ALL = [/port/i, new RegExp('(?<=:)(?<value>[0-9]+)', 'dg'), /\\p{L}+/u, new RegExp('a/b\\n[/]')]\n")
    expect(result).toEqual({ status: 0, stdout: 'hermes-check: Hermes takes 4 regular expressions of 1 modules\n', stderr: '' })
  })

  it('does not see an expression that a function creates when it is called: the header says so', { timeout: ms(30_000) }, () => {
    expect(checked('late', "export const late = (): RegExp => new RegExp('(?i:port)')\n").status).toBe(0)
  })

  it('says what to write instead, and where more stands', { timeout: ms(30_000) }, () => {
    const { stderr } = checked('advice', 'export const WORD = /(?i:port)/\n')
    expect(stderr).toContain('write both forms of a letter ([Pp]) in place of (?i:...)')
    expect(stderr).toContain('no flag v')
    expect(stderr).toContain('a name of its own for each group')
    expect(stderr).toContain('the header of scripts/hermes-check.mjs')
  })

  // Hermes takes these without an error and finds something else: mobile/hermes/check.mjs shows it in Hermes itself.
  it.each([
    ['\\P{...} in square brackets', 'class', 'export const WORD = /[^\\P{C}\\n]/u\n', '/[^\\P{C}\\n]/u', 'between square brackets'],
    ['\\P{...} behind an escaped bracket in square brackets', 'escaped', 'export const WORD = /\\[[\\]\\P{C}]/u\n', '/\\[[\\]\\P{C}]/u', 'between square brackets'],
    ['\\P{...} with i and u', 'flags', "export const WORD = new RegExp('^\\\\P{Lu}$', 'iu')\n", '/^\\P{Lu}$/iu', 'the flags i and u'],
    ['groups in the body of a loop over matchAll', 'loop', 'export function all(text: string): void {\n  for (const match of text.matchAll(/(?<a>.)/g)) {\n    console.log(match.groups?.a)\n  }\n}\n', 'text.matchAll(/(?<a>.)/g)', 'no groups'],
    ['groups taken apart in the head of a loop', 'head', 'export function all(text: string): void {\n  for (const { groups } of text.matchAll(/(?<a>.)/g)) console.log(groups)\n}\n', 'text.matchAll(/(?<a>.)/g)', 'no groups'],
    ['groups read by its name as text', 'text-key', "export const all = (text: string) => [...text.matchAll(/(?<a>.)/g)].map((match) => match['groups'])\n", 'text.matchAll(/(?<a>.)/g)', 'no groups'],
    ['groups in a function given the matches', 'mapped', 'export const all = (text: string) => [...text.matchAll(/(?<a>.)/g)].map((match) => match.indices?.groups)\n', 'text.matchAll(/(?<a>.)/g)', 'no groups'],
  ])('refuses %s', { timeout: ms(30_000) }, (_what, name, text, shown, why) => {
    const result = checked(name, text)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`${name}.ts: ${shown}`)
    expect(result.stderr).toContain(why)
  })

  it('takes \\P{...} alone, \\p{...} in square brackets, and matchAll without groups', { timeout: ms(30_000) }, () => {
    const lines = [
      'export const ALL = [/\\P{L}/u, /[\\p{L}\\n]/iu, /[a]\\P{L}/u, /[P{}]/]',
      'export const words = (text: string): number[] => [...text.matchAll(/(?<a>.)/g)].map((match) => match.index)',
      'export const first = (text: string): string | undefined => /(?<a>.)/.exec(text)?.groups?.a',
    ]
    expect(checked('good', `${lines.join('\n')}\n`)).toEqual({ status: 0, stdout: 'hermes-check: Hermes takes 6 regular expressions of 1 modules\n', stderr: '' })
  })

  it('looks at the app too, and leaves out the packages that load only in one', { timeout: ms(30_000) }, () => {
    const text = ["import { StyleSheet } from 'react-native'", "import { requireNativeModule } from 'expo'", 'export const styles = StyleSheet.create({ row: {} }).row', "export const link = requireNativeModule('Link')", 'export const WORD = /(?i:port)/']
    const result = checked('screen', `${text.join('\n')}\n`)
    expect(result.status, result.stderr).toBe(1)
    expect(result.stderr).toContain('1 of 1 regular expressions')
  })

  // The place of a created expression is read from the stack, where the address of its module may hold parentheses.
  it('finds a created expression whose module or temporary folder has parentheses or .mjs in its name', { timeout: ms(60_000) }, () => {
    const text = "export const PORT = new RegExp('(?i:port)')\n"
    const temporary = join(mkdtempSync(join(folder, 'named-')), 'tmp (x86) a.mjs')
    mkdirSync(temporary)
    const plain = join(folder, 'plain.ts')
    writeFileSync(plain, text)
    const results = [checkIn(temporary, [plain]), checked('paren(1)', text), checked('data.mjs', text)]
    for (const result of results) {
      expect(result.status, result.stderr).toBe(1)
      expect(result.stderr).toContain('/(?i:port)/')
    }
  })

  it('exits with 2 when the place of a created expression is not found: it is never left out in silence', { timeout: ms(30_000) }, () => {
    const result = checked('nowhere', "Error.stackTraceLimit = 0\nexport const PORT = new RegExp('(?i:port)')\n")
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('hermes-check: could not check: no module is known for /(?i:port)/')
  })

  it('leaves a class that extends RegExp as it is while the modules load', { timeout: ms(30_000) }, () => {
    const lines = [
      'class Counted extends RegExp {',
      '  hits(text: string): number {',
      '    return [...text.matchAll(this)].length',
      '  }',
      '}',
      "if (new Counted('a', 'g').hits('banana') !== 3) throw new Error('not three')",
      "if (!(new RegExp('a') instanceof RegExp) || !(RegExp('a') instanceof RegExp)) throw new Error('no RegExp')",
      'export {}',
    ]
    expect(checked('extends', `${lines.join('\n')}\n`)).toEqual({ status: 0, stdout: 'hermes-check: Hermes takes 2 regular expressions of 1 modules\n', stderr: '' })
  })

  // Off Windows a folder nobody may read stops the removal; there the file system has no such rights.
  it.skipIf(process.platform === 'win32').each([
    ['green', '/port/', 0],
    ['red', '/(?i:port)/', 1],
  ])('keeps a %s answer when its temporary folder cannot be removed, and names the folder', { timeout: ms(30_000) }, (name, literal, status) => {
    const temporary = mkdtempSync(join(folder, `kept-${name}-`))
    const module = join(folder, `kept-${name}.ts`)
    const lines = [
      "import { mkdirSync } from 'node:fs'",
      "import { fileURLToPath } from 'node:url'",
      "mkdirSync(fileURLToPath(new URL('closed', import.meta.url)), { mode: 0 })",
      `export const WORD = ${literal}`,
    ]
    writeFileSync(module, `${lines.join('\n')}\n`)
    let result
    try {
      result = checkIn(temporary, [module])
    } finally {
      for (const each of readdirSync(temporary)) chmodSync(join(temporary, each, 'closed'), 0o700)
    }
    expect(result.status, result.stderr).toBe(status)
    expect(result.stderr).toMatch(/hermes-check: the temporary folder \S+ stays: /)
    expect(readdirSync(temporary)).toHaveLength(1)
  })

  it('leaves no temporary folder behind', { timeout: ms(30_000) }, () => {
    const temporary = mkdtempSync(join(folder, 'empty-'))
    const module = join(folder, 'tidy.ts')
    writeFileSync(module, 'export const WORD = /port/\n')
    expect(checkIn(temporary, [module])).toEqual({ status: 0, stdout: 'hermes-check: Hermes takes 1 regular expressions of 1 modules\n', stderr: '' })
    expect(readdirSync(temporary)).toEqual([])
  })

  it('exits with 2, not 1, when it could not check: no such file, a module that fails to load', { timeout: ms(30_000) }, () => {
    const missing = check(join(folder, 'missing.ts'))
    expect(missing.status).toBe(2)
    expect(missing.stderr).toMatch(/^hermes-check: could not check: .*missing\.ts/)
    const throws = checked('throws', "throw new Error('no such luck')\n")
    expect(throws.status).toBe(2)
    expect(throws.stderr).toMatch(/^hermes-check: could not check: .*no such luck/)
  })
})
