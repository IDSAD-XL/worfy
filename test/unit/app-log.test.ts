// worfy's own log (src/main/diagnostics/app-log.ts, worfy-insights ticket 01): which lines of main's console become
// records, the form the daily report reads them back in, the limits of a record and of the file, and what never gets
// into it: a secret, an environment, the text of a prompt.
import { EventEmitter } from 'node:events'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APP_LOG_FILE,
  APP_LOG_TEXT_CHARS,
  APP_LOG_TEXT_LINES,
  appLogLines,
  appLogRecordSchema,
  onAppLogRecord,
  openAppLog,
  parseAppLog,
  type AppLogRecord,
  type OpenAppLogOptions,
} from '../../src/main/diagnostics/app-log'
import { LINK_LOG_FILE, LinkLogFile, teeLinkConsole } from '../../src/main/link/log-file'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const AT = Date.parse('2026-12-28T09:15:02.113Z')

let root: string
let dir: string
let undo: (() => void)[]
/** What reached the console itself, one text per call. */
let printed: string[]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'worfy-app-log-'))
  dir = join(root, 'diagnostics')
  undo = []
  printed = []
  for (const method of ['warn', 'error'] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void printed.push(String(args[0])))
})

afterEach(() => {
  for (const stop of undo.reverse()) stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  removeTestTree(root)
})

function open(options: Partial<OpenAppLogOptions> = {}): ReturnType<typeof openAppLog> & { source: EventEmitter } {
  const source = new EventEmitter()
  const app = openAppLog({ dir, now: () => AT, build: '3522', source, ...options })
  undo.push(app.close)
  return { ...app, source }
}

const read = (name = APP_LOG_FILE): string => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '')

describe('the lines of main that become records', () => {
  it('a labelled warning or error is one line with the time, the build and the level; the console still prints it', () => {
    open()
    console.error('[update] the build of %s failed', '71e3506')
    console.warn('[pr-inbox] not read', 7, undefined)
    expect(read()).toBe(
      '2026-12-28T09:15:02.113Z 3522 error [update] the build of 71e3506 failed\n2026-12-28T09:15:02.113Z 3522 warn [pr-inbox] not read 7 undefined\n',
    )
    expect(printed).toHaveLength(2)
    if (process.platform !== 'win32') expect(statSync(join(dir, APP_LOG_FILE)).mode & 0o777).toBe(0o600)
  })

  it('a build without a number is `-`', () => {
    open({ build: undefined })
    console.warn('[update] x')
    expect(read()).toContain('Z - warn [update] x\n')
  })

  it('a line without a label is not written but counted: once an hour, and again only what came since', () => {
    vi.useFakeTimers()
    const { log } = open()
    console.warn('worfy: a line of the old form')
    console.error(new Error('no text first'))
    console.warn('(node) [update] a label further on')
    console.log('[update] a log line, not a warning')
    expect(read()).toBe('')
    vi.advanceTimersByTime(60 * 60_000)
    expect(read()).toBe('2026-12-28T09:15:02.113Z 3522 warn [app-log] unlabelled: 3\n')
    vi.advanceTimersByTime(60 * 60_000)
    log.flush()
    expect(read().match(/unlabelled/g)).toHaveLength(1)
    console.warn('one more')
    log.flush()
    expect(read()).toContain('unlabelled: 1\n')
  })

  it('creates nothing before the first record', () => {
    open()
    expect(existsSync(dir)).toBe(false)
  })

  it('an uncaught exception and an unhandled rejection of main are written at once, by the events that only watch', () => {
    const { source, close } = open()
    expect(source.listenerCount('uncaughtException') + source.listenerCount('unhandledRejection')).toBe(0)
    const error = new TypeError('Object has been destroyed')
    error.stack = 'TypeError: Object has been destroyed\n    at close (index.js:1:2)'
    source.emit('uncaughtExceptionMonitor', error, 'uncaughtException')
    source.emit('warning', Object.assign(new Error('Error: nobody caught me\n    at run (index.js:3:4)'), { name: 'UnhandledPromiseRejectionWarning' }))
    source.emit('warning', Object.assign(new Error('Unhandled promise rejection. This error originated either by throwing inside of an async function'), { name: 'UnhandledPromiseRejectionWarning' }))
    source.emit('warning', Object.assign(new Error('Buffer() is deprecated'), { name: 'DeprecationWarning' }))
    expect(read()).toBe(
      [
        '2026-12-28T09:15:02.113Z 3522 uncaught [main-uncaught] uncaughtException: TypeError: Object has been destroyed',
        '      at close (index.js:1:2)',
        '2026-12-28T09:15:02.113Z 3522 uncaught [main-uncaught] unhandledRejection: Error: nobody caught me',
        '      at run (index.js:3:4)',
        '',
      ].join('\n'),
    )
    close()
    expect(source.listenerCount('uncaughtExceptionMonitor') + source.listenerCount('warning')).toBe(0)
  })
})

