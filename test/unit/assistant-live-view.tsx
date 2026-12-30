// A view of the Assistant's section with tasks its chat may name (worfy-live-blocks ticket 08): for the tests of the chat
// and of the channels it may reach. The ids, the people and the work are invented.
import type { AssistantView, ConversationMessage, WindowItem } from '../../src/shared/assistant/window'

export const NOW = Date.UTC(2026, 10, 25, 9, 0)

/** The ids the Assistant names tasks by; nothing of the view has `unknown`. */
export const REF = { a: 'item-aaaaaaaaaaaaaaaa', b: 'item-bbbbbbbbbbbbbbbb', c: 'item-cccccccccccccccc', unknown: 'item-0000000000000000' }

export const taskItem = (over: Partial<WindowItem> = {}): WindowItem => ({
  id: 'core-a',
  ref: REF.a,
  title: 'Review the pull request',
  why: null,
  source: 'session',
  sourceLabel: 'Session',
  subject: { kind: 'session', id: 'sess-1', label: 'checkout' },
  kind: 'question',
  projectId: 'shop',
  projectName: 'shop-api',
  duty: { id: 'questions', title: 'Session' },
  urgent: false,
  state: 'new',
  startedAt: NOW,
  lastAt: NOW,
  outside: null,
  proposalId: null,
  prepare: { projectId: 'shop', projectName: 'shop-api', text: 'Look at it.', by: 'worfy' },
  open: { kind: 'project', projectId: 'shop' },
  rating: null,
  ...over,
})

export const taskView = (over: Partial<AssistantView> = {}): AssistantView => ({
  on: true,
  projects: 1,
  items: [taskItem(), taskItem({ id: 'core-b', ref: REF.b, title: 'Answer the letter', urgent: true })],
  snoozed: [],
  hidden: [],
  proposals: [],
  journal: [],
  conversation: [],
  summary: { since: NOW, came: 2, done: 0, stopped: 0, waiting: 2, projects: [], first: [], text: { shown: null, writing: false, problem: null, rating: null } },
  usage: { today: 0, week: 0, fiveHour: null, sevenDay: null, estimate: true },
  workHours: true,
  linked: [],
  offer: { owed: false, notice: false },
  ...over,
})

export const said = (id: string, who: 'you' | 'assistant', text: string, over: Partial<ConversationMessage> = {}): ConversationMessage => ({ id, at: NOW, who, text, state: 'done', reason: 'user', rating: null, ...over })

/** An answer's list of tasks. */
export const listOf = (...ids: string[]): string => `\`\`\`worfy-ui\nroot = Blocks([t])\nt = Tasks(${JSON.stringify(ids)})\n\`\`\``

export const ROUND = [
  '❓ **Q1** - **Time**: When should it run: (a) at 8:00, (b) after the first push?\n\n➡️ (a) at 8:00: it is there when the work begins.',
  '❓ **Q2** - **Place**: Where does it go?\n\n➡️ Into this chat.',
].join('\n\n---\n\n')
