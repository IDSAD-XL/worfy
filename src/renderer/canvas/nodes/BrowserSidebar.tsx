// The settings sidebar of a Browser (worfy-browser ticket 18): a panel over the right side of the
// frame's body, opened by the button right of the address bar. It covers the page as any Node or menu
// over the frame does, and takes the mouse and the wheel for itself. Each setting is a <fieldset> of
// its own, so the next ones (clear this site's cookies or localStorage, save a response from the
// Network tab — the owner's ideas for later) go in under the first. The first one is the page
// viewport: «Fit to card» — the page is as large as the frame's body — or a width × height of its own,
// ready-made or typed (browser-viewport.ts, ADR-0087). Only the page's width and height change, so the
// ready sizes are named by their size, not by a device. The choice goes into the Node's data as
// `data.viewport` through a Layout operation, as the address does; «Fit to card» writes null.
// The sidebar takes the keyboard focus when it opens, so Esc closes it at once. Its keys are its own (`nokey`): an arrow
// moves the choice, not the Node, and Backspace does not delete it.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { RadioGroup, RadioOption } from '../../theme/kit/RadioGroup'
import { useLayoutOps } from '../useLayout'
import { BROWSER_VIEWPORT_MAX, BROWSER_VIEWPORT_MIN, BROWSER_VIEWPORT_PRESETS, viewportSide, type BrowserPageViewport } from './browser-viewport'

/** The value of a size among the radios, and in its test id. */
const sizeKey = (size: BrowserPageViewport): string => `${size.w}x${size.h}`

/** The page viewport setting: «Fit to card», a ready size, or a size of its own. */
function ViewportSetting({ id, viewport }: { id: string; viewport: BrowserPageViewport | null }) {
  const ops = useLayoutOps()
  const legend = useId()
  /** «Custom» picked and not applied yet: the fields show, nothing is written. */
  const [customPicked, setCustomPicked] = useState(false)
  const custom = customPicked || (viewport !== null && !BROWSER_VIEWPORT_PRESETS.some((each) => sizeKey(each) === sizeKey(viewport)))
  const [typed, setTyped] = useState({ w: String(viewport?.w ?? 1440), h: String(viewport?.h ?? 900) })
  const w = viewportSide(Number(typed.w))
  const h = viewportSide(Number(typed.h))

  const write = (next: BrowserPageViewport | null) => {
    setCustomPicked(false)
    if (next?.w === viewport?.w && next?.h === viewport?.h) return
    void ops.apply({ op: 'patchData', id, data: { viewport: next } })
  }
  const choose = (value: string) => {
    if (value === 'custom') setCustomPicked(true)
    else write(BROWSER_VIEWPORT_PRESETS.find((each) => sizeKey(each) === value) ?? null)
  }
  const apply = (event: FormEvent) => {
    event.preventDefault()
    if (w !== null && h !== null) write({ w, h })
  }

  return (
    <fieldset className="w-browser-sidebar__setting" data-testid="browser-viewport-setting">
      <legend id={legend} className="w-browser-sidebar__legend">
        Viewport
      </legend>
      <RadioGroup aria-labelledby={legend} className="w-browser-sidebar__choices" value={custom ? 'custom' : viewport === null ? 'card' : sizeKey(viewport)} onValueChange={choose}>
        <RadioOption value="card" data-testid="browser-viewport-card">
          Fit to card
        </RadioOption>
        {BROWSER_VIEWPORT_PRESETS.map((each) => (
          <RadioOption key={sizeKey(each)} value={sizeKey(each)} data-testid={`browser-viewport-${sizeKey(each)}`}>
            <span className="w-mono">
              {each.w} × {each.h}
            </span>
          </RadioOption>
        ))}
        <RadioOption value="custom" data-testid="browser-viewport-custom">
          Custom
        </RadioOption>
      </RadioGroup>
      {custom ? (
        <form className="w-browser-sidebar__custom" onSubmit={apply}>
          <input
            type="number"
            className="w-browser-sidebar__number w-mono"
            data-testid="browser-viewport-width"
            aria-label="Viewport width"
            min={BROWSER_VIEWPORT_MIN}
            max={BROWSER_VIEWPORT_MAX}
            step={1}
            value={typed.w}
            aria-invalid={w === null}
            onChange={(event) => setTyped({ ...typed, w: event.currentTarget.value })}
          />
          <span aria-hidden="true">×</span>
          <input
            type="number"
            className="w-browser-sidebar__number w-mono"
            data-testid="browser-viewport-height"
            aria-label="Viewport height"
            min={BROWSER_VIEWPORT_MIN}
            max={BROWSER_VIEWPORT_MAX}
            step={1}
            value={typed.h}
            aria-invalid={h === null}
            onChange={(event) => setTyped({ ...typed, h: event.currentTarget.value })}
          />
          <button type="submit" className="w-browser-frame__open-button" data-testid="browser-viewport-apply" disabled={w === null || h === null}>
            Apply
          </button>
        </form>
      ) : null}
      <p className="w-browser-sidebar__hint">
        {viewport === null ? 'The page is as large as the card.' : `The page is ${viewport.w} × ${viewport.h} px, scaled into the card.`}{' '}
        {'Only the width and height of the page change: no device is emulated.'}
      </p>
    </fieldset>
  )
}

/** The sidebar of Browser `id`; Esc or its close button closes it. */
export function BrowserSidebar({ id, viewport, onClose }: { id: string; viewport: BrowserPageViewport | null; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null)
  // Opened from the header's button, the focus would stay there and Esc would go to the Canvas.
  useEffect(() => {
    const chosen = panel.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
    if (chosen != null) chosen.focus()
    else panel.current?.focus()
  }, [])
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc closes the sidebar: the keys come up from the focused controls inside; it is not a control itself.
    <aside
      ref={panel}
      tabIndex={-1}
      className="w-browser-sidebar nodrag nowheel nopan nokey"
      data-testid="browser-sidebar"
      aria-label="Browser settings"
      onKeyDown={(event) => {
        // Esc closes the sidebar and nothing else (the Esc of an active Node, of Focus mode).
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
    >
      <div className="w-browser-sidebar__head">
        <span className="w-browser-sidebar__title">Browser settings</span>
        <button type="button" className="w-browser-frame__nav-button" data-testid="browser-sidebar-close" aria-label="Close" title="Close" onClick={onClose}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
      <ViewportSetting id={id} viewport={viewport} />
    </aside>
  )
}
