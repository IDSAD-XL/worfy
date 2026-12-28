// How src/main/index.ts gives the quit's coordinator (src/main/quit-grace.ts) what its question about a Canvas that is
// not saved needs (worfy-polish ticket 472), read from its source: the write of every Canvas, and a window to ask in,
// also after the last one was closed or its page crashed. And the channel of its answer (src/main/ipc/quit-grace.ts) over
// a real coordinator. The question itself is checked in test/unit/quit-grace.test.ts.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import handlers from '../../src/main/ipc/quit-grace'
import { LayoutStore } from '../../src/main/layout/store'
import { QuitGrace, setAppQuitGrace } from '../../src/main/quit-grace'
import { IdleWatch } from '../../src/main/update/idle'
import { RestartIntent } from '../../src/main/update/restart'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

const code = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'main', 'index.ts'), 'utf8')
  .split(/\r?\n/u)
  .filter((line) => !/^\s*(\/\/|\*|\/\*)/u.test(line))
  .join('\n')

describe('the question before a quit in src/main/index.ts', () => {
  it('writes the Canvases, and brings a window for the question', () => {
    expect(code).toMatch(/installQuitGrace\(openCalls, bringWindow\)/u)
    expect(code).toMatch(/unsaved: saveCanvases,/u)
    expect(code).toMatch(/stillUnsaved: unsavedCanvases,/u)
    expect(code).toMatch(/layoutStore\(\)\.onSaving\(\(\) => grace\.canvasesChanged\(\)\)/u)
    expect(code).toMatch(/if \(view\?\.stage === 'asking'\) openWindow\(\)/u)
  })

  it("asks about the Assistant's chat at work, and hears when it is done (worfy-polish ticket 556)", () => {
    expect(code).toMatch(/chatWorks: chatWorking,/u)
    expect(code).toMatch(/onChatWork\(\(\) => grace\.chatChanged\(\)\)/u)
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
    await answer?.handle({ lose, seen: ['demo-0a1b2c3d'] }, {} as never)
    expect(grace.asking).toBe(false)
    expect(await asked).toBe(lose)
  })
})

describe('another Canvas that cannot be written while the question stands (worfy-polish ticket 478)', () => {
  it('is in the list at once, also when its write is that of the yes; a yes to the older list quits nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const dir = mkdtempSync(join(tmpdir(), 'worfy-quit-question-'))
    try {
      const store = new LayoutStore(() => dir, {
        write: () => {
          throw Object.assign(new Error('no space'), { code: 'ENOSPC' })
        },
      })
      const named = (unsaved: readonly { projectId: string; reason: string }[]) => unsaved.map((each) => ({ ...each, name: each.projectId }))
      const quits = vi.fn()
      const grace = new QuitGrace({
        depart: () => undefined,
        halt: () => Promise.resolve(),
        record: () => Promise.resolve(),
        calls: { open: () => [], observe: () => () => undefined },
        unsaved: () => named(store.saveAll()),
        stillUnsaved: () => named(store.unsaved()),
        show: () => undefined,
        quit: quits,
      })
      store.onSaving(() => grace.canvasesChanged())
      setAppQuitGrace(grace)
      const answer = handlers.find(({ channel }) => channel.name === 'quitGrace.answer')
      const yes = (seen: string[]) => answer?.handle({ lose: true, seen }, {} as never)
      const listed = () => (grace.view?.stage === 'asking' ? grace.view.canvases.map(({ projectId }) => projectId) : null)
      const type = (projectId: string) => store.apply(projectId, { op: 'create', node: { kind: 'note', x: 0, y: 0, w: 200, h: 100, data: { text: 'hello' } } })

      type('demo-0a1b2c3d')
      grace.beforeQuit({ preventDefault: () => undefined })
      expect(listed()).toEqual(['demo-0a1b2c3d'])
      type('shop-0a1b2c3d')
      store.flush('shop-0a1b2c3d')
      expect(listed()).toEqual(['demo-0a1b2c3d', 'shop-0a1b2c3d'])
      await yes(['demo-0a1b2c3d'])
      expect(listed()).toEqual(['demo-0a1b2c3d', 'shop-0a1b2c3d'])

      // Typed, and not written before the click.
      type('wiki-0a1b2c3d')
      await yes(['demo-0a1b2c3d', 'shop-0a1b2c3d'])
      expect(listed()).toEqual(['demo-0a1b2c3d', 'shop-0a1b2c3d', 'wiki-0a1b2c3d'])
      expect(quits).not.toHaveBeenCalled()
      await yes(['demo-0a1b2c3d', 'shop-0a1b2c3d', 'wiki-0a1b2c3d'])
      await vi.waitFor(() => expect(quits).toHaveBeenCalledTimes(1), ms(1_000))
    } finally {
      removeTestTree(dir)
      vi.restoreAllMocks()
    }
  })
})

describe('a Canvas that is saved while its question stands (worfy-polish ticket 476)', () => {
  it.each(['quit', 'restart', 'rollback'] as const)('the question of a %s closes with no answer, and a waiting "Restart when idle" goes on', async (action) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const dir = mkdtempSync(join(tmpdir(), 'worfy-quit-question-'))
    try {
      const disk = { full: true }
      const store = new LayoutStore(() => dir, {
        write: () => {
          if (disk.full) throw Object.assign(new Error('no space'), { code: 'ENOSPC' })
        },
      })
      const named = (unsaved: readonly { projectId: string; reason: string }[]) => unsaved.map((each) => ({ ...each, name: 'demo' }))
      const steps: string[] = []
      const grace = new QuitGrace({
        depart: () => void steps.push('depart'),
        halt: () => Promise.resolve(),
        record: () => Promise.resolve(),
        calls: { open: () => [], observe: () => () => undefined },
        unsaved: () => named(store.saveAll()),
        stillUnsaved: () => named(store.unsaved()),
        show: () => undefined,
        quit: () => void steps.push('quit'),
      })
      store.onSaving(() => grace.canvasesChanged())
      const watch = new IdleWatch({
        sources: { sessions: () => [], autopilot: () => [], unsaved: () => named(store.unsaved()), saveCanvases: () => void store.saveAll(), asking: () => grace.asking },
        observe: () => () => undefined,
      })
      const restarts: string[] = []
      const intent = new RestartIntent({ idle: watch, restartNow: () => (restarts.push('restart'), Promise.resolve({ outcome: 'quitting' as const })) })

      store.apply('demo-0a1b2c3d', { op: 'create', node: { kind: 'note', x: 0, y: 0, w: 200, h: 100, data: { text: 'hello' } } })
      const asked = action === 'quit' ? null : grace.mayLeave(action)
      if (action === 'quit') grace.beforeQuit({ preventDefault: () => undefined })
      expect(grace.asking).toBe(true)
      expect(watch.recheck()).toBe(false)
      expect(await intent.arm()).toEqual({ outcome: 'waiting' })
      expect(grace.asking).toBe(true)

      disk.full = false
      store.flush('demo-0a1b2c3d')
      expect(grace.asking).toBe(false)
      expect(grace.view).toBeNull()
      if (asked !== null) expect(await asked).toBe(false)
      expect(steps).toEqual([])
      expect(watch.recheck()).toBe(true)
      await vi.waitFor(() => expect(restarts).toEqual(['restart']), ms(1_000))
      expect(steps).toEqual([])
    } finally {
      removeTestTree(dir)
      vi.restoreAllMocks()
    }
  })
})
