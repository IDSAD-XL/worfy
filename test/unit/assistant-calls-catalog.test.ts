// worfy_find over every channel of worfy (worfy-polish ticket 557): the words of the ticket find their functions, the
// answer stays small, and the lists of what reads, what only shows and what is closed name channels that are there. The
// real contract is loaded, no handler.
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { CLOSED, closedReason, DECIDED_OPEN, HIDDEN, withoutHidden } from '../../src/main/assistant/calls/closed'
import { commentsIn, FIND_LIMIT_MAX, FunctionCatalog, inputSchemaOf } from '../../src/main/assistant/calls/catalog'
import { effectOf, MARKED_WRITE_READS, READING, SHOWING } from '../../src/main/assistant/calls/effects'
import { ANSWERING } from '../../src/main/assistant/calls/outcomes'
import { present } from '../../src/main/assistant/calls/present'
import { schemaWithoutYes, withoutYes, YES_FIELDS } from '../../src/main/assistant/calls/yes'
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

  it('does not name what is for the developer of worfy alone', async () => {
    expect(closedReason('insights.week.setKey')).toContain('developer')
    expect((await catalog.find('insights.week.has')).results.map(({ channel }) => channel)).not.toContain('insights.week.has')
    expect((await names('weekly analytics week key of the developer', 500)).filter((name) => name.startsWith('insights.week'))).toEqual([])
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
    expect(own.sort()).toEqual(['assistant.checkNow', 'assistant.configureDuty', 'assistant.forgetRule', 'assistant.jiraSite', 'assistant.pair', 'assistant.pairNotes', 'assistant.pauseAfter', 'assistant.resumeDuty', 'assistant.settings', 'assistant.snooze', 'assistant.start', 'assistant.waiting'])
  })

  it('leave no field by which the model could say the yes of the person undecided', () => {
    const yes = /^(?:confirm\w*|force\w*|overrid\w*|overwrit\w*|again|anyway|asIs|reveal\w*|lose\w*|endTasks|stop|clear\w*|restart|rebuild|refresh|replace\w*|agree\w*|allow\w*|accept\w*|discard\w*|removed|ignore\w*|skip\w*|unsafe\w*|dangerous\w*)$/u
    const shown = [
      // The card says in words what goes as it is, or what is lost (present.ts).
      'agent.answerQuestion: asIs',
      'agent.send: override',
      'agent.send: reveal',
      'agent.sideQuestion: override',
      'agent.sideQuestion: reveal',
      'prReview.submit: removed',
      'product.layout: clearPlaces',
      'projects.removeProject: confirmed',
      'quitGrace.answer: lose',
      'stories.make: rebuild',
      // Nothing is lost: an empty draft, a shell that has ended, another first message.
      'prReview.start: restart',
      'projects.reviewer.build: refresh',
      'terminal.open: restart',
    ]
    const fieldsOf = (channel: InvokeChannel): string[] => {
      const found = new Set<string>()
      const walk = (value: unknown): void => {
        if (Array.isArray(value)) return value.forEach(walk)
        if (typeof value !== 'object' || value === null) return
        for (const [key, inner] of Object.entries(value)) {
          if (key === 'properties' && typeof inner === 'object' && inner !== null) Object.keys(inner).forEach((field) => found.add(field))
          walk(inner)
        }
      }
      walk(schemaWithoutYes(channel.name, inputSchemaOf(channel)))
      return [...found].filter((field) => yes.test(field)).map((field) => `${channel.name}: ${field}`)
    }
    const open = channels.filter((channel) => effectOf(channel) === 'changes' && closedReason(channel.name) === null)
    expect(open.flatMap(fieldsOf).sort()).toEqual(shown.sort())
    // The table names fields that are there, and what is left is an input its handler takes.
    const all = new Map(channels.map((channel) => [channel.name, channel]))
    for (const [name, fields] of Object.entries(YES_FIELDS)) for (const field of Object.keys(fields)) expect(JSON.stringify(inputSchemaOf(all.get(name) as InvokeChannel)), `${name}: ${field}`).toContain(`"${field}"`)
  })

  it('say in words what a function without a card of its own loses', async () => {
    const deps = { machine: null, read: () => Promise.resolve(null), about: () => Promise.resolve(''), has: () => false, valid: () => Promise.resolve(false) }
    const noteOf = async (name: string, input: object): Promise<string | null> => (await present(channels.find((channel) => channel.name === name) as InvokeChannel, input, deps)).note
    expect(await noteOf('product.layout', { projectId: 'shop', name: 'plans', clearPlaces: true })).toContain('places of all the nodes of this mind map are dropped')
    expect(await noteOf('product.layout', { projectId: 'shop', name: 'plans', id: 'n1', collapsed: true })).toBeNull()
    expect(await noteOf('stories.make', { projectId: 'shop', rebuild: true })).toContain('is replaced by the new one')
    expect(await noteOf('stories.make', { projectId: 'shop', rebuild: false })).toBeNull()
    expect(await noteOf('prReview.submit', { projectId: 'shop', removed: [{ body: 'Rename it' }] })).toContain('are not sent')
    expect(await noteOf('prReview.submit', { projectId: 'shop', removed: [] })).toBeNull()
  })

  it('refuse to end the shell of a Terminal in which a command runs or may run, each way there is (worfy-polish ticket 562)', async () => {
    const nodes = [{ id: 'terminal-1', kind: 'terminal', data: {} }, { id: 'note-1', kind: 'note', data: { text: 'Plan' } }]
    const titleWhile = async (running: unknown, name: string, input: object): Promise<string> => {
      const read = (channel: string): Promise<unknown> => Promise.resolve(channel === 'layout.get' ? { layout: { nodes } } : channel === 'terminal.running' ? running : null)
      const deps = { machine: null, read, about: () => Promise.resolve(''), has: () => false, valid: () => Promise.resolve(false) }
      return (await present(channels.find((channel) => channel.name === name) as InvokeChannel, { projectId: 'shop', ...input }, deps)).title
    }
    const ways = (nodeId: string): [string, object][] => [['layout.apply', { op: { op: 'remove', id: nodeId } }], ['trash.put', { nodeId }], ['terminal.close', { nodeId }]]
    for (const [name, input] of ways('terminal-1')) {
      await expect(titleWhile({ state: 'running', command: 'pnpm dev' }, name, input), name).rejects.toThrow('A command runs in Terminal terminal of shop, and closing it would end it. Only the user closes such a Terminal: tell them.')
      await expect(titleWhile({ state: 'background', command: 'pnpm dev' }, name, input), name).rejects.toThrow('A command runs in Terminal')
      await expect(titleWhile(null, name, input), name).rejects.toThrow('A command may be running in Terminal')
      expect(await titleWhile({ state: 'idle', command: null }, name, input), name).not.toBe('')
    }
    // Another change of the Terminal, and another Node, are not asked about.
    expect(await titleWhile(null, 'layout.apply', { op: { op: 'hide', id: 'terminal-1', hidden: true } })).toContain('Hide')
    for (const [name, input] of ways('note-1').slice(0, 2)) expect(await titleWhile(null, name, input), name).toContain('Plan')
  })

  it('say in the words of the window what a value allows, and show no field of a yes', async () => {
    const read = (name: string): Promise<unknown> => Promise.resolve(name === 'agent.capabilities' ? { permissionPresets: [{ id: 'full', label: 'Full access', description: 'Codex asks nothing.' }] } : null)
    const deps = { machine: null, read, about: () => Promise.resolve(''), has: () => false, valid: () => Promise.resolve(false) }
    const shown = (name: string, input: object, more: object = {}): ReturnType<typeof present> => present(channels.find((channel) => channel.name === name) as InvokeChannel, input, { ...deps, ...more })
    const noteOf = async (name: string, input: object, more: object = {}): Promise<string | null> => (await shown(name, input, more)).note
    expect(await noteOf('link.setMachineAccess', { id: 'mini', access: 'all' })).toBe('Full access: Works with your Projects as you do: Sessions, Terminal, Autopilot. It applies only while «Linked machines can work with my Projects» is on in Settings → Machines.')
    expect(await noteOf('link.setMachineAccess', { id: 'mini', access: 'read' })).toMatch(/^Read only: .* It applies only while «Linked machines can work with my Projects» is on in Settings → Machines\.$/)
    expect(await noteOf('link.setMachineAccess', { id: 'mini', access: 'off' })).toBe('Off: Cannot see or change your Projects.')
    expect(await noteOf('link.setAccess', { projectsAccess: true })).toContain('Linked machines can work with my Projects')
    expect(await noteOf('link.setAccess', { projectsAccess: false })).toContain('Work already started from a Linked machine keeps running')
    expect(await noteOf('agent.configure', { sessionId: 'one', change: { permissionMode: 'full' } })).toBe('Full access: Codex asks nothing.')
    expect(await noteOf('agent.configure', { sessionId: 'one', change: { permissionMode: 'bypassPermissions' } }, { read: () => Promise.resolve(null) })).toContain('Claude Code runs every tool without asking.')
    expect(await noteOf('agent.configure', { sessionId: 'one', change: { effort: 'high' } })).toBeNull()
    expect(await noteOf('integrations.setTools', { projectId: 'shop', id: 'a', tools: 'all' })).toContain('every tool of this Integration')
    expect(await noteOf('integrations.setTools', { projectId: 'shop', id: 'a', tools: ['search'] })).toBeNull()
    expect(await noteOf('integrations.setAutopilot', { projectId: 'shop', id: 'a', autopilot: true })).toContain('Autopilot never opens a sign-in window')
    expect(await noteOf('integrations.setAutopilot', { projectId: 'shop', id: 'a', autopilot: false })).toBeNull()
    expect((await shown('vendors.removeAccount', { accountId: 'work', confirmed: false })).rows.map(({ label }) => label)).not.toContain('Confirmed')
  })

  it('take such a field out of the input and of the schema', async () => {
    expect(withoutYes('integrations.remove', { id: 'a', confirmed: true })).toEqual({ id: 'a' })
    expect(withoutYes('vendors.removeAccount', { accountId: 'a', confirmed: true })).toEqual({ accountId: 'a', confirmed: false })
    expect(withoutYes('vendors.removeAccount', { accountId: 'a' })).toEqual({ accountId: 'a', confirmed: false })
    // Without the field the handler would take the call for one of a window, which has asked already.
    expect(withoutYes('agent.interrupt', { sessionId: 'a', endTasks: 9 })).toEqual({ sessionId: 'a', endTasks: 0 })
    expect(withoutYes('schedules.pause', { id: 'a', confirmed: true })).toEqual({ id: 'a', confirmed: true })
    const [found] = (await catalog.find('vendors.removeAccount')).results
    expect(found?.input).toMatchObject({ properties: { accountId: {} }, required: ['accountId'] })
    expect(JSON.stringify(found?.input)).not.toContain('confirmed')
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
