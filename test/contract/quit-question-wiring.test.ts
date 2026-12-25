// How src/main/index.ts gives the quit's coordinator (src/main/quit-grace.ts) what its question about a Canvas that is
// not saved needs (worfy-polish ticket 472), read from its source: the write of every Canvas, and a window to ask in,
// also after the last one was closed. The question itself is checked in test/unit/quit-grace.test.ts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const code = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'main', 'index.ts'), 'utf8')
  .split(/\r?\n/u)
  .filter((line) => !/^\s*(\/\/|\*|\/\*)/u.test(line))
  .join('\n')

describe('the question before a quit in src/main/index.ts', () => {
  it('writes the Canvases, and brings a window for the question', () => {
    expect(code).toMatch(/installQuitGrace\(openCalls, bringWindow\)/u)
    expect(code).toMatch(/unsaved: saveCanvases,/u)
    expect(code).toMatch(/if \(view\?\.stage === 'asking'\) openWindow\(\)/u)
  })

  it('its `before-quit` comes before that of the Update, which stands back while it asks', () => {
    expect(code.indexOf('installQuitGrace(openCalls')).toBeLessThan(code.indexOf('startUpdateChecks()'))
  })
})
