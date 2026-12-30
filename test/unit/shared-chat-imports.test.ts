// The rules of the chat in src/shared/chat/ (worfy-mobile ticket 16): the window and the phone app both draw a Session by
// them, so they, and all they import, stay in src/shared/ and take one package, zod. No React, no DOM, no Node and no
// Electron: the phone has none of them. A type counts as well, because the type check of the phone app reads it. That no
// code there names a DOM global is the type check of tsconfig.node.json, whose `lib` has no DOM.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'

const REPO = join(__dirname, '..', '..')
const CHAT = 'src/shared/chat'

/** The packages the rules may take: the phone app has zod for the contract already. */
const PACKAGES = ['zod']

/** `path` from `root`, with forward slashes on every system. */
const named = (root: string, path: string): string => relative(root, path).replaceAll('\\', '/')

/** The file a relative import names, or null. */
function fileOf(from: string, name: string): string | null {
  const base = resolve(dirname(from), name)
  return [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((path) => existsSync(path) && statSync(path).isFile()) ?? null
}

/** What the modules of src/shared/chat of `root` import, in one step or in many, that they must not: `<file> imports <name>`. */
function foreignImports(root: string): string[] {
  const waiting = readdirSync(join(root, CHAT), { recursive: true, encoding: 'utf8' })
    .map((file) => join(root, CHAT, file))
    .filter((file) => statSync(file).isFile())
  const seen = new Set(waiting)
  const foreign: string[] = []
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    // Every kind of import: a type, `export … from`, `import()` and `require` too.
    for (const { fileName: name } of ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles) {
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
    const rules = ['agent-status.ts', 'approved-calls.ts', 'asking.ts', 'fold.ts', 'history.ts', 'line-ends.ts', 'quote-comments.ts']
    expect(readdirSync(join(REPO, CHAT))).toEqual(expect.arrayContaining([...rules, 'ticket-answer.ts']))
    expect(readdirSync(join(REPO, 'src/renderer/session')).filter((file) => rules.includes(file))).toEqual([])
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
})
