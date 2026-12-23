// The name an Integration's server has in a Session (worfy-integrations ticket 06; spec, implementation decisions,
// the server name in a Session; worfy-polish ticket 329): the slug of its label — Latin letters, digits and `-`, at most
// 24 characters — or, when that is taken, the slug with a part of the Integration's id, given once by the Machine's store.
// Never a name of a Claude Code server from the MCP inventory's last answer and never under worfy's own prefix `worfy-`;
// a name that is not the slug has a warning for the row.
// Claude Code drops a tool whose full name `mcp__<server>__<tool>` is longer than 128 characters without a word
// (the spike of ticket 01, 3.5): toolNameFits tells such a tool.
import { describe, expect, it } from 'vitest'
import { integrationServerNames, TOOL_NAME_MAX, toolNameFits } from '../../src/main/integrations/proxy'
import { freeServerName, nameWithId, serverNameSlug, SERVER_NAME_MAX, withServerNames } from '../../src/main/integrations/server-name'

describe('the slug of a label', () => {
  it('lowercase Latin letters, digits and -, one - for each run of anything else', () => {
    expect(serverNameSlug('Jira — client A')).toBe('jira-client-a')
    expect(serverNameSlug('  Linear (work) 2  ')).toBe('linear-work-2')
    expect(serverNameSlug('Café Notion')).toBe('cafe-notion')
    expect(serverNameSlug('my_server.v2')).toBe('my-server-v2')
  })

  it('a label with no Latin letter or digit is `integration`', () => {
    expect(serverNameSlug('Джира клиента')).toBe('integration')
    expect(serverNameSlug('— — —')).toBe('integration')
  })

  it('at most 24 characters, never ending in -', () => {
    expect(SERVER_NAME_MAX).toBe(24)
    const slug = serverNameSlug('Jira and Confluence — client with a long name')
    expect(slug.length).toBeLessThanOrEqual(24)
    expect(slug).toBe('jira-and-confluence-clie')
    expect(serverNameSlug('abcdefghijklmnopqrstuvw — x')).toBe('abcdefghijklmnopqrstuvw')
  })
})

describe('the names given on a Machine', () => {
  const A = { id: 'a1b2c3d4e5f60718', label: 'Jira: A' }
  const B = { id: 'b7c8d9e0f1a2b3c4', label: 'Jira (A)' }

  it('a list from before names gets them in its order: the first its slug, another of that slug a part of its id', () => {
    expect(withServerNames([A, B]).map((each) => each.serverName)).toEqual(['jira-a', 'jira-a-b7c8d9'])
    expect(withServerNames([B, A]).map((each) => each.serverName)).toEqual(['jira-a', 'jira-a-a1b2c3'])
  })

  it('a name kept stays, whoever else is there; a name nobody has any more is given to nobody', () => {
    expect(withServerNames([A, { ...B, serverName: 'jira-a' }]).map((each) => each.serverName)).toEqual(['jira-a-a1b2c3', 'jira-a'])
    expect(withServerNames([A], ['jira-a']).map((each) => each.serverName)).toEqual(['jira-a-a1b2c3'])
  })

  it('of two that say one name the second gets another', () => {
    expect(withServerNames([{ ...A, serverName: 'jira' }, { ...B, serverName: 'jira' }]).map((each) => each.serverName)).toEqual(['jira', 'jira-a'])
  })

  it('a slug under worfy`s own prefix has a part of the id: worfy-canvas is never shadowed', () => {
    expect(freeServerName('worfy canvas', A.id, new Set())).toBe('worfy-canvas-a1b2c3')
  })

  it('stays within 24 characters, and takes more of the id while a shorter part is taken', () => {
    const long = 'abcdefghijklmnopqrstuvwx'
    expect(nameWithId(long, A.id, new Set())).toBe('abcdefghijklmnopq-a1b2c3')
    expect(nameWithId(long, A.id, new Set(['abcdefghijklmnopq-a1b2c3']))).toBe('abcdefghijklmnop-a1b2c3d')
    // Every part of the id taken: another name still, of the same form.
    const all = new Set(Array.from({ length: 11 }, (_, n) => `jira-${A.id.slice(0, 6 + n)}`))
    const other = nameWithId('jira', A.id, all)
    expect(other).toMatch(/^jira-[0-9a-f]{6}$/u)
    expect(all.has(other)).toBe(false)
  })
})

describe('the names of a Project`s Integrations', () => {
  it('each has the name the Machine gave it, with no warning when that is its slug', () => {
    expect(
      integrationServerNames(
        [
          { id: 'aaaa1111', label: 'Jira — client A', serverName: 'jira-client-a' },
          { id: 'aaaa2222', label: 'Jira — client B', serverName: 'jira-client-b' },
        ],
        [],
      ),
    ).toEqual([
      { id: 'aaaa1111', name: 'jira-client-a', warning: null },
      { id: 'aaaa2222', name: 'jira-client-b', warning: null },
    ])
  })

  it('a name that is not the slug has a warning, also when what took the slug is not in this Project', () => {
    const [named] = integrationServerNames([{ id: 'aaaa2222', label: 'Jira', serverName: 'jira-aaaa22' }], [])
    expect(named?.name).toBe('jira-aaaa22')
    expect(named?.warning).toMatch(/jira is taken by another Integration of this Machine.*jira-aaaa22/u)
    expect(integrationServerNames([{ id: 'aaaa2222', label: 'worfy canvas', serverName: 'worfy-canvas-aaaa22' }], [])[0]?.warning).toMatch(/worfy's own/u)
  })

  it('a name of a Claude Code server from the inventory gets a part of the id and a warning, compared without case', () => {
    const linear = { id: 'aaaa1111', label: 'Linear', serverName: 'linear' }
    expect(integrationServerNames([linear], ['example-notes', 'Linear'])).toEqual([{ id: 'aaaa1111', name: 'linear-aaaa11', warning: expect.stringMatching(/Claude Code/u) as unknown }])
    expect(integrationServerNames([linear], ['linear', 'linear-aaaa11'])[0]?.name).toBe('linear-aaaa111')
    // Nor the name of another Integration.
    expect(integrationServerNames([linear, { id: 'aaaa1122', label: 'Linear', serverName: 'linear-aaaa11' }], ['linear']).map((each) => each.name)).toEqual(['linear-aaaa111', 'linear-aaaa11'])
  })
})

describe('the full name of a tool', () => {
  it('fits when mcp__<server>__<tool> is at most 128 characters', () => {
    expect(TOOL_NAME_MAX).toBe(128)
    const server = 'a'.repeat(24)
    const longest = 'b'.repeat(128 - 'mcp__'.length - 24 - '__'.length)
    expect(toolNameFits(server, longest)).toBe(true)
    expect(toolNameFits(server, `${longest}c`)).toBe(false)
  })
})
