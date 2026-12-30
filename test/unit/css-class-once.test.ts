// One class, one rule (worfy-polish ticket 607). The renderer's stylesheets are global: when two elements of one file
// happen to share a class, each takes the rule of the other. The strip «Where time went» of the Sequence stood in the
// 40 px column of the row times that way, and the times got the strip's line under them; no test saw it, for each rule
// was right on its own. So a class has at most one rule of its own at the top level of a file. A rule inside `@media`,
// a state (`.a:hover`), a descendant (`.a .b`) and a list (`.a, .b`) are other rules and may stand beside it.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const RENDERER = join(import.meta.dirname, '../../src/renderer')

interface ClassRule {
  name: string
  line: number
  properties: string[]
}

function cssUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return cssUnder(path)
    return entry.name.endsWith('.css') ? [path] : []
  })
}

/** The rules at the top level of `css` whose whole selector is one class. */
function classRules(css: string): ClassRule[] {
  // Comments become blanks, so lines keep their numbers.
  const text = css.replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
  const rules: ClassRule[] = []
  let depth = 0
  // Where the head of the next top-level block starts, and where its body does.
  let head = 0
  let body = 0
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '{') {
      if (depth === 0) body = index + 1
      depth++
    } else if (char === '}') {
      depth--
      if (depth > 0) continue
      const name = /^\s*\.([\w-]+)\s*$/.exec(text.slice(head, body - 1))?.[1]
      if (name !== undefined) {
        const properties = text
          .slice(body, index)
          .split(';')
          .flatMap((declaration) => /^\s*([\w-]+)\s*:/.exec(declaration)?.[1] ?? [])
        rules.push({ name, line: text.slice(0, body).split('\n').length, properties })
      }
      head = index + 1
    } else if (char === ';' && depth === 0) {
      // `@import …;`
      head = index + 1
    }
  }
  return rules
}

/** Each class of `css` with a second rule of its own: where both stand and the properties both set. */
function repeated(file: string, css: string): string[] {
  const first = new Map<string, ClassRule>()
  return classRules(css).flatMap((rule) => {
    const before = first.get(rule.name)
    if (before === undefined) {
      first.set(rule.name, rule)
      return []
    }
    const both = rule.properties.filter((property) => before.properties.includes(property))
    return [`${file}: .${rule.name} at lines ${before.line} and ${rule.line}, both set: ${both.join(', ') || 'nothing'}`]
  })
}

describe('a class of the renderer’s stylesheets', () => {
  it('has one rule of its own in a file: two elements do not share a name, and one element is described in one place', () => {
    const files = cssUnder(RENDERER)
    expect(files.length).toBeGreaterThan(50)
    expect(files.flatMap((path) => repeated(relative(RENDERER, path).replace(/\\/g, '/'), readFileSync(path, 'utf8')))).toEqual([])
  })

  it('is found again past comments, at-rules and CRLF; a state, a descendant, a list and `@media` are other rules', () => {
    const css = [
      "@import './a.css';",
      '.a {',
      '  color: red;',
      '  gap: 1px;',
      '}',
      '/* .a { } */',
      '.a:hover { color: blue; }',
      '.b .a { color: blue; }',
      '.a, .b { color: blue; }',
      '@media (prefers-color-scheme: dark) { .a { color: blue; } }',
      '.b { gap: 1px }',
      '.a { gap: 2px; margin: 0 }',
      '.b { color: red }',
    ].join('\r\n')
    expect(repeated('x.css', css)).toEqual(['x.css: .a at lines 2 and 12, both set: gap', 'x.css: .b at lines 11 and 13, both set: nothing'])
  })
})
