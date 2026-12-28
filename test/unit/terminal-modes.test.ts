// The modes of a running program in a new view of its Terminal after more output than main keeps (worfy-polish ticket
// 527; src/main/terminal/terminal-modes.ts, replay-buffer.ts). A view that got all of the output and one that got only
// what main kept, on xterm.js without a display, end in the same state: written out for the programs people run, and
// for random output of a fixed seed.
import { Terminal } from '@xterm/headless'
import { describe, expect, it } from 'vitest'
import { REPLAY_LIMIT, ReplayBuffer, TerminalRegistry } from '../../src/main/terminal/pty'
import { TerminalModes } from '../../src/main/terminal/terminal-modes'
import { writeReplay } from '../../src/renderer/canvas/nodes/terminal-replay'
import { CURSOR_BLINK } from '../../src/shared/terminal/cursor-answer'
import { fakePty, SINK } from './terminal-fake-pty'

const ESC = '\x1b'
const SIZE = { cols: 80, rows: 24 }

const newView = (): Terminal => new Terminal({ ...SIZE, scrollback: 100, cursorBlink: CURSOR_BLINK, allowProposedApi: true, logLevel: 'off' })
const parsed = (view: Terminal, data: string): Promise<void> => new Promise((resolve) => view.write(data, resolve))

/** What of xterm.js the public API does not say. */
interface Core {
  coreService: { isCursorHidden: boolean; decPrivateModes: { cursorStyle?: string; cursorBlink?: boolean } }
  coreMouseService: { activeEncoding: string }
}

/** Every mode a program can set, as `view` has it. */
function stateOf(view: Terminal) {
  const { coreService, coreMouseService } = (view as unknown as { _core: Core })._core
  return {
    ...view.modes,
    screen: view.buffer.active.type,
    mouseFormat: coreMouseService.activeEncoding,
    cursorHidden: coreService.isCursorHidden,
    cursorStyle: coreService.decPrivateModes.cursorStyle,
    cursorStyleBlinks: coreService.decPrivateModes.cursorBlink,
    cursorBlinks: view.options.cursorBlink,
    convertEol: view.options.convertEol,
  }
}

/** The state of a new view that writes `restored`. */
async function restoredState(restored: string) {
  const view = newView()
  await parsed(view, restored)
  return stateOf(view)
}

/** A stand-in shell in a registry; `kept` is what a new view of it gets. */
async function shell() {
  const fake = fakePty(999_995_880, { deaf: true })
  const registry = new TerminalRegistry({ env: () => Promise.resolve({ SHELL: '/bin/sh' }), spawn: () => fake.pty, platform: 'linux' })
  const client = {}
  const open = () => registry.open('a', { cwd: '/p/repo', ...SIZE }, client, SINK)
  await open()
  return { ...fake, open }
}

/** The frames a full-screen program draws, `units` characters of them. */
const frames = (units: number): string => `${ESC}[Hframe of the program${ESC}[K`.repeat(Math.ceil(units / 27))

