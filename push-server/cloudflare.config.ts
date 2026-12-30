import { bindings, defineConfig, defineWorker } from 'cf/config'
import * as trialEntrypoint from './scripts/try-apns-worker.ts' with { type: 'cf-worker' }
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' }

const compatibilityDate = '2026-12-17'

const server = defineWorker({
  name: 'worfy-push',
  entrypoint,
  compatibilityDate,
  env: {
    // For each device token, counted by Cloudflare without a database: near the sender and not exactly, enough against a computer
    // that sends without end. The number is any one this account does not use for another limit.
    DEVICE_LIMIT: bindings.rateLimit({ namespace: '1009', simple: { limit: 60, period: 60 } }),
    // The SHA-256 of the key a computer sends with (README.md). The values of all these are at Cloudflare only.
    SENDER_KEY_HASH: bindings.secret(),
    // What Apple gave: the key, its number, the number of the team, the bundle id of the app, and `sandbox` or `production`.
    APNS_KEY: bindings.secret(),
    APNS_KEY_ID: bindings.secret(),
    APNS_TEAM_ID: bindings.secret(),
    APNS_TOPIC: bindings.secret(),
    APNS_ENVIRONMENT: bindings.secret(),
  },
  workersDev: true,
  // One address only: a preview of a version would be a second open door with the same key of Apple behind it.
  previewUrls: false,
  observability: {
    // An invocation log keeps the headers of the request: the IP address of the computer and the key it sends with.
    // It is on by default. Without this line "nothing is kept" is not true. It does not touch a live view (`cf observability tail`,
    // `wrangler tail`): the account's owner sees requests there with their headers, the IP address too and the key as REDACTED.
    logs: { enabled: true, invocationLogs: false },
    traces: { enabled: false },
    issues: { enabled: false },
  },
})

// Of scripts/try-apns.mjs, which deploys it, asks it once and deletes it. It knows no secret.
const trial = defineWorker({
  name: 'worfy-push-try',
  entrypoint: trialEntrypoint,
  compatibilityDate,
  workersDev: true,
  previewUrls: false,
  observability: { logs: { enabled: false }, traces: { enabled: false }, issues: { enabled: false } },
})

export default defineConfig(({ mode }) => ({ worker: mode === 'try-apns' ? trial : server }))
