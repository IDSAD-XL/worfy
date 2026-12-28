// The fingerprint of an error (src/shared/insights/fingerprint.ts, worfy-insights ticket 02): the same error on two
// computers has one, two errors have two.
import { hash } from 'node:crypto'
import { resolve } from 'node:path'
import { resolveConfig } from 'electron-vite'
import { describe, expect, it } from 'vitest'
import { Cleaner } from '../../src/main/insights/clean'
import { AUTOPILOT_STOP_REASONS } from '../../src/shared/autopilot/cycle'
import { autopilotStop, fingerprintOf, isErrorStop, keyWords, logError, mainThreadBlocks, processGone, STOP_IS_ERROR, templateOf, worfyFunctions } from '../../src/shared/insights/fingerprint'
import { linesOf, LINUX, MAC, WINDOWS, type Person } from '../insights-people'

const sha256 = (text: string): string => hash('sha256', text, 'hex')
const labelOf = (line: string): string => /^\[([^\]]+)\]/.exec(line)![1]!
const said = (line: string): string => line.slice(labelOf(line).length + 3)
function errorOf(line: string, person: Person): ReturnType<typeof logError> {
  const { text, key } = new Cleaner(person.names, person.app).clean(said(line))
  return logError(labelOf(line), text, key)
}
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

// What differs from computer to computer: the names, and which of them are words worfy itself uses; and the build.
describe('one error under other names and in another build', () => {
  const people: readonly Person[] = [
    MAC,
    WINDOWS,
    {
      ...LINUX,
      project: 'session',
      projectId: 'session-55aa66bb',
      branch: 'update',
      epic: 'store',
      owner: 'Window',
      repository: 'docs',
      title: 'the "best" of June',
      names: {
        ...LINUX.names,
        names: { ...LINUX.names.names, project: ['session', 'session-55aa66bb', 'docs', 'Layout'], branch: ['update', 'store', 'window', 'error', 'docs/Session/store'], user: ['tove', 'Will', 'read', 'Window'] },
        ownWords: ['Saltmarsh', 'failed', 'Autopilot'],
      },
    },
  ]
  const lines = ({ root, projectId, repository, owner, title, epic, branch, app, otherComputer }: Person, build: number): string[] => {
    const frame = (name: string): string => `    at ${name} (${app}${app.includes('\\') ? '\\out\\main\\' : '/out/main/'}index.js:${build}:7)`
    return [
      `[docs] could not read the documents of the store TypeError: x is null\n${frame(`readDocs$${build}`)}\n${frame(`Session.update$${build}`)}\n${frame('async Store.window')}`,
      `[agent] the session could not keep the store of ${projectId}: it failed to read the update`,
      `[docs] ${root} could not be watched`,
      `[docs] changes of ${root}/docs/Contracts (${title}).md: the Layout failed to read them`,
      `[update] the session of ${owner}/${repository} failed: read error`,
      `[link] Machine 3b241101-e2bb-4255-8caf-962a962a962a (${otherComputer}): the connection is closed`,
      `[stories] the update of "${title}" could not be read`,
      `[agent] ${projectId}: the window failed`,
      `[continuity] the session of ${epic}/02 failed`,
      `[update] the update of ${epic === 'store' ? 'docs/Session/store' : branch} failed`,
      `[terminal] spawn /opt/${owner} tools/git ENOENT`,
      `[terminal] spawn /opt/${owner} tools/git EACCES`,
    ]
  }

  it.each(lines(MAC, 1).map((line, index) => [line.split('\n', 1)[0]!.slice(0, 40), index] as const))('%s', (_line, index) => {
    const keys = people.flatMap((person) => [3500, 3522].map((build) => errorOf(lines(person, build)[index]!, person).key))
    for (const key of keys) expect(key).toEqual(keys[0])
  })

  it('and each line stays an error of its own', () => {
    expect(new Set(lines(MAC, 1).map((line) => printOf(line))).size).toBe(lines(MAC, 1).length)
  })
})

describe('a line of the log', () => {
  it('has another fingerprint with another label', () => expect(printOf('[update] it failed')).not.toBe(printOf('[link] it failed')))

  it.each([
    ['numbers', 'took 12 ms after 3.5 s', 'took <n> ms after <n> s'],
    ['times', 'until 2026-12-28T09:15:02.113Z', 'until <time>'],
    ['any line but the first', 'it failed\n  of someone', 'it failed'],
  ])('the template is without %s', (_what, text, template) => expect(templateOf(text)).toBe(template))

  it.each([
    ['the kind of a value', ['of <project> failed', 'of <branch> failed', 'of <text> failed'], 'of * failed'],
    ['what is written beside it', ['at (<path>): failed', 'at "<text>" failed', "at '<text>', failed", 'at x=<id> failed'], 'at * failed'],
    ['how many there are', ['of <project> failed', 'of <project>, <project> and <branch> failed', 'of <text> 12 <id> failed'], 'of * failed'],
    ['the numbers', ['took 12 ms', 'took 3.5 ms', 'took 1,000 ms'], 'took * ms'],
    ['the case of the letters and the marks', ['It failed: ENOENT.', 'it failed (enoent)'], 'it failed enoent'],
    ['any line but the first', ['it failed', 'it failed\n  of someone'], 'it failed'],
  ])('the key is without %s', (_what, texts, words) => {
    for (const text of texts) expect(keyWords(text)).toBe(words)
  })

  it('the key keeps the words of worfy', () => expect(keyWords("it doesn't fit the read-only window")).toBe("it doesn't fit the read-only window"))
})

describe('an exception', () => {
  const stack = (frames: string[], message = 'it failed TypeError: x is null'): string => [message, ...frames.map((frame) => `    at ${frame}`)].join('\n')
  const own = (name: string, line = 1): string => `${name} (out/main/index.js:${line}:2)`

  it('is its type and the first five functions of worfy, without the places in them', () => {
    const names = ['a', 'B.c', 'async D.e', 'new F', 'g [as h]', 'i']
    const error = logError('agent', stack(names.map((name) => own(name))))
    expect(error).toMatchObject({ kind: 'exception', functions: ['a', 'B.c', 'D.e', 'F', 'g'] })
    expect(error.key).toEqual(['agent', 'TypeError', 'a', 'B.c', 'D.e', 'F', 'g'])
    expect(logError('agent', stack(names.map((name, index) => own(name, 100 + index)), 'later TypeError: y is null')).key).toEqual(error.key)
    expect(logError('agent', stack([own('a')], 'x RangeError: y')).key).not.toEqual(logError('agent', stack([own('a')])).key)
  })

  it('is the same in another build, whose bundler numbers the names in another way', () => {
    const of = (names: string[]): readonly string[] => logError('agent', stack(names.map((name) => own(name)))).key
    expect(of(['git$2', 'Store$1.read', 'Store.of$12', 'async Hub$3.open', '$a.b$c'])).toEqual(['agent', 'TypeError', 'git', 'Store.read', 'Store.of', 'Hub.open', '$a.b$c'])
    expect(of(['git', 'Store$4.read'])).toEqual(of(['git$2', 'Store.read']))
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
