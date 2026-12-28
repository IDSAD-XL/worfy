// The modes a program left its terminal in, read out of the output a Terminal no longer keeps (worfy-polish ticket 527).
//
// main keeps the last 256 KB of a shell's output for a new view (replay-buffer.ts). A program sets its modes once, when
// it starts: the alternate screen, bracketed paste, the mouse, the arrow keys. Once that part is dropped, a view that
// only writes what is kept has none of them, while the program still counts on all. So the dropped part is read here as
// it goes, once, and `restore()` gives the sequences that put a new xterm.js into the state it left.
//
// The state is that of xterm.js 6.0 after the same output, with its own rules of what a reset leaves alone; the test
// compares the two (test/unit/terminal-modes.test.ts).
//
// A terminal prints megabytes, and all of them pass here: only the start and the end of each sequence are looked for,
// the few that change a mode are read in place, and nothing is made for one that sets what is set already.
// shortcut: the colours, the character set and the scrolling region in force at the cut are not kept, only modes; redo when a program is seen that sets one of them once and never again within 256 KB.
import { CURSOR_BLINK } from '../../shared/terminal/cursor-answer'

const ESC = '\x1b'

/** The states kept, each at its place here; modes that take each other's place share one. */
const STATES = ['?1', '?6', '?7', '?12', '?25', '?45', '?66', '?1004', '?2004', '?2026', '4', '20', 'mouse', 'mouse format', 'screen', 'cursor style'] as const
type StateName = (typeof STATES)[number]
const CURSOR_STYLE = STATES.indexOf('cursor style')

/** One mode: the place of its state, and the sequence that sets it; null: as in a new view. */
interface Mode {
  at: number
  on: string | null
  off: string | null
}

/** A mode of its own (`CSI ? <mode> h` and `l`); `initial` is its state in a new view. */
const privateMode = (mode: 1 | 6 | 7 | 12 | 25 | 45 | 66 | 1004 | 2004 | 2026, initial: boolean): [number, Mode] => [mode, { at: STATES.indexOf(`?${mode}`), on: initial ? null : `${ESC}[?${mode}h`, off: initial ? `${ESC}[?${mode}l` : null }]
/** Turning on one of these replaces another of the same state; turning off any ends them all. */
const oneOf = (state: StateName, modes: number[]): [number, Mode][] => modes.map((mode) => [mode, { at: STATES.indexOf(state), on: `${ESC}[?${mode}h`, off: null }])

const PRIVATE_MODES: ReadonlyMap<number, Mode> = new Map([
  privateMode(1, false), // the arrow keys of an application
  privateMode(6, false), // the origin at the scrolling region
  privateMode(7, true), // wrapping at the end of a line
  privateMode(12, CURSOR_BLINK),
  privateMode(25, true), // the cursor is shown
  privateMode(45, false), // wrapping backwards
  privateMode(66, false), // the keypad of an application, also ESC = and ESC >
  privateMode(1004, false), // reports of the focus
  privateMode(2004, false), // bracketed paste
  privateMode(2026, false), // output held back until a frame is whole
  ...oneOf('mouse', [9, 1000, 1002, 1003]),
  ...oneOf('mouse format', [1006, 1016]),
  ...oneOf('screen', [47, 1047, 1049]),
])
const KEYPAD = 66

/** `CSI <mode> h` and `l`: insert mode, and the line feed that also returns. */
const ANSI_MODES: ReadonlyMap<number, Mode> = new Map(([4, 20] as const).map((mode) => [mode, { at: STATES.indexOf(`${mode}`), on: `${ESC}[${mode}h`, off: null }]))

/** What xterm.js keeps over a full reset (`ESC c`). */
const KEPT_OVER_RESET: ReadonlySet<StateName> = new Set(['?12', '20', '?25'])
/** What xterm.js keeps over a soft reset (`CSI ! p`). */
const KEPT_OVER_SOFT_RESET: ReadonlySet<StateName> = new Set(['?12', '20', 'mouse', 'mouse format', 'screen'])

/** The longest CSI read; a longer one changes nothing here. xterm.js itself reads no more than 32 parameters. */
const CSI_LIMIT = 256

// What ends each kind of string, as in xterm.js.
// shortcut: a sequence that starts with a C1 control (U+009B for ESC [) is not read, though xterm.js reads it: looking for those costs more than all the rest; redo when a program is seen that prints them.
/* eslint-disable no-control-regex */
const STRING_END = {
  osc: /[\x07\x18\x1a\x1b\x80-\x9f]/g,
  dcs: /[\x18\x1a\x1b\x80-\x9f]/g,
  // SOS, PM and APC: xterm.js leaves them on any character that is not ASCII.
  apc: /[\x18\x1a\x1b\x80-\uffff]/g,
}
/* eslint-enable no-control-regex */

type State = 'ground' | 'escape' | 'escape-intermediate' | 'csi' | keyof typeof STRING_END

/** The characters that leave any sequence unfinished; ESC starts the next one. */
const isAbort = (code: number): boolean => code === 0x1b || code === 0x18 || code === 0x1a || code >= 0x80
const afterAbort = (code: number): State => (code === 0x1b ? 'escape' : 'ground')

/** Where the character after an ESC leads; the sequences it ends by itself lead to the ground. */
function afterEscape(code: number): State {
  if (isAbort(code)) return afterAbort(code)
  if (code < 0x20 || code === 0x7f) return 'escape'
  if (code < 0x30) return 'escape-intermediate'
  switch (code) {
    case 0x5b: // [
      return 'csi'
    case 0x5d: // ]
      return 'osc'
    case 0x50: // P
      return 'dcs'
    case 0x58: // X
    case 0x5e: // ^
    case 0x5f: // _
      return 'apc'
    default:
      return 'ground'
  }
}

