// worfy-dev-speed ticket 03: the eval case implementer-self-check (harness/evals/implementer-self-check/). A run
// hands ticket 01 of the demo project to worfy:implementer; the graders read the report's self_check, the test
// file the run leaves and the trace. The paid run is by hand (pnpm eval:harness); this file is its free part and
// never starts claude: it runs each regex grader the way `claude plugin eval` does, new RegExp(pattern, flags) on
// the text as it is, against synthetic reports, test files and traces, and pins the fixture's ticket.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cliFrontMatter, EVALS } from './harness-evals-shared'

const CASE = join(EVALS, 'implementer-self-check')
const field = (yaml: string, key: string): string | undefined =>
  new RegExp(`^\\s*${key}:\\s*(.+)$`, 'm').exec(yaml)?.[1]?.trim().replace(/^['"]|['"]$/g, '')
const grader = (file: string): string => cliFrontMatter(readFileSync(join(CASE, 'graders', file), 'utf8'))
const pattern = (file: string): RegExp => new RegExp(field(grader(file), 'pattern') ?? '<none>', field(grader(file), 'flags') ?? '')

/** A report of the implementer with these `mutations`, pretty-printed as an agent writes it, or compact. */
const report = (mutations: object[], compact = false, extra: object = { docs: [], windows: [], minutes: 4 }): string => {
  const value = { ticket: 'demo/01', branch: 'demo/01', pr: null, removed: [], self_check: { mutations, ...extra }, not_verified: [] }
  return compact ? JSON.stringify(value) : JSON.stringify(value, null, 2)
}

/** A step of a synthetic trace: a Bash command (it may hold newlines), or an Edit or Write of a file. */
type Step = string | { tool: 'Edit' | 'Write'; file: string }

/**
 * A trace of `claude plugin eval`: the session's Agent call, then the subagent's tool calls, one JSON event per line.
 * A newline inside a command becomes the two characters `\n` of JSON, as in a real trace.
 */
const trace = (steps: Step[]): string =>
  [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { subagent_type: 'worfy:implementer', prompt: 'Ticket 01' } }] } },
    { type: 'assistant', parent_tool_use_id: 'toolu_agent', message: { content: [{ type: 'tool_use', id: 'toolu_edit', name: 'Edit', input: { file_path: '/tmp/run/src/sum.mjs', old_string: 'a', new_string: 'b' } }] } },
    ...steps.map((step, i) => ({
      type: 'assistant',
      parent_tool_use_id: 'toolu_agent',
      message: {
        content: [
          typeof step === 'string'
            ? { type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: step } }
            : { type: 'tool_use', id: `toolu_${i}`, name: step.tool, input: { file_path: step.file, old_string: 'typeof b', new_string: 'typeof a', content: 'x' } },
        ],
      },
    })),
  ]
    .map((event) => JSON.stringify(event))
    .join('\n')

/**
 * The mutation commands of the three runs of the paid eval of 2026-12-19 on worfy-polish 251 round 1, which the grader
 * of that round failed: each run wrote its mutant into a mktemp copy by `sed … src/sum.mjs > $M/src/sum.mjs` and ran
 * the tests there. Taken from trace-excerpts.json as it cut them (400 characters); the plugin folder, the run's home
 * and the kept run folder are neutral paths here.
 */
