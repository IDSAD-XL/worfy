// Stands in for the second worfy in test/contract/check-copy-process.test.ts: a real process that reads `ask.json` of the
// folder it runs in and answers in `answer.json`, as src/main/acceptance/check-copy-side.ts does. The variable
// CHECK_COPY_MODE says how it behaves:
//   shows      says `shown` for its check, and leaves when it is asked to
//   silent     says nothing, and leaves when it is asked to
//   stays      says `shown`, and never leaves by itself: neither when it is asked to nor without its folder
//   helped     as `stays`, with a process of its own beside it, whose pid it leaves in helper.pid
//   closes     says `shown`, then leaves as when its window is closed
//   answers    answers yes and leaves at once
//   breaks     writes to stderr and ends with 1
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import process from 'node:process'
import { setInterval } from 'node:timers'

const mode = process.env.CHECK_COPY_MODE
const leaves = mode !== 'stays' && mode !== 'helped'
writeFileSync('environment.json', JSON.stringify(process.env))
writeFileSync('arguments.json', JSON.stringify(process.argv.slice(2)))

let seq = 0
let shown = false
const say = (answer) => {
  seq += 1
  writeFileSync('answer.tmp', JSON.stringify({ version: 1, seq, answer }))
  renameSync('answer.tmp', 'answer.json')
}

if (mode === 'breaks') {
  process.stderr.write(`a first line\nno window at ${homedir()}/a-file and ${process.cwd()}/data\n`)
  process.exit(1)
}
if (mode === 'helped') {
  const helper = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { stdio: 'ignore' })
  writeFileSync('helper.pid', String(helper.pid))
}

setInterval(() => {
  if (!existsSync('ask.json')) {
    if (leaves) process.exit(0)
    return
  }
  const { ask } = JSON.parse(readFileSync('ask.json', 'utf8'))
  if (ask === null) {
    if (leaves) process.exit(0)
    return
  }
  if (shown || mode === 'silent') return
  shown = true
  if (mode === 'answers') {
    say({ kind: 'yes' })
    process.exit(0)
  }
  say({ kind: 'shown' })
  if (mode === 'closes') process.exit(0)
}, 20)
