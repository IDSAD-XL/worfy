// The check that fails a test file which left a folder in the temporary folder of the machine (test/temp-folders.ts and
// test/setup-temp-folders.ts, worfy-polish ticket 620).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTestTree } from '../remove'
import { noteTempFolders, type TempFolders } from '../temp-folders'

const PREFIX = 'worfy-temp-folders-'
let folders: TempFolders
const made: string[] = []

beforeEach(() => {
  folders = noteTempFolders()
})
afterEach(() => {
  folders.stop()
  for (const folder of made.splice(0)) removeTestTree(folder)
})

const make = (): string => {
  const folder = mkdtempSync(join(tmpdir(), PREFIX))
  made.push(folder)
  return folder
}

describe('the folders a test file left', () => {
  it('are those there at its end, each with the files in it; a removed one is none', () => {
    removeTestTree(make())
    const [empty, full] = [make(), make()]
    mkdirSync(join(full, 'data'))
    for (const name of ['a', 'b', 'c', 'd']) writeFileSync(join(full, 'data', name), '')
    const [first, second] = folders.takeLeft() as [string, string]
    expect(first).toBe(`${empty} (no files)`)
    expect(second.startsWith(`${full} (`)).toBe(true)
    expect(second).toMatch(/\(data.a, data.b, data.c, 1 more\)$/u)
    expect(folders.takeLeft()).toEqual([])
  })

  it('count the one a late write made again after its removal', () => {
    const folder = make()
    removeTestTree(folder)
    mkdirSync(folder)
    writeFileSync(join(folder, 'layout.json'), '{}')
    expect(folders.takeLeft()).toEqual([`${folder} (layout.json)`])
  })

  it('count one made by node:fs/promises, and none made inside another folder', async () => {
    const folder = await mkdtemp(join(tmpdir(), PREFIX))
    made.push(folder)
    await mkdtemp(join(folder, 'inner-'))
    expect(folders.takeLeft()).toEqual([`${folder} (no files)`])
  })

  it('are looked for no more after stop()', () => {
    folders.stop()
    expect(basename(make()).startsWith(PREFIX)).toBe(true)
    expect(folders.takeLeft()).toEqual([])
  })
})

describe('the setup files of vitest.config.ts', () => {
  // Its hook runs after those of every other setup file and of the test file, which remove their folders: vitest runs the
  // hooks after a file in the reverse order.
  it('begin with the check, for every project', () => {
    const config = readFileSync(join(import.meta.dirname, '..', '..', 'vitest.config.ts'), 'utf8')
    expect(config).toContain("setupFiles: ['test/setup-temp-folders.ts', ")
  })
})
