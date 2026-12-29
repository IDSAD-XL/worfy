// The set of a move without the tokens in its texts (worfy-assistant-home ticket 05; ADR-0129, point 8): the chat, the
// rules, the cards, what the Assistant remembers, the text of Summary and the messages go through redactSecrets on their way
// out. Masking does not touch them: a rule or a card has to say the same on both Machines. An id, a name of a Project and
// an address stay as they are, for what is kept is found by them.
//
// A text the other Machine takes up to a length is cut to it: what stands for a token can be longer than the token.
import { ITEM_CLOSE_WHY_MAX, type AttentionItem } from '../../../shared/assistant/attention'
import { ANSWER_TEXT_MAX, ANSWER_TOPIC_MAX, COMMITMENT_TEXT_MAX } from '../../../shared/assistant/memory'
import { PREPARE_TEXT_MAX, PROPOSAL_TITLE_MAX, PROPOSAL_WHY_MAX, type AssistantProposal } from '../../../shared/assistant/proposals'
import type { ScheduleProposal } from '../../../shared/assistant/schedule-proposal'
import { SCHEDULE_NAME_MAX, SCHEDULE_PROMPT_MAX } from '../../../shared/schedules/schedule'
import { redactSecrets } from '../../../shared/terminal-ai/redact'
import type { AssistantMemory } from '../duties/memory'
import type { WindowState } from '../window/store'
import { digestOf } from './ids'

const cut = (text: string, max: number): string => redactSecrets(text).slice(0, max)

function scheduleOf(schedule: ScheduleProposal): ScheduleProposal {
  if (schedule.kind === 'new') return { ...schedule, fields: { ...schedule.fields, name: cut(schedule.fields.name, SCHEDULE_NAME_MAX), prompt: cut(schedule.fields.prompt, SCHEDULE_PROMPT_MAX) } }
  const { fields } = schedule
  if (fields === undefined) return schedule
  return { ...schedule, fields: { ...fields, ...(fields.name === undefined ? {} : { name: cut(fields.name, SCHEDULE_NAME_MAX) }), ...(fields.prompt === undefined ? {} : { prompt: cut(fields.prompt, SCHEDULE_PROMPT_MAX) }) } }
}

const cardOf = (card: AssistantProposal): AssistantProposal => ({
  ...card,
  title: cut(card.title, PROPOSAL_TITLE_MAX),
  why: cut(card.why, PROPOSAL_WHY_MAX),
  prepare: card.prepare === null ? null : { ...card.prepare, text: cut(card.prepare.text, PREPARE_TEXT_MAX) },
  ...(card.schedule == null ? {} : { schedule: scheduleOf(card.schedule) }),
  // The label of a rule of a Project is its title.
  ...(card.applied == null ? {} : { applied: { ...card.applied, rows: card.applied.rows.map(({ label, before, after }) => ({ label: redactSecrets(label), before: redactSecrets(before), after: redactSecrets(after) })) } }),
  ...(card.closed == null ? {} : { closed: { ...card.closed, why: redactSecrets(card.closed.why) } }),
})

export function memoryRedacted(memory: AssistantMemory): AssistantMemory {
  const { proposals, commitments, answers } = memory
  return {
    ...memory,
    rules: memory.rules.map((rule) => ({ ...rule, text: redactSecrets(rule.text) })),
    ...(proposals === undefined ? {} : { proposals: proposals.map(cardOf) }),
    ...(commitments === undefined ? {} : { commitments: commitments.map((each) => ({ ...each, text: cut(each.text, COMMITMENT_TEXT_MAX) })) }),
    ...(answers === undefined ? {} : { answers: answers.map((each) => ({ ...each, topic: cut(each.topic, ANSWER_TOPIC_MAX), text: cut(each.text, ANSWER_TEXT_MAX) })) }),
  }
}

/** `proposals`: the cards as they are here. A suggestion that was started is known by the digest of its text (WindowState.starts): it is that of the text as it goes out. */
export function windowRedacted(state: WindowState, proposals: readonly AssistantProposal[] = []): WindowState {
  const { summary, starts } = state
  const texts = new Map(proposals.flatMap(({ id, prepare }) => (prepare === null ? [] : [[id, prepare.text] as const])))
  return {
    ...state,
    conversation: state.conversation.map((message) => ({ ...message, text: redactSecrets(message.text) })),
    ...(summary === undefined ? {} : { summary: { ...summary, text: redactSecrets(summary.text) } }),
    ...(starts === undefined
      ? {}
      : {
          starts: starts.map((start) => {
            const text = start.kind === 'proposal' ? texts.get(start.id) : undefined
            return text !== undefined && start.version === digestOf(text) ? { ...start, version: digestOf(cut(text, PREPARE_TEXT_MAX)) } : start
          }),
        }),
  }
}

export function messageRedacted(item: AttentionItem): AttentionItem {
  const { message, whole, closedWhy } = item
  return {
    ...item,
    text: redactSecrets(item.text),
    subject: { ...item.subject, label: redactSecrets(item.subject.label) },
    ...(whole === undefined ? {} : { whole: redactSecrets(whole) }),
    ...(closedWhy === undefined ? {} : { closedWhy: cut(closedWhy, ITEM_CLOSE_WHY_MAX) }),
    ...(message === undefined ? {} : { message: { ...message, author: redactSecrets(message.author) } }),
  }
}
