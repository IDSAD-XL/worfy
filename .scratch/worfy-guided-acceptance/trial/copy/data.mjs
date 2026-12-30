// The made-up data of the four `app` recipes: a Project and what Claude Code would have kept of its Sessions.
// Times are counted from the start: worfy takes a finished Session idle past 24 h off the Canvas (ADR-0076).
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const PROJECT = 'sample-0000000a'
/** The build the copy is made of, the `commit` of worfy-stable.json: the answers of the page name it. */
export const COPY_BUILD = '61b251e29'
// New ids on every start: a Session of an earlier copy is never taken for this one.
const ORCHESTRATOR = randomUUID()
const PRODUCT = randomUUID()
const MODEL = 'claude-opus-4-1'

/** Writes one transcript the way Claude Code does. `lines` get their time in seconds from the start of the talk. */
function talk({ claudeHome, cwd, sessionId, startedAt }) {
  const dir = join(claudeHome, 'projects', cwd.normalize('NFC').replace(/[^a-zA-Z0-9]/gu, '-'))
  const lines = []
  let n = 0
  const record = (type, content, seconds, extra = {}) => {
    n += 1
    const message = { role: type, content, ...(type === 'assistant' ? { id: `msg_${n}`, model: MODEL } : {}) }
    return JSON.stringify({ type, isSidechain: false, timestamp: new Date(startedAt + seconds * 1000).toISOString(), cwd, sessionId, entrypoint: 'sdk-ts', gitBranch: 'main', uuid: `${sessionId}-${n}`, message, ...extra })
  }
  return {
    you: (text, at) => lines.push(record('user', text, at)),
    agent: (text, at) => lines.push(record('assistant', [{ type: 'text', text }], at)),
    call: (id, name, input, from, to, result, { isError = false, ...extra } = {}) =>
      lines.push(record('assistant', [{ type: 'tool_use', id, name, input }], from), record('user', [{ type: 'tool_result', tool_use_id: id, content: result, is_error: isError }], to, extra)),
    subagent: (agentId, steps) => {
      mkdirSync(join(dir, sessionId, 'subagents'), { recursive: true })
      const own = steps.map(([type, content, at]) => JSON.stringify({ ...JSON.parse(record(type, content, at)), isSidechain: true, agentId }))
      writeFileSync(join(dir, sessionId, 'subagents', `agent-${agentId}.jsonl`), `${own.join('\n')}\n`)
    },
    save: () => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `${sessionId}.jsonl`), `${lines.join('\n')}\n`)
    },
  }
}

const orchestratorNode = { id: 'orch', kind: 'orchestrator', x: 40, y: 40, w: 420, h: 260, hidden: false, locked: true, pinned: false, tags: [], data: { sessionId: ORCHESTRATOR } }
const productNode = { id: 'product-1', kind: 'session', x: 520, y: 40, w: 360, h: 240, data: { origin: 'worfy', vendor: 'claude', kind: 'product', sessionId: PRODUCT } }

const ASKS = ['Why is the import slow on a large file?', 'Show me the part that reads the rows.', 'Can the empty rows be skipped earlier?', 'What happens when the file has two header lines?', 'Add a test for it, please.']
const ANSWERS = [
  'The import reads the whole file before it looks at the first row. A file of 200 MB waits for the disk, and only then the rows are checked one by one.',
  'It reads in three steps:\n\n1. The header line names the columns.\n2. Each next line becomes a row.\n3. A row with a wrong number of cells goes to the report.\n\nOnly the second step grows with the file.',
  'Yes. The check fits before the row is built:\n\n```ts\nfor (const line of lines) {\n  if (line.trim() === \'\') continue\n  rows.push(parseRow(line, columns))\n}\n```\n\nNothing else reads the empty rows.',
  'The second header line is read as a row today.\n\n| File | Rows | In the report |\n|---|---|---|\n| one header | 120 | 0 |\n| two headers | 121 | 1 |\n\nThe report names the line, so the person sees why.',
  'Done. The test has a file with two header lines and expects one line in the report.',
]

