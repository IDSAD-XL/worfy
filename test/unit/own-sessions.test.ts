// The folders whose Claude Code Sessions are worfy's own (src/main/storage/own-sessions.ts; worfy-polish ticket 371).
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { assistantSessionDir, ownSessionFolders } from '../../src/main/storage/own-sessions'
import { removeTree } from '../../src/main/storage/remove'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-own-sessions-')))
afterAll(() => removeTree(root))
let temp = ''
beforeEach(() => {
  temp = mkdtempSync(join(root, 'case-'))
})

describe("the folders of worfy's own Sessions", () => {
  it('is the folder the Assistant runs in, before it is made and after', () => {
    const data = join(temp, 'data')
    expect(ownSessionFolders(data)).toEqual([assistantSessionDir(data)])
    mkdirSync(assistantSessionDir(data), { recursive: true })
    expect(ownSessionFolders(data)).toEqual([assistantSessionDir(data)])
  })

  it('names it by its real path too when the data folder is reached through a link: Claude Code names a cwd so', () => {
    const real = join(temp, 'real')
    const link = join(temp, 'link')
    mkdirSync(assistantSessionDir(real), { recursive: true })
    symlinkSync(real, link, 'junction')
    expect(ownSessionFolders(link)).toEqual([assistantSessionDir(link), assistantSessionDir(real)])
  })
})
