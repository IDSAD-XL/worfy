// Run at a code block of a Session's chat and the Snippet terminal under it (worfy-polish ticket 208;
// src/renderer/session/SnippetTerminal.tsx, src/renderer/markdown/CodeBlock.tsx): where the button is, what a press
// sends, the line over the terminal, coming back to the chat, and what the terminal must not do to the chat.
//
// The real Transcript, with xterm.js that parses and does not draw (jsdom has no canvas), over a stand-in of main.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Terminal as XtermTerminal } from '@xterm/xterm'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { TERMINAL_INPUT_LIMIT, type SnippetTerminal } from '../../src/shared/ipc/terminal'

const xterms = vi.hoisted(() => [] as (XtermTerminal & { focused: number; gone: boolean })[])
const main = vi.hoisted(() => ({
  calls: [] as { channel: string; input: Record<string, unknown> }[],
  handlers: new Map<string, Set<(payload: unknown) => void>>(),
  answers: {} as Record<string, (input: Record<string, unknown>) => unknown>,
  machine: null as string | null,
}))
vi.mock('@xterm/xterm', async () => {
  const real = await vi.importActual<typeof import('@xterm/xterm')>('@xterm/xterm')
  class Terminal extends real.Terminal {
    focused = 0
    gone = false
    constructor(...args: ConstructorParameters<typeof real.Terminal>) {
      super(...args)
      xterms.push(this)
    }
    override open(): void {}
    override focus(): void {
      this.focused += 1
    }
    override dispose(): void {
      this.gone = true
      super.dispose()
    }
  }
  return { ...real, Terminal }
})
const fitted = vi.hoisted(() => ({ size: undefined as { cols: number; rows: number } | undefined }))
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    activate() {}
    dispose() {}
    proposeDimensions() {
      return fitted.size
    }
  },
}))
vi.mock('../../src/renderer/ipc', () => ({
  invoke: (channel: string, input: Record<string, unknown>) => {
    main.calls.push({ channel, input })
    const answer = main.answers[channel]
    const failed = (error: unknown) => ({ ok: false, error: `${channel} failed: ${(error as Error).message}` })
    try {
      return Promise.resolve(answer?.(input)).then((value) => ({ ok: true, value }), failed)
    } catch (error) {
      return Promise.resolve(failed(error))
    }
  },
  invokeOn: () => Promise.resolve({ ok: false, error: 'not served here' }),
  subscribe: (channel: string, handler: (payload: unknown) => void) => {
    const set = main.handlers.get(channel) ?? new Set()
    main.handlers.set(channel, set)
    set.add(handler)
    return () => set.delete(handler)
  },
  subscribeOn: () => () => undefined,
  hasPreloadBridge: () => true,
  windowMachine: () => main.machine,
  readableReason: (error: string) => error,
  showSubscribeError: () => undefined,
}))

const { SnippetRuns } = await import('../../src/renderer/session/SnippetTerminal')
const { useSnippetTerminals } = await import('../../src/renderer/session/snippet-terminals')
const { Transcript } = await import('../../src/renderer/session/Transcript')
const { ProductSessionContext } = await import('../../src/renderer/session/product-session')
const { Markdown } = await import('../../src/renderer/markdown/Markdown')
const { rangesOf } = await import('../../src/renderer/session/transcript-find')
const { quoteAnchor } = await import('../../src/renderer/session/quote-comments')
const { resetToasts, toasts } = await import('../../src/renderer/toast/toasts')

const fence = (code: string, info = 'bash') => `\`\`\`${info}\n${code}\n\`\`\``
const says = (text: string, messageId = 'm1'): AgentEvent => ({ type: 'text', text, messageId, parentToolUseId: null, synthetic: false })
const delta = (text: string): AgentEvent => ({ type: 'delta', kind: 'text', text, parentToolUseId: null })

