// The fingerprint of an error (src/shared/insights/fingerprint.ts, worfy-insights ticket 02): the same error on two
// computers has one, two errors have two.
import { hash } from 'node:crypto'
import { resolve } from 'node:path'
import { resolveConfig } from 'electron-vite'
import { describe, expect, it } from 'vitest'
import { Cleaner } from '../../src/main/insights/clean'
import { AUTOPILOT_STOP_REASONS } from '../../src/shared/autopilot/cycle'
import { autopilotStop, fingerprintOf, isErrorStop, logError, mainThreadBlocks, processGone, STOP_IS_ERROR, templateOf, worfyFunctions } from '../../src/shared/insights/fingerprint'
import { linesOf, LINUX, MAC, WINDOWS, type Person } from '../insights-people'

const sha256 = (text: string): string => hash('sha256', text, 'hex')
const labelOf = (line: string): string => /^\[([^\]]+)\]/.exec(line)![1]!
const errorOf = (line: string, person: Person): ReturnType<typeof logError> => logError(labelOf(line), new Cleaner(person.names, person.app).clean(line).key)
const printOf = (line: string, person = MAC): string => fingerprintOf(errorOf(line, person), sha256)

describe('one error on several computers', () => {
  it.each(linesOf(MAC).map((line, index) => [labelOf(line), index] as const))('has one fingerprint: [%s], line %i', (_label, index) => {
    const templates = [MAC, WINDOWS, LINUX].map((person) => errorOf(linesOf(person)[index]!, person).key)
    expect(templates[1]).toEqual(templates[0])
    expect(templates[2]).toEqual(templates[0])
    expect(printOf(linesOf(MAC)[index]!, MAC)).toBe(printOf(linesOf(WINDOWS)[index]!, WINDOWS))
  })

  it('and another line has another one', () => {
    const lines = linesOf(MAC)
    expect(new Set(lines.map((line) => printOf(line))).size).toBe(lines.length)
  })

  it('16 hex digits of SHA-256 over the number of the rules, the kind and the parts', () => {
    expect(fingerprintOf({ kind: 'log', key: ['update', 'x'] }, sha256)).toBe(sha256('[1,"log","update","x"]').slice(0, 16))
  })
})

describe('a line of the log', () => {
  it('has another fingerprint with another label', () => expect(printOf('[update] it failed')).not.toBe(printOf('[link] it failed')))

  it.each([
    ['numbers', 'took 12 ms after 3.5 s', 'took <n> ms after <n> s'],
    ['ids', 'run 2026-12-28T09-15-02-113Z-a1b2c3 of terminal-12ab34 at 71e3506', 'run <time> of <id> at <id>'],
    ['times', 'until 2026-12-28T09:15:02.113Z', 'until <time>'],
    ['quoted texts', 'a "b c" d \'e\' or `f`', 'a <text> d <text> or <text>'],
    ['a quote that was cut', 'a "b c', 'a <text>'],
    ['the values Masking hid', 'of ‹EMAIL_12›, ‹API_KEY_1› and ‹UUID_3›', 'of <email>, <secret> and <id>'],
    ['a list', 'of <project>, <project> and <project>', 'of <project>'],
    ['only the first line', 'it failed\n  of someone', 'it failed'],
  ])('the template is without %s', (_what, text, template) => expect(templateOf(text)).toBe(template))

  it('keeps an apostrophe', () => expect(templateOf("it doesn't fit")).toBe("it doesn't fit"))
})

describe('an exception', () => {
  const stack = (frames: string[], message = '[agent] it failed TypeError: x is null'): string => [message, ...frames.map((frame) => `    at ${frame}`)].join('\n')
  const own = (name: string, line = 1): string => `${name} (out/main/index.js:${line}:2)`

  it('is its type and the first five functions of worfy, without the places in them', () => {
    const names = ['a', 'B.c', 'async D.e', 'new F', 'g [as h]', 'i']
    const error = logError('agent', stack(names.map((name) => own(name))))
    expect(error).toMatchObject({ kind: 'exception', functions: ['a', 'B.c', 'D.e', 'F', 'g'] })
    expect(error.key).toEqual(['agent', 'TypeError', 'a', 'B.c', 'D.e', 'F', 'g'])
    expect(logError('agent', stack(names.map((name, index) => own(name, 100 + index)), '[agent] later TypeError: y is null')).key).toEqual(error.key)
    expect(logError('agent', stack([own('a')], '[agent] x RangeError: y')).key).not.toEqual(logError('agent', stack([own('a')])).key)
  })

  it('does not take the functions of others', () => {
    expect(worfyFunctions(stack(['run (node:internal/x:1:2)', 'go (<path>)', own('mine'), 'Object.<anonymous> (out/main/index.js:1:2)', 'constructor (src/main/a.ts:1:2)']))).toEqual(['mine', 'Object.<anonymous>', 'constructor'])
  })

  it('with no function of worfy in its stack is a line of the log', () => {
    expect(logError('agent', stack(['run (node:internal/x:1:2)']))).toMatchObject({ kind: 'log', functions: [] })
  })

  it('the names of functions are in the build: no part of it is minified', async () => {
    const { config } = await resolveConfig({ root: resolve(import.meta.dirname, '../..'), logLevel: 'silent' }, 'build')
    expect(config?.main?.build?.minify ?? false).toBe(false)
    expect(config?.renderer?.build?.minify ?? false).toBe(false)
  })
})

describe('an Autopilot stop', () => {
  it('every reason is an error or not', () => {
    expect(Object.keys(STOP_IS_ERROR).sort()).toEqual([...AUTOPILOT_STOP_REASONS].sort())
    expect(AUTOPILOT_STOP_REASONS.filter(isErrorStop)).toEqual(['no-progress', 'wave-unfinished', 'session-error', 'turn-error', 'send-failed', 'workflow-error', 'background-stalled', 'start-refused', 'main-red', 'turn-hung'])
  })

  it('a reason this worfy does not know is none', () => {
    expect(isErrorStop('of-a-newer-worfy')).toBe(false)
    expect(isErrorStop('constructor')).toBe(false)
  })

  it('has a fingerprint of its reason', () => {
    expect(fingerprintOf(autopilotStop('turn-hung'), sha256)).not.toBe(fingerprintOf(autopilotStop('main-red'), sha256))
  })
})

describe('a process that ended', () => {
  it('has a fingerprint of its type and the reason; a clean exit is no error', () => {
    const prints = [processGone('GPU', 'crashed'), processGone('GPU', 'oom'), processGone('renderer', 'crashed')].map((error) => fingerprintOf(error!, sha256))
    expect(new Set(prints).size).toBe(3)
    expect(processGone('Utility', 'clean-exit')).toBeNull()
  })
})

describe('blocks of the main thread', () => {
  it('nine short ones are no error, ten are, and so is one of 2.1 s', () => {
    const short = (count: number): number[] => Array<number>(count).fill(250)
    expect(mainThreadBlocks('layout.save', short(9))).toBeNull()
    expect(mainThreadBlocks('layout.save', short(10))).toMatchObject({ kind: 'main-thread', label: 'layout.save' })
    expect(mainThreadBlocks('layout.save', [2_100])).not.toBeNull()
    expect(mainThreadBlocks('layout.save', [2_000])).toBeNull()
  })
})
