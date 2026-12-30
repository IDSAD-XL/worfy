// The toasts of the window (worfy-ui ticket 16): one component, mounted once in main.tsx, shows what
// the store holds (toasts.ts). It is drawn on <body>, above the Canvas, the Session view, focus mode
// and the Settings window (toast.css), at the right edge of the window. Its height in that column is
// measured, not fixed: while a toast is shown, the region finds what the user works with there —
// the toolbar, a view's header with its buttons (focus mode, a focused Ticket, the Session view, an
// ADR, an Epic frame on the Canvas), an open popup (the Command palette, Settings, a menu) — and puts the stack into the first
// free band from the top that holds it (placement.ts). An element marks itself with
// `data-toast-keep-out` (the toolbar, the headers, the Session's message field with Send); an open
// layer — a dialog, a menu, a Select's list (theme/open-layers.ts) — is kept clear of without a mark,
// unless it says `data-toast-over` (the ADR panel, a whole column high: only its header is kept clear). The minimap is kept clear of by its class:
// React Flow's MiniMap passes no other attribute to its element.
//
// Accessibility: the area is a landmark "Notifications"; `info`, `success` and `action` toasts are in
// a polite live region (role="status"), `error` toasts in role="alert". Both regions stay in the DOM
// while empty, so a toast added later is announced, also while a modal window of the kit is open:
// the window hides the page from a screen reader but not a live region, and a press on a toast does
// not close it (theme/kit/Dialog.tsx). The area's layer (--z-toast) is above the windows'. A toast never takes the focus; its buttons are
// reached by Tab, and Escape on a toast in focus closes it and gives the focus back to where it was.
//
// The file is not named Toasts.tsx: next to toasts.ts, on a file system that ignores case (macOS,
// Windows), `./toasts` and `./Toasts` resolve to the same file.
import { useEffect, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from 'zustand'
import { maskedText, unmask } from '../session/transcript-view'
import { openLayers } from '../theme/open-layers'
import { insetRight, PLACE_MS, placeStack, rightInset, type Span } from './placement'
import './toast.css'
import { dismissToast, holdToast, pressToastAction, setToastProject, shownToasts, toasts, type Toast } from './toasts'

const NO_VALUES: ReadonlyMap<string, string> = new Map()

function ToastView({ toast }: { toast: Toast }) {
  const { id, values = NO_VALUES } = toast
  // Where the keyboard focus was before it came onto this toast: it goes back there when the toast
  // closes under it, rather than to <body>.
  const before = useRef<HTMLElement | null>(null)
  const self = useRef<HTMLDivElement>(null)
  // A toast can leave the screen without a mouseleave or a blur (a switch of Project, a key shown
  // again as another kind): its pause goes with it, or its time would never run again.
  useEffect(
    () => () => {
      holdToast(id, 'hover', false)
      holdToast(id, 'focus', false)
    },
    [id],
  )
  const enterFocus = (event: FocusEvent<HTMLDivElement>) => {
    const from = event.relatedTarget
    if (from instanceof HTMLElement && !event.currentTarget.contains(from)) before.current = from
    holdToast(id, 'focus', true)
  }
  const leaveFocus = (event: FocusEvent<HTMLDivElement>) => {
    // The focus moving between the toast's own buttons does not leave it.
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    holdToast(id, 'focus', false)
  }
  /**
   * Gives the focus back to where it was, if it is on the toast, and then runs `close`, which takes the
   * toast down. Back first: React removes the toast only after the handler, and an action's handler
   * may still move the focus where it wants.
   */
  const closing = (close: () => void) => {
    const back = before.current
    if (self.current?.contains(document.activeElement) === true && back !== null && back.isConnected) back.focus()
    close()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    closing(() => dismissToast(id))
  }
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Esc closes the toast: the keys come up from the focused controls inside; it is not a control itself.
    <div
      ref={self}
      className={`w-toast w-toast--${toast.kind}`}
      data-kind={toast.kind}
      data-testid={toast.testId}
      onMouseEnter={() => holdToast(id, 'hover', true)}
      onMouseLeave={() => holdToast(id, 'hover', false)}
      onFocus={enterFocus}
      onBlur={leaveFocus}
      onKeyDown={onKeyDown}
    >
      {/* A new version remounts only the text: it is announced again, and the focus stays on the buttons. */}
      {toast.lines === undefined ? (
        <span key={toast.version} className="w-toast__text" title={unmask(toast.text, values)}>
          {maskedText(toast.text, values)}
        </span>
      ) : (
        <ul key={toast.version} className="w-toast__lines">
          {toast.lines.map((line, index) => (
            <li key={index} className="w-toast__text" title={unmask(line, values)}>
              {maskedText(line, values)}
            </li>
          ))}
        </ul>
      )}
      {/* The actions get a row of their own under the text (toast.css), so they never squeeze it; the row
          stays before Dismiss in the document, and so in the Tab order. */}
      {toast.actions !== undefined && toast.actions.length > 0 && (
        <div className="w-toast__actions">
          {toast.actions.map((action, index) => (
            <button key={index} type="button" className="w-toast__action" onClick={() => closing(() => pressToastAction(id, index))}>
              {maskedText(action.label, values)}
            </button>
          ))}
        </div>
      )}
      <button type="button" className="w-toast__close" aria-label="Dismiss" title="Dismiss (Esc)" onClick={() => closing(() => dismissToast(id))}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1 1l8 8M9 1L1 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}

/** What the stack keeps clear of besides the open layers (see the head of the file). */
const KEEP_OUT = '[data-toast-keep-out], .w-focus [data-node-header], .w-minimap'

/** Everything the stack keeps clear of: the marked elements and the open layers that do not let toasts over them. */
function keptOut(): Set<Element> {
  return new Set([...document.querySelectorAll(KEEP_OUT), ...openLayers().filter((layer) => !layer.matches('[data-toast-over]'))])
}

/** Measures what lies in the column of `region` and moves the stack into the free band (placement.ts). */
function place(region: HTMLElement): void {
  const column = region.getBoundingClientRect()
  const blocked: Span[] = []
  for (const element of keptOut()) {
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0 || rect.right <= column.left || rect.left >= column.right) continue
    blocked.push({ top: rect.top, bottom: rect.bottom })
  }
  const placement = placeStack(blocked, region.scrollHeight, window.innerHeight)
  const top = placement === null ? '' : `${placement.top}px`
  const cut = placement?.maxHeight ?? null
  if (region.style.top !== top) region.style.top = top
  region.style.maxHeight = cut === null ? '' : `${cut}px`
  region.style.overflowY = cut === null ? '' : 'auto'
}