describe('the form of a record', () => {
  it('reads back as it was given to the listeners, and no text can look like another record', () => {
    const heard: AppLogRecord[] = []
    undo.push(onAppLogRecord((record) => heard.push(record)))
    open()
    console.error('[update] first\r\n2026-12-28T09:15:02.113Z 1 error [forged] a line of its own\n\n  indented')
    console.warn('[quit] second')
    expect(heard).toEqual([
      { at: AT, build: '3522', level: 'error', label: 'update', text: '[update] first\n2026-12-28T09:15:02.113Z 1 error [forged] a line of its own\n\n  indented' },
      { at: AT, build: '3522', level: 'warn', label: 'quit', text: '[quit] second' },
    ])
    for (const record of heard) expect(appLogRecordSchema.parse(record)).toEqual(record)
    expect(read()).toBe(heard.map((record) => `${appLogLines(record)}\n`).join(''))
    expect(parseAppLog(read())).toEqual(heard)
  })

  it('leaves out what is no record: the rest of one a rotation cut, a level nobody writes, a line without a label', () => {
    const good = '2026-12-28T09:15:02.113Z - warn [quit] ok'
    expect(parseAppLog(`  the rest of a record\n2026-12-28T09:15:02.113Z 3522 info [quit] x\n  its rest\n${good}\n2026-12-28T09:15:02.113Z 3522 warn no label\n  its rest\n2026-12-28T09:1`)).toEqual([
      { at: AT, build: '-', level: 'warn', label: 'quit', text: '[quit] ok' },
    ])
  })

  it('is at most 30 lines and 8,000 characters', () => {
    const heard: AppLogRecord[] = []
    undo.push(onAppLogRecord((record) => heard.push(record)))
    open()
    console.error(`[update] ${Array.from({ length: 100 }, (_, n) => `line ${n}`).join('\n')}`)
    console.error(`[update] ${'long '.repeat(100_000)}`)
    expect(heard[0]!.text.split('\n')).toHaveLength(APP_LOG_TEXT_LINES)
    expect(heard[1]!.text.length).toBeGreaterThan(APP_LOG_TEXT_CHARS - 10)
    expect(heard[1]!.text.length).toBeLessThanOrEqual(APP_LOG_TEXT_CHARS)
  })

  it('a text of megabytes without a space does not hold main: only its beginning is searched for secrets', () => {
    open()
    const before = process.cpuUsage()
    console.error(`[update] ${'a'.repeat(3_000_000)}`)
    const { user, system } = process.cpuUsage(before)
    // About 70 ms of CPU on a Mac; 64,000 letters took over a second, and it grows with the square.
    expect((user + system) / 1000).toBeLessThan(ms(1_000))
    expect(parseAppLog(read())[0]!.text).toHaveLength(APP_LOG_TEXT_CHARS)
  })

  it('a listener that throws stops neither the record nor the next listener, and what a listener prints is not written', () => {
    const heard: string[] = []
    undo.push(
      onAppLogRecord(() => {
        console.warn('[insights] printed while a record is written')
        throw new Error('the listener broke')
      }),
    )
    const stop = onAppLogRecord((record) => heard.push(record.text))
    open()
    expect(() => console.warn('[quit] one')).not.toThrow()
    stop()
    console.warn('[quit] two')
    expect(heard).toEqual(['[quit] one'])
    expect(parseAppLog(read()).map((record) => record.text)).toEqual(['[quit] one', '[quit] two'])
  })
})

