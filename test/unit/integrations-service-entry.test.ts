// The catalogue row main adds an Integration from and asks the way to sign in of (src/main/integrations/service-entry.ts;
// worfy-connector-catalogue ticket 03): the rows of the data file, or, with WORFY_CLAUDE_PLUGINS_FILE set (the e2e of
// Add integration), the rows of that file in their place, so the e2e never asks a real server.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mainServiceEntry } from '../../src/main/integrations/service-entry'
import { catalogueEntry } from '../../src/shared/integrations/catalogue'
import { CLAUDE_PLUGINS, serviceEntry } from '../../src/shared/integrations/plugin-catalogue'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-service-entry-'))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const first = CLAUDE_PLUGINS.servers[0]
if (first === undefined) throw new Error('the data file has no row')

/** A data file of the same form with the first row at `url`. */
function fixture(url: string): string {
  const path = join(dir, 'claude-plugins.json')
  writeFileSync(path, JSON.stringify({ source: CLAUDE_PLUGINS.source, servers: [{ ...first, url }] }))
  return path
}

describe('mainServiceEntry', () => {
  it('is serviceEntry while WORFY_CLAUDE_PLUGINS_FILE is not set', () => {
    expect(mainServiceEntry(first.key, {})).toBe(serviceEntry(first.key))
    expect(mainServiceEntry('linear', {})).toBe(catalogueEntry('linear'))
    expect(mainServiceEntry('claude-plugins:no-such-plugin', {})).toBeUndefined()
  })

  it('with the file set, the rows from Claude plugins are that file`s; worfy`s checked list stays', () => {
    const env = { WORFY_CLAUDE_PLUGINS_FILE: fixture('https://localhost:9/mcp') }
    expect(mainServiceEntry(first.key, env)).toMatchObject({ key: first.key, name: first.name, server: { kind: 'http', url: 'https://localhost:9/mcp' }, authFrom: 'server', source: 'claude-plugins' })
    expect(mainServiceEntry('linear', env)).toBe(catalogueEntry('linear'))
    const second = CLAUDE_PLUGINS.servers[1]
    if (second !== undefined) expect(mainServiceEntry(second.key, env)).toBeUndefined()
  })

  it('refuses a file that is not of the data file`s form, as the data file itself would be', () => {
    expect(() => mainServiceEntry(first.key, { WORFY_CLAUDE_PLUGINS_FILE: fixture('http://localhost:9/mcp') })).toThrow()
  })
})