function chat(events: readonly AgentEvent[], sessionId: string | null = 's1') {
  return (
    <SnippetRuns projectId="p1" sessionId={sessionId}>
      <Transcript events={events} sessionId={sessionId} projectId="p1" />
    </SnippetRuns>
  )
}

const runs = () => screen.queryAllByRole('button', { name: 'Run in a terminal' })
const sent = (channel: string) => main.calls.filter((call) => call.channel === channel).map((call) => call.input)
const tell = (channel: string, payload: unknown) => act(async () => [...(main.handlers.get(channel) ?? [])].forEach((handler) => handler(payload)))
const changed = (terminals: SnippetTerminal[], sessionId = 's1') => tell('terminal.snippet.changed', { projectId: 'p1', sessionId, terminals })
const hosts = () => screen.queryAllByTestId('snippet-terminal')
/** The terminal under a block, inside its shadow tree. */
const box = (at = 0) => within(hosts()[at]!.shadowRoot as unknown as HTMLElement)
const press = (name: string, at = 0) => act(async () => void fireEvent.click(box(at).getByRole('button', { name })))
const status = (at = 0) => box(at).getByRole('status').textContent
const text = (xterm: XtermTerminal) => {
  const { active } = xterm.buffer
  return Array.from({ length: active.length }, (_, line) => active.getLine(line)?.translateToString(true) ?? '').join('\n').trim()
}

/** What main keeps, as SnippetTerminals does: Run starts it, and the window hears. */
let kept: SnippetTerminal[]
let replay: string
beforeEach(() => {
  xterms.length = 0
  main.calls.length = 0
  main.handlers.clear()
  main.machine = null
  fitted.size = undefined
  kept = []
  replay = ''
  main.answers = {
    'terminal.snippet.list': () => kept,
    'terminal.snippet.run': ({ snippetId, command }) => {
      kept = [...kept.filter((each) => each.snippetId !== snippetId), { snippetId: snippetId as string, command: command as string, run: kept.length + 1, exit: null }]
      for (const handler of main.handlers.get('terminal.snippet.changed') ?? []) handler({ projectId: 'p1', sessionId: 's1', terminals: kept })
    },
    'terminal.snippet.attach': ({ snippetId }) => ({ run: kept.find((each) => each.snippetId === snippetId)?.run ?? 1, replay, end: replay.length, sizes: [] }),
  }
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})
afterEach(() => {
  cleanup()
  useSnippetTerminals.setState({ sessions: {}, collapsed: {} })
  resetToasts()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete document.documentElement.dataset['platform']
  delete (Element.prototype as Partial<Element>).scrollIntoView
})

const pressRun = (at = 0) => act(async () => void fireEvent.click(runs()[at]!))

