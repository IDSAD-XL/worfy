// What the app takes from worfy: only src/shared/, and the packages of the versions worfy itself has. A module of src/main brings
// Node into the bundle, one of src/renderer the DOM, and two versions of zod read one answer in two ways. The bundle that is
// built is looked at too, by scripts/bundle.mjs.
import { existsSync, globSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { problemsOf } from '../scripts/bundle.mjs'

const ROOT = resolve(import.meta.dirname, '..', '..')
const MOBILE = join(ROOT, 'mobile')
interface Manifest {
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
}
const json = (file: string): Manifest => JSON.parse(readFileSync(file, 'utf8')) as Manifest
const [ours, theirs] = [json(join(MOBILE, 'package.json')), json(join(ROOT, 'package.json'))]

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile()
const moduleAt = (path: string): string | undefined => ['', '.ts', '.tsx', '.mjs', '/index.ts', '.json'].map((end) => path + end).find(isFile)
const named = (path: string): string => relative(ROOT, path).replaceAll('\\', '/')

/** Every import that `entries` reach through files of this repository, and what is wrong with one. */
function walk(entries: readonly string[], read: (file: string) => string = (file) => readFileSync(file, 'utf8')) {
  const seen = new Set<string>()
  const packages = new Set<string>()
  const wrong: string[] = []
  const next = [...entries]
  for (let file = next.pop(); file !== undefined; file = next.pop()) {
    if (seen.has(file)) continue
    seen.add(file)
    for (const { fileName: name } of ts.preProcessFile(read(file)).importedFiles) {
      if (!name.startsWith('.')) {
        const [scope = '', rest] = name.split('/')
        const from = scope.startsWith('@') ? `${scope}/${rest}` : scope
        packages.add(from)
        if (!Object.hasOwn(ours.dependencies, from)) wrong.push(`${named(file)}: ${name}`)
        continue
      }
      const path = resolve(dirname(file), name)
      const found = moduleAt(path)
      if (!/^(?:src\/shared|mobile(?!\/node_modules))\//.test(named(path))) wrong.push(`${named(file)}: ${name}`)
      else if (found === undefined) wrong.push(`${named(file)}: ${name} is not there`)
      else if (/\.(?:tsx?|mjs)$/.test(found)) next.push(found)
    }
  }
  return { seen, packages, wrong }
}

const APP = globSync(['index.ts', 'src/**/*.{ts,tsx}', 'modules/*/index.ts', 'hermes/both.ts'], { cwd: MOBILE }).map((file) => join(MOBILE, file))

describe('the imports of the app', () => {
  it('stay in mobile/ and src/shared/, and name only packages of mobile/package.json', () => {
    const { seen, packages, wrong } = walk(APP)
    expect(wrong).toEqual([])
    const shared = [...seen].map(named).filter((file) => file.startsWith('src/shared/'))
    expect(shared).toContain('src/shared/ipc/link.ts')
    expect(shared).toContain('src/shared/masking/detectors.ts')
    expect([...packages]).toEqual(expect.arrayContaining(['expo', 'react', 'react-native', 'zod', 'unified']))
  })

  it.each([
    ["import { LinkService } from '../../src/main/link/service'", '../../src/main/link/service'],
    ["export * from '../../src/renderer/platform'", '../../src/renderer/platform'],
    ["import type { Frame } from '../../src/main/link/messages'", '../../src/main/link/messages'],
    ["const x = await import('../../src/main/link/service')", '../../src/main/link/service'],
    ["import { join } from 'node:path'", 'node:path'],
    ["import WebSocket from 'ws'", 'ws'],
    ["import { z } from '../../node_modules/zod'", '../../node_modules/zod'],
  ])('are refused: %s', (line, name) => {
    const file = join(MOBILE, 'src', 'made-up.ts')
    expect(walk([file], (path) => (path === file ? `${line}\n` : readFileSync(path, 'utf8'))).wrong).toEqual([`mobile/src/made-up.ts: ${name}`])
  })
})

describe('the versions', () => {
  it('of the packages the shared code takes are those of worfy', () => {
    // Without the app: a package the shared code names, and react, whose rules both follow.
    const { packages } = walk([...walk(APP).seen].filter((file) => named(file).startsWith('src/shared/')))
    expect(packages).toContain('zod')
    // And the arithmetic of the pairing, which both sides of the Link do.
    for (const name of [...packages, 'react', '@noble/curves']) expect({ name, version: ours.dependencies[name] }).toEqual({ name, version: theirs.dependencies[name] })
    // Its hashes come with it, so that the app has one copy of them.
    const curves = JSON.parse(readFileSync(join(MOBILE, 'node_modules', '@noble', 'curves', 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(ours.dependencies['@noble/hashes']).toBe(curves.dependencies['@noble/hashes'])
  })

  it('of the Hermes compiler is that of React Native in the app', () => {
    const lock = JSON.parse(readFileSync(join(MOBILE, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string }> }
    const all = Object.entries(lock.packages).filter(([path]) => path.endsWith('/hermes-compiler'))
    expect(all.map(([, { version }]) => version)).toEqual([theirs.devDependencies['hermes-compiler']])
  })

  it('of each of these stand once in the lock file, and every package comes from the registry of npm', () => {
    const lock = JSON.parse(readFileSync(join(MOBILE, 'package-lock.json'), 'utf8')) as { packages: Record<string, { resolved?: string }> }
    for (const name of ['zod', 'react', 'react-native', 'unified']) expect(Object.keys(lock.packages).filter((path) => path.endsWith(`node_modules/${name}`))).toEqual([`node_modules/${name}`])
    expect(Object.values(lock.packages).filter(({ resolved }) => resolved !== undefined && !resolved.startsWith('https://registry.npmjs.org/'))).toEqual([])
  })
})

describe('the bundle', () => {
  const good = ['mobile/index.ts', 'src/shared/ipc/link.ts', 'mobile/node_modules/zod/index.cjs', 'mobile/node_modules/react/index.js']

  it('may hold the app, src/shared/ and the packages of mobile/', () => {
    expect(problemsOf(good)).toEqual([])
  })

  it.each([
    ['src/main/link/service.ts', 'src/main/link/service.ts does not belong in the app'],
    ['src/renderer/platform.ts', 'src/renderer/platform.ts does not belong in the app'],
    ['node_modules/unified/index.js', 'node_modules/unified/index.js does not belong in the app'],
    ['mobile/node_modules/expo/node_modules/react/index.js', '2 copies of react: mobile/node_modules/react, mobile/node_modules/expo/node_modules/react'],
    ['mobile/node_modules/zod/v4/core.js', 'zod is there as .js and as .cjs'],
  ])('is refused with %s', (source, problem) => {
    expect(problemsOf([...good, source])).toEqual([problem])
  })

  it('is refused without the shared code: then the check looks at something else', () => {
    expect(problemsOf(good.filter((source) => !source.startsWith('src/')))).toEqual(['src/shared/ipc/link.ts is not in it'])
  })
})

// In Hermes the expressions behind these run for seconds on a long text, and then out of stack (mobile/hermes/check.mjs).
it('the shared code does not ask zod for a host name', () => {
  const files = globSync('src/shared/**/*.ts', { cwd: ROOT })
  expect(files.length).toBeGreaterThan(200)
  const asks = (text: string): boolean => /\bz\s*\.\s*(?:hostname|httpUrl)\s*\(|\bregexes\s*\.\s*(?:hostname|domain|html5Email|browserEmail)\b/.test(text)
  expect(asks('const host = z.hostname()')).toBe(true)
  expect(files.filter((file) => asks(readFileSync(join(ROOT, file), 'utf8')))).toEqual([])
})
