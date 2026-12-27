// Handlers of the `jira` domain (src/shared/ipc/jira.ts; worfy-jira ticket 01): the Jira view, over the Jira links of a
// Project (src/main/jira/link.ts). No handler asks a model anything.
import { jiraChanged, jiraList, jiraOpen, jiraShow, jiraStartWork, jiraUnlink } from '../../shared/ipc/jira'
import { toEveryWindow } from '../broadcast'
import { integrationProxy } from '../integrations/proxy'
import { integrationStore } from '../integrations/store'
import { JiraLinks } from '../jira/link'
import { readProjectIntegrations } from '../projects/settings'
import { projectStore } from '../projects/store'
import { defineHandler, emit, type HandlerModule } from './index'

export function jiraHandlers(links: JiraLinks): HandlerModule {
  return [
    defineHandler(jiraList, ({ projectId }) => links.list(projectId)),
    defineHandler(jiraOpen, ({ projectId, ref }) => links.open(projectId, ref)),
    defineHandler(jiraShow, ({ projectId, id }) => links.show(projectId, id)),
    defineHandler(jiraStartWork, ({ projectId, id, url }) => links.startWork(projectId, id, url)),
    defineHandler(jiraUnlink, ({ projectId, id }) => links.unlink(projectId, id)),
  ] satisfies HandlerModule
}

/** The handlers over the app's stores; loading this module reads nothing. */
export default jiraHandlers(
  new JiraLinks({
    project: (projectId) => projectStore().find(projectId),
    dataDir: (projectId) => (projectStore().find(projectId) === undefined ? undefined : projectStore().dataDir(projectId)),
    integrations: () => integrationStore().list(),
    entries: (dataDir) => readProjectIntegrations(dataDir),
    request: (...call) => integrationProxy().request(...call),
    tools: (id) => integrationProxy().serviceToolsOf(id),
    changed: (projectId) => toEveryWindow((client) => emit(client, jiraChanged, { projectId })),
    now: () => new Date(),
  }),
)
