// The Worker as it is deployed: the server with the index of the sources (worfy-insights ticket 09). The index is not in git;
// `npm run sources` writes it, and every command of package.json that builds the Worker does so first. The tests call ./index
// with an index of their own.
import server, { type Env } from './index'
import sources from './source-index.json'

export default {
  fetch: server.fetch,
  scheduled: (controller: { scheduledTime: number; cron: string }, env: Env): Promise<void> => server.scheduled(controller, { ...env, SOURCES: sources }),
}
