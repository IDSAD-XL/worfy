// A stand-in of Claude Code for «Add to claude.ai» (worfy-mcp-accounts ticket 03): it logs its arguments and the
// CLAUDE_CONFIG_DIR it was started with as one JSON line to WORFY_CLAUDE_STUB_LOG, then answers as WORFY_CLAUDE_STUB_MODE
// says. `refuse` (the default) is what Claude Code 2.1.332 of Agent SDK 0.3.332 answers to `claude mcp add --web`,
// signed out, stdin /dev/null (checked by the Orchestrator 2026-12-12); `web` accepts and prints a claude.ai page;
// `quiet` accepts and prints nothing. It never reaches the network and writes nothing but its log.
import { appendFileSync } from 'node:fs'
import process from 'node:process'

const args = process.argv.slice(2)
const log = process.env.WORFY_CLAUDE_STUB_LOG
if (log) appendFileSync(log, `${JSON.stringify({ args, configDir: process.env.CLAUDE_CONFIG_DIR ?? null })}\n`)

const mode = process.env.WORFY_CLAUDE_STUB_MODE ?? 'refuse'
if (mode === 'web') {
  process.stdout.write('Added Slack to your claude.ai account. Finish at https://claude.ai/customize/connectors/example-0001 and click Connect.\n')
  process.exit(0)
}
if (mode === 'quiet') process.exit(0)
process.stderr.write("--web isn't available yet. To add the server to your local config, remove --web and use --transport http for an https address.\n")
process.exit(1)
