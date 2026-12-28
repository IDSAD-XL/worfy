// Which builds of the Stable copy were used, and on which days (worfy-guided-acceptance ticket 08,
// src/main/acceptance/stable-builds.ts): the file `stable-builds.json` of a temporary data folder. The clock is given.
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KEEP_DAYS, readStableBuilds, recordUse, stableBuildsPath, useRecorder, type UseRecorder } from '../../src/main/acceptance/stable-builds'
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

  it(`days older than ${KEEP_DAYS} days go, with the build that has no other`, () => {
    recordUse(dir, A, at('2026-09-01'))
    recordUse(dir, B, at('2026-09-28'))
    recordUse(dir, B, at('2026-09-29'))
    recordUse(dir, B, at('2026-12-28'))
    expect(readStableBuilds(dir)).toEqual([{ commit: B, days: ['2026-09-29', '2026-12-28'] }])
  })

  it('days of a clock that ran ahead go once it is right, and the count goes on', () => {
    recordUse(dir, A, at('2026-12-27'))
    recordUse(dir, A, at('2027-03-01'))
    recordUse(dir, B, at('2027-03-02'))
    expect(recordUse(dir, A, at('2026-12-28'))).toBe(true)
    expect(readStableBuilds(dir)).toEqual([{ commit: A, days: ['2026-12-27', '2026-12-28'] }])
    // Also when today is written already.
    recordUse(dir, B, at('2027-03-02'))
    expect(recordUse(dir, A, at('2026-12-28'))).toBe(true)
    expect(readStableBuilds(dir)).toEqual([{ commit: A, days: ['2026-12-27', '2026-12-28'] }])
    expect(recordUse(dir, A, at('2026-12-28'))).toBe(false)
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
