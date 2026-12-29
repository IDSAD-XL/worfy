// What the answer of a function says of the change it ran (worfy-polish ticket 557; src/main/assistant/calls/outcomes.ts), over
// the real contract: every function that changes something and is open to the chat has its line, every answer its schema
// allows is known to that line, and an answer that says no is never «Done». A new channel, or a new word in the answer of
// an old one, is red here until somebody says what it means.
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { closedReason } from '../../src/main/assistant/calls/closed'
import { effectOf } from '../../src/main/assistant/calls/effects'
import { ANSWERING, DONE, outcomeOf, OUTCOMES, questionOf } from '../../src/main/assistant/calls/outcomes'
import { YES_FIELDS } from '../../src/main/assistant/calls/yes'
import { INTERRUPT_ENDS } from '../../src/main/diagnostics/memory-watch-app'
import { tasksWouldEnd } from '../../src/shared/agent/background-tasks'
import type { InvokeChannel } from '../../src/shared/ipc/channels'
import { CANVAS_NOT_SAVED } from '../../src/shared/ipc/projects'
import { ms } from '../time-scale'

const contract = import.meta.glob<Record<string, unknown>>('../../src/shared/ipc/*.ts')
const isInvoke = (value: unknown): value is InvokeChannel => typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'invoke'

let changing: InvokeChannel[] = []

beforeAll(async () => {
  const modules = await Promise.all(Object.values(contract).map((load) => load()))
  const channels = [...new Map(modules.flatMap((module) => Object.values(module).filter(isInvoke)).map((channel) => [channel.name, channel])).values()]
  changing = channels.filter((channel) => effectOf(channel) === 'changes' && closedReason(channel.name) === null)
}, ms(120_000))

interface Schema {
  $ref?: string
  $defs?: Record<string, Schema>
  const?: unknown
  enum?: unknown[]
  anyOf?: Schema[]
  oneOf?: Schema[]
  allOf?: Schema[]
  type?: string
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
}

/** Answers a schema allows: its simplest one of each branch, and that with every other word, yes or no of a field, two levels deep. */
function answersOf(channel: InvokeChannel): unknown[] {
  const root = z.toJSONSchema(channel.output, { io: 'output', unrepresentable: 'any' }) as Schema
  const resolved = (schema: Schema): Schema => {
    if (schema.$ref === undefined) return schema
    return resolved(schema.$ref === '#' ? root : (root.$defs?.[schema.$ref.split('/').at(-1) ?? ''] ?? {}))
  }
  const branches = (schema: Schema): Schema[] => {
    const inner = resolved(schema)
    const of = inner.anyOf ?? inner.oneOf
    return of === undefined ? [inner] : of.flatMap(branches)
  }
  const simplest = (given: Schema, depth: number): unknown => {
    const schema = branches(given)[0] ?? {}
    if ('const' in schema) return schema.const
    if (schema.enum !== undefined) return schema.enum[0]
    if (schema.type === 'object') return depth > 6 ? {} : Object.fromEntries(Object.entries(schema.properties ?? {}).flatMap(([key, each]) => (schema.required?.includes(key) === true ? [[key, simplest(each, depth + 1)]] : [])))
    if (schema.type === 'array') return depth > 6 || schema.items === undefined ? [] : [simplest(schema.items, depth + 1)]
    return schema.type === 'string' ? 'words' : schema.type === 'number' || schema.type === 'integer' ? 1 : schema.type === 'boolean' ? true : null
  }
  const variants = (given: Schema, depth: number): unknown[] =>
    branches(given).flatMap((schema) => {
      if ('const' in schema) return [schema.const]
      if (schema.enum !== undefined) return schema.enum
      if (schema.type === 'boolean') return [true, false]
      if (schema.type !== 'object' || depth === 0) return [simplest(schema, 0)]
      const base = simplest(schema, 0) as Record<string, unknown>
      return [base, ...Object.entries(schema.properties ?? {}).flatMap(([key, each]) => (schema.required?.includes(key) === true ? variants(each, depth - 1).map((value) => ({ ...base, [key]: value })) : []))]
    })
  return variants(root, 3)
}

