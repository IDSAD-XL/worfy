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

  const names = (...given: Parameters<typeof withServerNames>): string[] => withServerNames(...given).integrations.map((each) => each.serverName)
  const labelled = (...labels: string[]): { id: string; label: string }[] => labels.map((label, n) => ({ id: `${String.fromCharCode(97 + n).repeat(6)}0000000000`, label }))

  it('a list from before names: the only owner of a slug keeps it, and a slug of two goes to neither, nor does a number of it', () => {
    expect(withServerNames([A, { id: 'c0c0c0c0c0c0c0c0', label: 'Linear' }, B])).toMatchObject({
      integrations: [{ serverName: 'jira-a-a1b2c3' }, { serverName: 'linear' }, { serverName: 'jira-a-b7c8d9' }],
      retired: ['jira-a', 'jira-a-2', 'jira-a-3', 'linear-2'],
    })
    expect(withServerNames(labelled('Jira', 'Jira.', 'Jira!')).retired).toEqual(['jira', 'jira-2', 'jira-3', 'jira-4'])
    expect(withServerNames([A, B], ['tracker']).retired).toEqual(['tracker', 'jira-a', 'jira-a-2', 'jira-a-3'])
  })

  it('a list from before names does not tell of Claude Code`s servers: next to one called `jira`, «Jira» was `jira-2`', () => {
    // So `jira-2` may have led to either of the two, and goes to neither (worfy-polish ticket 334).
    for (const labels of [['Jira', 'Jira 2'], ['Jira 2', 'Jira']]) {
      const { integrations, retired } = withServerNames(labelled(...labels))
      expect(integrations.find((each) => each.label === 'Jira')?.serverName).toBe('jira')
      expect(integrations.find((each) => each.label === 'Jira 2')?.serverName).toMatch(/^jira-2-[ab]{6}$/u)
      expect([...retired].sort()).toEqual(['jira-2', 'jira-2-2', 'jira-3'])
    }
    // Nor does a number that follows it: «Jira» was `jira-4` where all three slugs were taken. Without «Jira 2» it was never `jira-3`.
    expect(names(labelled('Jira', 'Jira 2', 'Jira 3'))).toEqual(['jira', 'jira-2-bbbbbb', 'jira-3-cccccc'])
    expect(names(labelled('Jira', 'Jira 3'))).toEqual(['jira', 'jira-3'])
    // Nor to one added later; a slug with one owner stays its own.
    expect(withServerNames(labelled('Linear'))).toMatchObject({ integrations: [{ serverName: 'linear' }], retired: ['linear-2'] })
  })

  it('a slug that may have been a number of another one goes to nobody either: «Jira 2» next to two «Jira»', () => {
    // The two were `jira` and `jira-2`, or `jira-3` where «Jira 2» had taken its slug; «Jira 2» then was `jira-2-2`.
    const { integrations, retired } = withServerNames(labelled('Jira', 'Jira.', 'Jira 2'))
    expect(integrations.map((each) => each.serverName)).toEqual(['jira-aaaaaa', 'jira-bbbbbb', 'jira-2-cccccc'])
    expect([...retired].sort()).toEqual(['jira', 'jira-2', 'jira-2-2', 'jira-3', 'jira-4'])
    // Wherever it stands in the list.
    expect([...withServerNames(labelled('Jira 2', 'Jira', 'Jira.')).retired].sort()).toEqual(['jira', 'jira-2', 'jira-2-2', 'jira-3', 'jira-4'])
    // A number they could not reach stays its owner's.
    expect(names(labelled('Jira', 'Jira.', 'Jira 4'))).toEqual(['jira-aaaaaa', 'jira-bbbbbb', 'jira-4'])
  })

  it('a slug under worfy`s prefix had a number even alone: that number goes to nobody', () => {
    expect(withServerNames(labelled('worfy canvas'))).toMatchObject({ integrations: [{ serverName: 'worfy-canvas-aaaaaa' }], retired: ['worfy-canvas', 'worfy-canvas-2'] })
    expect(withServerNames(labelled('worfy canvas', 'Worfy: canvas')).retired).toEqual(['worfy-canvas', 'worfy-canvas-2', 'worfy-canvas-3'])
  })

  it('a number is cut into 24 characters as it was then', () => {
    const long = 'abcdefghijklmnopqrstuvwx'
    expect(withServerNames(labelled(long, `${long}y`)).retired).toEqual([long, 'abcdefghijklmnopqrstuv-2', 'abcdefghijklmnopqrstuv-3'])
  })

  it('a name kept stays, whoever else is there; a name nobody has any more is given to nobody', () => {
    expect(names([A, { ...B, serverName: 'jira-a' }])).toEqual(['jira-a-a1b2c3', 'jira-a'])
    expect(names([A], ['jira-a'])).toEqual(['jira-a-a1b2c3'])
  })

  it('of two that say one name the second gets another', () => {
    expect(names([{ ...A, serverName: 'jira' }, { ...B, serverName: 'jira' }])).toEqual(['jira', 'jira-a'])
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
