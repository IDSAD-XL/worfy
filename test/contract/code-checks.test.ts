// What `pnpm typecheck` and `pnpm lint` run on (worfy-polish ticket 551).
//
// Types: TypeScript 7, the native compiler, checks the code; TypeScript 6 stays beside it for what imports the
// compiler as a module: the parser of ESLint and the tests and scripts here. Version 7 has another API, and
// typescript-eslint takes `<6.1.0`. The names are the ones the TypeScript team gives for the pair: `typescript` is
// @typescript/typescript6 (its command is `tsc6`), `@typescript/native` is TypeScript 7 (`tsc`).
//
// Lint: `eslint --cache`, whose key must change with the code of a rule (scripts/eslint-cache-version.mjs).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ESLint } from 'eslint'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { lintInputs, lintVersion } from '../../scripts/eslint-cache-version.mjs'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

const REPO = join(__dirname, '..', '..')
const MODULES = join(REPO, 'node_modules')

const read = (path: string): string => readFileSync(join(REPO, path), 'utf8')
const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string>; dependencies: Record<string, string>; devDependencies: Record<string, string> }

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) removeTestTree(dir)
})

/** A temporary folder with the given files in it. */
function tree(files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-code-checks-')))
  dirs.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

describe('pnpm typecheck', () => {
  it('takes tsc from one package, and that is TypeScript 7', () => {
    const givesTsc = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((name) => {
      const { bin } = JSON.parse(readFileSync(join(MODULES, name, 'package.json'), 'utf8')) as { bin?: string | Record<string, string> }
      return typeof bin === 'object' && 'tsc' in bin
    })
    expect(givesTsc, 'two packages with a command `tsc`: which one pnpm links is not said').toEqual(['@typescript/native'])
    const { version } = JSON.parse(readFileSync(join(MODULES, '@typescript', 'native', 'package.json'), 'utf8')) as { version: string }
    expect(version).toMatch(/^7\./)
  })

  it('leaves TypeScript 6 to what imports the compiler', () => {
    expect(ts.version).toMatch(/^6\.0\./)
  })

  it('checks every project of tsconfig.json', () => {
    const { references } = JSON.parse(read('tsconfig.json')) as { references: { path: string }[] }
    const steps = (pkg.scripts.typecheck ?? '').split(' && ')
    expect(steps).toEqual(references.map(({ path }) => `tsc --noEmit -p ${path.replace('./', '')}`))
  })

  it('names a mistake and fails, under the options of this repository', () => {
    const root = tree({
      'tsconfig.json': JSON.stringify({ extends: join(REPO, 'tsconfig.base.json'), compilerOptions: { types: [] }, include: ['*.ts'] }),
      'probe.ts': "export const first = (names: string[]): number => names[0].length\nexport const count: number = 'three'\n",
    })
    const check = () =>
      spawnSync(scriptNode(), [join(MODULES, '@typescript', 'native', 'bin', 'tsc'), '--noEmit', '--pretty', 'false', '-p', root], { cwd: root, encoding: 'utf8', timeout: ms(60_000), windowsHide: true })
    const red = check()
    expect(red.stdout).toContain('probe.ts(1,51): error TS2532')
    expect(red.stdout).toContain('probe.ts(2,14): error TS2322')
    expect(red.status).toBe(2)

    writeFileSync(join(root, 'probe.ts'), 'export const count: number = 3\n')
    const green = check()
    expect(green.stdout + green.stderr).toBe('')
    expect(green.status).toBe(0)
  }, ms(60_000))
})

describe('the cache of pnpm lint', () => {
  it('compares contents, and lies where git and the other checks do not look', () => {
    expect(pkg.scripts.lint).toMatch(/^eslint \. --cache --cache-strategy content --cache-location node_modules\/\.cache\/eslint\/ && /)
  })

  it('has the version of the rules in the config of every file', async () => {
    const eslint = new ESLint({ cwd: REPO })
    for (const file of ['src/main/index.ts', 'src/renderer/theme/Select.tsx', 'test/time-scale.ts', 'harness/hooks/gate.mjs', 'vitest.config.ts']) {
      const config = JSON.parse(JSON.stringify(await eslint.calculateConfigForFile(join(REPO, file)))) as { plugins: string[] }
      expect(config.plugins, file).toContain(`worfy:worfy@${lintVersion(REPO)}`)
    }
  }, ms(60_000))

  it('takes in every module of the repository the rules are made of', () => {
    const inputs = lintInputs(REPO)
    expect(inputs).toEqual(expect.arrayContaining(['eslint.config.js', 'scripts/check-cyrillic.mjs', 'scripts/eslint-effect-cleanup.mjs', 'scripts/eslint-own-fields.mjs', 'pnpm-lock.yaml']))
    for (const input of inputs.filter((name) => name.endsWith('js'))) {
      expect(existsSync(join(REPO, input)), input).toBe(true)
      const imported = ts.preProcessFile(read(input)).importedFiles.map(({ fileName }) => fileName).filter((name) => name.startsWith('.'))
      // Only the config itself imports modules of the repository; one a rule imported would not be in the version.
      if (input === 'eslint.config.js') expect(inputs).toEqual(expect.arrayContaining(imported.map((name) => name.replace('./', ''))))
      else expect(imported, `${input} imports a module the version does not see`).toEqual([])
    }
  })

  it('is void after a change of a rule, of the config or of what is installed', () => {
    const root = tree({
      'eslint.config.js': "import { rule } from './scripts/rule.mjs'\n",
      'scripts/rule.mjs': 'export const rule = 1\n',
      'pnpm-lock.yaml': 'a\n',
      'src/code.ts': 'export {}\n',
    })
    const seen = [lintVersion(root)]
    const change = (path: string, text: string): void => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
      seen.push(lintVersion(root))
    }
    change('scripts/rule.mjs', 'export const rule = 2\n')
    change('eslint.config.js', "import { rule } from './scripts/rule.mjs' // stricter\n")
    change('pnpm-lock.yaml', 'b\n')
    change('node_modules/.pnpm/lock.yaml', 'b\n')
    expect(new Set(seen).size).toBe(5)

    change('src/code.ts', 'export const changed = true\n')
    expect(seen.at(-1)).toBe(seen.at(-2))
  })
})
