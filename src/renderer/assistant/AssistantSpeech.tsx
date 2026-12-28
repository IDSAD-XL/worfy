// The Assistant's own notification in the window (worfy-assistant ticket 14; spec, UI; owner's decision 17): a speech card
// next to its icon on the rail, at the left edge of the window, in its colour — apart from worfy's toasts at the right
// edge. It carries the item, like and dislike, Open, Prepare and Snooze; one card at a time, the rest is the number on the
// icon (speech.ts). The section's rail badge is set here, as the card and the count go together. The card follows the
// rail button, which a collapsed sidebar keeps; with the sidebar hidden in focus mode it stands at the left edge under the toolbar. Close closes the card as a whole
// (worfy-polish 161), and so does Escape with the keyboard focus in the card or on the rail button; a click outside it
// leaves it as it is.
import { useEffect, useLayoutEffect, useState, type ReactElement } from 'react'
import { inWindowOf } from '../../shared/assistant/settings'
import { useAppSettings } from '../settings/useAppSettings'
import { setRailBadge, useSidebarScope } from '../shell/sidebar-scope'
import { SIDEBAR_TOGGLE_SELECTOR, type SidebarState } from '../shell/sidebar-visibility'
import { useKeptFocus } from '../theme/kept-focus'
import { HomeContext, showsAssistant } from './home'
import { Icon, Spark } from './icons'
import { ItemActions, ItemHead, ItemMeta, ItemSource } from './parts'
import { PrepareDialog } from './PrepareDialog'
import { assistantBadge, shownItemIds, speechCard, speechQueue } from './speech'
import { ASSISTANT_SECTION, closeCard, followAssistant, reportShown, revealAssistant, useAssistant } from './useAssistant'

/** The gap between the card's bottom and the window's bottom edge, the card's 1px border included. */
const BOTTOM_GAP = 12
/** The least height the card keeps in a very low window: its header and actions stay whole. */
const MIN_HEIGHT = 160

/**
 * Where the card stands: right of the rail button, its top at the button's, or the left edge under the toolbar. And
 * how tall it may grow: down to the window's bottom edge less a gap, so a long item never pushes its actions and
 * «more» out of the window (worfy-polish 246); the body scrolls instead.
 */
function useAnchor(sidebar: SidebarState): { left: number; top: number; maxHeight: number } {
  const [anchor, setAnchor] = useState({ left: 12, top: 60, maxHeight: Math.max(MIN_HEIGHT, window.innerHeight - 60 - BOTTOM_GAP) })
  useLayoutEffect(() => {
    const place = () => {
      const button = document.querySelector(`[data-section-tab="${ASSISTANT_SECTION}"]`)
      const box = button?.getBoundingClientRect()
      const left = box === undefined ? 12 : box.right + 10
      const top = box === undefined ? 60 : Math.max(8, box.top - 6)
      setAnchor({ left, top, maxHeight: Math.max(MIN_HEIGHT, window.innerHeight - top - BOTTOM_GAP) })
    }
    place()
    window.addEventListener('resize', place)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(document.body)
    return () => {
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
    // The rail stands higher in a collapsed sidebar, and is gone with a hidden one: the button is read again.
  }, [sidebar])
  return anchor
}

/**
 * Whether an Escape belongs to the card: only with the keyboard focus inside the card or on the Assistant's rail button
 * (review round 2). Anywhere else Escape is the Canvas's, Focus mode's or a field's, and Close stays the way to close.
 */
function escapeForCard(event: KeyboardEvent): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented || !(event.target instanceof Element)) return false
  if (event.target.closest(`.w-asst-say, [data-section-tab="${ASSISTANT_SECTION}"]`) === null) return false
  return useAssistant.getState().prepare === null
}

