// The rules of the chat in src/shared/chat/ (worfy-mobile ticket 16): the window and the phone app both draw a Session by
// them, so they, and all they import, stay in src/shared/ and take the PACKAGES alone. No React, no DOM, no Node and no
// Electron: the phone has none of them. A type counts as well, because the type check of the phone app reads it.
//
// Globals: the type check of tsconfig.node.json, whose `lib` has no DOM, refuses `document` or `window`, but the types of
// Node declare some names of the window too, and their own. GLOBALS lists the ones refused here, in the rules themselves;
// a module they import may name them. Others the types of Node have, `URL` for one, nobody refuses.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'

const REPO = join(__dirname, '..', '..')
const CHAT = 'src/shared/chat'

/**
 * The packages the rules may take: plain JavaScript the phone app has too, in the same version (mobile/package.json,
 * mobile/test/shared.test.ts). zod is for the contract; the others read Markdown (src/shared/markdown/visible-text.ts).
 */
const PACKAGES = ['remark-gfm', 'remark-parse', 'remark-rehype', 'unified', 'zod']

/** Globals of the window and of Node that the types of Node let pass and the rules of the chat do without. By way of `globalThis` any other could come. */
const GLOBALS = new Set(['localStorage', 'sessionStorage', 'navigator', 'WebSocket', 'process', 'Buffer', 'global', 'globalThis', '__dirname', '__filename'])

/** `path` from `root`, with forward slashes on every system. */
const named = (root: string, path: string): string => relative(root, path).replaceAll('\\', '/')

/** The file a relative import names, or null. */
function fileOf(from: string, name: string): string | null {
  const base = resolve(dirname(from), name)
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((path) => existsSync(path) && statSync(path).isFile()) ?? null
}

/** The module `node` imports, whatever the form: a type, `export … from`, `import x = require(…)`, `import(…)`, `require(…)`; its expression when the name is no text. */
function importOf(node: ts.Node): string | null {
  let name: ts.Node | undefined
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) name = node.moduleSpecifier
  else if (ts.isExternalModuleReference(node)) name = node.expression
  else if (ts.isImportTypeNode(node)) name = ts.isLiteralTypeNode(node.argument) ? node.argument.literal : node.argument
  else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) name = node.arguments[0]
  if (name === undefined) return null
  return ts.isStringLiteralLike(name) ? name.text : name.getText()
}

/** The globals of GLOBALS `source` takes. A name the file declares itself, anywhere in it, is its own; so is the name of a field. */
function globalsOf(source: ts.SourceFile): string[] {
  const used = new Set<string>()
  const own = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && GLOBALS.has(node.text)) {
      const { parent } = node
      if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent) || ts.isFunctionDeclaration(parent) || ts.isImportSpecifier(parent)) && parent.name === node) own.add(node.text)
      else if (ts.isShorthandPropertyAssignment(parent) || !(('name' in parent && parent.name === node) || ('propertyName' in parent && parent.propertyName === node))) used.add(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return [...used].filter((name) => !own.has(name))
}

/**
 * What the modules of src/shared/chat of `root` take that they must not: what they import, in one step or in many, what they
 * reference (`/// <reference …>`), and the GLOBALS those of the folder itself use.
 */
function foreignImports(root: string): string[] {
  const waiting = readdirSync(join(root, CHAT), { recursive: true, encoding: 'utf8' })
    .map((file) => join(root, CHAT, file))
    .filter((file) => statSync(file).isFile())
  const rules = new Set(waiting)
  const seen = new Set(waiting)
  const foreign: string[] = []
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    for (const { fileName } of [...source.referencedFiles, ...source.typeReferenceDirectives, ...source.libReferenceDirectives]) foreign.push(`${named(root, file)} references ${fileName}`)
    if (rules.has(file)) for (const name of globalsOf(source)) foreign.push(`${named(root, file)} takes the global ${name}`)
    const names: string[] = []
    const visit = (node: ts.Node): void => {
      const name = importOf(node)
      if (name !== null) names.push(name)
      ts.forEachChild(node, visit)
    }
    visit(source)
    for (const name of names) {
      const target = name.startsWith('.') ? fileOf(file, name) : null
      const taken = target === null ? PACKAGES.includes(name) : /^src\/shared\/.*\.(?:ts|mjs|json)$/.test(named(root, target))
      if (!taken) foreign.push(`${named(root, file)} imports ${name}`)
      else if (target !== null && !seen.has(target)) {
        seen.add(target)
        waiting.push(target)
      }
    }
  }
  return foreign.sort()
}

