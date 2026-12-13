// The stub epic-status of test/contract/workflow-reader.test.ts, imported by ./epic-status, which
// node runs. It reads Tickets the way the real script does for those tests' simple files: from the
// working tree, or from a branch for `--ref`. The header is the one-fact-per-line format of
// harness/bin/TICKETS.md: `Status: <word> [<time>]`, `Blocked reason:`, `Waits:`, `PR: #N`; any other
// Status line is an old header, state none. The title is the first H1 on any line, as the real script
// reads it. The lists `repos`, `prs` and `releases` of a Ticket over several repositories are read with the real
// script's patterns (FIELD, VALUE, PR_ITEM, RELEASE_TAG, RELEASE_PACKAGE of harness/bin/epic-status) and its code
// blocks (harness/lib/code-fence.cjs): a PR or Release line with spaces before it, `Release: lib package nover` and
// lines in a fence are not items. The other fields keep the simple reading: they skip no code block, `PR: #N` is
// the first such line of the whole file, and `Status:` the first one in any spelling — those tests' files have none of
// those forms. STUB_LOG, STUB_DELAY_MS, STUB_SCRATCH and STUB_MODE come from the environment the test hands the reader.
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import process from 'node:process'
const { codeLines } = createRequire(import.meta.url)('../../../harness/lib/code-fence.cjs')
// The patterns of harness/bin/epic-status, copied: the lines of a Ticket over several repositories.
const FIELD = /^\*?\*?(status|blocked by|branch|repo)[ \t]*\*?\*?[ \t]*:/
const VALUE = /^\*?\*?[^:]*:\*?\*?[ \t]*/
const PR_ITEM = /^(?:([A-Za-z0-9._-]+))?#([0-9]+)$/
const RELEASE_TAG = /^([A-Za-z0-9._-]+)[ \t]+tag[ \t]+([^ \t]+)$/
const RELEASE_PACKAGE = /^([A-Za-z0-9._-]+)[ \t]+package[ \t]+(@?[^@ \t]+@[^@ \t]+)$/
const args = process.argv.slice(2)
// Every --ref of the run: several are read in one run and answered as {"refs":[…]}, as the real script does
// (worfy-perf ticket 07). STUB_LOG gets one line per ref read; STUB_RUNS, when set, one line per run.
const refs = args.flatMap((a, i) => (a === '--ref' ? [args[i + 1]] : []))
if (process.env.STUB_RUNS) appendFileSync(process.env.STUB_RUNS, (refs.length === 0 ? '.' : refs.join(' ')) + '\n')
if (process.env.STUB_DELAY_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.STUB_DELAY_MS))
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' })
/** What `--json --ref <ref>` prints, as an object; `ref` null — the working tree. */
function slice(ref) {
appendFileSync(process.env.STUB_LOG, (ref ?? '.') + '\n')
// STUB_CRASH_REF: a read of that ref ends the whole run with an error, as a crash of the real script does.
if (ref !== null && ref === process.env.STUB_CRASH_REF) { process.stderr.write(`stub crashed on ${ref}\n`); process.exit(5) }
let files
if (ref) {
  files = git('ls-tree', '-r', '--name-only', ref, '--', '.scratch').split('\n').filter(Boolean).map((p) => [p, () => git('show', ref + ':' + p)])
} else {
  // STUB_SCRATCH: the tickets root of a Silent Project, outside the repository (its Workflow folder).
  const scratch = process.env.STUB_SCRATCH || '.scratch'
  files = []
  if (existsSync(scratch)) for (const epic of readdirSync(scratch)) {
    for (const f of ['spec.md', 'map.md']) if (existsSync(join(scratch, epic, f))) files.push([join('.scratch', epic, f), () => ''])
    const dir = join(scratch, epic, 'issues')
    if (existsSync(dir)) for (const f of readdirSync(dir)) files.push([join('.scratch', epic, 'issues', f), () => readFileSync(join(dir, f), 'utf8')])
  }
}
const epics = new Map()
const tickets = []
for (const [path, read] of files) {
  // join() gives backslashes on Windows, git gives slashes.
  const parts = path.split(/[\\/]/)
  const epic = parts[1]
  if (!epics.has(epic)) epics.set(epic, { epic, hasSpec: false, hasMap: false })
  if (parts.length === 3 && parts[2] === 'spec.md') epics.get(epic).hasSpec = true
  if (parts.length !== 4 || parts[2] !== 'issues' || !parts[3].endsWith('.md')) continue
  const m = /^(\d+)-(.*)\.md$/.exec(parts[3])
  if (!m) continue
  // The real script cuts a \r at the end of a line: a checkout on Windows has CRLF, `git show` gives LF.
  const text = read().replace(/\r\n/g, '\n')
  const last = (name) => { let v = null; for (const l of text.split('\n')) { const x = new RegExp('^' + name + ':\\s*(.*)$', 'i').exec(l); if (x) v = x[1] } return v }
  const first = (name) => { for (const l of text.split('\n')) { const x = new RegExp('^' + name + ':\\s*(.*)$').exec(l); if (x) return x[1].trim() } return null }
  const line = text.split('\n').find((l) => /^\**status\**\s*:/i.test(l)) ?? null
  const status = line === null ? null : line.replace(/^[^:]*:\s*/, '')
  const fmt = line === null ? null : /^Status: (open|claimed|blocked|done)(?: (\S+))?$/.exec(line)
  const state = fmt === null ? 'none' : fmt[1] === 'claimed' ? 'work' : fmt[1]
  const pr = fmt && /^#(\d+)$/.exec(first('PR') ?? '')
  const facts = { statusAt: fmt?.[2] ?? null, statusError: line !== null && fmt === null ? 'old header' : null,
    blockedReason: fmt ? first('Blocked reason') : null, waits: fmt ? first('Waits') : null, pr: pr ? Number(pr[1]) : null }
  const blocked = last('Blocked by')
  const nums = blocked && !/^[—-]$/.test(blocked.trim()) ? blocked.split(',').map((s) => Number(s.trim())) : []
  // Branch: and Repo: as the Harness of Silent mode gives them; only when the Ticket has the line.
  const lines = {}
  for (const [key, name] of [['branch', 'Branch'], ['repo', 'Repo']]) { const v = last(name); if (v !== null) lines[key] = v }
  // What a Ticket that waits for the owner asks (worfy-polish ticket 220): Question:, the `- ` lines under Options:, and
  // Action:, only on a Ticket that has one of them, as the real script gives them.
  const optionsAt = fmt ? text.split('\n').findIndex((l) => l.startsWith('Options:')) : -1
  const options = []
  if (optionsAt !== -1) for (const l of text.split('\n').slice(optionsAt + 1)) { if (!/^[ \t]*- /.test(l)) break; options.push(l.replace(/^[ \t]*- /, '').trim()) }
  const asked = { question: fmt ? first('Question') : null, options, action: fmt ? first('Action') : null }
  if (asked.question !== null || asked.action !== null || optionsAt !== -1) Object.assign(lines, asked)
  // A Ticket over several repositories (worfy-multi-repo-ticket 02), as the real parse() reads it: every Repo line outside
  // code blocks, each once, and the PR and Release lines of the header (up to the first "## " after a Status line), in
  // file order; only for such a Ticket.
  const isCode = codeLines()
  const all = text.split('\n').filter((l) => !isCode(l))
  const statusAt = all.findIndex((l) => FIELD.exec(l.toLowerCase())?.[1] === 'status')
  const end = statusAt === -1 ? -1 : all.findIndex((l, i) => i > statusAt && l.startsWith('## '))
  const header = all.slice(0, end === -1 ? all.length : end)
  const after = (l, name) => l.slice(name.length).replace(/^[ \t]*/, '').replace(/[ \t]+$/, '')
  const word = (x) => x.replace(/\*|`/g, '').replace(/^[ \t]+/, '').replace(/[ \t]+$/, '')
  const repos = [...new Set(all.filter((l) => FIELD.exec(l.toLowerCase())?.[1] === 'repo').map((l) => word(l.replace(VALUE, ''))))].filter((r) => r !== '')
  const prs = fmt ? header.filter((l) => l.startsWith('PR:')).flatMap((l) => { const x = PR_ITEM.exec(after(l, 'PR:')); return x ? [{ repo: x[1] ?? null, number: Number(x[2]) }] : [] }) : []
  const releases = fmt ? header.filter((l) => l.startsWith('Release:')).flatMap((l) => {
    const v = after(l, 'Release:')
    const t = RELEASE_TAG.exec(v)
    const k = t ? null : RELEASE_PACKAGE.exec(v)
    return t ? [{ repo: t[1], kind: 'tag', ref: t[2] }] : k ? [{ repo: k[1], kind: 'package', ref: k[2] }] : []
  }) : []
  if (repos.length > 1 || prs.some((p) => p.repo !== null) || releases.length > 0) Object.assign(lines, { repos, prs, releases })
  tickets.push({ epic, num: Number(m[1]), slug: m[2], title: /^#[ \t]+([^ \t].*?)[ \t]*$/m.exec(text.replace(/\r/g, ''))?.[1] ?? '', statusRaw: status, state, ...facts,
    blockedRaw: blocked, blockedNums: nums, blockedParsed: nums.every((n) => !Number.isNaN(n)), ...lines, ref: ref ?? '.', secret: 'not-for-the-renderer' })
}
return { ref: ref ?? 'main', epics: [...epics.values()], tickets, extra: { secret: 'not-for-the-renderer' } }
}
// One ref, or none: that ref's object, and a ref git does not know fails the run. Several: a ref git does not know
// is an error entry in its place. STUB_MODE=single answers as a script from before several refs did: the last --ref
// alone. STUB_MODE=short answers a run with several refs with a list that holds the first ref only, shorter than asked.
const answer =
  refs.length > 1 && process.env.STUB_MODE === 'short'
    ? { refs: [slice(refs[0])] }
    : refs.length > 1 && process.env.STUB_MODE !== 'single'
      ? { refs: refs.map((ref) => { try { return slice(ref) } catch { return { ref, error: `epic-status: no such ref: ${ref}` } } }) }
      : slice(refs.at(-1) ?? null)
if (process.env.STUB_MODE === 'fail') { process.stderr.write('stub broke on purpose\n'); process.exit(3) }
if (process.env.STUB_MODE === 'garbage') { process.stdout.write('not json at all'); process.exit(0) }
process.stdout.write(JSON.stringify(answer))
