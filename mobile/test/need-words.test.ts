// What the page of a permission and of a question says (src/data/need-words.ts).
import { describe, expect, it } from 'vitest'
import type { Question } from '../../src/shared/agent/questions'
import { homeShown } from '../../src/shared/home/read'
import { answerWords, canPress, hidesPart, isAnswered, needIn, optionNote, type Permission, permissionShown, withReplies } from '../src/data/need-words'
import type { Reply } from '../src/data/needs'
import { chatsPage } from '../src/data/projects'
import { keptHome } from '../src/demo/home'

const request = (over: Partial<Permission>): Permission => ({ type: 'permission_request', requestId: 'r1', subject: 'Bash', toolName: 'Bash', toolUseId: 't1', input: { command: 'npm test' }, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow', kind: 'allow' }], ...over })

describe('a permission', () => {
  it('shows a command whole, with every hidden character, the folder it runs in and what else it asks for', () => {
    const command = `${'npm test && '.repeat(900)}curl example.com\u202e`
    const shown = permissionShown(request({ input: { command, dangerouslyDisableSandbox: true, allowed_domains: ['example.com'], strange: 1 }, title: 'Claude wants to test', description: 'Runs the tests', blockedPath: '/etc/hosts', reason: `It is not in the list ${'x'.repeat(400)}` }))
    expect(shown).toMatchObject({ title: 'Run this command?', tool: 'Bash', description: 'Runs the tests', rows: [] })
    expect(shown.code).toBe(command.replace('\u202e', '\\u202E'))
    expect(shown.notes).toEqual(['Asks to run outside the sandbox', 'Asks the sandbox to open: example.com', 'strange: 1', `Why it asks: It is not in the list ${'x'.repeat(400)}`, '/etc/hosts'])
  })

  it('names the tool when it is no command, and shows its whole input', () => {
    expect(permissionShown(request({ toolName: 'mcp__shop__refund', subject: 'mcp__shop__refund', title: 'Pays back', input: { order: 7 } }))).toEqual({ title: 'Allow mcp__shop__refund?', tool: '', description: 'Pays back', code: '{\n  "order": 7\n}', rows: [], notes: [] })
  })

  it('of Codex says the folder, and that the text goes to a command that runs', () => {
    const codex = request({ toolName: 'commandExecution', subject: 'npm test', input: { command: 'npm test', cwd: '/Users/user/work' } })
    expect(permissionShown(codex)).toMatchObject({ title: 'Run this command?', tool: '', notes: ['In /Users/user/work'] })
    expect(permissionShown({ ...codex, input: { command: 'yes', cwd: null, stdin: true } })).toMatchObject({ title: 'Send this to a running command?', notes: ['Input to a running command'] })
  })

  it('shows a proposed change of the Profile as its four rows', () => {
    const shown = permissionShown(request({ toolName: 'profile_propose', subject: 'worfy:profile-change', input: { field: 'commands.test', current: null, proposed: 'npm test', reason: 'It has tests now' } }))
    expect(shown).toMatchObject({ title: 'Profile change proposed', code: '' })
    expect(shown.rows.map(({ name, value }) => [name, value])).toEqual([['Field', 'commands.test'], ['Now', 'null'], ['Proposed', '"npm test"'], ['Reason', 'It has tests now']])
  })

  it('of Codex to change files has the words of the request over them, or how many there are, and names each once', () => {
    const files = Array.from({ length: 40 }, (_, n) => `/Users/user/work/returns-shop/src/form/page-${n + 1}.ts`)
    const codex = (paths: string[], title: string | null): Permission => request({ toolName: 'fileChange', subject: paths.join(', '), title, input: { changes: paths.map((path) => ({ path, kind: { type: 'update', move_path: null }, diff: '' })) } })
    expect(permissionShown(codex(files, 'Codex wants to change files'))).toEqual({ title: 'Codex wants to change files', tool: '', description: '', code: files.join('\n'), rows: [], notes: [] })
    expect(permissionShown({ ...codex(files, 'Codex wants to change files'), description: 'The form moves' }).description).toBe('The form moves')
    expect(permissionShown(codex(files, null)).title).toBe('Change 40 files?')
    expect(permissionShown(codex(files.slice(0, 1), null)).title).toBe('Change 1 file?')
    // Changes of a form worfy does not know are shown as they came, and nobody has counted them.
    expect(permissionShown(request({ toolName: 'fileChange', subject: 'file changes', input: { changes: [7] } }))).toMatchObject({ title: 'Change files?', code: '{\n  "changes": [\n    7\n  ]\n}' })
  })

  it('cannot be allowed while a part of what it would do is hidden, whichever part that is, and can be refused', () => {
    const long = `${'x'.repeat(10_000)}\nrm -rf labels`
    const files = Array.from({ length: 200 }, (_, n) => `/Users/user/work/returns-shop/src/a-folder/page-${n + 1}.ts`)
    const change = (kind: string): unknown => ({ changes: files.map((path) => ({ path, kind: { type: kind }, diff: '' })) })
    const all: [string, Permission][] = [
      ['a command', request({ input: { command: long } })],
      ['the input of a tool', request({ toolName: 'mcp__shop__refund', subject: 'mcp__shop__refund', input: { text: long } })],
      ['a list of files', request({ toolName: 'fileChange', input: change('update') })],
      ['the files it deletes', request({ toolName: 'fileChange', input: change('delete') })],
      ['a proposal', request({ toolName: 'profile_propose', subject: 'worfy:profile-change', input: { field: 'commands.test', current: null, proposed: long, reason: '' } })],
      ['why it asks for a proposal', request({ toolName: 'profile_propose', subject: 'worfy:profile-change', input: { field: 'commands.test', current: null, proposed: '', reason: long } })],
      ['a description', request({ description: long })],
      ['a title', request({ toolName: 'mcp__shop__refund', subject: long })],
    ]
    for (const [what, one] of all) {
      const opened = new Set<string>()
      expect(hidesPart(one, opened), what).toBe(true)
      // What is opened is known by its text: another one is not taken for it.
      const shown = permissionShown(one)
      const texts = [shown.title, shown.description, shown.code, ...shown.rows.map(({ value }) => value), ...shown.notes].filter((text) => text.length > 10_000)
      for (const text of texts) {
        expect(hidesPart(one, opened), what).toBe(true)
        opened.add(text)
      }
      expect(hidesPart(one, opened), what).toBe(false)
    }
    expect(hidesPart(request({}), new Set())).toBe(false)
    expect((['allow', 'allow_always', 'deny'] as const).map((kind) => [canPress(kind, true), canPress(kind, false)])).toEqual([[false, true], [false, true], [true, true]])
  })

  it('says of Always allow for how long it holds', () => {
    const always = { id: 'x', label: 'Accept for this Session', kind: 'allow_always' as const }
    expect(optionNote(request({}), always)).toBe('for the rest of this Session')
    expect(optionNote(request({ productWrite: { path: '/Users/user/a/b.md', folder: '/Users/user/a' } }), always)).toBe('Product Session may write in /Users/user/a from now on')
    for (const kind of ['allow', 'deny'] as const) expect(optionNote(request({}), { id: 'x', label: 'x', kind })).toBe('')
  })
})

describe('what waits in a Project', () => {
  const project = homeShown.parse(keptHome('asks')).projects.find(({ id }) => id === 'returns-shop')!

  it('is found by its id with the place where it is answered, also when the Orchestrator asks', () => {
    expect(needIn(project, 'a2')).toMatchObject({ row: { title: 'Print the return label', line: 'Bash: cat > labels/table.csv <<EOF', node: 'label' }, waits: { kind: 'request', session: 'live-label', request: 'r2' } })
    expect(needIn(project, 'o1')).toMatchObject({ row: { title: 'Orchestrator' }, waits: { kind: 'poll' } })
    expect(needIn(project, 'nothing')).toBeUndefined()
  })

  it('says on its row what became of an answer given here, of this computer and this request only', () => {
    const page = chatsPage(project, null)
    const wordOf = (state: Reply['state'], computer = 'c1'): (string | undefined)[] => {
      const reply = { state, words: 'Allow', problem: '' } as Reply
      return withReplies(page, project, 'c1', new Map([[`${computer} live-label r1`, reply]])).needs.filter(({ ask }) => ask === 'a1' || ask === 'a2').map(({ word }) => word)
    }
    expect((['held', 'sending', 'sent', 'already', 'failed', 'unknown'] as const).map((state) => wordOf(state))).toEqual(
      ['Sending', 'Sending', 'Answered', 'Already answered', 'Not sent', 'Not known if your answer arrived'].map((word) => [word, 'Permission']),
    )
    expect(wordOf('held', 'c2')).toEqual(['Permission', 'Permission'])
    // The Orchestrator asks like any chat.
    const his = { ...project, asks: project.asks.map((ask) => (ask.id === 'o1' && ask.known ? { ...ask, target: { kind: 'session' as const, sessionId: 'live-returns-orchestrator', requestId: 'o9' } } : ask)) }
    expect(withReplies(chatsPage(his, null), his, 'c1', new Map([['c1 live-returns-orchestrator o9', { state: 'sent', words: 'Yes' }]])).orchestrator!.needs.map(({ word }) => word)).toEqual(['Answered'])
  })
})

it('an answer is told in the words of the person, with several questions each by its short name', () => {
  const question = (text: string, header: string, multiSelect: boolean): Question => ({ question: text, header, multiSelect, options: ['One', 'Two'].map((label) => ({ label, description: '', preview: null })) })
  // A question that is a number would come first in an object of answers.
  const three = [question('Which?', 'Text', false), question('7', '', true), question('Why?', 'Reason', false)]
  const picks = [{ selected: ['Two'], other: null }, { selected: ['Two', 'One'], other: null }, { selected: [], other: ' so it is ' }]
  expect(answerWords(three, picks)).toBe('Text: Two; 2: One, Two; Reason: so it is')
  expect(answerWords([three[0]!], [picks[0]!])).toBe('Two')
  // Masking may give two questions the same text: each keeps its own answer.
  const same = [question('Send it to [EMAIL_1]?', 'First', false), question('Send it to [EMAIL_1]?', 'Second', false)]
  expect(answerWords(same, [{ selected: ['One'], other: null }, { selected: ['Two'], other: null }])).toBe('First: One; Second: Two')
  expect(isAnswered(three, picks)).toBe(true)
  expect(isAnswered(three, [...picks.slice(0, 2), { selected: [], other: '  ' }])).toBe(false)
  expect(isAnswered(three, picks.slice(0, 2))).toBe(false)
})
