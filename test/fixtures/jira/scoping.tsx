// A Research as main keeps it, for the tests of the Scoping screen (worfy-jira tickets 05 and 09): seven questions, seven
// stories, and an answer to most of what the screen can say. Every issue and text is invented.
import { decided, NO_DECISIONS, type Decisions, type PlanChange, type Seen } from '../../../src/shared/jira/plan-state'
import { inOrder, type Research, type ScopingQuestion } from '../../../src/shared/jira/scoping'
import type { TriageView } from '../../../src/shared/jira/triage'
import type { JiraEpic } from '../../../src/shared/jira/types'

export const ONE = { projectId: 'shop-0000000a', id: '10056' }

type Story = Research['stories'][number]
const story = (key: string, title: string, size: Story['size'], more: Partial<Story> = {}): Story => ({ key, title, size, after: [], empty: false, where: '', note: '', ...more })

export const STORIES: Story[] = [
  story('ST-2', 'Export a report as a table', 'M', { where: 'src/export.ts:3', note: 'The writer is there already.' }),
  story('ST-3', 'Export a report as a page', 'S', { after: ['ST-2'], where: 'src/page.ts:40' }),
  story('ST-4', 'Remove old files', 'M', { after: ['ST-2'], note: 'Nobody said when.' }),
  story('ST-5', 'Send a file by mail', 'M', { where: 'src/mail.ts:12' }),
  story('ST-6', 'A page about exports', 'S', { empty: true, after: ['ST-3'], note: 'The description is empty.' }),
  story('ST-7', 'Header row', 'S'),
]

/** In the order main keeps them: q2, q3, q4, q6, q7, and then the two that hold no story, q1 and q5. */
export const QUESTIONS: ScopingQuestion[] = inOrder([
  { id: 'q1', title: 'Size check', text: 'Skip the check of the size?', why: 'It drops a check.', where: '', about: ['ST-2'], options: [], flagged: true },
  {
    id: 'q2',
    title: 'How long',
    text: 'Does a file stay seven days from the export or from the last download?',
    why: 'It changes what is kept.',
    where: 'src/export.ts:12',
    about: ['ST-4'],
    options: [
      { text: 'From the export', consequence: 'A file goes even while people still open it.', basis: 'src/export.ts:12', proposed: true, actions: [] },
      { text: 'From the last download', consequence: 'Each download has to be kept.', basis: 'The fact about ST-4.', actions: [{ do: 'set_size', story: 'ST-4', size: 'L' }] },
      { text: 'Never', consequence: 'Files are deleted by hand.', basis: '', actions: [{ do: 'leave_out', story: 'ST-4' }] },
    ],
  },
  {
    id: 'q3',
    title: 'Which format',
    text: 'Which separator has the table?',
    why: 'Two programs of the team read it.',
    where: 'src/export.ts:20',
    about: ['ST-2', 'ST-3'],
    options: [
      { text: 'A comma', consequence: 'As the file has it now.', basis: 'src/export.ts:20', proposed: true, actions: [] },
      { text: 'Both', consequence: 'A setting is added.', basis: '', actions: [{ do: 'add_story', title: 'A setting for the separator', size: 'M', after: ['ST-2'] }] },
    ],
  },
  {
    id: 'q4',
    title: 'Who sends',
    text: 'Which account sends the mail?',
    why: 'The library does not know it yet.',
    where: 'src/mail.ts:12',
    about: ['ST-5'],
    options: [
      { text: 'The one of the shop', consequence: 'It works now.', basis: '', proposed: true, actions: [] },
      { text: 'One for each person', consequence: 'It waits for the library.', basis: '', actions: [{ do: 'wait_for', story: 'ST-5', event: 'The release of the library.' }] },
    ],
  },
  {
    id: 'q5',
    title: 'Old files',
    text: 'What becomes of the files that are there already?',
    why: 'There are many.',
    where: '',
    about: [],
    options: [
      { text: 'They stay', consequence: 'Nothing is moved.', basis: '', proposed: true, actions: [] },
      { text: 'They are moved', consequence: 'A migration is added.', basis: '', actions: [{ do: 'add_story', title: 'Move the old files', size: 'S', after: [] }] },
    ],
  },
  {
    id: 'q6',
    title: 'Names',
    text: 'What is a file called?',
    why: 'People look for it by its name.',
    where: '',
    about: ['ST-2'],
    options: [
      { text: 'By the report', consequence: 'Two exports have one name.', basis: '', proposed: true, actions: [] },
      { text: 'By the report and the day', consequence: 'Each has its own.', basis: '', actions: [] },
    ],
  },
  {
    id: 'q7',
    title: 'Limits',
    text: 'How large may a report be?',
    why: 'It is read whole.',
    where: 'src/export.ts:31',
    about: ['ST-2'],
    options: [
      { text: 'As now', consequence: 'A large one fails.', basis: '', proposed: true, actions: [] },
      { text: 'Any size', consequence: 'It is written in parts.', basis: '', actions: [{ do: 'set_size', story: 'ST-2', size: 'L' }] },
    ],
  },
])