/** A long conversation: 300 prompts with answers of different heights, every third with calls. */
function longTalk(place, startedAt) {
  const t = talk({ ...place, sessionId: ORCHESTRATOR, startedAt })
  for (let i = 0; i < 300; i += 1) {
    const at = i * 30
    t.you(`${i + 1}. ${ASKS[i % ASKS.length]}`, at)
    if (i % 3 === 1) {
      t.call(`toolu_long_${i}_a`, 'Read', { file_path: 'src/import/rows.ts' }, at + 2, at + 2.4, '1\texport function rows() {}\n2\t// …')
      t.call(`toolu_long_${i}_b`, 'Bash', { command: 'pnpm test test/import.test.ts' }, at + 4, at + 9, '12 passed')
    }
    t.agent(`${ANSWERS[i % ANSWERS.length]}${i % 7 === 0 ? `\n\n${ANSWERS[0]}\n\n${ANSWERS[2]}` : ''}`, at + 12)
  }
  t.save()
}

/** Four turns: calls of different tools, a Subagent, an error, a slow call and long arguments. */
function turnsWithTools(place, startedAt) {
  const t = talk({ ...place, sessionId: ORCHESTRATOR, startedAt })
  t.you('Map the import and fix the lint.', 0)
  t.call('toolu_a1', 'Agent', { description: 'Map the import', subagent_type: 'Explore', prompt: 'Find the import.' }, 1, 9, 'The import is in src/import/rows.ts.', { toolUseResult: { status: 'completed', agentId: 'atrial0000000001', description: 'Map the import', agentType: 'Explore' } })
  t.subagent('atrial0000000001', [
    ['user', 'Find the import.', 1.5],
    ['assistant', [{ type: 'tool_use', id: 'toolu_s1', name: 'Grep', input: { pattern: 'parseRow', path: 'src' } }], 2],
    ['user', [{ type: 'tool_result', tool_use_id: 'toolu_s1', content: 'src/import/rows.ts' }], 2.5],
    ['assistant', [{ type: 'text', text: 'The import is in src/import/rows.ts.' }], 8],
  ])
  t.call('toolu_a2', 'Bash', { command: 'pnpm lint --fix --max-warnings 0 src/import src/report test/import.test.ts test/report.test.ts' }, 10, 14.2, '0 problems')
  t.call('toolu_a3', 'Edit', { file_path: 'src/import/a-folder-with-a-rather-long-name/rows-with-two-header-lines.ts' }, 15, 15.3, 'String to replace not found in file.', { isError: true })
  t.agent('The import is mapped, the lint is clean. One edit missed.', 18)

  t.you('Try the edit again and run the tests.', 60)
  t.call('toolu_b1', 'Read', { file_path: 'src/import/rows.ts' }, 61, 61.2, '1\texport function rows() {}')
  t.call('toolu_b2', 'Edit', { file_path: 'src/import/rows.ts' }, 62, 62.3, 'The file was updated.')
  t.call('toolu_b3', 'Bash', { command: 'pnpm test' }, 64, 97, '212 passed')
  t.agent('The edit is in. 212 tests pass.', 99)

  t.you('Where else do we read a header?', 180)
  t.call('toolu_c1', 'Grep', { pattern: 'header', path: 'src' }, 181, 181.3, 'src/report/title.ts')
  t.call('toolu_c2', 'Glob', { pattern: 'src/**/*header*.ts' }, 182, 182.1, 'src/report/header.ts')
  t.call('toolu_c3', 'WebFetch', { url: 'https://example.com/csv/header-lines' }, 183, 186, 'A header line names the columns.')
  t.agent('In two more places, both in the report.', 189)

  t.you('Good. Commit it.', 240)
  t.call('toolu_d1', 'Bash', { command: 'git add src/import test && git commit -m "Skip a second header line"' }, 241, 241.6, '[main 1a2b3c4] Skip a second header line')
  t.agent('Committed.', 243)
  t.save()
}

