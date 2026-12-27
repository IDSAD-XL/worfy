// Project settings → Integrations asked for by a view that needs an Integration (the Jira view, worfy-jira ticket 01).
// ProjectWindows (shell/sidebar/ProjectsSection.tsx) owns the window and listens here, as for "Add project" (add-project.ts).
import type { ProjectView } from '../../shared/ipc/projects'

/** `closed` — called once the person closed the window. */
type Listener = (project: ProjectView, closed: () => void) => void

const listeners = new Set<Listener>()

/** Listens for the requests; answers the function that stops listening. */
export function onOpenIntegrations(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Opens the Integrations of a Project of the window's Machine. */
export function openIntegrations(project: ProjectView, closed: () => void): void {
  for (const listener of [...listeners]) listener(project, closed)
}
