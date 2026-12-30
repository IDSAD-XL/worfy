// Which builds of the Stable copy were used, and on which days (worfy-guided-acceptance ticket 08,
// src/main/acceptance/stable-builds.ts): the file `stable-builds.json` of a temporary data folder. The clock is given.
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEEP_DAYS, NEAR_DAYS, countedBuilds, followUse, readStableBuilds, recordUse, stableBuildsPath, useRecorder, type UseRecorder, type UseWindows } from '../../src/main/acceptance/stable-builds'
import { removeTestTree } from '../remove'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
/** Noon of a local day. */
const at = (day: string): number => new Date(`${day}T12:00:00`).getTime()

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-stable-builds-')))
})
afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(dir)
})

const recorder = (over: Partial<UseRecorder> = {}) => useRecorder({ stable: () => true, commit: async () => A, dataDir: () => dir, now: () => at('2026-12-28'), ...over })

/** worfy's windows: `focus()` as a window gets the focus, `input()` as something is done in window `at`. */
function fakeWindows() {
  const focused: (() => void)[] = []
  const created: ((event: unknown, window: never) => void)[] = []
  const inputs: ((event: unknown, input: { type: string }) => void)[] = []
  const windows = { on: (event: string, listener: never) => void (event === 'browser-window-focus' ? focused : created).push(listener) } as unknown as UseWindows
  return {
    windows,
    open: () => created.forEach((each) => each({}, { webContents: { on: (_event: string, listener: never) => void inputs.push(listener) } } as never)),
    focus: () => focused.forEach((each) => each()),
    input: (type: string, at = 0) => inputs[at]!({}, { type }),
  }
}

describe('a person at worfy (worfy-polish ticket 602)', () => {
  let now: number
  function started() {
    const fake = fakeWindows()
    now = at('2026-12-28')
    const use = recorder({ now: () => now })!
    const uses: Promise<void>[] = []
    followUse(fake.windows, () => void uses.push(use()), () => now)
    fake.open()
    return { ...fake, days: async () => (await Promise.all(uses), readStableBuilds(dir).flatMap((build) => build.days)) }
  }

  it('the focus of the start is no use, and what moves without a hand is none either', async () => {
    const worfy = started()
    worfy.focus()
    for (const type of ['mouseMove', 'mouseEnter', 'mouseLeave', 'keyUp', 'char']) worfy.input(type)
    expect(await worfy.days()).toEqual([])
    expect(readdirSync(dir)).toEqual([])
  })

  it.each(['mouseDown', 'mouseWheel', 'rawKeyDown', 'keyDown'])('after it the first %s counts the day', async (type) => {
    const worfy = started()
    worfy.focus()
    worfy.input(type)
    expect(await worfy.days()).toEqual(['2026-12-28'])
  })

  it('a window that gets the focus later counts, without a key or a click', async () => {
    const worfy = started()
    worfy.focus()
    worfy.focus()
    expect(await worfy.days()).toEqual(['2026-12-28'])
  })

  it('a window that keeps the focus over midnight counts the next day by what is done in it, also in a second window', async () => {
    const worfy = started()
    worfy.focus()
    worfy.input('mouseDown')
    now = at('2026-12-29')
    expect(await worfy.days()).toEqual(['2026-12-28'])
    worfy.open()
    worfy.input('keyDown', 1)
    expect(await worfy.days()).toEqual(['2026-12-28', '2026-12-29'])
  })

  it('asks for the day once, however much is done in it', () => {
    const { windows, open, input } = fakeWindows()
    const use = vi.fn()
    followUse(windows, use, () => at('2026-12-28'))
    open()
    for (let each = 0; each < 50; each++) input('keyDown')
    expect(use).toHaveBeenCalledTimes(1)
  })
})