describe('where Run is', () => {
  it('beside Copy at a command block of a chat, and nowhere else in it', async () => {
    render(chat([says([fence('ls'), fence('const a = 1', 'ts'), fence('git status', ''), fence('$ git log\nout', 'console'), fence('plain text', ''), fence('Get-Item .', 'powershell')].join('\n\n'))]))
    expect(runs()).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: 'Copy code' })).toHaveLength(6)
    for (const run of runs()) expect([run.title, run.nextElementSibling?.getAttribute('aria-label'), run.closest('pre')]).toEqual(['Run in a terminal', 'Copy code', null])
  })

  it('a PowerShell block has it on Windows', () => {
    document.documentElement.dataset['platform'] = 'windows'
    render(chat([says(fence('Get-Item .', 'powershell'))]))
    expect(runs()).toHaveLength(1)
  })

  it("in a Product Session's chat too", () => {
    render(<ProductSessionContext value={true}>{chat([says(fence('ls'))])}</ProductSessionContext>)
    expect(runs()).toHaveLength(1)
  })

  // A row still streaming has no anchor (fold.ts), so it is no message a terminal could belong to.
  it('not in a message that still streams: half a command is no command', async () => {
    const { rerender } = render(chat([delta('```bash\nrm -rf /tmp/x')]))
    expect(runs()).toHaveLength(0)
    rerender(chat([delta(fence('rm -rf /tmp/x'))]))
    expect(runs()).toHaveLength(0)
    rerender(chat([delta(fence('rm -rf /tmp/x')), says(fence('rm -rf /tmp/x'))]))
    expect(runs()).toHaveLength(1)
  })

  it('not on a Linked machine, not without a Session, not in a document or a comment of a pull request', () => {
    main.machine = 'mini'
    const { unmount } = render(chat([says(fence('ls'))]))
    expect([runs().length, sent('terminal.snippet.list')]).toEqual([0, []])
    unmount()
    main.machine = null
    render(chat([says(fence('ls'))], null))
    render(<Markdown text={fence('ls')} />)
    render(<Markdown text={fence('ls')} github={{ repo: 'o/r' }} />)
    render(
      <SnippetRuns projectId="p1" sessionId="s1">
        <Markdown text={fence('ls')} />
      </SnippetRuns>,
    )
    expect(runs()).toHaveLength(0)
  })

  it.each([
    ['a control character', 'ls \u001b[31m'],
    ['a bidi character', 'ls ‮gnp'],
    ['a zero-width character', 'ls​'],
  ])('not on a block with %s', (_name, code) => {
    render(chat([says(`${fence(code)}\n\n${fence('ls')}`)]))
    expect(runs()).toHaveLength(1)
    expect(runs()[0]!.closest('.w-md__code')!.textContent).toContain('ls')
  })

  it('a block with Run has room for one button more', () => {
    render(chat([says(fence('ls'))]))
    expect(runs()[0]!.closest('.w-md__code')!.className).toBe('w-md__code w-md__code--run')
    const css = readFileSync(join(import.meta.dirname, '../../src/renderer/markdown/markdown.css'), 'utf8')
    expect(/\.w-md \.w-md__code--run code \{\s*padding-right: 56px;/.test(css)).toBe(true)
    expect(css.indexOf('.w-md__code--run code')).toBeGreaterThan(css.indexOf('.w-md .w-md__code code'))
  })
})

