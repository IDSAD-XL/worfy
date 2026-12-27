// An answer of the model of Research in the form worfy asks for (src/shared/jira/scoping.ts), about the epic of
// test/fixtures/jira/server.ts, for the tests of worfy-jira ticket 05.
import type { z } from 'zod'
import { TOPICS, type researchAnswerSchema } from '../../../src/shared/jira/scoping'

type Answer = z.output<typeof researchAnswerSchema>
export type AnswerQuestion = Answer['questions'][number]
export type AnswerAction = AnswerQuestion['options'][number]['actions'][number]

/** An action with the fields it does not use as the model is told to give them. */
export const action = (given: Partial<Omit<AnswerAction, 'do'>> & { do: string }): AnswerAction => ({ story: null, title: null, size: null, after: [], event: null, ...given }) as AnswerAction

export const question = (more: Partial<AnswerQuestion> = {}): AnswerQuestion => ({
  title: 'How long',
  text: 'Does a file stay seven days from the export or from the last download?',
  why: 'It changes what is kept.',
  where: 'src/export.ts:12',
  about: ['ST-4'],
  options: [
    { text: 'From the export', consequence: 'A file goes even while people still open it.', basis: 'src/export.ts:12', proposed: true, actions: [] },
    { text: 'From the last download', consequence: 'Each download has to be kept.', basis: 'The fact about ST-4.', proposed: false, actions: [action({ do: 'set_size', story: 'ST-4', size: 'L' })] },
  ],
  ...more,
})

export const researchAnswer = (more: Partial<Answer> = {}): Answer => ({
  stories: [
    { key: 'ST-2', title: 'Export a report as a table', size: 'M', after: [], where: 'src/export.ts:3', note: 'The writer is there already.' },
    { key: 'ST-3', title: 'Export a report as a page', size: 'S', after: ['ST-2'], where: '', note: '' },
    { key: 'ST-4', title: 'Remove old files', size: 'XL', after: ['ST-2'], where: '', note: 'Nobody said when.' },
  ],
  topics: Object.fromEntries(Object.keys(TOPICS).map((topic) => [topic, { how: 'does not apply', text: 'No part of it is touched.' }])) as Answer['topics'],
  questions: [question()],
  similar: [],
  epic: { tickets: { low: 4, high: 9 }, lines: { low: 400, high: 1500 }, basis: 'The two past exports.' },
  risks: ['A large report does not fit into memory: src/export.ts reads it whole.'],
  contradictions: ['ST-2 and ST-4 name different folders.'],
  notRead: ['The page about the archive.'],
  assumptions: ['The separator stays a comma.'],
  outcome: 'People take a report out as a file.',
  ...more,
})