describe('a new view of a program that printed more than main keeps', () => {
  it('has the modes the program set when it started, and draws no part of a cut sequence', async () => {
    const program = await shell()
    program.print(`$ vim${ESC}[?1049h${ESC}[?2004h${ESC}[?1002h${ESC}[?1006h${ESC}[?1h${ESC}=${ESC}[?25l${ESC}[?7l${ESC}[6 q`)
    const output = frames(REPLAY_LIMIT + 10_000)
    for (let sent = 0; sent < output.length; sent += 4096) program.print(output.slice(sent, sent + 4096))
    const view = newView()
    const kept = await program.open()
    await new Promise<void>((resolve) => writeReplay(view, kept, resolve))
    expect(stateOf(view)).toMatchObject({
      screen: 'alternate',
      bracketedPasteMode: true,
      mouseTrackingMode: 'drag',
      mouseFormat: 'SGR',
      applicationCursorKeysMode: true,
      applicationKeypadMode: true,
      cursorHidden: true,
      wraparoundMode: false,
      cursorStyle: 'bar',
    })
    expect(view.buffer.active.getLine(0)?.translateToString(true)).toBe('frame of the program')
    expect(view.buffer.active.getLine(1)?.translateToString(true)).toBe('')
    // What the program prints next lines up with what the view has.
    expect(kept.end).toBe('$ vim'.length + output.length + `${ESC}[?1049h${ESC}[?2004h${ESC}[?1002h${ESC}[?1006h${ESC}[?1h${ESC}=${ESC}[?25l${ESC}[?7l${ESC}[6 q`.length)
  })

  it('a program that has ended and put its modes back leaves none', async () => {
    const program = await shell()
    program.print(`${ESC}[?1049h${ESC}[?2004h${ESC}[?1000h${ESC}[?1006h${ESC}[?25l${ESC}[?1000l${ESC}[?1006l${ESC}[?2004l${ESC}[?25h${ESC}[?1049l`)
    program.print('x'.repeat(REPLAY_LIMIT))
    expect((await program.open()).replay).toBe('x'.repeat(REPLAY_LIMIT))
  })

  it('output within the limit is given as it came', async () => {
    const program = await shell()
    program.print(`${ESC}[?1049h${ESC}[?2004hshort`)
    expect((await program.open()).replay).toBe(`${ESC}[?1049h${ESC}[?2004hshort`)
  })

  it.each([1, 2, 5, 7])('a mode cut by the start of what is kept, after %i of its characters, is on, and none of it is text', async (cut) => {
    const buffer = new ReplayBuffer(SIZE)
    const mode = `${ESC}[?1049h`
    buffer.push(mode)
    buffer.push('y'.repeat(REPLAY_LIMIT - mode.length + cut))
    expect(buffer.replay()).toBe(`${mode}${'y'.repeat(REPLAY_LIMIT - mode.length + cut)}`)
    expect(buffer.text()).toBe('y'.repeat(REPLAY_LIMIT - mode.length + cut))
  })
})

