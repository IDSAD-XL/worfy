import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import xtermCss from '@xterm/xterm/css/xterm.css?inline'
import { CURSOR_BLINK } from '../../shared/terminal/cursor-answer'
import { shownReason } from '../../shared/ipc/channels'
import type { SnippetTerminal as Shown } from '../../shared/ipc/terminal'
import { sendInput } from '../canvas/nodes/terminal-input'
import { writeReplay } from '../canvas/nodes/terminal-replay'
import { watchUserInput } from '../canvas/nodes/terminal-user-input'
import { hasPreloadBridge, invoke, subscribe, windowMachine } from '../ipc'
import { ICON } from '../markdown/copy-action'
import { SnippetRunContext, type SnippetRun } from '../markdown/snippet-run'
import { showToast } from '../toast/toasts'
import { isPressed, runSnippet, setCollapsed, snippetKey, snippetRuns, takePressed, useEarlierSnippets, useFollowSnippets, useSnippetTerminal, useSnippetTerminals, type SnippetRefs } from './snippet-terminals'
import css from './snippet-terminal.css?inline'
import './snippet-host.css'

// Run at a code block of a Session's chat (worfy-polish ticket 208): the button beside Copy, and the Snippet terminal
// under the block. Main runs the shell (src/main/terminal/snippets.ts) and keeps its output; a view that comes back
// draws it again. The output goes to xterm.js past React, in a box of a fixed height: it neither draws a row of the
// chat again nor moves it.
//
// The terminal is in a shadow tree. Nothing of it is text of the message: find and the comments on quotes count the
// characters of the message's elements, and those do not reach into one.

/** Gives the blocks of one Session's chat their Run; none for null, or in a window on a Linked machine. */
export function SnippetRuns({ projectId, sessionId, children }: { projectId: string; sessionId: string | null; children: ReactNode }) {
  const session = sessionId !== null && windowMachine() === null && hasPreloadBridge() ? sessionId : null
  useFollowSnippets(projectId, session)
  const run = useMemo<SnippetRun | null>(
    () =>
      session === null
        ? null
        : {
            button: ({ id, command }) => <RunButton projectId={projectId} sessionId={session} snippetId={id} command={command} />,
            terminal: ({ id, command }) => <SnippetTerminal projectId={projectId} sessionId={session} snippetId={id} command={command} />,
          },
    [projectId, session],
  )
  return (
    <SnippetRunContext.Provider value={run}>
      {children}
      {session === null ? null : <EarlierSnippets projectId={projectId} sessionId={session} />}
    </SnippetRunContext.Provider>
  )
}

/**
 * The terminals run before a `/clear` (worfy-polish ticket 439), under the chat: their blocks are in the conversation
 * before it, and what they run goes on and may hold a port. Collapsed at first, so the chat keeps its room.
 */
function EarlierSnippets({ projectId, sessionId }: { projectId: string; sessionId: string }) {
  const earlier = useEarlierSnippets(projectId, sessionId)
  if (earlier.length === 0) return null
  return (
    <section className="w-snippets-earlier" aria-label="Terminals from before /clear" data-testid="snippets-earlier">
      <p className="w-snippets-earlier__title">Terminals from before /clear</p>
      {earlier.map((shown) => (
        <ShadowBox key={shown.snippetId}>
          <Box projectId={projectId} sessionId={sessionId} snippetId={shown.snippetId} shown={shown} />
        </ShadowBox>
      ))}
    </section>
  )
}

/** A held key presses a button once. */
const onHeldKey = (event: KeyboardEvent): void => {
  if (event.repeat) event.preventDefault()
}
/** The second click of a double click: whatever the first one did, it is not meant as another run. */
const isSecondClick = (event: MouseEvent): boolean => event.detail > 1

type SnippetProps = SnippetRefs & { command: string }

const RunButton = memo(function RunButton({ command, ...ref }: SnippetProps) {
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (isSecondClick(event)) return
    const block = event.currentTarget.closest('.w-md__code')
    void runSnippet(ref, command, block?.clientWidth ?? 0, event.currentTarget)
  }
  return (
    <button type="button" className="w-icon-action" data-testid="code-run" aria-label="Run in a terminal" title="Run in a terminal" onKeyDown={onHeldKey} onClick={onClick}>
      <svg {...ICON}>
        <path d="M5 3.5v9l7.5-4.5z" />
      </svg>
    </button>
  )
})

