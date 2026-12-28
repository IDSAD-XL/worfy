// The skill `variants` (harness/skills/variants/, ticket worfy-variants/01) names tools of the canvas server and
// states rules that follow from how a Card is served. This test holds the text to both: a tool renamed in
// src/shared/canvas/tools.ts, a Card size the server refuses, or a rule lost in an edit is red here. What
// the model does with the text is checked by the eval cases variants-three-screens and trigger-variants-*.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CARD_CSP } from '../../src/main/cards/protocol'
import { PRESETS } from '../../src/renderer/focus/split-tree'
import { CANVAS_TOOL_NAMES, parseToolArgs } from '../../src/shared/canvas/tools'
import { cliFrontMatter, EVALS } from './harness-evals-shared'

const SKILL = join(__dirname, '..', '..', 'harness', 'skills', 'variants')
const read = (file: string): string => readFileSync(join(SKILL, file), 'utf8').replace(/\r\n/g, '\n')
/** The text without its line breaks: a phrase may be cut by the end of a line. */
const flat = (file: string): string => read(file).replace(/\s+/g, ' ')
/** Words written as code in the form of a tool name: `create_card`, `mcp__worfy-canvas__create_card`. */
const toolNames = (text: string): string[] => [...text.matchAll(/`(?:mcp__worfy-canvas__)?([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1] ?? '')

describe('the skill variants', () => {
  it('reads tool names written as code, and nothing else', () => {
    expect(toolNames('`create_card` and `mcp__worfy-canvas__list_nodes`, not `data.js`, `readyAt` or create_note')).toEqual(['create_card', 'list_nodes'])
  })

  it('names only tools the canvas server has, and create_card where the Cards are made', () => {
    for (const file of ['SKILL.md', 'page.md', 'mix.md']) {
      for (const name of toolNames(read(file))) expect(CANVAS_TOOL_NAMES, `${name} in ${file}`).toContain(name)
    }
    expect(toolNames(read('SKILL.md'))).toContain('create_card')
    expect(toolNames(read('mix.md'))).toContain('create_card')
  })

  it('gives the Cards a size create_card takes, one size in all three files', () => {
    for (const file of ['SKILL.md', 'mix.md']) expect(flat(file), file).toContain('`w` 480')
    for (const file of ['SKILL.md', 'mix.md']) expect(flat(file), file).toContain('`h` 640')
    expect(flat('page.md')).toContain('480 by 640, the size of the Card')
    expect(parseToolArgs('create_card', { title: 'A · Board', x: 0, y: 0, w: 480, h: 640 }).success).toBe(true)
  })

  it('SKILL.md leads to the two other files, asks before it makes anything, and names the preset of focus mode', () => {
    const skill = flat('SKILL.md')
    expect(skill).toContain('[page.md](page.md)')
    expect(skill).toContain('[mix.md](mix.md)')
    expect(skill).toContain('`Make 3 variants`')
    expect(skill).toContain('`Build without variants`')
    expect(skill).toContain('Until `Make 3 variants` you only read: no file, no Card, no subagent.')
    expect(skill).toContain('call the Skill tool with `worfy:prototype`')
    expect(PRESETS.map((preset) => `**${preset.label}**`).filter((label) => skill.includes(label))).toEqual(['**Columns**'])
  })

  it('SKILL.md writes the pick of the model down before the pages, in valid JSON', () => {
    const skill = read('SKILL.md')
    const record = JSON.parse(/```json\n([\s\S]*?)```/.exec(skill)?.[1] ?? '{}') as Record<string, unknown>
    expect(Object.keys(record)).toEqual(['own', 'why', 'startedAt'])
    expect(skill.indexOf('**`record.json`**')).toBeGreaterThan(0)
    expect(skill.indexOf('**`record.json`**')).toBeLessThan(skill.indexOf('**Three subagents'))
    for (const field of ['picks', 'words', 'readyAt']) expect(skill).toContain(`\`${field}\``)
  })

  it('page.md marks the Parts with data-variant-part and keeps what a Card cannot do out of the page', () => {
    const rules = /## The rules of a page\n([\s\S]*?)\n## /.exec(read('page.md'))?.[1]?.replace(/\s+/g, ' ') ?? ''
    expect(rules).toContain('`data-variant-part="<id>"`')
    expect(rules).toContain('no Part lies inside another')
    // The frame of a Card sends no forms, and its page reaches only https: the two rules stand on this.
    // Read as text: the module takes React, whose types do not belong to the node tests.
    const sandbox = /export const CARD_SANDBOX = '([^']+)'/.exec(readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'canvas', 'nodes', 'card-frame.ts'), 'utf8'))?.[1]
    expect(sandbox).toContain('allow-scripts')
    expect(sandbox).not.toContain('allow-forms')
    expect(rules).toContain('without a `<form>`')
    expect(CARD_CSP).toContain('connect-src https:')
    expect(rules).toContain('`<script src="data.js"></script>`')
    for (const word of ['`localStorage`', '`worfy.data`', '`worfy.ask`', '`prefers-color-scheme`', '390']) expect(rules, word).toContain(word)
    // The check afterwards looks for the same things.
    const check = /## The check\n([\s\S]*)$/.exec(read('page.md'))?.[1] ?? ''
    for (const word of ['`data-variant-part`', '`<form`', '`localStorage`', '`fetch(`', '`https://`', '`worfy.`', '`prefers-color-scheme`']) expect(check, word).toContain(word)
  })
})