describe('the file', () => {
  it('rotates at 1 MiB and keeps three old files', () => {
    open()
    // 5.5 MiB in all, about 7.5 KB each.
    for (let n = 0; n < 770; n += 1) console.warn(`[quit] line ${n} ${'word '.repeat(1_490)}`)
    expect(readdirSync(dir).sort()).toEqual([APP_LOG_FILE, `${APP_LOG_FILE}.1`, `${APP_LOG_FILE}.2`, `${APP_LOG_FILE}.3`])
    for (const name of readdirSync(dir)) {
      expect(statSync(join(dir, name)).size).toBeLessThanOrEqual(1024 * 1024)
      expect(statSync(join(dir, name)).size).toBeGreaterThan(name === APP_LOG_FILE ? 0 : 1000 * 1024)
    }
    expect(read()).toContain('line 769 ')
  })

  it('that cannot be written throws nothing and is said once, on the console only; the listeners still hear the records', () => {
    writeFileSync(join(root, 'a-file'), '')
    const heard: string[] = []
    undo.push(onAppLogRecord((record) => heard.push(record.text)))
    open({ dir: join(root, 'a-file', 'diagnostics') })
    expect(() => {
      console.warn('[quit] one')
      console.warn('[quit] two')
    }).not.toThrow()
    expect(printed.filter((text) => text.includes('cannot be written'))).toHaveLength(1)
    expect(heard).toEqual(['[quit] one', '[quit] two'])
  })

  it('that cannot rotate goes on, and its own warning does not come back into it', () => {
    open({
      maxBytes: 200,
      rename: () => {
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
      },
    })
    for (let n = 0; n < 10; n += 1) console.warn(`[quit] line ${n} ${'x '.repeat(20)}`)
    expect(printed.filter((text) => text.includes('could not rotate'))).toHaveLength(1)
    expect(read()).not.toContain('could not rotate')
    expect(parseAppLog(read())).toHaveLength(10)
  })
})

