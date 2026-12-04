import { useId, useState, type ReactNode } from 'react'
import type { ContextItem, ContextPart, ContextUsage } from '../../shared/agent/events'
import { Popover } from '../theme/kit/Popover'
import { formatTokens, freeOf, PART_COLOURS, shareOf, thresholdOf, totalOf } from './context-map'
import './context-map.css'

// The Context Map (worfy-agent-activity ticket 08): the ring of the context meter
// (composer/ContextMeter.tsx) opens it — a popover of the kit with what the Session's context window is
// made of, by the breakdown of the last `context` event (ticket 07; main asks after every turn and every
// compaction, never during a turn). Variant A of the prototype the owner chose
// (docs/product/affectui/prototype-agent-activity.html; its look only):
// - on top the total: what is used, what is left before autocompact, the share the ring shows, the window;
// - a thin bar over the whole window: the parts by their tokens, the free space before autocompact, the
//   hatched room autocompact keeps and a mark at the threshold; no text on it;
// - the list: colour, name, tokens and share of what is used for each part, a row opening into its files
//   and tools; the free space last;
// - when the numbers were taken.
// A Session without a breakdown (Codex, whose adapter gets only the total) gets a line that says so,
// under the total and the window.
//
// Each part has its own colour (context-map.ts), bound to the part and never to its place by size. Some
// are below 3:1 against the popover's ground, so the list always says the name and the tokens: the bar is
// a picture of the list, hidden from assistive technology.

function Bar({ usage, parts }: { usage: ContextUsage; parts: ContextPart[] }) {
  const threshold = thresholdOf(usage)
  // The room autocompact keeps, up to the end of the window: past the threshold what is used takes part of it.
  const room = threshold === null ? 0 : Math.max(usage.windowTokens - Math.max(threshold, usage.totalTokens), 0)
  const mark = threshold === null || usage.windowTokens <= 0 ? null : `${Number(((threshold / usage.windowTokens) * 100).toFixed(2))}%`
  const segment = (key: string, part: string, tokens: number, className: string, background?: string) => (
    <span key={key} data-part={part} className={className} style={{ flexGrow: tokens, ...(background === undefined ? {} : { background }) }} />
  )
  return (
    <div className="w-context-map__track" aria-hidden="true">
      <div className="w-context-map__bar" data-testid="context-map-bar">
        {parts.map((part, index) => segment(`${part.part}-${index}`, part.part, part.tokens, 'w-context-map__segment', PART_COLOURS[part.part]))}
        {segment('free', 'free', freeOf(usage), 'w-context-map__segment w-context-map__segment--free')}
        {room > 0 ? segment('buffer', 'buffer', room, 'w-context-map__segment w-context-map__segment--buffer') : null}
      </div>
      {mark === null || threshold === null ? null : (
        <>
          <i className="w-context-map__mark" data-testid="context-map-threshold" style={{ left: mark }} />
          <div className="w-context-map__mark-label">
            <span style={{ left: mark }}>Autocompact at {formatTokens(threshold)}</span>
          </div>
        </>
      )}
    </div>
  )
}

function Items({ items, id }: { items: ContextItem[]; id?: string }) {
  return (
    <ul className="w-context-map__items" id={id} data-testid={id === undefined ? undefined : 'context-map-items'}>
      {items.map((item, index) => (
        <li key={`${item.name}-${index}`}>
          <span className="w-context-map__item">
            <span className="w-context-map__item-name" title={item.name}>
              {item.name}
            </span>
            <span className="w-context-map__item-tokens">{formatTokens(item.tokens)}</span>
          </span>
          {item.items !== undefined && item.items.length > 0 ? <Items items={item.items} /> : null}
        </li>
      ))}
    </ul>
  )
}

function Row({ part, used }: { part: ContextPart; used: number }) {
  const [open, setOpen] = useState(false)
  const itemsId = useId()
  const hasItems = part.items.length > 0
  return (
    <li className="w-context-map__row" data-testid="context-map-row" data-part={part.part}>
      <span className="w-context-map__swatch" aria-hidden="true" style={{ background: PART_COLOURS[part.part] }} />
      {hasItems ? (
        <button type="button" className="w-context-map__toggle" aria-expanded={open} aria-controls={open ? itemsId : undefined} onClick={() => setOpen(!open)}>
          <span className="w-context-map__chevron" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
          <span className="w-context-map__name">{part.name}</span>
        </button>
      ) : (
        <span className="w-context-map__name">{part.name}</span>
      )}
      <span className="w-context-map__tokens">{formatTokens(part.tokens)}</span>
      <span className="w-context-map__share">{shareOf(part.tokens, used)}</span>
      {open && hasItems ? <Items items={part.items} id={itemsId} /> : null}
    </li>
  )
}

function Content({ usage, percent }: { usage: ContextUsage; percent: number }) {
  // A part with no tokens is left out, as Claude Code's own renderers do (the SDK's SDKContextUsageCategory).
  const parts = (usage.breakdown?.parts ?? []).filter((part) => part.tokens > 0)
  return (
    <>
      <div className="w-context-map__title">Context Map</div>
      <div className="w-context-map__total" data-testid="context-map-total">
        {totalOf(usage, percent)}
      </div>
      {parts.length === 0 ? (
        <p className="w-context-map__none" data-testid="context-map-none">
          No breakdown: this Session’s agent reports only the total.
        </p>
      ) : (
        <>
          <Bar usage={usage} parts={parts} />
          <ul className="w-context-map__list">
            {parts.map((part, index) => (
              <Row key={`${part.part}-${index}`} part={part} used={usage.totalTokens} />
            ))}
            <li className="w-context-map__row" data-testid="context-map-row" data-part="free">
              <span className="w-context-map__swatch w-context-map__swatch--free" aria-hidden="true" />
              <span className="w-context-map__name">{thresholdOf(usage) === null ? 'Free' : 'Free before autocompact'}</span>
              <span className="w-context-map__tokens">{formatTokens(freeOf(usage))}</span>
              <span className="w-context-map__share" />
            </li>
          </ul>
        </>
      )}
      <div className="w-context-map__updated" data-testid="context-map-updated">
        Updated after the last answer.{parts.length === 0 ? '' : ' Open a row for its files and tools.'}
      </div>
    </>
  )
}

/**
 * The ring as the trigger of the Context Map: `children` (the meter) inside a native button, so a click,
 * Enter and Space open it. Its name keeps what the meter says (`label`): a button's content is not read
 * as a meter.
 */
export function ContextMap({ usage, percent, label, children }: { usage: ContextUsage; percent: number; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Context Map"
      testId="context-map"
      className="w-context-map"
      side="top"
      align="end"
      sideOffset={8}
      initialFocus="popup"
      trigger={
        <button type="button" className="w-context-map__trigger" data-testid="context-map-trigger" aria-label={`Context Map · ${label}`}>
          {children}
        </button>
      }
    >
      <Content usage={usage} percent={percent} />
    </Popover>
  )
}