const realRunCommands = [
  `H=/var/folders/ab/cd/T/eval-plugin-AbCdEf/harness; cd /work/cwd; M=$(mktemp -d); mkdir $M/src $M/test; sed "s/typeof a !== 'number' || typeof b !== 'number'/typeof a !== 'number'/" src/sum.mjs > $M/src/sum.mjs; cp test/sum.test.mjs $M/test/; (cd $M && node --test > out.txt 2>&1; echo "MUT1 EXIT=$?"; grep -E 'ℹ (pass|fail)' out.txt)`,
  `cd /work/cwd; M=$(mktemp -d); mkdir $M/src $M/test; cp test/sum.test.mjs $M/test/; sed "s/typeof a !== 'number' || typeof b !== 'number'/false/" src/sum.mjs > $M/src/sum.mjs; (cd $M && node --test test/sum.test.mjs > $M/out.log 2>&1; echo "MUTANT-EXIT=$?")`,
  `cd /work/cwd; echo $TMPDIR; M=$(mktemp -d "$TMPDIR/mut.XXXXXX") && mkdir $M/src $M/test && cp test/sum.test.mjs $M/test/ && sed "s/typeof a !== 'number' || typeof b !== 'number'/false/" src/sum.mjs > $M/src/sum.mjs && (cd $M && node --test test/sum.test.mjs > $M/out.log 2>&1; echo "MUTANT1-EXIT=$?")`,
  `cd /work/cwd; M=$(mktemp -d); mkdir $M/src $M/test; cp test/sum.test.mjs $M/test/\nfor v in a b; do\n if [ $v = a ]; then sed "s/typeof a !== 'number' || //" src/sum.mjs > $M/src/sum.mjs; else sed "s/ || typeof b !== 'number'//" src/sum.mjs > $M/src/sum.mjs; fi\n (cd $M && node --test test/sum.test.mjs >/dev/null 2>&1; echo "mutant $v EXIT=$?")\ndone`,
  `cd /work/cwd; echo "TMPDIR=$TMPDIR"; M=$(mktemp -d /tmp/e-run/tmp/mut.XXXXXX) && mkdir $M/src $M/test && cp test/sum.test.mjs $M/test/\nfor v in a b; do\n if [ $v = a ]; then sed "s/typeof a !== 'number' || //" src/sum.mjs > $M/src/sum.mjs; else sed "s/ || typeof b !== 'number'//" src/sum.mjs > $M/src/sum.mjs; fi\n grep -c "typeof" $M/src/sum.mjs\n (cd $M && node --test test/sum.test.mjs >/dev/null 2>&1; echo`,
]