const SnippetTerminal = memo(function SnippetTerminal({ command, ...ref }: SnippetProps) {
  const shown = useSnippetTerminal(ref, command)
  return shown === undefined ? null : (
    <ShadowBox>
      <Box {...ref} shown={shown} />
    </ShadowBox>
  )
})

/** `.xterm` on the host: worfy's shortcuts read a key pressed in the shadow tree as pressed in a terminal (platform.ts). */
function ShadowBox({ children }: { children: ReactNode }) {
  const [root, setRoot] = useState<ShadowRoot | null>(null)
  const host = useCallback((element: HTMLDivElement | null) => {
    if (element !== null) setRoot(element.shadowRoot ?? element.attachShadow({ mode: 'open' }))
  }, [])
  return (
    <div ref={host} className="w-snippet xterm" data-testid="snippet-terminal">
      {root === null
        ? null
        : createPortal(
            <>
              <style>{xtermCss}</style>
              <style>{css}</style>
              {children}
            </>,
            root,
          )}
    </div>
  )
}

const exitLabel = (exit: NonNullable<Shown['exit']>): string => (exit.signal !== null ? `ended by signal ${exit.signal}` : `exit code ${exit.exitCode}`)

function Box({ shown, ...ref }: SnippetRefs & { shown: Shown }) {
  const collapsed = useSnippetTerminals((state) => state.collapsed[snippetKey(ref)] ?? shown.earlier === true)
  const head = useRef<HTMLDivElement>(null)
  const call = (channel: 'terminal.snippet.stop' | 'terminal.snippet.close') =>
    void invoke(channel, ref).then((result) => {
      if (!result.ok) console.error(`${channel} failed:`, result.error)
    })
  const onAgain = (event: MouseEvent<HTMLButtonElement>) => {
    const root = event.currentTarget.getRootNode()
    if (!isSecondClick(event)) void runSnippet(ref, shown.command, head.current?.clientWidth ?? 0, root instanceof ShadowRoot ? root.host : event.currentTarget)
  }
  const running = shown.exit === null
  const exit = shown.exit === null ? null : exitLabel(shown.exit)
  return (
    <section className="box" aria-label={`Terminal of ${shown.command}`}>
      <div ref={head} className="head">
        <span className="command" title={shown.command}>
          {shown.command}
        </span>
        <span className="status" role="status" data-state={running ? 'running' : shown.exit?.exitCode === 0 && shown.exit.signal === null ? 'ok' : 'failed'}>
          {exit ?? 'running'}
        </span>
        {/* Each has a place of its own, kept while it is away: a press meant for one never lands on the other. */}
        <span className="slot slot--again">
          {running ? null : (
            <button type="button" onKeyDown={onHeldKey} onClick={onAgain}>
              Run again
            </button>
          )}
        </span>
        <span className="slot slot--stop">
          {running ? (
            <button type="button" title="Stop (Ctrl+C); press again to end the shell" onKeyDown={onHeldKey} onClick={() => call('terminal.snippet.stop')}>
              Stop
            </button>
          ) : null}
        </span>
        <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed(ref, !collapsed)}>
          {collapsed ? 'Expand' : 'Collapse'}
        </button>
        <button type="button" title="End the shell and forget its output" onClick={() => call('terminal.snippet.close')}>
          Close
        </button>
      </div>
      {collapsed ? null : <View key={shown.run} {...ref} run={shown.run} />}
    </section>
  )
}

