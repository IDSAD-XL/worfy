// Stands in for the second worfy in test/contract/check-copy-process.test.ts: a real process that reads `ask.json` of the
// folder it runs in and answers in `answer.json`, as src/main/acceptance/check-copy-side.ts does. The file `mode` of the
// home folder says how it behaves:
//   shows      says `shown` for every ask, and leaves when it is asked to
//   silent     says nothing, and leaves when it is asked to
//   stays      says `shown`, and never leaves by itself
//   closes     says `shown`, then leaves as when its window is closed
//   answers    says `shown`, then answers yes and leaves at once
//   breaks     writes to stderr and ends with 1
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import process from 'node:process'
import { setInterval } from 'node:timers'

const mode = process.env.CHECK_COPY_MODE
writeFileSync('environment.json', JSON.stringify(process.env))
writeFileSync('arguments.json', JSON.stringify(process.argv.slice(2)))

let seq = 0
let shown = 0
const say = (n, answer) => {
  seq += 1
  writeFileSync('answer.tmp', JSON.stringify({ version: 1, seq, n, answer }))
  renameSync('answer.tmp', 'answer.json')
}

if (mode === 'breaks') {
  process.stderr.write(`a first line\nno window at ${homedir()}/a-file and ${process.cwd()}/data\n`)
  process.exit(1)
}

setInterval(() => {
  if (!existsSync('ask.json')) process.exit(0)
  const { ask } = JSON.parse(readFileSync('ask.json', 'utf8'))
  if (ask === null) {
    if (mode !== 'stays') process.exit(0)
    return
  }
  if (ask.n <= shown || mode === 'silent') return
  shown = ask.n
  if (mode === 'answers') {
    say(ask.n, { kind: 'yes' })
    process.exit(0)
  }
  say(ask.n, { kind: 'shown' })
  if (mode === 'closes') process.exit(0)
}, 20)
