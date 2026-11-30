// A stand-in for the usage probe of scripts/eval-pilot.mjs (EVAL_PILOT_LIMITS) in
// test/contract/eval-pilot.test.ts: prints <state>/usage.json, the answer of the plan's usage request,
// and appends a line to <state>/limits.log for each call.
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

const state = process.argv[2]
appendFileSync(join(state, 'limits.log'), 'asked\n')
process.stdout.write(readFileSync(join(state, 'usage.json'), 'utf8'))