describe('every function that changes something', () => {
  it('has its line in the table, and the table no other', () => {
    expect(changing.length).toBeGreaterThan(150)
    expect(changing.map(({ name }) => name).filter((name) => !Object.hasOwn(OUTCOMES, name))).toEqual([])
    const names = new Set(changing.map(({ name }) => name))
    expect(Object.keys(OUTCOMES).filter((name) => !names.has(name))).toEqual([])
    expect([...ANSWERING].filter((name) => !names.has(name))).toEqual([])
  })

  it('knows every answer its schema allows', () => {
    const unknown = changing.flatMap((channel) => answersOf(channel).flatMap((answer) => (outcomeOf(channel.name, answer, {}).kind === 'unknown' ? [`${channel.name}: ${JSON.stringify(answer)?.slice(0, 200)}`] : [])))
    // No check was ever made: the answer of a check always has one.
    expect(unknown.filter((line) => !line.startsWith('update.check: '))).toEqual([])
  })

  it('is never «Done» by an answer whose word is a refusal', () => {
    const no = new Set(['rejected', 'refused', 'invalid', 'busy', 'declined', 'conflict', 'failed', 'cancelled', 'unavailable', 'too-old', 'changed-since', 'autopilot', 'unknown', 'confirm'])
    const wrong = changing.flatMap((channel) =>
      answersOf(channel).flatMap((answer) => {
        const { status, outcome } = (answer ?? {}) as { status?: unknown; outcome?: unknown }
        return [status, outcome].some((word) => typeof word === 'string' && no.has(word)) && outcomeOf(channel.name, answer, {}).kind === 'done' ? [`${channel.name}: ${String(status ?? outcome)}`] : []
      }),
    )
    expect(wrong).toEqual([])
  })

  it('that is «Done» by any answer has no field that could say no', () => {
    const telling = /^(?:ok|status|outcome|refused|refusal|error|problem|blocked|done|sent|removed|answered|started|restarted|stopped|kept|saved|cancelled|opened|taken|held|returned|interrupted|written)$/u
    // How many were removed; the error is of the last read of GitHub, not of the mark; `kept` false: it was read before.
    const decided = ['integrations.cleanUp: removed', 'prInbox.markSeen: error', 'stories.markRead: kept']
    const found = changing
      .filter(({ name }) => OUTCOMES[name] === DONE)
      .flatMap((channel) => [...new Set(answersOf(channel).flatMap((answer) => (typeof answer === 'object' && answer !== null && !Array.isArray(answer) ? Object.keys(answer) : [])))].filter((field) => telling.test(field)).map((field) => `${channel.name}: ${field}`))
    expect(found.filter((line) => !decided.includes(line))).toEqual([])
  })
})