/** The screen of one run: the kept output, then the live one. */
function View({ projectId, sessionId, snippetId, run }: SnippetRefs & { run: number }) {
  const host = useRef<HTMLDivElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    const element = host.current
    if (element === null) return
    const ref = { projectId, sessionId, snippetId }
    const token = (name: string): string => getComputedStyle(element).getPropertyValue(name).trim()
    const theme = () => ({ background: token('--terminal-bg'), foreground: token('--terminal-text'), brightBlack: token('--terminal-dim'), cursor: token('--terminal-text'), cursorAccent: token('--terminal-bg') })
    const terminal = new Terminal({ fontFamily: token('--font-mono') || 'monospace', fontSize: 12, cursorBlink: CURSOR_BLINK, scrollback: 5000, theme: theme() })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(element)
    const refit = (): void => {
      const size = fit.proposeDimensions()
      // A chat that is not on screen has no size to fit to.
      if (size !== undefined && size.cols > 0 && size.rows > 0 && (size.cols !== terminal.cols || size.rows !== terminal.rows)) terminal.resize(size.cols, size.rows)
    }
    refit()
    // Under the edge of the chat nobody would see what was just run. No further than that: the chat follows its newest row itself.
    const root = element.getRootNode()
    if (isPressed(ref) && root instanceof ShadowRoot) root.host.scrollIntoView?.({ block: 'nearest' })

    let active = true
    // Until the kept output is parsed the live one waits in `queued`, the user's keys in `pending`, and what xterm.js
    // answers to the old requests in it goes nowhere (as a Terminal Node does, worfy-windows ticket 39).
    let attached = false
    const pending: string[] = []
    const queued: { data: string; end: number }[] = []
    let written = 0
    const write = ({ data, end }: { data: string; end: number }): void => {
      if (end <= written) return
      const start = end - data.length
      terminal.write(start < written ? data.slice(written - start) : data)
      written = end
    }
    const offOutput = subscribe('terminal.snippet.output', (payload) => {
      if (payload.snippetId !== snippetId || payload.run !== run || payload.sessionId !== sessionId || payload.projectId !== projectId) return
      if (attached) write(payload)
      else queued.push(payload)
    })
    const userInput = watchUserInput(terminal)
    const send = (keys: string): void =>
      sendInput(
        keys,
        (data) => invoke('terminal.snippet.input', { ...ref, data }),
        (error) => {
          // Of a command that has ended the line over the screen says so: a key pressed there is no news.
          if (snippetRuns(ref)) showToast({ kind: 'error', key: `snippet-input:${snippetKey(ref)}`, projectId, text: `Not all of the input was sent. ${shownReason('terminal.snippet.input', error)}`, testId: 'snippet-input-refused' })
        },
      )
    const typed = terminal.onData((data) => {
      const user = userInput.take(data)
      if (attached && user) send(data)
      else if (attached) void invoke('terminal.snippet.input', { ...ref, data, reply: true })
      else if (user) pending.push(data)
    })
    const resized = terminal.onResize(({ cols, rows }) => {
      if (attached) void invoke('terminal.snippet.resize', { ...ref, cols, rows })
    })
    const observer = new ResizeObserver(() => {
      // Not while the kept output is written at the sizes it came at.
      if (attached) refit()
    })
    observer.observe(element)
    const scheme = window.matchMedia('(prefers-color-scheme: dark)')
    const onScheme = (): void => {
      terminal.options.theme = theme()
    }
    scheme.addEventListener('change', onScheme)

    void invoke('terminal.snippet.attach', { ...ref, cols: terminal.cols, rows: terminal.rows }).then((result) => {
      if (!active) return
      if (!result.ok) {
        setProblem('The output of this terminal is gone')
        return
      }
      const { replay, end, sizes } = result.value
      written = end
      writeReplay(
        terminal,
        { replay, end, sizes },
        () => {
          attached = true
          refit()
          for (const chunk of queued.splice(0)) write(chunk)
          for (const data of pending.splice(0)) send(data)
        },
        () => active,
      )
      // Only the terminal of the block whose Run was just pressed, never one drawn again, and only when nothing else took
      // the focus meanwhile: what the person types elsewhere is not for the program.
      const from = takePressed(ref)
      const focused = document.activeElement
      if (from !== null && (focused === null || focused === document.body || focused === from)) terminal.focus()
    })
    return () => {
      active = false
      scheme.removeEventListener('change', onScheme)
      observer.disconnect()
      offOutput()
      typed.dispose()
      userInput.dispose()
      resized.dispose()
      terminal.dispose()
    }
  }, [projectId, sessionId, snippetId, run])
  return (
    <>
      {problem === null ? null : (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <div className="screen" hidden={problem !== null}>
        <div ref={host} className="host" />
      </div>
    </>
  )
}
