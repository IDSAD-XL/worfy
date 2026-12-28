// worfy_find over every channel of worfy (worfy-polish ticket 557): the words of the ticket find their functions, the
// answer stays small, and the lists of what reads, what only shows and what is closed name channels that are there. The
// real contract is loaded, no handler.
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { CLOSED, closedReason, DECIDED_OPEN, HIDDEN, withoutHidden } from '../../src/main/assistant/calls/closed'
import { commentsIn, FIND_LIMIT_MAX, FunctionCatalog, inputSchemaOf } from '../../src/main/assistant/calls/catalog'
import { effectOf, MARKED_WRITE_READS, READING, SHOWING } from '../../src/main/assistant/calls/effects'
import { ANSWERING } from '../../src/main/assistant/calls/outcomes'
import type { InvokeChannel } from '../../src/shared/ipc/channels'
import { ms } from '../time-scale'

const contract = import.meta.glob<Record<string, unknown>>('../../src/shared/ipc/*.ts')

let channels: InvokeChannel[] = []
let catalog: FunctionCatalog

const isInvoke = (value: unknown): value is InvokeChannel => typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'invoke'

beforeAll(async () => {
  const modules = await Promise.all(Object.values(contract).map((load) => load()))
  channels = [...new Map(modules.flatMap((module) => Object.values(module).filter(isInvoke)).map((channel) => [channel.name, channel])).values()]
  catalog = new FunctionCatalog(() => Promise.resolve(channels))
}, ms(120_000))

const names = async (query: string, limit?: number): Promise<string[]> => (await catalog.find(query, limit)).results.map(({ channel }) => channel)

describe('worfy_find', () => {
  it('finds the function by the words of a request', async () => {
    expect(channels.length).toBeGreaterThan(400)
    expect(await names('schedule')).toEqual(expect.arrayContaining([expect.stringMatching(/^schedules\./u)]))
    expect(await names('create schedule')).toContain('schedules.create')
    expect(await names('archive session')).toEqual(expect.arrayContaining(['layout.archiveCandidates', 'layout.apply']))
    expect(await names('masking level')).toContain('projects.settings.set')
    expect((await names('github account')).some((name) => name.startsWith('projects.connect.accounts') || name.startsWith('integrations.gh'))).toBe(true)
  })

  it('answers few functions, each with what it does, its effect, its Machine and its schema', async () => {
    const { total, results } = await catalog.find('project settings')
    expect(total).toBeGreaterThan(results.length)
    expect(results).toHaveLength(5)
    expect(JSON.stringify(results).length).toBeLessThan(20_000)
    expect((await catalog.find('project', 500)).results).toHaveLength(FIND_LIMIT_MAX)
    const [pause] = (await catalog.find('schedules.pause')).results
    expect(pause).toMatchObject({ channel: 'schedules.pause', effect: 'changes', machine: 'any', about: expect.stringContaining('Pauses a Schedule') as unknown })
    expect(pause?.input).toMatchObject({ type: 'object', properties: { id: {} } })
  })

  it('answers the whole schema of a function asked for by its exact name', async () => {
    const { results } = await catalog.find('layout.apply')
    expect(results).toHaveLength(1)
    expect(JSON.stringify(results[0]?.input)).toContain('"archive"')
  })

  it('finds a function nobody described by its name and by its schema', async () => {
    const bare: InvokeChannel = { kind: 'invoke', name: 'lamp.setLight', input: z.object({ brightness: z.number() }), output: z.void(), access: 'local', use: null }
    const own = new FunctionCatalog(() => Promise.resolve([bare]), () => Promise.resolve(new Map()))
    expect((await own.find('light')).results[0]?.channel).toBe('lamp.setLight')
    expect((await own.find('brightness')).results[0]?.channel).toBe('lamp.setLight')
    expect((await own.find('volume')).results).toEqual([])
  })

  it('says why a closed function is closed, and shows no schema of it', async () => {
    expect((await catalog.find('integrations.setSecret')).results[0]).toMatchObject({ closed: expect.stringContaining('token') as unknown, input: null })
  })

  it('reads the comment above a definition and drops the notes to maintainers', () => {
    const source = "/**\n * Pauses it (worfy-schedules ticket 08): by you.\n */\nexport const a = invokeChannel('a.b', x)\n\nexport const c = invokeChannel(\n  'c.d',\n)"
    expect(commentsIn(source)).toEqual(new Map([['a.b', 'Pauses it: by you.']]))
  })
})