describe('the rules of the chat in src/shared/chat/', () => {
  it('stand there, and nowhere in the window', () => {
    const rules = ['agent-status.ts', 'approved-calls.ts', 'asking.ts', 'fold.ts', 'history.ts', 'line-ends.ts', 'quote-comments.ts', 'steps.ts', 'work-rows.ts']
    expect(readdirSync(join(REPO, CHAT))).toEqual(expect.arrayContaining([...rules, 'ticket-answer.ts']))
    expect(['session', 'work-strip'].flatMap((folder) => readdirSync(join(REPO, 'src/renderer', folder))).filter((file) => rules.includes(file))).toEqual([])
  })

  it('import nothing of React, the DOM, Node, Electron or the window, also through another module', () => {
    expect(foreignImports(REPO)).toEqual([])
  })
})

describe('the check itself', () => {
  let root = ''
  afterEach(() => removeTestTree(root))

  /** A tree with these files. */
  function tree(files: Record<string, string>): string {
    root = mkdtempSync(join(tmpdir(), 'worfy-shared-chat-'))
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true })
      writeFileSync(join(root, name), text)
    }
    return root
  }

  it('names each kind of import that must not be there, and the module it stands in', () => {
    const found = foreignImports(
      tree({
        'src/shared/chat/a.ts': "import { useState } from 'react'\nimport type { Stats } from 'node:fs'\nimport { b } from '../b'\nexport const a = [useState, b] as unknown as Stats\n",
        'src/shared/chat/deep/c.ts': "export { row } from '../../../renderer/row'\nexport const later = () => import('electron')\n",
        'src/shared/b.ts': "import { z } from 'zod'\nimport { View } from './View'\nimport './view.css'\nimport { gone } from './gone'\nexport const b = [z, View, gone]\n",
        'src/shared/View.tsx': 'export const View = null\n',
        'src/shared/view.css': '',
        'src/renderer/row.ts': 'export const row = 1\n',
      }),
    )
    expect(found).toEqual([
      'src/shared/b.ts imports ./View',
      'src/shared/b.ts imports ./gone',
      'src/shared/b.ts imports ./view.css',
      'src/shared/chat/a.ts imports node:fs',
      'src/shared/chat/a.ts imports react',
      'src/shared/chat/deep/c.ts imports ../../../renderer/row',
      'src/shared/chat/deep/c.ts imports electron',
    ])
  })

  it('sees the rarer forms: a namespace export, a type in place, `require`, a reference, and an import after a quote in a regular expression', () => {
    const found = foreignImports(
      tree({
        'src/shared/chat/export.ts': "export * as everything from 'react'\n",
        'src/shared/chat/quote.ts': "export const TICK = /`/\nexport const later = () => import('react-dom')\n",
        'src/shared/chat/reference.ts': '/// <reference lib="dom" />\n/// <reference types="react" />\n/// <reference path="../b.ts" />\nexport const one = 1\n',
        'src/shared/chat/require.ts': "import fs = require('node:fs')\nexport const both = [fs, require('node:path')]\n",
        'src/shared/chat/type.ts': "export type Node = import('react').ReactNode\n",
        'src/shared/chat/unknown.ts': 'export const load = (name: string) => import(name)\n',
        'src/shared/b.ts': '',
      }),
    )
    expect(found).toEqual([
      'src/shared/chat/export.ts imports react',
      'src/shared/chat/quote.ts imports react-dom',
      'src/shared/chat/reference.ts references ../b.ts',
      'src/shared/chat/reference.ts references dom',
      'src/shared/chat/reference.ts references react',
      'src/shared/chat/require.ts imports node:fs',
      'src/shared/chat/require.ts imports node:path',
      'src/shared/chat/type.ts imports react',
      'src/shared/chat/unknown.ts imports name',
    ])
  })

  it('names a global of the window or of Node in the rules, but not a field or a name of the file itself, nor one in a module they import', () => {
    const found = foreignImports(
      tree({
        'src/shared/chat/a.ts': "import { b } from '../b'\nexport const a = (): unknown => [localStorage.getItem('a'), typeof navigator, { process }, globalThis, b]\nexport type Socket = WebSocket\n",
        'src/shared/chat/own.ts': 'export interface Step { process: string }\nexport const own = (step: Step, navigator: string): unknown => ({ process: step.process, navigator })\nexport const processOf = ({ process: found }: Step): string => found\n',
        'src/shared/b.ts': 'export const b = (): unknown => navigator\n',
      }),
    )
    expect(found).toEqual(['WebSocket', 'globalThis', 'localStorage', 'navigator', 'process'].map((name) => `src/shared/chat/a.ts takes the global ${name}`))
  })
})
