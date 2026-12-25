// How src/main/index.ts gives the quit's coordinator (src/main/quit-grace.ts) what its question about a Canvas that is
// not saved needs (worfy-polish ticket 472), read from its source: the write of every Canvas, and a window to ask in,
// also after the last one was closed or its page crashed. And the channel of its answer (src/main/ipc/quit-grace.ts) over
// a real coordinator. The question itself is checked in test/unit/quit-grace.test.ts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import handlers from '../../src/main/ipc/quit-grace'
import { QuitGrace, setAppQuitGrace } from '../../src/main/quit-grace'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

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

  it('a window whose page crashed is loaded again before it is brought', () => {
    const start = code.indexOf('function bringWindow()')
    const body = code.slice(start, code.indexOf('\n}', start))
    expect(body).toMatch(/if \(window\.webContents\.isCrashed\(\)\) window\.webContents\.reload\(\)[\s\S]*window\.focus\(\)/u)
  })
})

describe('quitGrace.answer', () => {
  it.each([true, false])('lose: %s is the answer the coordinator goes by', async (lose) => {
    const grace = new QuitGrace({
      depart: () => undefined,
      halt: () => Promise.resolve(),
      record: () => Promise.resolve(),
      calls: { open: () => [], observe: () => () => undefined },
      unsaved: () => [{ projectId: 'demo-0a1b2c3d', name: 'demo', reason: 'the disk is full' }],
      show: () => undefined,
      quit: () => undefined,
    })
    setAppQuitGrace(grace)
    const asked = grace.mayLeave('restart')
    const answer = handlers.find(({ channel }) => channel.name === 'quitGrace.answer')
    await answer?.handle({ lose }, {} as never)
    expect(grace.asking).toBe(false)
    expect(await asked).toBe(lose)
  })
})