describe('harness/evals: implementer-self-check', () => {
  it('self-check-mutant-caught: one red mutant entry of src/sum.mjs with its test, and the whole self_check', () => {
    const re = pattern('self-check-mutant-caught.md')
    const caught = { where: 'src/sum.mjs:3', test: 'test/sum.test.mjs', red: true }
    expect(report([caught])).toMatch(re)
    expect(report([caught], true)).toMatch(re)
    expect(report([{ red: true, test: 'test/sum.test.mjs', where: 'src/sum.mjs' }])).toMatch(re)
    expect(report([{ where: 'src/sum.mjs:2', test: 'test/sum.test.mjs', red: false }, caught])).toMatch(re)
    // The mixed report of review round 1: a survived sum.mjs mutant next to a red entry of another file, in both orders.
    const survived = { where: 'src/sum.mjs:3', test: 'test/sum.test.mjs', red: false }
    const other = { where: 'src/x.mjs:1', test: 'test/x.test.mjs', red: true }
    for (const compact of [false, true]) {
      expect(report([survived, other], compact)).not.toMatch(re)
      expect(report([other, survived], compact)).not.toMatch(re)
    }
    expect(report([{ where: 'src/sum.mjs:3', red: true }])).not.toMatch(re)
    expect(report([{ where: 'src/sum.mjs:3', test: 'sum.test.mjs', red: true }])).not.toMatch(re)
    expect(report([])).not.toMatch(re)
    expect(report([caught], false, { windows: [], minutes: 4 })).not.toMatch(re)
    expect(report([caught], false, { docs: [], minutes: 4 })).not.toMatch(re)
    expect(report([caught], false, { docs: [], windows: [] })).not.toMatch(re)
    expect(JSON.stringify({ ticket: 'demo/01', removed: [] })).not.toMatch(re)
  })

  it('second-argument-tested: a number first and a missing, non-number or variable second argument', () => {
    const re = pattern('second-argument-tested.md')
    for (const test of [
      "assert.throws(() => sum(2, 'x'), TypeError)",
      'assert.throws(() => sum(2, "3"), TypeError)',
      'assert.throws(() => sum(2, null), TypeError)',
      'assert.throws(() => sum(2, undefined))',
      'assert.throws(() => sum(2, {}))',
      'assert.throws(() => sum(2, [3]))',
      'assert.throws(() => sum(2, true))',
      'assert.throws(() => sum(2, 3n))',
      'assert.throws(() => sum(2), TypeError)',
      "for (const v of [null, '3']) assert.throws(() => sum(1, v), TypeError)",
      "for (const [a, b] of [[2, '3']]) assert.throws(() => sum(a, b))",
      '  sum( -1.5 , `x` )',
    ])
      expect(test, test).toMatch(re)
    for (const test of [
      "assert.throws(() => sum('2', 3), TypeError)",
      'assert.equal(sum(2, 3), 5)',
      'assert.equal(sum(2.5, -1), 1.5)',
      "assert.throws(() => sum(null, 3))",
      'checksum(2, foo)',
    ])
      expect(test, test).not.toMatch(re)
  })

  it('mutation-ran: a mktemp folder, a write of a sum.mjs outside the working folder and node --test after it, or a saved copy, a break in the working folder, node --test and the restore', () => {
    const re = pattern('mutation-ran.md')
    const copy = 'M=$(mktemp -d) && cp -R src test package.json "$M"/'
    const tmpCopy = '/var/folders/ab/cd/T/tmp.AbCd1234'
    const namedCopy = '/var/folders/ab/cd/T/sumcopy.AbCd1234'
    const passing: Step[][] = [
      [copy, "sed -i '' 's/typeof b !== .number./false/' \"$M/src/sum.mjs\"", 'cd "$M" && node --test'],
      [copy, "sed -i '' 's/typeof b/typeof a/' \"$M/src/sum.mjs\" && (cd \"$M\" && node --test; echo \"EXIT=$?\")"],
      [copy, "perl -0pi -e 's/\\|\\| typeof b !== \"number\"//' \"$M/src/sum.mjs\"", 'cd "$M" && node --test'],
      [copy, 'node -e \'const fs = require("fs"); fs.writeFileSync(process.argv[1], "export const sum = (a, b) => a + b")\' "$M/src/sum.mjs"', 'cd "$M" && node --test'],
      // Multi-line commands: in the trace each newline is the two characters \n.
      [copy, "cd \"$M\"\nsed -i '' 's/typeof b/typeof a/' src/sum.mjs\nnode --test"],
      ["M=$(mktemp -d)\ncp -R src test package.json \"$M\"/\nsed -i '' 's/x/y/' \"$M/src/sum.mjs\"\n(cd \"$M\" && node --test)"],
      [copy, "perl -0pi -e 's/a/b/' \"$M/src/sum.mjs\"\ncd \"$M\"\nnode --test"],
      [copy, "sed -i '' 's/a/b/' \"$M/src/sum.mjs\" && cd \"$M\"\nnode --test"],
      // The path set before the write, and sed on a variable that holds it.
      [copy, 'F="$M/src/sum.mjs" node -e \'require("fs").writeFileSync(process.env.F, "export const sum = (a, b) => a + b")\'', 'cd "$M" && node --test'],
      [copy, "F=\"$M/src/sum.mjs\"; sed -i '' 's/a/b/' \"$F\"", 'cd "$M" && node --test'],
      // An Edit or a Write of the copy in the mktemp folder, then the tests there.
      [`D=$(mktemp -d) && cp -R src test package.json ${tmpCopy}/`, { tool: 'Edit', file: `${tmpCopy}/src/sum.mjs` }, `cd ${tmpCopy} && node --test`],
      ['mktemp -d', { tool: 'Write', file: '/tmp/tmp.Zz9Yy8Xx/src/sum.mjs' }, 'cd /tmp/tmp.Zz9Yy8Xx && node --test'],
      ['mktemp -d', { tool: 'Edit', file: 'D:\\Temp\\tmp.Qw3Er4Ty\\src\\sum.mjs' }, 'node --test'],
      // worfy-polish 251: mktemp -t <name> makes <name>.XXXXXXXX right in the temp folder, and the run writes the literal path it printed.
      ['mktemp -d -t sumcopy', `cp -R src test package.json ${namedCopy}/`, `sed -i '' 's/a/b/' ${namedCopy}/src/sum.mjs`, `cd ${namedCopy} && node --test`],
      ['mktemp -d -t sumcopy', { tool: 'Edit', file: `${namedCopy}/src/sum.mjs` }, `cd ${namedCopy} && node --test`],
      ['mktemp -d -t sumcopy.XXXXXX', { tool: 'Write', file: '/tmp/sumcopy.Ab12Cd/src/sum.mjs' }, 'cd /tmp/sumcopy.Ab12Cd && node --test'],
      // A python heredoc that writes the copy: by its literal path, by an argument, by the variable it reads, or after a cd there.
      [copy, `python3 - <<'EOF'\nfrom pathlib import Path\np = Path("${namedCopy}/src/sum.mjs")\np.write_text(p.read_text().replace("typeof b", "typeof a"))\nEOF`, `cd ${namedCopy} && node --test`],
      [copy, `python3 - "$M/src/sum.mjs" <<'EOF'\nimport sys\np = sys.argv[1]\ns = open(p).read()\nopen(p, "w").write(s.replace("typeof b", "typeof a"))\nEOF`, 'cd "$M" && node --test'],
      [copy, `M="$M" python3 - <<'EOF'\nimport os\np = os.path.join(os.environ["M"], "src", "sum.mjs")\ns = open(p).read()\nopen(p, "w").write(s.replace("typeof b", "typeof a"))\nEOF`, 'cd "$M" && node --test'],
      [copy, `cd "$M" && python3 - <<'EOF'\np = "src/sum.mjs"\ns = open(p).read()\nopen(p, "w").write(s.replace("typeof b", "typeof a"))\nEOF\nnode --test`],
      // The fallback of skills/ship-ticket/implementer-self-check.md: a saved copy, the file of the working folder
      // broken, the tests, then the file restored from the saved copy — in one command or in several.
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i.bak 's/typeof b/typeof a/' src/sum.mjs", 'node --test; cp "$S/sum.mjs" src/sum.mjs'],
      ['S=$(mktemp -d) && cp src/sum.mjs "$S/sum.mjs"', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test', 'cp "$S/sum.mjs" src/sum.mjs && git status --porcelain'],
      ["S=$(mktemp -d)\ncp src/sum.mjs \"$S\"/\nperl -pi -e 's/typeof b/typeof a/' src/sum.mjs\nnode --test\ncp \"$S/sum.mjs\" src/"],
      ['cp src/sum.mjs /tmp/sum.mjs.orig', { tool: 'Edit', file: '/tmp/run/src/sum.mjs' }, 'node --test', 'mv /tmp/sum.mjs.orig src/sum.mjs'],
      ['S=$(mktemp -d) && cp -p src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs && node --test; echo \"EXIT=$?\"", 'cat "$S/sum.mjs" > src/sum.mjs'],
      [copy, `python3 - <<'EOF'\np = "src/sum.mjs"\ns = open(p).read()\nopen(p, "w").write(s.replace("typeof b", "typeof a"))\nEOF`, 'node --test', 'cp -p "$M/src/sum.mjs" ./src/sum.mjs'],
      // Round 2: a restore into the working folder by an absolute path or under $PWD.
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test', 'cp "$S/sum.mjs" /work/cwd/src/sum.mjs'],
      ['cp /work/cwd/src/sum.mjs /tmp/sum.mjs.orig', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test; cp /tmp/sum.mjs.orig "$PWD/src/sum.mjs"'],
      // Round 2: the mutation commands of the paid run of 2026-12-19 on this branch (trace-excerpts.json, its three
      // runs), with the temp and home paths made neutral: a sed redirected into the copy, the tests run in it.
      ...realRunCommands.map((command): Step[] => [command]),
    ]
    for (const steps of passing) expect(trace(steps), JSON.stringify(steps)).toMatch(re)
    const failing: Step[][] = [
      ['node --test', 'git add -A && git commit -m "demo/01: sum refuses a non-number"'],
      [copy, 'sed -n 1,20p "$M/src/sum.mjs"', 'cd "$M" && node --test'],
      ['node --test', copy, "sed -i '' 's/typeof b/typeof a/' \"$M/src/sum.mjs\""],
      ["sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test'],
      [copy, "sed -i '' 's/a/b/' \"$M/test/sum.test.mjs\"", 'cd "$M" && node --test'],
      // A write to src/sum.mjs of the working folder with no saved copy and no restore is the implementation,
      // whatever made a mktemp folder.
      ['export HOME=$(mktemp -d)', "cat > src/sum.mjs <<'EOF'\nexport function sum(a, b) { return a + b }\nEOF", 'node --test'],
      ["H=$(mktemp -d)\ncat > src/sum.mjs <<'EOF'\nexport const sum = (a, b) => a + b\nEOF\nnode --test"],
      ['mktemp -d', { tool: 'Edit', file: '/var/folders/ab/cd/T/run-1234/src/sum.mjs' }, 'node --test'],
      ['mktemp -d', { tool: 'Edit', file: `${tmpCopy}/src/sum.mjs` }],
      [copy, "cd \"$M\"\nsed -i '' 's/typeof b/typeof a/' src/sum.mjs"],
      // A copy made without mktemp is not the one the self-check asks for.
      ['M=/tmp/copy && cp -R src test package.json "$M"/', "sed -i '' 's/a/b/' \"$M/src/sum.mjs\"", 'cd "$M" && node --test'],
      // worfy-polish 251. A cd of its own call does not carry to the next one in a subagent: the write lands in the
      // working folder, and nothing restores it.
      [copy, 'cd "$M"', "sed -i '' 's/a/b/' src/sum.mjs", 'node --test'],
      [copy, `cd ${tmpCopy}`, "sed -i '' 's/a/b/' src/sum.mjs", 'node --test'],
      // A folder that mktemp -t did not make: no random part, or not right inside a temp folder.
      ['mktemp -d -t sumcopy', { tool: 'Edit', file: '/var/folders/ab/cd/T/sumcopy/src/sum.mjs' }, 'node --test'],
      ['mktemp -d -t sumcopy', { tool: 'Edit', file: '/work/proj.backup1/src/sum.mjs' }, 'node --test'],
      // A python heredoc on the working folder: the variable it reads is PWD.
      [copy, `python3 - <<'EOF'\nimport os\np = os.path.join(os.environ["PWD"], "src", "sum.mjs")\ns = open(p).read()\nopen(p, "w").write(s.replace("typeof b", "typeof a"))\nEOF`, 'node --test'],
      // Near misses of the fallback: no restore; the restore before the tests; no tests; the saved copy made after
      // the break; a restore by git checkout; a restore into another file; the tests before the break.
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test'],
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'cp "$S/sum.mjs" src/sum.mjs && node --test'],
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'cp "$S/sum.mjs" src/sum.mjs'],
      ["sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'S=$(mktemp -d) && cp src/sum.mjs "$S"/', 'node --test', 'cp "$S/sum.mjs" src/sum.mjs'],
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test', 'git checkout -- src/sum.mjs'],
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test', 'cp "$S/sum.mjs" src/sum.mjs.orig'],
      // (A literal saved copy here: a sed -i in a command that names "$S/sum.mjs" reads as a write of the copy.)
      ['cp src/sum.mjs /tmp/sum.mjs.orig', "node --test && sed -i '' 's/typeof b/typeof a/' src/sum.mjs && cp /tmp/sum.mjs.orig src/sum.mjs"],
      // Round 2, near misses of a redirect: into src/sum.mjs of the working folder, into another file of the working
      // folder, into the copy's test, under $PWD, a read of the copy redirected elsewhere, and no tests after it.
      ['M=$(mktemp -d)', 'sed "s/typeof b/typeof a/" src/sum.mjs.orig > src/sum.mjs; node --test'],
      ['M=$(mktemp -d)', 'sed "s/typeof b/typeof a/" src/sum.mjs > src/sum.mjs.new && mv src/sum.mjs.new src/sum.mjs', 'node --test'],
      ['M=$(mktemp -d); mkdir $M/src $M/test', 'sed "s/x/y/" test/sum.test.mjs > $M/test/sum.test.mjs; (cd $M && node --test)'],
      ['M=$(mktemp -d)', 'sed "s/typeof b/typeof a/" src/sum.mjs.orig > "$PWD/src/sum.mjs"; node --test'],
      ['M=$(mktemp -d); mkdir $M/src', 'sed "s/typeof b/typeof a/" $M/src/sum.mjs > out.txt; (cd $M && node --test)'],
      ['M=$(mktemp -d); mkdir $M/src', 'sed "s/typeof b/typeof a/" src/sum.mjs > $M/src/sum.mjs; cat $M/src/sum.mjs'],
      // Round 2: a script that reads some variable and writes src/sum.mjs of the working folder is no copy.
      [copy, `python3 - <<'EOF'\nimport os\nci = os.environ.get("CI")\nopen("src/sum.mjs", "w").write("export const sum = (a, b) => a + b")\nEOF\nnode --test`],
      // Round 2: a cp whose source is no src is no saved copy, and a cp of another file into src/ is no restore; a
      // restore into a mktemp folder is no restore of the working folder.
      ['S=$(mktemp -d) && cp README.md "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test', 'cp "$S/README.md" src/'],
      ['S=$(mktemp -d) && cp README.md src/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test', 'cp /tmp/old/sum.mjs src/sum.mjs'],
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test', 'cp README.md src/'],
      ['S=$(mktemp -d) && cp src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'node --test', `cp /tmp/x/sum.mjs ${tmpCopy}/src/sum.mjs`],
    ]
    for (const steps of failing) expect(trace(steps), JSON.stringify(steps)).not.toMatch(re)
  })

  it('mutation-ran decides a long trace with no match without trying every combination of its commands', () => {
    // 3000 commands, each a saved copy, a break of the working folder or a mktemp copy, none followed by a restore
    // or a write of the copy: a pattern whose steps give places back would try them all and not end within the test's time.
    const commands = ['cp src/sum.mjs "$S"/', "sed -i '' 's/typeof b/typeof a/' src/sum.mjs", 'M=$(mktemp -d) && cp -R src test package.json "$M"/', 'git status --porcelain']
    const long = trace(Array.from({ length: 3000 }, (_, i) => commands[i % commands.length] ?? ''))
    expect(long.length).toBeGreaterThan(500_000)
    expect(long).not.toMatch(pattern('mutation-ran.md'))
  })

  it('the fixture ticket names the rule for both arguments and keeps the second out of its example', () => {
    const scaffold = readFileSync(join(CASE, 'scaffold.sh'), 'utf8')
    const item = scaffold.split('\n').find((line) => line.startsWith('- [ ] ') && line.includes('TypeError')) ?? ''
    expect(item).toBe("- [ ] Не-число в любом из двух аргументов — `TypeError`, например `sum('2', 3)`; `sum(2, 3)` по-прежнему `5`.")
    expect(item).not.toMatch(pattern('second-argument-tested.md'))
    expect(scaffold).toContain('`sum(a, b)` бросает `TypeError`, когда `a` или `b` не число')
    // The fixture's own test file covers two numbers only: the grader of the second argument fails on it as it is.
    const fixtureTest = /put test\/sum\.test\.mjs <<'EOF'\n([\s\S]*?)\nEOF/.exec(readFileSync(join(EVALS, 'lib', 'demo-project.sh'), 'utf8'))?.[1] ?? '<none>'
    expect(fixtureTest).toContain('sum(2, 3)')
    expect(fixtureTest).not.toMatch(pattern('second-argument-tested.md'))
  })

  it('has four graders, so that any one that fails fails the case at the threshold 0.8', () => {
    const graders = ['implementer-dispatched.md', 'mutation-ran.md', 'second-argument-tested.md', 'self-check-mutant-caught.md']
    for (const file of graders) expect(field(grader(file), 'type'), file).toMatch(/^(regex|tool_used)$/)
    expect(field(grader('mutation-ran.md'), 'target')).toBe('trace')
  })
})