/**
 * Reads a stream from its start, in chunks cut at any place: the modes it leaves the terminal in, and whether the place
 * it has come to is inside a sequence. A kept output that began there would print the rest of the sequence as text.
 */
export class TerminalModes {
  private state: State = 'ground'
  /** The CSI under way as far as it has come, when it was cut between two chunks. */
  private csi = ''
  /** By STATES: the sequence that sets each; null: as in a new view. */
  private readonly states: (string | null)[] = STATES.map(() => null)

  /** True when the place after the text read so far is inside a sequence. */
  get inside(): boolean {
    return this.state !== 'ground'
  }

  /** The sequences that put a new view into the modes of the text read so far; empty when they are those of a new one. */
  restore(): string {
    return this.states.join('')
  }

  /** Reads the whole of `text`. */
  read(text: string): void {
    this.advance(text, false)
  }

  /**
   * Reads `text` up to the end of the sequence the stream is in; answers how much it read: all of `text` when the
   * sequence does not end in it, 0 when the stream is not in one.
   */
  skip(text: string): number {
    return this.advance(text, true)
  }

  private advance(text: string, stopAtGround: boolean): number {
    let at = 0
    while (at < text.length) {
      switch (this.state) {
        case 'ground': {
          if (stopAtGround) return at
          const esc = text.indexOf(ESC, at)
          if (esc === -1) return text.length
          this.state = 'escape'
          at = esc + 1
          break
        }
        case 'escape': {
          const code = text.charCodeAt(at++)
          this.state = afterEscape(code)
          if (code === 0x63) this.reset(KEPT_OVER_RESET) // c
          else if (code === 0x3d) this.set(PRIVATE_MODES.get(KEYPAD), true) // =
          else if (code === 0x3e) this.set(PRIVATE_MODES.get(KEYPAD), false) // >
          break
        }
        case 'escape-intermediate': {
          const code = text.charCodeAt(at++)
          if (isAbort(code)) this.state = afterAbort(code)
          else if (code >= 0x30 && code !== 0x7f) this.state = 'ground'
          break
        }
        case 'csi':
          at = this.readCsi(text, at)
          break
        default: {
          const end = STRING_END[this.state]
          end.lastIndex = at
          if (!end.test(text)) return text.length
          at = end.lastIndex
          this.state = afterAbort(text.charCodeAt(at - 1))
        }
      }
    }
    return at
  }

  /** Reads on in a CSI from `start`; answers where it stopped: after its end, or at the end of the text. */
  private readCsi(text: string, start: number): number {
    for (let at = start; at < text.length; at++) {
      const code = text.charCodeAt(at)
      if (isAbort(code)) this.state = afterAbort(code)
      else if (code < 0x40 || code === 0x7f) continue
      else {
        // h, l, p and q: no other CSI changes a mode.
        if (code === 0x68 || code === 0x6c || code === 0x70 || code === 0x71) {
          if (this.csi === '') this.apply(text, start, at, code)
          else this.apply(this.csi + text.slice(start, at), 0, this.csi.length + at - start, code)
        }
        this.state = 'ground'
      }
      this.csi = ''
      return at + 1
    }
    // One character past the limit is enough to know that it is too long.
    if (this.csi.length <= CSI_LIMIT) this.csi += text.slice(start, start + CSI_LIMIT + 1)
    return text.length
  }

  /**
   * One CSI, text[start, end) between its `ESC [` and its final character: `?` or nothing, parameters, and the one
   * intermediate character of the resets and the cursor style. Anything else is no sequence of a mode.
   */
  private apply(text: string, start: number, end: number, final: number): void {
    if (end - start > CSI_LIMIT) return
    const params: number[] = []
    let isPrivate = false
    let intermediate = 0
    let param = 0
    // Of a parameter with parts (`4:3`) the first is the parameter; one left out is 0.
    let inParts = false
    for (let at = start; at < end; at++) {
      const code = text.charCodeAt(at)
      // The controls inside a CSI are executed, and are no part of it.
      if (code < 0x20 || code === 0x7f) continue
      if (intermediate !== 0) return
      if (code >= 0x30 && code <= 0x39) {
        if (!inParts) param = param * 10 + code - 0x30
      } else if (code === 0x3b) {
        params.push(param)
        param = 0
        inParts = false
      } else if (code === 0x3a) inParts = true
      else if (code === 0x3f && at === start) isPrivate = true
      else if (code === 0x20 || code === 0x21) intermediate = code
      else return
    }
    params.push(param)
    if (final === 0x70) {
      if (!isPrivate && intermediate === 0x21) this.reset(KEPT_OVER_SOFT_RESET)
    } else if (final === 0x71) {
      const [style = 0] = params
      if (isPrivate || intermediate !== 0x20 || style > 6) return
      this.states[CURSOR_STYLE] = style === 0 ? null : `${ESC}[${style} q`
    } else if (intermediate === 0) {
      const modes = isPrivate ? PRIVATE_MODES : ANSI_MODES
      for (const mode of params) this.set(modes.get(mode), final === 0x68)
    }
  }

  private set(mode: Mode | undefined, on: boolean): void {
    if (mode !== undefined) this.states[mode.at] = on ? mode.on : mode.off
  }

  private reset(kept: ReadonlySet<StateName>): void {
    for (const [at, state] of STATES.entries()) if (!kept.has(state)) this.states[at] = null
  }
}
