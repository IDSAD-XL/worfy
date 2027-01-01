// What worfy_call never runs (worfy-polish ticket 557, point 5): the whole list, each group with its reason. Everything
// else a window can call is open to the chat, a new channel too.
//
// A test (test/unit/assistant-calls-catalog.test.ts) reads the schemas of every channel and names each one that mentions a
// key, a token, a password, a secret or a code and stands neither here nor in DECIDED_OPEN: such a channel needs a
// decision before it ships.

interface ClosedGroup {
  reason: string
  /** Names of channels; one that ends with a dot closes every channel under it. */
  channels: readonly string[]
  /** worfy_find does not name them either: the chat of a person they are not for is to say nothing of them. */
  unnamed?: true
}

export const CLOSED: readonly ClosedGroup[] = [
  {
    reason: 'it shows or takes a key, a token or a password; the user does that in the window',
    channels: [
      'integrations.setSecret',
      'projects.connect.signIn',
      'projects.connect.signInInput',
      'projects.connect.signInResize',
      'projects.connect.signInClose',
      // The six-digit code of «Link a machine»: who has it links a Machine to this one (link.state goes without it, HIDDEN).
      'link.open',
      'link.pair',
      'link.close',
    ],
  },
  {
    reason: 'it shows or takes the real values Masking hides from the model',
    channels: ['agent.maskingTable', 'agent.maskingInput', 'agent.maskPaste', 'agent.maskPiece', 'agent.maskAlways', 'agent.maskPreview', 'agent.maskReview', 'projects.masking.words.get', 'projects.masking.words.set'],
  },
  {
    reason: 'it belongs to this chat: only the user writes here, begins a new chat, and accepts or dismisses what Assistant proposed',
    channels: [
      'assistant.open',
      'assistant.send',
      'assistant.newChat',
      'assistant.stop',
      'assistant.unsend',
      'assistant.steps',
      'assistant.answer',
      'assistant.item',
      'assistant.rate',
      'assistant.apply',
      'assistant.undo',
      'assistant.dismissProposal',
      'assistant.shown',
      'assistant.cardClosed',
      'assistant.summary',
      'assistant.offer',
      'assistantChanges.',
    ],
  },
  {
    reason: "it holds the user's own answers to the checks worfy shows them, and their words are private until they send them",
    channels: ['acceptance.sitting.', 'checkCopy.'],
  },
  {
    reason: 'whether worfy sends its daily reports is decided by the user, with the switch in Settings -> Diagnostics',
    channels: ['insights.turn'],
  },
  {
    reason: 'it belongs to the developer of worfy, and only their own window shows it',
    channels: ['insights.week.'],
    unnamed: true,
  },
  {
    reason: 'two Machines of a pair, or a Machine and its link, use it between themselves; name the Machine in `machine` of worfy_call instead',
    channels: ['agent.follow', 'assistantHome.', 'home.', 'linked.invoke', 'linked.open', 'link.ping'],
  },
  {
    reason: 'it stops this chat and moves Assistant to another Machine, or shares it; the user does that in Settings → Assistant',
    channels: ['assistant.pairChange'],
  },
  {
    reason: 'the page of a window calls it about itself, and it does nothing for anybody else',
    channels: [
      'autopilot.confirm.answer',
      'browser.addressed',
      'browser.frames.watch',
      'browser.page.live',
      'browser.screen',
      'cardApi.confirm',
      'claudeHome.unwatchAgentTurn',
      'claudeHome.watchAgentTurn',
      'diagnostics.rendererLog',
      'diagnostics.windowError',
      'epic.pdf.open',
      'epic.pdf.close',
      'insights.fixed',
      'insights.fixedShown',
      'insights.tell',
      'insights.told',
      'memory.open',
      'memory.close',
      'menu.ready',
      'menu.library',
      'notify.pending',
      'projects.hold',
      'results.picture.start',
      'results.picture.wait',
      'results.prototype.open',
      'results.prototype.close',
      'terminal.resize',
      'terminal.takeSize',
      'terminal.snippet.attach',
      'terminal.snippet.resize',
    ],
  },
]

/** Fields left out of what the chat gets of the channels whose name begins with `under`: the rest of the answer is open. */
export const HIDDEN: readonly { under: string; fields: readonly string[]; what: string }[] = [{ under: 'link.', fields: ['code'], what: 'the six-digit code of «Link a machine», while its dialog is open' }]

/** `value`, what `channel` answered, without the fields of HIDDEN, however deep. */
export function withoutHidden(channel: string, value: unknown): unknown {
  const hidden = new Set(HIDDEN.filter(({ under }) => channel.startsWith(under)).flatMap(({ fields }) => fields))
  const clean = (inner: unknown): unknown => {
    if (Array.isArray(inner)) return inner.map(clean)
    if (typeof inner !== 'object' || inner === null) return inner
    return Object.fromEntries(Object.entries(inner).flatMap(([key, each]) => (hidden.has(key) ? [] : [[key, clean(each)]])))
  }
  return hidden.size === 0 ? value : clean(value)
}

/**
 * Fields named like a key, a token, a password, a secret or a code that are none, with what they are: in channels whose
 * name begins with `under`, those fields and no others. The test fails for a channel with such a field that stands neither
 * here nor in CLOSED or HIDDEN. What a function that changes something answers is looked at only when the model gets it
 * (ANSWERING, outcomes.ts): of any other it hears what became of it (cards.ts).
 */
export const DECIDED_OPEN: readonly { under: string; fields: readonly string[]; what: string }[] = [
  {
    under: '',
    fields: ['tokens', 'totalTokens', 'windowTokens', 'freeTokens', 'contextTokens', 'inputTokens', 'outputTokens', 'cacheCreationInputTokens', 'cacheReadInputTokens'],
    what: 'how many tokens of the model were used',
  },
  { under: 'jira.', fields: ['key', 'secrets'], what: 'the key of a Jira issue, and whether its text holds a secret' },
  { under: 'browser.input', fields: ['key', 'code'], what: 'a key of the keyboard' },
  { under: 'epic.read', fields: ['key'], what: 'the name of a field at the top of the spec' },
  { under: 'results.', fields: ['key'], what: 'the name of a Result' },
  { under: 'stories.', fields: ['key', 'code'], what: 'the name of a Code story, and the code it quotes' },
  { under: 'ledger.read', fields: ['key'], what: 'the name of a row' },
  { under: 'workflow.open', fields: ['code'], what: 'which problem a file of the workflow has' },
]

const closedGroup = (channel: string): ClosedGroup | undefined => CLOSED.find(({ channels }) => channels.some((each) => (each.endsWith('.') ? channel.startsWith(each) : each === channel)))

/** Why worfy_call does not run `channel`; null for one it runs. */
export const closedReason = (channel: string): string | null => closedGroup(channel)?.reason ?? null

/** Whether worfy_find leaves `channel` out. */
export const isUnnamed = (channel: string): boolean => closedGroup(channel)?.unnamed === true
