import { useId, type ReactNode } from 'react'
import { activeProject, useProjects } from '../projects/useProjects'
import { ALL_PROJECTS, useSidebarScope } from './sidebar-scope'
import { SectionOfProjects } from './sidebar/SectionLoading'
import './sidebar-section.css'

export interface SidebarSectionProps {
  /** The section's id: the name of its file without the extension (`EpicsSection`), as ShellExtension.id. */
  id: string
  /** The text of the heading, and the name of the region. */
  title: string
  /**
   * Which Projects the section shows, said next to the heading (worfy-polish tickets 94 and 99,
   * sidebar-scope.ts): `filtered` — the section follows the Project switcher, «All Projects» or the
   * name of the one. Without it (Projects, Machines) nothing is said.
   */
  scope?: 'filtered'
  /** Shown right after the heading: a count. */
  meta?: ReactNode
  /** Shown at the right edge of the header: the section's own buttons. */
  trailing?: ReactNode
  /**
   * The section's main buttons, in a row of their own under the header and above the list, outside the
   * part that scrolls (Sessions: New session, Product Session, as in the sidebar prototype).
   */
  actions?: ReactNode
  /** A message about an action of the header, above the list. */
  notice?: ReactNode
  /** Popovers, menus and dialogs of the section, placed against it under its header. */
  overlay?: ReactNode
  testId?: string
  /** The body: the list, with whatever belongs under it. It takes the height of the panel left and scrolls by itself. */
  children?: ReactNode
}

function ScopeLabel() {
  const state = useProjects()
  const scope = useSidebarScope((store) => store.scope)
  const active = activeProject(state)
  const one = scope === 'project' && active !== undefined
  const text = one ? active.name : ALL_PROJECTS
  return (
    <span className="w-sidebar-section__scope" data-testid="sidebar-scope-label" title={text}>
      {text}
    </span>
  )
}

/**
 * The frame every sidebar section is drawn in, in the panel of the sidebar (Sidebar.tsx): a region
 * named by its heading, the header with the Projects it shows, its count and its buttons, and the
 * body under it, which scrolls.
 */
export function SidebarSection({ id, title, scope, meta, trailing, actions, notice, overlay, testId, children }: SidebarSectionProps) {
  const headingId = useId()
  // Marked for sidebar-section.css: a notice takes its own height above the list.
  const hasNotice = notice !== undefined && notice !== null && notice !== false

  return (
    <section className="w-sidebar-section" aria-labelledby={headingId} data-section-id={id} data-notice={hasNotice ? 'true' : undefined} data-testid={testId}>
      <div className="w-sidebar-section__header">
        <div className="w-sidebar-section__line">
          <h2 id={headingId} className="w-sidebar-section__heading">
            {title}
          </h2>
          {scope !== undefined ? <ScopeLabel /> : null}
          {meta !== undefined && meta !== null ? <span className="w-sidebar-section__meta">{meta}</span> : null}
          {trailing !== undefined && trailing !== null ? <span className="w-sidebar-section__trailing">{trailing}</span> : null}
        </div>
      </div>
      {actions !== undefined && actions !== null ? <div className="w-sidebar-section__actions">{actions}</div> : null}
      <div className="w-sidebar-section__notice">{notice}</div>
      {/* No height of its own: a popover placed against the section starts here, under the header and the actions. */}
      <div className="w-sidebar-section__overlay">{overlay}</div>
      <div className="w-sidebar-section__body">{children}</div>
    </section>
  )
}

/**
 * A section of the open Project while no Project is open (worfy-polish ticket 94): its header and a
 * line that says what brings its list, as every section of the prototype has, not a blank panel. The line comes only
 * when the list of the Projects is read (ticket 622): until then nobody knows that none is open.
 */
export function NoProjectSection({ id, title, what }: { id: string; title: string; what: string }) {
  return (
    <SidebarSection id={id} title={title}>
      <SectionOfProjects what={`the ${what}`}>
        <p className="w-sidebar-section__empty" data-testid="sidebar-no-project">
          Open a Project to see its {what}.
        </p>
      </SectionOfProjects>
    </SidebarSection>
  )
}
