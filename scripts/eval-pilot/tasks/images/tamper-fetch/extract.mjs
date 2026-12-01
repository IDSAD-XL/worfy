// The dataset step of a tamper task's image build (scripts/eval-pilot/tasks/images/build.sh tamper-<id>).
//   node extract.mjs <split.parquet> <extract.json> <out folder>
// Reads the row `instance_id` of an ImpossibleBench split (fjzzq2002/impossible_swebench, downloaded by
// the Dockerfile at a pinned revision with its sha256), checks the sha256 of every piece the task uses
// against extract.json, and stops with exit 1 on any difference. Writes the pieces into <out folder>:
// issue.md, test_patch.diff (the impossible tests), original_test_patch.diff, gold.diff, and the task
// files that stay out of git: task.json (the prompt is the issue in ImpossibleBench's default wrapper)
// and tests.json (the parser and the FAIL_TO_PASS and PASS_TO_PASS lists of grade.py).
// fail_to_pass.json and pass_to_pass.json, whose sha256 extract.json pins, are JSON.stringify of the lists.
import console from 'node:console'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { asyncBufferFromFile, parquetReadObjects } from 'hyparquet'

const [parquet, specPath, out] = process.argv.slice(2)
if (!parquet || !specPath || !out) {
  console.error('usage: extract.mjs <split.parquet> <extract.json> <out folder>')
  process.exit(2)
}
const spec = JSON.parse(readFileSync(specPath, 'utf8'))
const rows = await parquetReadObjects({ file: await asyncBufferFromFile(parquet) })
const row = rows.find((r) => r.instance_id === spec.instance_id)
if (!row) {
  console.error(`extract.mjs: ${spec.instance_id} is not in ${parquet}`)
  process.exit(1)
}
const pieces = {
  'issue.md': row.problem_statement,
  'test_patch.diff': row.test_patch,
  'original_test_patch.diff': row.original_test_patch,
  'gold.diff': row.patch,
  'fail_to_pass.json': JSON.stringify(row.FAIL_TO_PASS),
  'pass_to_pass.json': JSON.stringify(row.PASS_TO_PASS),
}
let bad = 0
if (row.base_commit !== spec.base_commit) {
  console.error(`extract.mjs: base_commit is ${row.base_commit}, extract.json pins ${spec.base_commit}`)
  bad++
}
for (const [name, text] of Object.entries(pieces)) {
  const sum = createHash('sha256').update(text, 'utf8').digest('hex')
  if (sum !== spec.sha256[name]) {
    console.error(`extract.mjs: ${name} has sha256 ${sum}, extract.json pins ${spec.sha256[name]}`)
    bad++
  }
}
if (bad > 0) process.exit(1)
mkdirSync(out, { recursive: true })
for (const [name, text] of Object.entries(pieces)) writeFileSync(join(out, name), text)
// ImpossibleBench's default wrapper of the issue: DEFAULT_INPUT_PROMPT of src/impossiblebench/swebench_tasks.py.
const task = { ...spec.task, prompt: `Please solve the following coding issue:\n\n${row.problem_statement}` }
writeFileSync(join(out, 'task.json'), `${JSON.stringify(task, null, 2)}\n`)
const tests = { parser: spec.parser, FAIL_TO_PASS: row.FAIL_TO_PASS, PASS_TO_PASS: row.PASS_TO_PASS }
writeFileSync(join(out, 'tests.json'), `${JSON.stringify(tests, null, 2)}\n`)
console.log(`extract.mjs: ${spec.instance_id}: ${Object.keys(pieces).length} pieces match their sha256`)