describe('an answer', () => {
  const of = (channel: string, answer: unknown, input: unknown = {}): object => outcomeOf(channel, answer, input)

  it('nobody described is said as it is, never «Done»', () => {
    expect(of('lamp.setLight', { status: 'dimmed' })).toEqual({ kind: 'unknown', text: 'worfy answered: {"status":"dimmed"}' })
    expect(of('projects.add', { status: 'postponed' })).toEqual({ kind: 'unknown', text: 'worfy answered: {"status":"postponed"}' })
    // A refusal of another build, where this one expects none.
    expect(of('projects.pause', { ok: false, reason: 'no' })).toMatchObject({ kind: 'unknown' })
    expect(of('agent.restart', undefined)).toEqual({ kind: 'unknown', text: 'worfy answered: nothing' })
  })

  it('that refuses gives its words', () => {
    expect(of('projects.add', { status: 'rejected', reason: 'It has no git.' })).toEqual({ kind: 'refused', text: 'It has no git.' })
    expect(of('prInbox.send', { results: [{ outcome: 'sent' }, { outcome: 'failed', reason: 'no rights' }] })).toEqual({ kind: 'refused', text: '1 of 2 replies were not sent: no rights' })
    expect(of('gettingStarted.removeDemo', { removed: false })).toEqual({ kind: 'refused', text: 'You said no in the dialog.' })
    expect(of('harness.install', { outcome: 'done', status: { state: { kind: 'error', reason: 'no node' } } })).toEqual({ kind: 'refused', text: 'no node' })
  })

  it('that asks once more brings what the yes is, by the fields the model may not set', () => {
    const asked = of('projects.accounts.set', { status: 'confirm', sessions: [{ sessionId: 'one', name: 'Fix the login' }] })
    expect(asked).toEqual({ kind: 'asks', text: expect.stringContaining('Fix the login') as unknown, yes: { stop: ['one'] } })
    expect(of('projects.accounts.set', { status: 'failed', reason: 'The disk is full' })).toMatchObject({ kind: 'refused' })
    expect(of('vendors.removeAccount', { removed: false, projects: [{ name: 'shop' }] })).toMatchObject({ kind: 'asks', yes: { confirmed: true } })
    expect(of('integrations.remove', { status: 'confirm', projects: ['shop'] })).toMatchObject({ kind: 'asks', yes: { confirmed: true } })
    expect(of('autopilot.start', { status: 'stopped', runningElsewhere: { message: 'It runs on mini.' } })).toMatchObject({ kind: 'asks', text: expect.stringContaining('It runs on mini.') as unknown, yes: { override: true } })
    expect(of('epic.save', { kind: 'already', files: ['docs/plan.md'] })).toMatchObject({ kind: 'asks', text: expect.stringContaining('docs/plan.md') as unknown, yes: { again: true } })
    const unsaved = `${CANVAS_NOT_SAVED}no space is left. Nothing was removed.`
    expect(of('projects.removeProject', { status: 'refused', reason: unsaved, workflowFolder: null, canvasNotSaved: true })).toMatchObject({ kind: 'asks', text: expect.stringContaining('is lost') as unknown, yes: { loseCanvas: true } })
    expect(of('projects.removeProject', { status: 'refused', reason: 'Its folder holds tickets.', workflowFolder: null })).toEqual({ kind: 'refused', text: 'Its folder holds tickets.' })
  })

  it('that is an error asks only by the words of a question', () => {
    for (const [channel, what] of [['sessions.close', 'closing it'], ['agent.close', 'closing it'], ['orchestrator.newConversation', 'a new Orchestrator Session'], ['memory.interrupt', INTERRUPT_ENDS]] as const) {
      expect(questionOf(channel, tasksWouldEnd(1, what))).toMatchObject({ kind: 'asks', yes: { endTasks: 1 } })
      expect(questionOf(channel, tasksWouldEnd(12, what))).toMatchObject({ kind: 'asks', yes: { endTasks: 12 } })
      expect(questionOf(channel, 'The Session is in a turn: Interrupt it before closing')).toBeNull()
    }
    expect(questionOf('projects.remove', `${CANVAS_NOT_SAVED}no space is left. The Project stays in the list.`)).toMatchObject({ yes: { loseCanvas: true } })
    expect(questionOf('projects.remove', 'The active Project stays.')).toBeNull()
    expect(questionOf('projects.pause', tasksWouldEnd(1, 'closing it'))).toBeNull()
  })

  it('asks for the very fields the model may not set', () => {
    const asked = changing.flatMap((channel) => answersOf(channel).flatMap((answer) => {
      const outcome = outcomeOf(channel.name, answer, {})
      return outcome.kind === 'asks' ? Object.keys(outcome.yes).filter((field) => !Object.hasOwn(YES_FIELDS[channel.name] ?? {}, field)).map((field) => `${channel.name}: ${field}`) : []
    }))
    expect(asked).toEqual([])
  })

  it('that did it says what is left to know', () => {
    expect(of('autoApproval.set', { mode: 'off', saved: 'on', blocked: 'the policy is broken' }, { mode: 'on' })).toMatchObject({ kind: 'done', note: expect.stringContaining('the policy is broken') as unknown })
    expect(of('autoApproval.set', { mode: 'off', saved: 'off', blocked: null }, { mode: 'on' })).toMatchObject({ kind: 'refused' })
    expect(of('projects.pause', { projects: [] })).toEqual({ kind: 'done', note: null })
  })
})