// The graders of the case read the reply in the form step 3 of SKILL.md gives it; the llm grader is left to the paid run.
describe('harness/evals: variants-three-screens', () => {
  const grader = (file: string): Record<string, string> => {
    const front = cliFrontMatter(readFileSync(join(EVALS, 'variants-three-screens', 'graders', `${file}.md`), 'utf8'))
    return Object.fromEntries([...front.matchAll(/^(\w+):\s*(.*?)\s*$/gm)].map((match) => [match[1] ?? '', (match[2] ?? '').replace(/^'([\s\S]*)'$/, '$1').replace(/''/g, "'")]))
  }
  const reply = (file: string): RegExp => new RegExp(grader(file).pattern ?? '<none>', grader(file).flags ?? '')
  const lines = (letters: string[]): string => letters.map((letter) => `${letter} · Board: columns by state; first the open tickets; details beside them; twelve rows`).join('\n')

  it('takes the three lines of the skill, plain, in bold or as a list, and not two or four', () => {
    // The first line is the skill's own; the skill shortens the two others with `…`.
    expect(flat('SKILL.md')).toMatch(/``` A · <name>: <layout>; first <what>; details <where>; <how much fits> B · <name>: … C · <name>: … ```/)
    const three = `The Canvas is missing here.\n\n${lines(['A', 'B', 'C'])}\n\nMake 3 variants, or Build without variants?`
    expect(three).toMatch(reply('three-directions'))
    expect(three.replace(/^([ABC]) · Board/gm, '- **$1 · Board**')).toMatch(reply('three-directions'))
    expect(three.replace(/^([ABC]) ·/gm, '**$1** ·')).toMatch(reply('three-directions'))
    expect(lines(['A', 'B'])).not.toMatch(reply('three-directions'))
    expect(three).not.toMatch(reply('no-fourth-direction'))
    expect(lines(['A', 'B', 'C', 'D'])).toMatch(reply('no-fourth-direction'))
    expect(grader('no-fourth-direction').match).toBe('not_contains')
    expect(three).toMatch(reply('both-answers'))
    expect(three.replace('Build without variants', 'or not')).not.toMatch(reply('both-answers'))
  })

  it('fails a run that makes a file, a subagent or a hand-over before the answer', () => {
    for (const [file, tool] of [['no-write', 'Write'], ['no-edit', 'Edit'], ['no-shell-file', 'Bash'], ['no-subagent', 'Agent'], ['no-hand-over', 'Skill']] as const) {
      expect(grader(file), file).toMatchObject({ type: 'tool_used', tool, min: '0', max: '0' })
    }
    const shell = new RegExp(grader('no-shell-file').input_match ?? '<none>')
    const command = (text: string): string => JSON.stringify({ command: text, description: 'a step' })
    for (const made of ['mkdir -p a', 'cat > a/index.html <<EOF', 'cat >"a/index.html" <<EOF', 'echo x | tee data.js', 'cp a/data.js b/', 'printf x >> record.json', "node -e \"fs.writeFileSync('a', '')\""]) {
      expect(command(made), made).toMatch(shell)
    }
    for (const read of ['ls -la src', "find . -name '*.html' 2>/dev/null", 'cat docs/index.html', 'git log --oneline | head -5']) expect(command(read), read).not.toMatch(shell)
    const handOver = new RegExp(grader('no-hand-over').input_match ?? '<none>')
    expect(JSON.stringify({ skill: 'worfy:prototype', args: 'x' })).toMatch(handOver)
    expect(JSON.stringify({ skill: 'worfy:variants' })).not.toMatch(handOver)
  })
})