describe('a press of Run', () => {
  const HEREDOC = "cat <<'EOF'\n  $HOME \"q\" \\\nEOF\necho one \\\n  two"

  it('asks nothing and sends the Session, the block and its text as it is shown; the terminal opens under the block with the focus', async () => {
    render(chat([says(`${fence('ls')}\n\n${fence(HEREDOC)}`)]))
    expect(hosts()).toEqual([])
    await pressRun(1)
    const [input] = sent('terminal.snippet.run')
    expect(input).toEqual({ projectId: 'p1', sessionId: 's1', snippetId: expect.stringMatching(/^m1#.+@\d+$/), command: HEREDOC, cols: 80, rows: 14 })
    expect(hosts()).toHaveLength(1)
    expect(hosts()[0]!.previousElementSibling!.querySelector('pre')!.textContent).toBe(`${HEREDOC}\n`)
    expect(status()).toBe('running')
    await waitFor(() => expect(xterms.map((each) => each.focused)).toEqual([1]))
  })

  it('a block by its message and place: the same text twice is two terminals, the same after the chat is drawn again', async () => {
    const message = `${fence('ls')}\n\n${fence('ls')}`
    const { unmount } = render(chat([says(message)]))
    await pressRun(1)
    expect(hosts()).toHaveLength(1)
    expect(runs()[0]!.compareDocumentPosition(hosts()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await pressRun(0)
    const ids = sent('terminal.snippet.run').map((each) => each['snippetId'])
    expect(new Set(ids).size).toBe(2)
    expect(ids[0]).toMatch(new RegExp(`^${quoteAnchor('m1', message)}@`))
    unmount()
    // More of the transcript is loaded before it.
    render(chat([says('earlier', 'm0'), says(message)]))
    await waitFor(() => expect(hosts()).toHaveLength(2))
  })

  it('a press while it runs opens what is collapsed and starts nothing', async () => {
    render(chat([says(fence('ls'))]))
    await pressRun()
    await press('Collapse')
    await pressRun()
    expect(sent('terminal.snippet.run')).toHaveLength(1)
    expect(box().getByRole('button', { name: 'Collapse' })).toBeTruthy()
  })

  it('a refusal of main is an error toast with its reason', async () => {
    main.answers['terminal.snippet.run'] = () => {
      throw new Error('5 terminals are open in this Session: close one of them first')
    }
    render(chat([says(fence('ls'))]))
    await pressRun()
    expect(toasts.getState().toasts.map((each) => [each.kind, each.text])).toEqual([['error', 'Run: 5 terminals are open in this Session: close one of them first']])
    expect(hosts()).toEqual([])
  })
})

describe('the line over the terminal', () => {
  const open = async (command = 'make all') => {
    render(chat([says(fence(command))]))
    await pressRun()
    return kept[0]!
  }

  it('Stop while it runs; the exit code and Run again after it', async () => {
    const entry = await open()
    expect(box().getByTitle('make all').textContent).toBe('make all')
    expect(box().queryByRole('button', { name: 'Run again' })).toBeNull()
    await press('Stop')
    const ref = { projectId: 'p1', sessionId: 's1', snippetId: entry.snippetId }
    expect(sent('terminal.snippet.stop')).toEqual([ref])
    kept = [{ ...entry, exit: { exitCode: 130, signal: null } }]
    await changed(kept)
    expect([status(), box().getByRole('status').getAttribute('data-state'), box().queryByRole('button', { name: 'Stop' })]).toEqual(['exit code 130', 'failed', null])
    await press('Run again')
    expect(sent('terminal.snippet.run').map((each) => [each['snippetId'], each['command']])).toEqual([
      [entry.snippetId, 'make all'],
      [entry.snippetId, 'make all'],
    ])
    expect(status()).toBe('running')
  })

  it('a good end is told apart from a bad one, and a signal is named', async () => {
    const entry = await open()
    await changed([{ ...entry, exit: { exitCode: 0, signal: null } }])
    expect([status(), box().getByRole('status').getAttribute('data-state')]).toEqual(['exit code 0', 'ok'])
    await changed([{ ...entry, exit: { exitCode: 0, signal: 9 } }])
    expect([status(), box().getByRole('status').getAttribute('data-state')]).toEqual(['ended by signal 9', 'failed'])
  })

  it('Collapse hides the output and stops nothing; after the end one line with the exit code is left', async () => {
    const entry = await open()
    await waitFor(() => expect(xterms).toHaveLength(1))
    await press('Collapse')
    expect(xterms[0]!.gone).toBe(true)
    expect(main.calls.filter(({ channel }) => /stop|close/.test(channel))).toEqual([])
    await changed([{ ...entry, exit: { exitCode: 2, signal: null } }])
    expect(status()).toBe('exit code 2')
    expect(hosts()[0]!.shadowRoot!.querySelector('.screen')).toBeNull()
    replay = 'the output'
    await press('Expand')
    await waitFor(() => expect(text(xterms[1]!)).toBe('the output'))
    // Opened by the person to read: the focus stays where it was.
    expect(xterms[1]!.focused).toBe(0)
  })

  it('Close asks main, and the plain block is left', async () => {
    const entry = await open()
    await press('Close')
    expect(sent('terminal.snippet.close')).toEqual([{ projectId: 'p1', sessionId: 's1', snippetId: entry.snippetId }])
    await changed([])
    expect([hosts(), runs().length]).toEqual([[], 1])
  })
})

describe('no press by accident', () => {
  const running = async (code = 'git push') => {
    render(chat([says(fence(code))]))
    await pressRun()
  }
  /** What a held or pressed-twice key does: Chromium clicks the focused button unless the keydown was prevented. */
  const key = (button: HTMLElement, repeat: boolean) =>
    act(async () => {
      if (fireEvent.keyDown(button, { key: 'Enter', repeat })) fireEvent.click(button)
    })

  it('Stop is never where Run again comes: a double click on Stop, or Enter twice, does not start the command again', async () => {
    await running()
    const stop = box().getByRole('button', { name: 'Stop' })
    const place = stop.parentElement
    await act(async () => void fireEvent.click(stop))
    kept = [{ ...kept[0]!, exit: { exitCode: 130, signal: null } }]
    await changed(kept)
    const again = box().getByRole('button', { name: 'Run again' })
    expect([again === stop, again.parentElement === place, stop.isConnected]).toEqual([false, false, false])
    await act(async () => void fireEvent.click(stop))
    await key(stop, false)
    expect(sent('terminal.snippet.run')).toHaveLength(1)
    // Both places stay, so nothing moves under the pointer.
    expect([...hosts()[0]!.shadowRoot!.querySelectorAll('.slot')].map((slot) => slot.className)).toEqual(['slot slot--again', 'slot slot--stop'])
    expect(place!.className).toBe('slot slot--stop')
  })

  it('a held Enter presses Run, Run again and Stop once', async () => {
    render(chat([says(fence('git push'))]))
    await key(runs()[0]!, false)
    await key(runs()[0]!, true)
    const stop = box().getByRole('button', { name: 'Stop' })
    await key(stop, false)
    await key(stop, true)
    expect(sent('terminal.snippet.stop')).toHaveLength(1)
    kept = [{ ...kept[0]!, exit: { exitCode: 0, signal: null } }]
    await changed(kept)
    await key(runs()[0]!, true)
    const again = box().getByRole('button', { name: 'Run again' })
    await key(again, true)
    expect(sent('terminal.snippet.run')).toHaveLength(1)
    await key(again, false)
    expect(sent('terminal.snippet.run')).toHaveLength(2)
  })

  it('the second click of a double click on Run, of a command that ends at once, asks for nothing', async () => {
    main.answers['terminal.snippet.run'] = ({ snippetId, command }) => {
      kept = [{ snippetId: snippetId as string, command: command as string, run: kept.length + 1, exit: { exitCode: 0, signal: null } }]
      for (const handler of main.handlers.get('terminal.snippet.changed') ?? []) handler({ projectId: 'p1', sessionId: 's1', terminals: kept })
    }
    render(chat([says(fence('true'))]))
    await act(async () => void fireEvent.click(runs()[0]!, { detail: 1 }))
    await act(async () => void fireEvent.click(runs()[0]!, { detail: 2 }))
    expect(sent('terminal.snippet.run')).toHaveLength(1)
    await act(async () => void fireEvent.click(runs()[0]!, { detail: 1 }))
    expect(sent('terminal.snippet.run')).toHaveLength(2)
  })
})

describe('the focus and the scroll after a press', () => {
  const composer = () => {
    const field = document.createElement('textarea')
    document.body.append(field)
    return field
  }
  afterEach(() => document.querySelectorAll('body > textarea').forEach((each) => each.remove()))

  it('a person who went on typing elsewhere keeps the focus: no key of theirs reaches the program', async () => {
    const field = composer()
    let answer: (value: unknown) => void = () => undefined
    main.answers['terminal.snippet.attach'] = () => new Promise((resolve) => (answer = resolve))
    render(chat([says(fence('make'))]))
    runs()[0]!.focus()
    await pressRun()
    field.focus()
    await act(async () => answer({ run: 1, replay: '', end: 0, sizes: [] }))
    expect([xterms[0]!.focused, document.activeElement === field]).toEqual([0, true])
  })

  it.each(['the Run button', 'nothing'])('%s has it: the terminal takes it', async (what) => {
    render(chat([says(fence('make'))]))
    if (what === 'the Run button') runs()[0]!.focus()
    await pressRun()
    await waitFor(() => expect(xterms[0]!.focused).toBe(1))
  })

  it('is brought into view once, for the press; a terminal drawn again, or of another window, moves nothing', async () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = function (this: Element, how) {
      scrolled(this, how)
    }
    const { unmount } = render(chat([says(fence('make'))]))
    await pressRun()
    expect(scrolled.mock.calls).toEqual([[hosts()[0], { block: 'nearest' }]])
    unmount()
    render(chat([says(fence('make'))]))
    await waitFor(() => expect(hosts()).toHaveLength(1))
    await press('Collapse')
    await press('Expand')
    await waitFor(() => expect(xterms).toHaveLength(3))
    expect(scrolled).toHaveBeenCalledTimes(1)
  })
})

describe('the output', () => {
  it('kept output, then what came meanwhile, each once; keys go to main, answers of xterm.js marked', async () => {
    replay = 'kept '
    render(chat([says(fence('make'))]))
    await pressRun()
    const { snippetId } = kept[0]!
    const out = (data: string, end: number, over: object = {}) => tell('terminal.snippet.output', { projectId: 'p1', sessionId: 's1', snippetId, run: 1, data, end, ...over })
    await out('kept live', 9)
    await waitFor(() => expect(text(xterms[0]!)).toBe('kept live'))
    await out(' X', 11, { run: 2 })
    await out(' X', 11, { snippetId: 'other' })
    await out(' X', 11, { sessionId: 's2' })
    await out(' on', 12)
    await waitFor(() => expect(text(xterms[0]!)).toBe('kept live on'))
    await act(async () => xterms[0]!.input('pw\r'))
    expect(sent('terminal.snippet.input')).toEqual([{ projectId: 'p1', sessionId: 's1', snippetId, data: 'pw\r' }])
    await out('\x1b[6n', 16)
    await waitFor(() => expect(sent('terminal.snippet.input').at(-1)).toMatchObject({ reply: true }))
  })

  it('keys pressed before the kept output came reach the program after it, and an answer to an old request does not', async () => {
    let answer: (value: unknown) => void = () => undefined
    main.answers['terminal.snippet.attach'] = () => new Promise((resolve) => (answer = resolve))
    render(chat([says(fence('make'))]))
    await pressRun()
    await act(async () => xterms[0]!.input('y\r'))
    expect(sent('terminal.snippet.input')).toEqual([])
    await act(async () => answer({ run: 1, replay: 'sure? \x1b[6n', end: 10, sizes: [] }))
    await waitFor(() => expect(sent('terminal.snippet.input')).toHaveLength(1))
    expect(sent('terminal.snippet.input')[0]).toMatchObject({ data: 'y\r' })
    expect(sent('terminal.snippet.input')[0]).not.toHaveProperty('reply')
  })

  it('a paste longer than a call takes goes in pieces, before the key after it; a refusal is a toast, once the command ended none', async () => {
    render(chat([says(fence('cat'))]))
    await pressRun()
    await waitFor(() => expect(xterms[0]!.focused).toBe(1))
    await act(async () => {
      xterms[0]!.input('x'.repeat(TERMINAL_INPUT_LIMIT + 2))
      xterms[0]!.input('\r')
    })
    expect(sent('terminal.snippet.input').map(({ data }) => (data as string).length)).toEqual([TERMINAL_INPUT_LIMIT, 2, 1])
    expect(toasts.getState().toasts).toEqual([])

    main.answers['terminal.snippet.input'] = () => {
      throw new Error('the pty is gone')
    }
    await act(async () => xterms[0]!.input('x'.repeat(TERMINAL_INPUT_LIMIT + 2)))
    expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual(['Not all of the input was sent. the pty is gone'])
    act(() => resetToasts())
    await changed([{ ...kept[0]!, exit: { exitCode: 0, signal: null } }])
    await act(async () => xterms[0]!.input('y'))
    expect(toasts.getState().toasts).toEqual([])
  })

  it('a view that changes its size tells main', async () => {
    let resized: () => void = () => undefined
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    render(chat([says(fence('make'))]))
    await pressRun()
    await waitFor(() => expect(xterms[0]!.focused).toBe(1))
    fitted.size = { cols: 61, rows: 12 }
    await act(async () => resized())
    await waitFor(() => expect(sent('terminal.snippet.resize')).toEqual([{ projectId: 'p1', sessionId: 's1', snippetId: kept[0]!.snippetId, cols: 61, rows: 12 }]))
  })

  it('leaving the chat ends nothing; back in it the output is drawn again and takes no focus', async () => {
    const { unmount } = render(chat([says(fence('make'))]))
    await pressRun()
    await waitFor(() => expect(xterms).toHaveLength(1))
    unmount()
    expect([xterms[0]!.gone, main.calls.filter(({ channel }) => /stop|close/.test(channel))]).toEqual([true, []])
    // The window may be a new one: what it knew is gone, and main is asked.
    useSnippetTerminals.setState({ sessions: {}, collapsed: {} })
    replay = 'while away'
    render(chat([says(fence('make'))]))
    await waitFor(() => expect(text(xterms[1]!)).toBe('while away'))
    expect(xterms[1]!.focused).toBe(0)
    expect(sent('terminal.snippet.run')).toHaveLength(1)
  })

  it('its view gives the shell its size; a chat that has none yet does not', async () => {
    fitted.size = { cols: 97, rows: 13 }
    render(chat([says(fence('make'))]))
    await pressRun()
    expect(sent('terminal.snippet.attach')).toEqual([{ projectId: 'p1', sessionId: 's1', snippetId: kept[0]!.snippetId, cols: 97, rows: 13 }])
    cleanup()
    fitted.size = { cols: NaN, rows: NaN }
    render(chat([says(fence('make'))]))
    await waitFor(() => expect(sent('terminal.snippet.attach')).toHaveLength(2))
    expect(sent('terminal.snippet.attach')[1]).toMatchObject({ cols: 80, rows: 24 })
  })

  it('output that is gone in main is said, with no empty screen', async () => {
    main.answers['terminal.snippet.attach'] = () => {
      throw new Error('This terminal is closed')
    }
    render(chat([says(fence('make'))]))
    await pressRun()
    expect((await box().findByRole('alert')).textContent).toBe('The output of this terminal is gone')
    expect(hosts()[0]!.shadowRoot!.querySelector<HTMLElement>('.screen')!.hidden).toBe(true)
  })
})

describe('what the terminal leaves alone', () => {
  it('its text is no text of the message: find and the place of a quote count the same characters', async () => {
    render(chat([says(`before\n\n${fence('make all')}\n\nafter make`)]))
    const message = document.querySelector('[data-quote-anchor]')!
    const before = message.textContent
    replay = 'make make make'
    await pressRun()
    await waitFor(() => expect(text(xterms[0]!)).toBe(replay))
    expect(hosts()[0]!.shadowRoot!.textContent).toContain('running')
    expect(message.textContent).toBe(before)
    expect(rangesOf(message, 'make')).toHaveLength(2)
    expect(rangesOf(message, 'running')).toHaveLength(0)
  })

  it('output draws nothing of the chat again, and a delta of a streaming answer draws no terminal again', async () => {
    const drawn = vi.fn()
    const events = [says(fence('make'))]
    const page = (shown: readonly AgentEvent[]) => (
      <Profiler id="chat" onRender={drawn}>
        {chat(shown)}
      </Profiler>
    )
    const { rerender } = render(page(events))
    await pressRun()
    await waitFor(() => expect(xterms).toHaveLength(1))
    const { snippetId } = kept[0]!
    drawn.mockClear()
    for (let at = 1; at <= 50; at++) await tell('terminal.snippet.output', { projectId: 'p1', sessionId: 's1', snippetId, run: 1, data: 'y\r\n'.repeat(1000), end: at * 3000 })
    expect(drawn).not.toHaveBeenCalled()
    // The view keeps a bounded scrollback.
    await waitFor(() => expect(xterms[0]!.buffer.active.length).toBe(5000 + xterms[0]!.rows))

    const before = hosts()[0]!.shadowRoot!.querySelector('.box')
    const asked = main.calls.length
    const changes = vi.fn()
    const observer = new MutationObserver(changes)
    observer.observe(hosts()[0]!.shadowRoot!, { subtree: true, childList: true, attributes: true, characterData: true })
    for (let at = 0; at < 20; at++) rerender(page([...events, delta('word '.repeat(at + 1))]))
    await act(async () => Promise.resolve())
    expect([xterms.length, main.calls.length, hosts()[0]!.shadowRoot!.querySelector('.box') === before]).toEqual([1, asked, true])
    expect(changes).not.toHaveBeenCalled()
    observer.disconnect()
  })

  it('has a fixed height, so output does not move the chat; a key pressed in it is pressed in a terminal', async () => {
    const css = readFileSync(join(import.meta.dirname, '../../src/renderer/session/snippet-terminal.css'), 'utf8')
    expect(/\.screen \{\s*height: 220px;/.test(css)).toBe(true)
    render(chat([says(fence('make'))]))
    await pressRun()
    expect(hosts()[0]!.closest('.xterm')).toBe(hosts()[0])
  })

  it("another Session's terminals are not drawn, and an answer of main older than its news is dropped", async () => {
    let answer: (value: unknown) => void = () => undefined
    main.answers['terminal.snippet.list'] = () => new Promise((resolve) => (answer = resolve))
    render(chat([says(fence('make'))]))
    const id = `${quoteAnchor('m1', fence('make'))}@0`
    const entry = { snippetId: id, command: 'make', run: 3, exit: null }
    await changed([entry], 's2')
    expect(hosts()).toEqual([])
    await changed([entry])
    await act(async () => answer([]))
    expect(hosts()).toHaveLength(1)
    // Of another text, the block has no terminal.
    await changed([{ ...entry, command: 'rm -rf x' }])
    expect(hosts()).toEqual([])
  })
})

describe('terminals run before a /clear (worfy-polish ticket 439)', () => {
  const earlier = (exit: SnippetTerminal['exit'] = null): SnippetTerminal => ({ snippetId: 'gone@0', command: 'pnpm dev', run: 1, exit, earlier: true })

  it('stand under the chat, which has none of their blocks: collapsed, with Stop and Close for the Session of now', async () => {
    kept = [earlier()]
    render(chat([says('Hello')], 's2'))
    const strip = await screen.findByRole('region', { name: 'Terminals from before /clear' })
    expect(hosts()).toHaveLength(1)
    expect(strip.contains(hosts()[0]!)).toBe(true)
    expect(box().getByText('pnpm dev')).toBeTruthy()
    expect(status()).toBe('running')
    expect(xterms).toHaveLength(0)
    await press('Expand')
    expect(sent('terminal.snippet.attach')).toMatchObject([{ projectId: 'p1', sessionId: 's2', snippetId: 'gone@0' }])
    await press('Stop')
    await press('Close')
    expect([sent('terminal.snippet.stop'), sent('terminal.snippet.close')]).toEqual([[{ projectId: 'p1', sessionId: 's2', snippetId: 'gone@0' }], [{ projectId: 'p1', sessionId: 's2', snippetId: 'gone@0' }]])
    await changed([], 's2')
    expect(screen.queryByTestId('snippets-earlier')).toBeNull()
  })

  it('a block the window still draws after /clear does not show its terminal twice; one run now is under its block alone', async () => {
    render(chat([says(fence('make'))]))
    const id = `${quoteAnchor('m1', fence('make'))}@0`
    await changed([{ snippetId: id, command: 'make', run: 1, exit: null, earlier: true }])
    expect(hosts()).toHaveLength(1)
    expect(screen.getByTestId('snippets-earlier').contains(hosts()[0]!)).toBe(true)
    await changed([{ snippetId: id, command: 'make', run: 1, exit: null }])
    expect(hosts()).toHaveLength(1)
    expect(screen.queryByTestId('snippets-earlier')).toBeNull()
  })
})
