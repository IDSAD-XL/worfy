// scripts/hermes-check.mjs (worfy-mobile ticket 24): the regular expressions of the shared code, given to the compiler
// of Hermes, the JavaScript engine of the phone app. The CI job `mobile` runs it for every pull request that changes
// src/shared/. Here: what it takes, what it refuses and with which exit code, on made-up files and on the real ones.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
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

const check = (...files: string[]) => {
  const { status, stdout, stderr } = spawnSync(scriptNode(), [SCRIPT, ...files], { cwd: REPO, encoding: 'utf8' })
  return { status, stdout, stderr }
}

/** The check of one made-up module. */
function checked(name: string, text: string): ReturnType<typeof check> {
  const file = join(folder, `${name}.ts`)
  writeFileSync(file, text)
  return check(file)
}

describe.runIf(COMPILER)('scripts/hermes-check.mjs', () => {
  it('takes all of src/shared/ and what it imports', { timeout: ms(60_000) }, () => {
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

  it('exits with 2, not 1, when it could not check: no such file, a module that fails to load', { timeout: ms(30_000) }, () => {
    const missing = check(join(folder, 'missing.ts'))
    expect(missing.status).toBe(2)
    expect(missing.stderr).toMatch(/^hermes-check: could not check: .*missing\.ts/)
    const throws = checked('throws', "throw new Error('no such luck')\n")
    expect(throws.status).toBe(2)
    expect(throws.stderr).toMatch(/^hermes-check: could not check: .*no such luck/)
  })
})
