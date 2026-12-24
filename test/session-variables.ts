// The variables worfy marks the processes of its Sessions with (sessionEnv in src/main/vendors/claude/options.ts,
// codexSessions in src/main/vendors/codex/session.ts, STATUS_BY_APP_VARIABLE in src/main/agent/session.ts). A test run
// an agent starts from such a Session has them in process.env — the gate of an Orchestrator runs with
// WORFY_STATUS_BY_APP=1 — so a test that starts a process in a copy of its own environment would start it as that
// Session, and go red there and nowhere else.

/** WORFY_GUARD_LOG is among them for a second reason: a hook a test runs would write to the Session's own log. */
const SESSION_VARIABLES: ReadonlySet<string> = new Set([
  'WORFY_EPIC',
  'WORFY_GUARD_DATA_DIR',
  'WORFY_GUARD_LOG',
  'WORFY_SCHEDULED_RUN',
  'WORFY_SCHEDULED_RUN_ID',
  'WORFY_SESSION_KIND',
  'WORFY_STATUS_BY_APP',
  'WORFY_UNATTENDED',
])

/** `env` without the variables of the worfy Session the test run was started from. Windows spells a name in any case. */
export function withoutSessionVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !SESSION_VARIABLES.has(name.toUpperCase())))
}
