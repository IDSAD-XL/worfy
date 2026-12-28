// Samples of what an agent writes around a round of questions (worfy-live-blocks tickets 01 and 02). All data is invented.
// good: reads as a round. `options` is how many options each question shows a person, `recommended` the one its advice names.
// near: looks like a round and stays text: by itself, or by what the Session read before it (`foreign`), or because the
// skill was never called in it (`skillCalled: false`).

export interface GoodSample {
  name: string
  text: string
  options: number[]
  recommended?: (number | null)[]
  tail?: string
  noAdvice?: number
}

export interface NearSample {
  name: string
  text: string
  foreign?: string[]
  skillCalled?: false
}

export const SKILL_ROUND = '❓ **Q1** - **Storage**: Where do the uploaded photos go?\n\n➡️ S3, it survives a move of the server.\n\n---\n\n❓ **Q2** - **Retries**: Do we retry a failed upload?\n\n➡️ Yes, three times.'

export const good: GoodSample[] = [
  { name: 'the format of the skill, letter for letter', options: [0, 0], text: SKILL_ROUND },
  { name: 'words before and after the round', options: [0, 0], tail: 'Answer in any form.', text: `I read the plan. Two decisions are open.\n\n${SKILL_ROUND}\n\n---\n\nAnswer in any form.` },
  { name: 'letters inside the paragraph', options: [3], recommended: [1], text: '❓ **Q1** - **Refund target**: Where does the money go: (a) back to the card, (b) to the balance of the shop, or (c) the buyer chooses?\n\n➡️ (b) to the balance: it is instant.' },
  { name: 'letters in a list, with notes', options: [2, 0], recommended: [0, null], text: '❓ **Q1** - **Queue**: What carries the jobs?\n\n- (a) **Postgres** — no new service\n- (b) **Redis** — faster, one more thing to run\n\n➡️ (a). We have forty jobs a day.\n\n---\n\n❓ **Q2** - **Owner**: Who answers when the queue stops?\n\n➡️ The shop team.' },
  { name: 'Russian, Cyrillic letters', options: [3], recommended: [0], text: '❓ **Q1** - **Запись на приём**: Как клиент выбирает мастера?\n\nа) сам, из списка\nб) система предлагает свободного\nв) администратор по телефону\n\n➡️ Вариант (а): так привыкли.' },
  { name: 'a list without letters, the advice begins with an item', options: [3], recommended: [2], text: '❓ **Q1** — **Reminders**: How do we remind the client?\n\nThree ways are possible:\n\n- **SMS**: costs money\n- **Email**: often unread\n- **Telegram**: needs a bot\n\n➡️ **Telegram**, most clients are there.' },
  { name: 'a list of facts stays text, the question is read', options: [0], text: '❓ **Q1** - **Old orders**: What we know:\n\n- 1 200 orders have no address\n- the export runs at night\n\nDo we fill the addresses by hand?\n\n➡️ No, we ask the buyer at the next order.' },
  { name: 'X or Y as the title', options: [2], recommended: [1], text: '❓ **Q1** - **Карта или баланс?**: Куда возвращать деньги, если карта уже закрыта?\n\n➡️ Баланс, карта может не принять перевод.' },
  { name: 'X or Y inside a sentence: no buttons, no guess', options: [0], text: '❓ **Q1** - **Limits**: Should we stop the export at the limit or only warn the person about it?\n\n➡️ Only warn: a stopped export looks broken.' },
  { name: 'several paragraphs, a code fence in the body and in the advice', options: [0, 0], text: '❓ **Q1** - **Config**: The file looks like this:\n\n```yaml\n---\nretries: 3\n---\n```\n\nDo we keep it in the repository?\n\n➡️ Yes.\n\n```yaml\nretries: 5\n```\n\nFive is enough.\n\n---\n\n❓ **Q2** - **Secrets**: Where do the keys live?\n\n➡️ In the vault.' },
  { name: 'a later round goes on with the numbers, one question has no advice', options: [0, 0], noAdvice: 1, text: '❓ **Q6** - **Price**: What does the visit cost?\n\n---\n\n❓ **Q7** - **Cancel**: Until when can a client cancel for free?\n\n➡️ Until the evening before.' },
  { name: 'the whole head is one bold run, no emoji selector, CRLF', options: [0, 0], text: '❓ **Q1 - Name**: How is the product called?\r\n\r\n➡ Keep the old name.\r\n\r\n❓ **Q2 - Logo**: Do we change the logo?\r\n\r\n➡ No.' },
]

export const TEMPLATE = '❓ **Q1** - **<question title>**: <question body>\n\n➡️ <your recommended answer>'

export const near: NearSample[] = [
  { name: 'the round in a code fence', text: `The file holds this round:\n\n\`\`\`\n${SKILL_ROUND}\n\`\`\`` },
  { name: 'the round in a tilde fence with a language', text: `~~~markdown\n${SKILL_ROUND}\n~~~` },
  { name: 'the round in a quote', text: `You wrote last week:\n\n${SKILL_ROUND.split('\n').map((l) => `> ${l}`).join('\n')}` },
  { name: 'the template of the skill, not fenced', text: `The skill writes a round like this:\n\n${TEMPLATE}` },
  { name: 'a sentence about the format', text: 'Each question begins with ❓ **Q1** - **title**: and the advice stands after ➡️ on its own line.' },
  { name: 'a round of a file, copied without a fence', foreign: [`# Notes of the meeting\n\n${SKILL_ROUND}\n`], text: `Here is the file:\n\n${SKILL_ROUND}` },
  { name: 'the same, the tool numbers the lines', foreign: [SKILL_ROUND.split('\n').map((l, i) => `${i + 1}\t${l}`).join('\n')], text: SKILL_ROUND },
  { name: 'a round that the person pasted to have it translated back', foreign: [`Repeat this without changes: ${SKILL_ROUND}`], text: SKILL_ROUND },
  { name: 'an example of the format in a Session that never called the skill', skillCalled: false, text: `For example:\n\n${SKILL_ROUND}` },
  { name: 'the round in list items', text: 'Open questions of the Ticket:\n\n- ❓ **Q1** - **Storage**: Where do the photos go?\n- ➡️ S3.\n- ❓ **Q2** - **Retries**: Do we retry?\n- ➡️ Yes.' },
  { name: 'a summary of answered questions, picked out of order', text: '❓ **Q2** - **Retries**: decided, three times.\n\n➡️ Done.\n\n❓ **Q5** - **Price**: decided, free.\n\n➡️ Done.' },
  { name: 'questions without any advice', text: '❓ **Q1** - **Storage**: covered in the spec.\n\n❓ **Q2** - **Retries**: covered in Ticket 04.' },
]