describe('the lists of the chat', () => {
  it('name channels that are there', () => {
    const all = new Set(channels.map(({ name }) => name))
    const listed = [...READING, ...SHOWING, ...MARKED_WRITE_READS, ...CLOSED.flatMap((group) => group.channels.filter((name) => !name.endsWith('.')))]
    expect(listed.filter((name) => !all.has(name))).toEqual([])
    const prefixes = [...DECIDED_OPEN.map(({ under }) => under), ...HIDDEN.map(({ under }) => under), ...CLOSED.flatMap((group) => group.channels.filter((name) => name.endsWith('.')))]
    expect(prefixes.filter((under) => ![...all].some((name) => name.startsWith(under)))).toEqual([])
    // A project channel carries its own mark: listing it as reading would say it twice.
    const marked = new Set(channels.filter(({ access }) => access === 'project').map(({ name }) => name))
    expect([...READING].filter((name) => marked.has(name))).toEqual([])
    // Listed only where the mark says «write» of what only reads.
    const uses = new Map(channels.map(({ name, use }) => [name, use]))
    expect([...MARKED_WRITE_READS].filter((name) => uses.get(name) !== 'write')).toEqual([])
  })

  it('count a channel without a mark as changing until somebody lists it', () => {
    expect(effectOf({ name: 'lamp.setLight', access: 'local', use: null })).toBe('changes')
    expect(effectOf({ name: 'schedules.list', access: 'project', use: 'read' })).toBe('reads')
    expect(effectOf({ name: 'schedules.pause', access: 'project', use: 'write' })).toBe('changes')
    expect(effectOf({ name: 'shell.openExternal', access: 'local', use: null })).toBe('changes')
    // It begins a build of an Update while «Update automatically» is on.
    expect(effectOf({ name: 'update.check', access: 'local', use: null })).toBe('changes')
    expect(effectOf({ name: 'projects.browse', access: 'project', use: 'write' })).toBe('reads')
  })

  it('close a channel by its name, and every one under a name that ends with a dot', () => {
    expect(closedReason('assistantChanges.accept')).toContain('this chat')
    expect(closedReason('assistantHome.anything')).toContain('pair')
    expect(closedReason('assistantChanges')).toBeNull()
    expect(closedReason('link.open')).toContain('password')
    expect(closedReason('link.openAgain')).toBeNull()
  })

  it('give the state of the link without the code that links a Machine', () => {
    const state = { linking: { code: '123456', linked: null }, linked: [{ id: 'a', name: 'mini' }] }
    expect(closedReason('link.state')).toBeNull()
    expect(withoutHidden('link.state', state)).toEqual({ linking: { linked: null }, linked: [{ id: 'a', name: 'mini' }] })
    expect(withoutHidden('stories.read', state)).toEqual(state)
  })

  it('leave open only these channels of Assistant itself: a new one may let the chat answer for the user', () => {
    const own = channels.filter(({ name }) => name.startsWith('assistant.') && closedReason(name) === null).map(({ name }) => name)
    expect(own.sort()).toEqual(['assistant.checkNow', 'assistant.configureDuty', 'assistant.forgetRule', 'assistant.pauseAfter', 'assistant.resumeDuty', 'assistant.settings', 'assistant.snooze', 'assistant.start', 'assistant.waiting'])
  })

  it('leave no channel that mentions a key, a token, a password, a secret or a code undecided', () => {
    const secret = /^(?:.*(?:token|password|passphrase|secret|credential|apikey|privatekey)s?|code|pairingcode|pin|otp|key)$/iu
    const mentions = (channel: InvokeChannel): string[] => {
      const found = new Set<string>()
      const walk = (value: unknown): void => {
        if (Array.isArray(value)) return value.forEach(walk)
        if (typeof value !== 'object' || value === null) return
        for (const [key, inner] of Object.entries(value)) {
          if (key === 'properties' && typeof inner === 'object' && inner !== null) for (const field of Object.keys(inner)) if (secret.test(field)) found.add(field)
          walk(inner)
        }
      }
      walk(inputSchemaOf(channel))
      // What a change answers reaches the model only when it was asked for its answer: else it hears that it was done.
      if (effectOf(channel) !== 'changes' || ANSWERING.has(channel.name)) walk(z.toJSONSchema(channel.output, { io: 'output', unrepresentable: 'any' }))
      return [...found].filter((field) => ![...DECIDED_OPEN, ...HIDDEN].some(({ under, fields }) => channel.name.startsWith(under) && fields.includes(field)))
    }
    expect(mentions({ kind: 'invoke', name: 'lamp.unlock', input: z.object({ password: z.string() }), output: z.void(), access: 'local', use: null })).toEqual(['password'])
    const undecided = channels.flatMap((channel) => {
      const fields = closedReason(channel.name) === null ? mentions(channel) : []
      return fields.length === 0 ? [] : [`${channel.name}: ${fields.join(', ')}`]
    })
    expect(undecided).toEqual([])
  })
})
