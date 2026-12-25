// src/main/masking/store.ts: a store file that cannot be read (worfy-prompt-privacy ticket 04). As with the link's
// secrets (test/unit/link-secrets-write.test.ts), the file is set aside under a name of its own, the store starts
// empty, and worfy goes on. Real folders under the system's temporary folder, made-up values only.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MaskingStore, maskingFile } from '../../src/main/masking/store'
import { removeTestTree } from '../remove'

const SESSION = { vendor: 'claude', id: 'made-up-session-0001' } as const

describe('MaskingStore: a file that cannot be read', () => {
  let root: string

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-masking-store-')))
  })

  afterEach(() => {
    removeTestTree(root)
  })

  it('is set aside: the store starts empty, names only the file it was set aside as, and writes anew', () => {
    const file = maskingFile(root)
    mkdirSync(join(root, 'masking'))
    writeFileSync(file, '{"version":1,"secrets":{"table:claude:made-up-session-0001":"{\\"values\\"')
    const store = new MaskingStore(file)
    expect(store.setAside).toBeNull()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const table = store.table(SESSION)
    // The line names the store it is about, not the link's secrets.
    expect(warn.mock.calls).toEqual([[expect.stringMatching(/^\[masking\] .*store\.json could not be read .* the masking secrets start empty$/)]])
    warn.mockRestore()
    expect(table.valueOf('‹EMAIL_1›')).toBeUndefined()
    expect(store.words('repo-0a1b2c3d')).toEqual([])
    expect(store.setAside).toMatch(/^store\.json\.unreadable-[0-9TZ-]+$/)
    expect(readdirSync(join(root, 'masking'))).toEqual([store.setAside])

    table.placeholderFor('EMAIL', 'made-up@example.com')
    store.saveTable(SESSION, table)
    expect(new MaskingStore(file).table(SESSION).valueOf('‹EMAIL_1›')).toBe('made-up@example.com')
  })

  it('an entry that is no table of the store reads as an empty table, and the other entries still read', () => {
    const file = maskingFile(root)
    mkdirSync(join(root, 'masking'))
    // Broken entries inside a file that reads as a whole: worfy writes none, a hand edit might.
    const entries = {
      'table:claude:made-up-session-0001': 'not json',
      'table:codex:made-up-thread-0002': '{"version":1,"values":{"‹EMAIL_1›":"made-up@example.com"}}',
      'words:repo-0a1b2c3d': '["Zorblax"]',
      'words:repo-broken': '{"no":"list"}',
    }
    writeFileSync(file, JSON.stringify({ version: 1, secrets: entries }))
    const store = new MaskingStore(file)
    expect(store.table(SESSION).valueOf('‹EMAIL_1›')).toBeUndefined()
    expect(store.table({ vendor: 'codex', id: 'made-up-thread-0002' }).valueOf('‹EMAIL_1›')).toBe('made-up@example.com')
    expect(store.words('repo-0a1b2c3d')).toEqual(['Zorblax'])
    // No list is known: an empty one would let the words through (worfy-polish ticket 437).
    expect(() => store.words('repo-broken')).toThrow('the own words in masking/store.json could not be read. Check Own words in Project settings and press Save')
    store.setWords('repo-broken', [])
    expect(store.words('repo-broken')).toEqual([])
    expect(store.setAside).toBeNull()
  })

  it('a key of an unknown type in a saved table answers no value and stays taken when the table is saved again', () => {
    const file = maskingFile(root)
    mkdirSync(join(root, 'masking'))
    const table = '{"version":1,"values":{"‹NOT_A_TYPE_1›":"made-up-value","‹EMAIL_1›":"made-up@example.com"}}'
    writeFileSync(file, JSON.stringify({ version: 1, secrets: { 'table:claude:made-up-session-0001': table } }))
    const store = new MaskingStore(file)
    const restored = store.table(SESSION)
    expect(restored.valueOf('‹NOT_A_TYPE_1›')).toBeUndefined()
    expect(restored.valueOf('‹EMAIL_1›')).toBe('made-up@example.com')
    expect(restored.placeholderFor('EMAIL', 'other-made-up@example.com')).toBe('‹EMAIL_2›')
    store.saveTable(SESSION, restored)
    const saved = JSON.parse(JSON.parse(readFileSync(file, 'utf8')).secrets['table:claude:made-up-session-0001'])
    expect(saved.values).toEqual({ '‹EMAIL_1›': 'made-up@example.com', '‹EMAIL_2›': 'other-made-up@example.com' })
    expect(saved.foreign).toEqual(['‹NOT_A_TYPE_1›'])
  })
})
