// The icons of a step of an agent's work (src/shared/chat/steps.ts, worfy-polish ticket 559): one for each kind, 16 × 16 strokes of one
// width in the current colour. A glyph the app already draws is that glyph: the prompt is a Session's own (canvas/kind-icons.tsx),
// the magnifier the search of Pull requests, the globe and the plug those of Settings, the page and the bolt the Assistant's.
import type { ReactElement } from 'react'
import type { StepKind } from '../../shared/chat/steps'

/** A bolt: something that went off by itself. The Assistant's icon of that name too (assistant/icons.tsx). */
export const BOLT = 'M9 1.8L3.5 9h4l-1 5.2L12.5 7h-4z'

const PATHS: Record<StepKind, string> = {
  // A page with lines.
  read: 'M3.5 2.5h6l3 3v8h-9zM5.8 8.2h4.4M5.8 10.8h4.4',
  // A pencil.
  edit: 'M10.6 2.9l2.5 2.5-7.3 7.3-3.2.7.7-3.2zM9 4.5L11.5 7',
  // The prompt `>_`.
  terminal: 'M3 4.5l3.5 3.5L3 11.5M8.5 12h5',
  search: 'M11.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0zM10.4 10.4L14 14',
  web: 'M13.8 8A5.8 5.8 0 1 1 2.2 8a5.8 5.8 0 0 1 11.6 0zM2.2 8h11.6M8 2.2c1.5 1.6 2.3 3.5 2.3 5.8S9.5 12.2 8 13.8C6.5 12.2 5.7 10.3 5.7 8S6.5 3.8 8 2.2z',
  // An open book: know-how read for the task.
  skill: 'M8 4.2C6.6 3.2 4.6 2.9 2.2 3v9.2c2.4-.1 4.4.2 5.8 1.2 1.4-1 3.4-1.3 5.8-1.2V3C11.4 2.9 9.4 3.2 8 4.2zM8 4.2v9.2',
  // A plug: a tool of another server.
  mcp: 'M6 2v3M10 2v3M4.5 5h7v2.3a3.5 3.5 0 0 1-7 0zM8 10.8V14',
  // A lamp.
  thinking: 'M6 11.2c0-1.4-2-2.2-2-4.7a4 4 0 0 1 8 0c0 2.5-2 3.3-2 4.7zM6.6 13.8h2.8',
  hook: BOLT,
  // Lines of text with a plus.
  added: 'M2.5 4h11M2.5 8h5M2.5 12h4M11.2 8.2v5M8.7 10.7h5',
  // A wrench.
  other: 'M13.3 5a3.3 3.3 0 0 1-4.5 3.7l-4.4 4.4a1.1 1.1 0 0 1-1.6-1.6l4.4-4.4A3.3 3.3 0 0 1 11 2.7L9.2 4.5l.4 1.9 1.9.4z',
}

export function StepIcon({ kind }: { kind: StepKind }): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[kind]} />
    </svg>
  )
}
