#!/usr/bin/env node
// Opens the Vendor's own program in this Terminal, in the folder of one account, for the owner to sign in himself.
// The script sees nothing of the sign-in: the program's input and output go straight to the Terminal.
//
//   SPIKE_OWNER_PRESENT=1 node spike/sign-in.mjs --vendor claude --label Work --sdk spike/sdk-0.3.337
//       Claude Code of that SDK with CLAUDE_CONFIG_DIR of Work. The owner types /login, signs in, then /exit.
//       After `--`, other arguments for Claude Code instead (`-- plugin list`).
//   SPIKE_OWNER_PRESENT=1 node spike/sign-in.mjs --vendor codex --label Work
//       `codex login` of the Codex worfy pins, with CODEX_HOME of Work. After `--`, other arguments
//       (`-- mcp login <server>`, `-- mcp add <server> --url <url>`).
import process from 'node:process'
import { codexLauncher, envWith, fail, folderOf, interactive, labelArg, loadSdk, note, parseArgs, requireOwner, verdict } from './lib.mjs'

requireOwner('sign-in.mjs')
const args = parseArgs()
const label = labelArg(args)
let code
if (args.vendor === 'claude') {
  const sdk = await loadSdk(args)
  const folder = folderOf('claude', label)
  note(`Claude Code ${sdk.claudeCode} in the folder of ${label}: ${folder}`)
  if (args.rest.length === 0) note(`Type /login, sign in with the ${label} account (a Claude subscription), then type /exit.`)
  code = await interactive(sdk.binary, args.rest, envWith({ CLAUDE_CONFIG_DIR: folder }))
} else if (args.vendor === 'codex') {
  const folder = folderOf('codex', label)
  const rest = args.rest.length === 0 ? ['login'] : args.rest
  note(`codex ${rest[0]} in the folder of ${label}: ${folder}`)
  code = await interactive(process.execPath, [codexLauncher(), ...rest], envWith({ CODEX_HOME: folder }))
} else {
  fail('--vendor must be claude or codex')
}
process.exit(verdict(`[spike] sign-in ${args.vendor} ${label}${args.rest.length > 0 ? ` (${args.rest[0]})` : ''}`, code === 0 ? 'PASS' : 'FAIL', `exit ${code}`))
