import { bindings, defineConfig, triggers } from 'cf/config'
import * as entrypoint from './src/worker.ts' with { type: 'cf-worker' }

// The number of the D1 database, the `uuid` that `cf d1 create` prints. It is not a secret. The zeros
// stand for a database that is not made yet: enough for `cf dev` and `cf deploy --dry-run`.
const DATABASE_ID = '00000000-0000-4000-8000-000000000000' // <- put the number of your database here

export default defineConfig({
  worker: {
    name: 'worfy-insights',
    entrypoint,
    compatibilityDate: '2026-12-17',
    env: {
      DB: bindings.d1({ id: DATABASE_ID, name: 'worfy-insights' }),
      // The private repository of the issues and the token for it (README.md). Their values are at Cloudflare only.
      GITHUB_TOKEN: bindings.secret(),
      GITHUB_REPO: bindings.secret(),
      // The key of Anthropic, whose money the search for causes costs.
      ANTHROPIC_API_KEY: bindings.secret(),
      // What the owner reads the numbers of a week with.
      OWNER_KEY: bindings.secret(),
    },
    // The cleaning at night, the queues of the causes and the issues, and the week that has ended. src/index.ts tells them apart by the text
    // of the last two. MON and not 1: Cloudflare counts the days of a week from Sunday, so 1 would be the day before the week ends.
    triggers: [triggers.scheduled({ schedule: '17 3 * * *' }), triggers.scheduled({ schedule: '*/10 * * * *' }), triggers.scheduled({ schedule: '7 6 * * MON' })],
    workersDev: true,
    // One address only: a preview of a version would be a second open door to the same database.
    previewUrls: false,
    observability: {
      // An invocation log keeps the headers of the request, and with them the IP address of the sender.
      // It is on by default. Without this line "the IP is not stored" is not true.
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: false },
      issues: { enabled: false },
    },
  },
})