/** `sidebar`: how much of the sidebar is on screen, as the shell knows it (AppShell.tsx). */
export function AssistantSpeech({ sidebar }: { sidebar: SidebarState }): ReactElement | null {
  const view = useAssistant((state) => state.view)
  const closed = useAssistant((state) => state.closed)
  const tab = useAssistant((state) => state.tab)
  const saved = useSidebarScope((state) => state.section)
  // Urgent and batched, urgent only, or none (Settings → Assistant → In the window, ticket 25).
  const inWindow = useAppSettings(inWindowOf)
  const anchor = useAnchor(sidebar)
  useEffect(() => { return followAssistant() }, [])
  // The section is in front while the sidebar is open and its panel holds the section: a window starts on another one
  // (`railDefault`), so it holds this one only once chosen.
  const sectionShown = sidebar === 'visible' && saved === ASSISTANT_SECTION
  // A window of a Linked machine shows that Machine's Projects; the Assistant is this Machine's, or of the pair it is in.
  const here = showsAssistant(view)
  const queue = here ? speechQueue(view, new Set(closed), sectionShown, inWindow) : []
  const card = speechCard(view, queue)
  const badge = here ? assistantBadge(view, queue) : undefined
  useEffect(() => { setRailBadge(ASSISTANT_SECTION, badge) }, [badge?.count, badge?.label]) // eslint-disable-line react-hooks/exhaustive-deps -- the badge is a fresh object each render
  useEffect(() => () => setRailBadge(ASSISTANT_SECTION, undefined), [])
  // What the user sees now counts as shown at its duty; the view main sends counts nothing.
  const shown = here ? shownItemIds(view, sectionShown, tab, queue).join('\n') : ''
  useEffect(() => { reportShown(shown === '' ? [] : shown.split('\n')) }, [shown])
  // Close (and Escape) closes the card as a whole: every item it would tell of now counts as told by it (worfy-polish
  // 161), with the count of events the card showed of it. The items stay in the list, in their state; the card speaks
  // again only of what comes after.
  const close = () => closeCard(queue)
  // The card goes with its buttons: the focus goes to the text of the next card, else to the Assistant's button of the
  // rail, or of the Sidebar while that is hidden. Open leads to another place, which takes the focus itself.
  useKeptFocus({
    in: '.w-asst-say',
    or: (lost) => (lost.dataset.action?.startsWith('open') === true ? null : ['.w-asst-say__body[tabindex]', `[data-section-tab="${ASSISTANT_SECTION}"]`, SIDEBAR_TOGGLE_SELECTOR].map((each) => document.querySelector<HTMLElement>(each)).find((each) => each !== null)),
  })
  useEffect(() => {
    if (card === null) return
    const onKey = (event: KeyboardEvent) => {
      if (!escapeForCard(event)) return
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <HomeContext.Provider value={view?.home}>
      <PrepareDialog />
      {card === null ? null : (
        <div
          className="w-asst-say"
          role="status"
          aria-label="Assistant"
          data-testid="assistant-say"
          {...(card.kind === 'item' ? { 'data-item-id': card.item.id } : { 'data-backlog': card.count })}
          style={{ left: anchor.left, top: anchor.top }}
        >
          <div className="w-asst-say__inner" style={{ maxHeight: anchor.maxHeight }}>
            <div className="w-asst-say__head">
              <span className="w-asst-avatar w-asst-avatar--small">
                <Spark size={11} />
              </span>
              <b>Assistant</b>
              {card.kind === 'item' && card.item.urgent ? (
                <span className="w-asst-chip w-asst-chip--urgent">
                  <Icon name="bolt" size={12} />
                  Urgent
                </span>
              ) : null}
              <span className="w-asst-say__gap" />
              <button type="button" className="w-asst-icon-button" aria-label="Close" title="Close: everything stays in the Assistant list" onClick={close}>
                <Icon name="x" />
              </button>
            </div>
            {card.kind === 'item' ? (
              <>
                {/* The one part that scrolls when the item is longer than the window; Tab reaches it, the arrows scroll it.
                    Keyed by the item, so the next item starts at its top, not where the last one was scrolled to. */}
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrolling region is reached with Tab. */}
                <div key={card.item.id} className="w-asst-say__body" role="group" aria-label="Item details" tabIndex={0}>
                  <ItemHead item={card.item} />
                  <ItemMeta item={card.item} />
                  <ItemSource item={card.item} />
                </div>
                {/* Keyed too: the buttons of the next item are not those pressed, or a second Enter would act on it unread. */}
                <ItemActions key={`${card.item.id} actions`} item={card.item} from="say" />
              </>
            ) : (
              <div className="w-asst-say__body w-asst-say__body--backlog">Close this, and the card tells only of what comes next.</div>
            )}
            {card.kind === 'backlog' || card.more > 0 ? (
              <button type="button" className="w-asst-say__more" onClick={() => revealAssistant()}>
                <Spark size={12} />
                <span>{card.kind === 'backlog' ? <><b>{card.count} waiting</b> in Assistant — the number on its icon</> : <><b>{card.more} more</b> in Assistant — the number on its icon</>}</span>
                <Icon name="chevr" size={12} />
              </button>
            ) : null}
          </div>
        </div>
      )}
    </HomeContext.Provider>
  )
}
