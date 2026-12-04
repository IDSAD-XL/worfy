// Where the Project panel stands against the room of the Session's body (worfy-project-panel ticket 03,
// ADR-0119 point 2; spec of the Epic, the place of the panel). The body holds the conversation and the panel side by side; the
// conversation keeps at least PROJECT_PANEL_CHAT_ROOM. Short of room the panel narrows, down to
// PROJECT_PANEL_WIDTH_MIN, and below that folds into a strip of PROJECT_PANEL_STRIP px. A narrower window only
// shows it so: the width the person keeps (app-settings.ts, projectPanelOf) is not written, and a wider window
// shows it again. CSS pixels throughout, as the sidebar's width (shell/sidebar-width.ts).
import { PROJECT_PANEL_WIDTH_MAX, PROJECT_PANEL_WIDTH_MIN } from '../../shared/settings/app-settings'

/** The least the conversation keeps beside the panel. */
export const PROJECT_PANEL_CHAT_ROOM = 360
/** The width of the strip the panel folds into. */
export const PROJECT_PANEL_STRIP = 40
/** How far one arrow key moves the left edge of the panel. */
export const PROJECT_PANEL_KEY_STEP = 16

export type PanelPlace = { kind: 'panel'; width: number } | { kind: 'strip' }

/**
 * The panel in a body `room` px wide, at the width `width` the person keeps: whole while the conversation keeps
 * its room, narrower down to the least, else the strip. `collapsed` — folded by the person — is the strip at any
 * width.
 */
export function panelPlace(room: number, width: number, collapsed: boolean): PanelPlace {
  if (collapsed) return { kind: 'strip' }
  const fits = Math.floor(room) - PROJECT_PANEL_CHAT_ROOM
  if (fits < PROJECT_PANEL_WIDTH_MIN) return { kind: 'strip' }
  return { kind: 'panel', width: Math.min(width, fits) }
}

/** The widest the panel's edge may be dragged in a body `room` px wide: what leaves the conversation its room, but never below the least. */
export function panelWidthMax(room: number): number {
  return Math.max(PROJECT_PANEL_WIDTH_MIN, Math.min(PROJECT_PANEL_WIDTH_MAX, Math.floor(room) - PROJECT_PANEL_CHAT_ROOM))
}