/** The toasts of `projectId`, the active Project, and those of no Project; `above` them what is no toast of one line (insights/InsightsNotice.tsx). */
export function ToastRegion({ projectId, above }: { projectId: string | undefined; above?: ReactNode }) {
  // Before paint: a toast of the Project just left never flashes on the new one.
  useLayoutEffect(() => { setToastProject(projectId) }, [projectId])
  const shown = shownToasts(useStore(toasts))
  const alerts = shown.filter((toast) => toast.kind === 'error')
  const polite = shown.filter((toast) => toast.kind !== 'error')
  const region = useRef<HTMLElement>(null)
  // At the right edge of the conversation while the Project panel stands beside it (placement.ts, rightInset).
  const right = insetRight(useStore(rightInset, (state) => state.inset))
  // Placed before paint whenever the toasts change, then again every PLACE_MS and on a resize while
  // any is shown; with none shown nothing is measured.
  const stands = above !== undefined && above !== null
  const any = shown.length > 0 || stands
  const lineup = `${stands ? 'above ' : ''}${shown.map((toast) => `${toast.id}:${toast.version}`).join(' ')}`
  useLayoutEffect(() => {
    const element = region.current
    if (!any || element === null) return
    const again = () => place(element)
    again()
    const timer = setInterval(again, PLACE_MS)
    window.addEventListener('resize', again)
    return () => {
      clearInterval(timer)
      window.removeEventListener('resize', again)
    }
  }, [any, lineup])
  return createPortal(
    <section ref={region} className="w-toasts" aria-label="Notifications" data-testid="toasts" style={right === undefined ? undefined : { right }}>
      <div aria-live="polite">{above}</div>
      {/* aria-live as well as the role: a modal window of the kit leaves a live region visible to a
          screen reader (theme/kit/Dialog.tsx) and hides the rest of the page. */}
      <div role="alert" aria-live="assertive" className="w-toasts__list">
        {alerts.map((toast) => (
          <ToastView key={toast.id} toast={toast} />
        ))}
      </div>
      <div role="status" aria-live="polite" className="w-toasts__list">
        {polite.map((toast) => (
          <ToastView key={toast.id} toast={toast} />
        ))}
      </div>
    </section>,
    document.body,
  )
}