describe('TerminalModes: the state xterm.js is left in', () => {
  const restored = (...chunks: string[]): string => {
    const modes = new TerminalModes()
    for (const chunk of chunks) modes.read(chunk)
    return modes.restore()
  }

  it('reads a sequence cut between chunks at any place', () => {
    const text = `a${ESC}[?1;2004;1003hb`
    const whole = restored(text)
    expect(whole).toBe(`${ESC}[?1h${ESC}[?2004h${ESC}[?1003h`)
    for (let cut = 0; cut <= text.length; cut++) expect(restored(text.slice(0, cut), text.slice(cut))).toBe(whole)
    expect(restored(...text)).toBe(whole)
  })

  it('a full reset forgets the modes, and one inside a string of another sequence is none', () => {
    expect(restored(`${ESC}[?1049h${ESC}[?2004h${ESC}[?1000h${ESC}[4h${ESC}c`)).toBe('')
    expect(restored(`${ESC}[?2004h`, `${ESC}]0;a title c${ESC}`, `\\`)).toBe(`${ESC}[?2004h`)
    expect(restored(`${ESC}Pq${'[?1049h'.repeat(3)}${ESC}\\`)).toBe('')
  })

  it('a CSI that never ends is not kept as it grows', () => {
    const modes = new TerminalModes()
    for (let sent = 0; sent < 1000; sent++) modes.read(sent === 0 ? `${ESC}[?1` : '0'.repeat(1000))
    expect((modes as unknown as { csi: string }).csi.length).toBeLessThan(2000)
    modes.read(`h${ESC}[?2004h`)
    expect(modes.restore()).toBe(`${ESC}[?2004h`)
  })

  /** Numbers of a fixed seed (mulberry32). */
  function random(seed: number): (below: number) => number {
    let state = seed
    return (below) => {
      state = (state + 0x6d2b79f5) | 0
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
      return ((mixed ^ (mixed >>> 14)) >>> 0) % below
    }
  }

  const MODES = [1, 6, 7, 9, 12, 25, 45, 47, 66, 1000, 1002, 1003, 1004, 1005, 1006, 1015, 1016, 1047, 1048, 1049, 2004, 2026, 4, 20, 0, 3000]
  const SETS = [(mode: number) => `[?${mode}h`, (mode: number) => `[?${mode}l`, (mode: number) => `[${mode}h`, (mode: number) => `[${mode}l`]
  /** What may stand between: text, other sequences, strings that hold what looks like a mode, sequences cut off. */
  const REST = [
    'plain text ', '\u00fcn\u00ef \u6f22\u5b57 \u{1f642}', '\r\n', '\x07', '\x0e\x0f', `${ESC}[1;31m`, `${ESC}[5;7H`, `${ESC}[2J`, `${ESC}[3;9r`, `${ESC}[?6n`, `${ESC}[?2004$p`, `${ESC}(0`, `${ESC}(B`, `${ESC}7`, `${ESC}8`,
    `${ESC}]0;title [?1049h\x07`, `${ESC}]8;;http://example.com${ESC}\\`, `${ESC}P1$r[?1h${ESC}\\`, `${ESC}_a [?25l${ESC}\\`, `${ESC}X[?7l\x9c`, `${ESC}^[?1h\x18`,
    `${ESC}[?1;`, `${ESC}[?10\x18`, `${ESC}[?10\x1a`, `${ESC}`, `${ESC}[`, `${ESC}(`, `${ESC}]2;cut`, `${ESC}P`, `${ESC}[?1\r;2004h`, `${ESC}[?\x7f25l`, `${ESC}[1?25l`, `${ESC}[>4;2m`, `${ESC}[? 25h`,
    '\x85', `${ESC}\x85`, `${ESC}#8`, `${ESC}[;2004h`, `${ESC}[?25:1l`, `${ESC}[?002004h`,
  ]

  function randomOutput(next: (below: number) => number, pieces: number): string {
    let out = ''
    for (let piece = 0; piece < pieces; piece++) {
      const kind = next(20)
      const mode = () => MODES[next(MODES.length)] ?? 0
      if (kind < 9) out += `${ESC}${SETS[next(SETS.length)]?.(mode())}`
      else if (kind === 9) out += `${ESC}[?${mode()};${mode()};${mode()}${next(2) === 0 ? 'h' : 'l'}`
      else if (kind === 10) out += [`${ESC}=`, `${ESC}>`, `${ESC}[${next(8)} q`, `${ESC}[ q`][next(4)]
      else if (kind === 11 && next(3) === 0) out += [`${ESC}c`, `${ESC}[!p`][next(2)]
      else out += REST[next(REST.length)]
    }
    return out
  }

  // Style 7 and up is none xterm.js draws; it takes only the blinking of it.
  const known = (output: string): string => output.replaceAll(`${ESC}[7 q`, '')

  it('after random output, the view that gets the modes back has every mode of the one that got the output', async () => {
    const next = random(527)
    for (let round = 0; round < 400; round++) {
      const output = known(randomOutput(next, 1 + next(40)))
      const live = newView()
      await parsed(live, output)
      const modes = new TerminalModes()
      for (let at = 0; at < output.length; ) {
        const length = 1 + next(12)
        modes.read(output.slice(at, at + length))
        at += length
      }
      expect(await restoredState(modes.restore()), JSON.stringify(output)).toEqual(stateOf(live))
    }
  })

  it('random output longer than main keeps: a view of what is kept ends in the state of the live one', async () => {
    const next = random(1527)
    for (let round = 0; round < 20; round++) {
      const live = newView()
      const buffer = new ReplayBuffer(SIZE)
      const print = async (data: string) => {
        buffer.push(data)
        await parsed(live, data)
      }
      const output = known(randomOutput(next, 300))
      for (let at = 0; at < output.length; at += 37) await print(output.slice(at, at + 37))
      // An end for a sequence the random part leaves open; what is kept then begins anywhere in that part.
      await print(`\x18${'x'.repeat(REPLAY_LIMIT - 1 - next(output.length))}`)
      const view = newView()
      await new Promise<void>((resolve) => writeReplay(view, { replay: buffer.replay(), end: buffer.end, sizes: buffer.sizes() }, resolve))
      expect(stateOf(view), `round ${round}, cut after ${JSON.stringify(output.slice(0, buffer.end - buffer.text().length).slice(-40))}`).toEqual(stateOf(live))
    }
  })
})