const topic = { how: 'does not apply', text: 'No part of it is touched.' } as const
export const research = (more: Partial<Research> = {}): Research => ({
  madeAt: '2026-12-27T10:00:00.000Z',
  outcome: 'People take a report out as a file.',
  epic: { tickets: { low: 4, high: 9 }, lines: { low: 400, high: 900 }, basis: 'The two past exports.' },
  tests: { low: 0.4, high: 1.6 },
  questions: QUESTIONS,
  stories: STORIES,
  similar: [
    { commit: 'a1b2c3d', title: 'Export of the stock', source: 1240, why: 'A file too.' },
    { commit: 'b2c3d4e', title: 'Mail with the bill', source: 260, why: 'The same library.' },
  ],
  risks: ['A large report does not fit into memory: src/export.ts reads it whole.', 'The library of the mail is old.'],
  contradictions: ['ST-2 and ST-4 name different folders.'],
  notRead: ['The page about the archive.'],
  assumptions: ['The separator stays a comma.'],
  topics: { secondMachine: topic, unattended: topic, cost: topic, unknownOutcome: topic, oldData: topic, whoActs: topic, secrets: topic, notifications: topic, limits: topic },
  ...more,
})

const row = (id: string, key: string, title: string, done = false): JiraEpic['stories'][number] => ({
  id,
  key,
  title,
  status: done ? { name: 'Done', category: 'done' } : { name: 'To Do', category: 'new' },
  updated: '2026-12-24T01:25:00.000Z',
})
/** ST-7 is closed in Jira. */
export const EPIC: JiraEpic = {
  ...row(ONE.id, 'ST-1', 'Export of reports'),
  type: 'Epic',
  epic: true,
  url: 'https://example.atlassian.net/browse/ST-1',
  readAt: '2026-12-27T09:00:00.000Z',
  stories: STORIES.map(({ key, title }, at) => row(String(10_100 + at), key, title, key === 'ST-7')),
}

export type Result = NonNullable<TriageView['result']>
export const result = (more: Partial<Result> = {}): Result => ({
  advice: 'Research',
  why: 'Two stories contradict each other.',
  size: 'M',
  questions: [{ story: 'ST-4', text: 'A question of Triage?', why: '' }],
  already: [{ story: 'ST-3', how: 'partly', where: 'src/export.ts' }],
  quotes: [{ story: 'ST-2', quote: 'As we agreed.' }],
  leftOut: [],
  ...more,
})
export const triage = (more: Partial<TriageView> = {}): TriageView => ({ goes: { kind: 'masked' }, run: null, result: result(), notNow: null, ...more })

/** What main keeps, by the rules of src/main/jira/triage.ts: a write over another state is refused. */
export class FakeMain {
  decisions: Decisions = NO_DECISIONS
  /** The changes that came in, kept or not. */
  asked: PlanChange[] = []

  constructor(
    public found: Research = research(),
    public more: Partial<TriageView> = {},
    public also: Partial<Result> = {},
  ) {}

  view(): TriageView {
    return structuredClone(triage({ result: result({ research: this.found, decisions: this.decisions, ...this.also }), ...this.more }))
  }

  /** What another window decides. */
  change(change: PlanChange): void {
    this.decisions = decided(this.decisions, this.found, change)!
  }

  decide({ seen, change }: { seen: Seen; change: PlanChange }): { kept: boolean; view: TriageView } {
    this.asked.push(change)
    const next = seen.revision === this.decisions.revision && seen.madeAt === this.found.madeAt ? decided(this.decisions, this.found, change) : null
    if (next !== null) this.decisions = next
    return { kept: next !== null, view: this.view() }
  }
}