/** A Product Session saved before a restart: one question, one answer and, for the Graph, the call that names its topic. */
function productTalk(place, startedAt, withMap) {
  const t = talk({ ...place, sessionId: PRODUCT, startedAt })
  t.you('What could we do next for the import?', 0)
  t.agent('Two options: skip bad rows, or show them before the import starts. I would show them first.', 8)
  if (withMap) t.call('toolu_map', 'mcp__worfy-mind-map__mind_map_add', { topic: 'import', kind: 'idea', text: 'Show the bad rows before the import', from: null }, 9, 9.2, JSON.stringify({ id: 'show', kind: 'idea', text: 'Show the bad rows before the import', from: null, message: `${PRODUCT}-3` }))
  t.save()
}

const M = `${PRODUCT}-3`
const MAP = [
  { id: 'show', kind: 'idea', text: 'Show the bad rows before the import', from: null, advice: true, message: M },
  { id: 'who', kind: 'question', text: 'Who fixes a bad row: the person who sends the file or the one who imports it?', from: 'show', message: M },
  { id: 'stop', kind: 'decision', text: 'Stop the import at the first bad row', from: 'show', status: 'rejected', reason: 'one bad row would hold 10,000 good ones', message: M },
  { id: 'list', kind: 'decision', text: 'Import the good rows and list the bad ones', from: 'show', status: 'accepted', reason: 'nothing waits', replaces: 'stop', message: M },
  { id: 'long-list', kind: 'objection', text: 'A list of 900 bad rows is read by nobody', from: 'list', source: 'README.md', message: M },
  { id: 'group', kind: 'idea', text: 'Group the bad rows by reason', from: 'long-list', message: M },
  { id: 'speed', kind: 'idea', text: 'Read the file in parts', from: null, message: M },
  { id: 'part', kind: 'question', text: 'How large is one part?', from: 'speed', message: M },
  { id: 'part-size', kind: 'decision', text: 'One part is 1 MB', from: 'part', status: 'accepted', reason: 'the window stays quick', message: M },
  { id: 'formats', kind: 'question', text: 'Which files come after CSV?', from: null, message: M },
  { id: 'xlsx', kind: 'idea', text: 'Spreadsheets with several sheets', from: 'formats', message: M },
  { id: 'json', kind: 'idea', text: 'JSON lines', from: 'formats', message: M },
  { id: 'undo', kind: 'idea', text: 'Undo of a whole import', from: null, message: M },
  { id: 'undo-long', kind: 'objection', text: 'Undo after a week would take the edits made since', from: 'undo', source: 'README.md', message: M },
]

/** What each recipe's `data` names: writes the files and answers the Layout of the Canvas and the view worfy starts on. */
export const DATA = {
  'long-talk': (place, now) => {
    longTalk(place, now - 3 * 3600_000)
    return { nodes: [orchestratorNode], openOn: 'orchestrator' }
  },
  'turns-with-tools': (place, now) => {
    turnsWithTools(place, now - 600_000)
    return { nodes: [orchestratorNode], openOn: 'orchestrator' }
  },
  'saved-product-session': (place, now) => {
    productTalk(place, now - 600_000, false)
    return { nodes: [productNode], openOn: 'canvas' }
  },
  'product-map': (place, now) => {
    productTalk(place, now - 600_000, true)
    const topic = join(place.cwd, 'docs', 'product', 'import')
    mkdirSync(topic, { recursive: true })
    writeFileSync(join(topic, 'map.md'), '# The import\n\n## Destination\n\nA file goes in without surprises.\n')
    writeFileSync(join(topic, 'mind-map.json'), `${JSON.stringify({ version: 1, nodes: MAP }, null, 2)}\n`)
    return { nodes: [productNode], openOn: 'canvas' }
  },
}