describe('what never gets into the file', () => {
  // Made up and put together from parts, as in terminal-ai-redact.test.ts, so no scanner takes them for a leak.
  const SECRETS = {
    aws: `AKIA${'IOSFODNN7EXAMPLE'}`,
    github: `ghp_${'a1B2'.repeat(9)}`,
    anthropic: `sk-ant-api03-${'Zq7_'.repeat(10)}`,
    slack: `xoxb-${'1234567890'}-${'abcdefghij'}`,
    jwt: `eyJ${'hbGciOiJIUzI1NiJ9'}.eyJ${'zdWIiOiIxIn0'}.${'sflKxwRJSMeKKF2QT4fwpMeJf36P'}`,
    bearer: 'abc.DEF-123_xyz',
    password: 'hunter2madeup',
  }

  it.each(Object.entries(SECRETS))('a secret: %s, in a line, in an error, in what main did not catch and in an error of a window', (name, secret) => {
    const said = name === 'bearer' ? `Authorization: Bearer ${secret}` : name === 'password' ? `PGPASSWORD=${secret}` : `key ${secret}`
    const { log, source } = open()
    console.warn(`[integrations] ${said}`)
    console.error('[integrations] failed', new Error(said, { cause: new Error(said) }))
    source.emit('uncaughtExceptionMonitor', new Error(said), 'uncaughtException')
    log.windowError({ kind: 'error', message: said, stack: `Error: ${said}\n    at x`, component: 'Part' }, 1)
    expect(parseAppLog(read())).toHaveLength(4)
    expect(read()).not.toContain(secret)
    expect(read()).toContain('[redacted]')
  })

  it('a secret the colours of a terminal cut in two, or the limit of a record', () => {
    open()
    console.warn(`[update] ${SECRETS.github.slice(0, 10)}\u001b[31m${SECRETS.github.slice(10)}`)
    console.warn(`[update] ${'x '.repeat(3_990)}${SECRETS.github}`)
    expect(read()).not.toContain(SECRETS.github.slice(0, 8))
    expect(read()).not.toContain('\u001b')
  })

  it('a device token or a pairing code in a [link] line, as in the link journal', () => {
    const token = 'q3V_k9-Zr2xLm8NpT4wYb6cHd1eFg7jKs5aUo0iRvEt'
    open()
    console.warn(`[link] pairing with code 482913 failed; token ${token}`)
    expect(read()).toContain('[link] pairing with code [code] failed')
    expect(read()).not.toContain(token)
  })

  it('an environment: an object is only its kind, and an error gives none of its own fields', () => {
    const environment = { HOME: '/home/someone', SOME_SETTING: 'value-of-the-environment' }
    open()
    console.error('[terminal] started with', environment, [environment], () => environment)
    console.error('[terminal] did not start', Object.assign(new Error('spawn ENOENT'), { env: environment, spawnargs: ['value-of-the-environment'], stdout: 'value-of-the-environment' }))
    console.error('[terminal] %o %j', environment, environment)
    expect(read()).not.toContain('value-of-the-environment')
    expect(read()).toContain('[terminal] started with (object) (array) (function)\n')
    expect(read()).toContain('spawn ENOENT')
  })

  it('the text of a prompt: in the arguments of a command that failed, and in what JSON.parse quotes', () => {
    const prompt = 'Write the letter\nto the client about the delay'
    open()
    let failed: Error | undefined
    try {
      execFileSync('git', ['no-such-command-here', '-m', prompt], { stdio: 'pipe' })
    } catch (error) {
      failed = error as Error
    }
    expect(failed!.message).toContain(prompt)
    console.error('[actions] commit failed', failed)
    console.error(`[actions] commit failed: ${failed!.message.split('\n')[0]}`)
    for (const text of [prompt, `{"a": 1} ${prompt}`, `{"a": ${prompt}`, 'Write it']) {
      let unread: Error | undefined
      try {
        JSON.parse(text)
      } catch (error) {
        unread = error as Error
      }
      console.error('[assistant] the answer could not be read', unread)
      console.error(`[assistant] the answer could not be read: ${unread!.message}`)
    }
    expect(read()).toContain('Command failed: git no-such-command-here …')
    expect(read()).toContain("is not a git command")
    for (const piece of ['Write', 'letter', 'client', 'delay']) expect(read()).not.toContain(piece)
  })
})

describe('next to the link journal', () => {
  it.each([
    ['the log first', 0],
    ['the journal first', 1],
  ])('a [link] warning goes into both files, and console is itself again when both are undone, %s', (_name, first) => {
    const own = { warn: console.warn, error: console.error, log: console.log }
    const app = openAppLog({ dir, now: () => AT, build: '3522', source: new EventEmitter() })
    const stops = [app.close, teeLinkConsole(new LinkLogFile({ dir: join(root, 'link') }))]
    console.warn('[link] the port is taken')
    expect(read()).toContain('warn [link] the port is taken')
    expect(readFileSync(join(root, 'link', LINK_LOG_FILE), 'utf8')).toContain('[link] the port is taken')

    stops[first]!()
    console.warn('[link] after the first undo')
    // The one that stays still copies, the undone one does not.
    expect(read().includes('after the first undo')).toBe(first === 1)
    expect(readFileSync(join(root, 'link', LINK_LOG_FILE), 'utf8').includes('after the first undo')).toBe(first === 0)
    stops[1 - first]!()
    expect(console.warn).toBe(own.warn)
    expect(console.error).toBe(own.error)
    expect(console.log).toBe(own.log)
  })
})