describe('the days of a build', () => {
  it('a day is written once, however often a window gets the focus', async () => {
    const focus = recorder()!
    await focus()
    const written = statSync(stableBuildsPath(dir))
    const text = readFileSync(stableBuildsPath(dir), 'utf8')
    await focus()
    await focus()
    expect(readStableBuilds(dir)).toEqual([{ commit: A, days: ['2026-12-28'] }])
    expect(statSync(stableBuildsPath(dir)).ino).toBe(written.ino)
    expect(readFileSync(stableBuildsPath(dir), 'utf8')).toBe(text)
  })

  it('nothing is written before the first focus, and nothing in a run that is not the Stable copy', async () => {
    recorder()
    await Promise.resolve()
    expect(existsSync(stableBuildsPath(dir))).toBe(false)
    expect(recorder({ stable: () => false })).toBeNull()
    expect(readdirSync(dir)).toEqual([])
  })

  it('a copy that does not know its commit writes nothing, and a failed write does not throw', async () => {
    await recorder({ commit: async () => null })!()
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await recorder({ commit: async () => Promise.reject(new Error('no metadata')) })!()
    expect(readdirSync(dir)).toEqual([])
    writeFileSync(join(dir, 'file'), '')
    await recorder({ dataDir: () => join(dir, 'file') })!()
    expect(warned).toHaveBeenCalledTimes(2)
  })

  it('a new build and a build that came back each begin an entry of their own', () => {
    recordUse(dir, A, at('2026-12-01'))
    recordUse(dir, A, at('2026-12-02'))
    recordUse(dir, B, at('2026-12-02'))
    recordUse(dir, A, at('2026-12-03'))
    expect(readStableBuilds(dir)).toEqual([
      { commit: A, days: ['2026-12-01', '2026-12-02'] },
      { commit: B, days: ['2026-12-02'] },
      { commit: A, days: ['2026-12-03'] },
    ])
  })

  it(`days older than ${KEEP_DAYS} days go, with the build that has no other, when worfy was used ${NEAR_DAYS} days ago or later`, () => {
    recordUse(dir, A, at('2026-09-01'))
    recordUse(dir, B, at('2026-09-28'))
    recordUse(dir, B, at('2026-09-29'))
    recordUse(dir, B, at('2026-11-28'))
    recordUse(dir, B, at('2026-12-28'))
    expect(readStableBuilds(dir)).toEqual([{ commit: B, days: ['2026-09-29', '2026-11-28', '2026-12-28'] }])
  })

  it('after a longer time without use old days stay until the next day of use', () => {
    recordUse(dir, A, at('2026-09-01'))
    recordUse(dir, B, at('2026-11-27'))
    recordUse(dir, B, at('2026-12-28'))
    expect(readStableBuilds(dir)).toEqual([{ commit: A, days: ['2026-09-01'] }, { commit: B, days: ['2026-11-27', '2026-12-28'] }])
    recordUse(dir, B, at('2026-12-29'))
    expect(readStableBuilds(dir)).toEqual([{ commit: B, days: ['2026-11-27', '2026-12-28', '2026-12-29'] }])
  })

  it('a day later than today is no sign that worfy was used lately: old days stay', () => {
    recordUse(dir, A, at('2026-09-01'))
    recordUse(dir, A, at('2031-03-01'))
    recordUse(dir, A, at('2026-12-28'))
    expect(readStableBuilds(dir)).toEqual([{ commit: A, days: ['2026-09-01', '2031-03-01', '2026-12-28'] }])
  })

  it('a day of a wrong clock drops nothing, counts for nothing once the clock is right, and does not stop the count', () => {
    recordUse(dir, A, at('2026-12-26'))
    recordUse(dir, A, at('2026-12-27'))
    // Far ahead with a build of its own, then far behind, then right again.
    recordUse(dir, B, at('2031-03-01'))
    recordUse(dir, A, at('2020-01-01'))
    recordUse(dir, A, at('2026-12-28'))
    expect(recordUse(dir, A, at('2026-12-28'))).toBe(false)
    const builds = readStableBuilds(dir)
    expect(builds.flatMap((build) => build.days)).toEqual(['2026-12-26', '2026-12-27', '2031-03-01', '2026-12-28'])
    // The build of the wrong day stays: the copy ran it, and a build without the Epic ends the count.
    expect(countedBuilds(builds, '2026-12-28')).toEqual([
      { commit: A, days: ['2026-12-26', '2026-12-27'] },
      { commit: B, days: [] },
      { commit: A, days: ['2026-12-28'] },
    ])
  })

  it('a day a little behind stays in the file and does not make the build look older', () => {
    recordUse(dir, A, at('2026-12-27'))
    recordUse(dir, A, at('2026-11-20'))
    expect(recordUse(dir, A, at('2026-12-27'))).toBe(false)
    recordUse(dir, A, at('2026-12-28'))
    const builds = readStableBuilds(dir)
    expect(builds).toEqual([{ commit: A, days: ['2026-12-27', '2026-11-20', '2026-12-28'] }])
    expect(countedBuilds(builds, '2026-12-28')).toEqual([{ commit: A, days: ['2026-12-27', '2026-12-28'] }])
  })

  it('a day of a clock that ran ahead does not hide the right days written after it once its date has come', () => {
    for (const day of ['2026-12-01', '2026-12-10', '2026-12-02', '2026-12-03', '2026-12-04']) recordUse(dir, A, at(day))
    expect(countedBuilds(readStableBuilds(dir), '2026-12-12')).toEqual([{ commit: A, days: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'] }])
  })

  it('with nothing else to go by, of two days in the wrong order the later one counts', () => {
    for (const day of ['2026-12-27', '2026-11-20']) recordUse(dir, A, at(day))
    expect(countedBuilds(readStableBuilds(dir), '2026-12-28')).toEqual([{ commit: A, days: ['2026-12-27'] }])
  })

  it('a build whose only day was dropped stays between two others: it may be the one without the Epic', () => {
    for (const [commit, day] of [[A, '2026-12-25'], [A, '2026-12-26'], [B, '2026-05-01'], [A, '2026-12-27'], [A, '2026-12-28']] as const) recordUse(dir, commit, at(day))
    expect(readStableBuilds(dir)).toEqual([
      { commit: A, days: ['2026-12-25', '2026-12-26'] },
      { commit: B, days: [] },
      { commit: A, days: ['2026-12-27', '2026-12-28'] },
    ])
  })

  it('a damaged file is set aside and the count starts again', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    writeFileSync(stableBuildsPath(dir), '{"builds":[{"commit":')
    recordUse(dir, A, at('2026-12-28'))
    expect(readStableBuilds(dir)).toEqual([{ commit: A, days: ['2026-12-28'] }])
    // The damaged one is kept beside it under another name.
    expect(readdirSync(dir)).toHaveLength(2)
  })
})
