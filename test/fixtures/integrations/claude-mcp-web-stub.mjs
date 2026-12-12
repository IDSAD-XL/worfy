// A stand-in of Claude Code for «Add to claude.ai» (worfy-mcp-accounts ticket 03): it logs its arguments and the
// CLAUDE_CONFIG_DIR it was started with as one JSON line to WORFY_CLAUDE_STUB_LOG, then answers as WORFY_CLAUDE_STUB_MODE
// says. `refuse` (the default) is what Claude Code 2.1.332 of Agent SDK 0.3.332 answers to `claude mcp add --web`,
// signed out, stdin /dev/null (checked by the Orchestrator 2026-12-12); `web` accepts and prints a claude.ai page;
// `quiet` accepts and prints nothing; `wait` never ends until SIGTERM; `hang` never ends and ignores SIGTERM. It never reaches the network and writes
// nothing but its log and, in `hang`, its pid.
import { appendFileSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { setInterval } from 'node:timers'

const args = process.argv.slice(2)
const log = process.env.WORFY_CLAUDE_STUB_LOG
if (log) appendFileSync(log, `${JSON.stringify({ args, configDir: process.env.CLAUDE_CONFIG_DIR ?? null })}\n`)

const mode = process.env.WORFY_CLAUDE_STUB_MODE ?? 'refuse'
if (mode === 'web') {
  process.stdout.write('Added Slack to your claude.ai account. Finish at https://claude.ai/customize/connectors/example-0001 and click Connect.\n')
  process.exit(0)
}
if (mode === 'quiet') process.exit(0)
if (mode === 'hang' || mode === 'wait') {
  // A Claude Code that waits for ever: `wait` ends on SIGTERM, `hang` ignores it and only SIGKILL stops it. Its pid goes
  // to WORFY_CLAUDE_STUB_PID, so a test can tell it is gone.
  if (mode === 'hang') process.on('SIGTERM', () => undefined)
  const pidFile = process.env.WORFY_CLAUDE_STUB_PID
  if (pidFile) writeFileSync(pidFile, String(process.pid))
  setInterval(() => undefined, 60_000)
} else {
  process.stderr.write("--web isn't available yet. To add the server to your local config, remove --web and use --transport http for an https address.\n")
  process.exit(1)
}
