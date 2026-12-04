import type { RailBlock, RailBlockProps } from './rail/index'

// The right rail of a Session: the blocks of rail/ (rail/index.ts) one under another. A Session of
// worfy (SessionView.tsx) and one started outside worfy (ExternalSessionPanel.tsx) show it at their
// right; the Orchestrator shows it as the tab Session of its Project panel (project-panel/ProjectPanel.tsx).

export function SessionRail({ blocks, ...props }: RailBlockProps & { blocks: readonly RailBlock[] }) {
  if (blocks.length === 0) return null
  return (
    <aside className="w-session__rail" aria-label="Session details" data-testid="session-rail">
      {blocks.map(({ id, Component }) => (
        <section key={id} className="w-session__rail-block" data-block={id}>
          <Component {...props} />
        </section>
      ))}
    </aside>
  )
}
