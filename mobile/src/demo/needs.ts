// What the agents of a made-up computer (home.ts) ask: each kind of request the page of one shows, with invented names.
import type { OpenRequestEvent } from '../../../src/shared/agent/events'

const permission = (requestId: string, command: string, description: string, over: object = {}): OpenRequestEvent => ({
  type: 'permission_request', requestId, subject: 'Bash', toolName: 'Bash', toolUseId: `call-${requestId}`, input: { command, description }, title: null, description, blockedPath: null, suggestions: [],
  options: [
    { id: 'allow', label: 'Allow', kind: 'allow' },
    { id: 'always_allow', label: 'Always allow this command', kind: 'allow_always' },
    { id: 'deny', label: 'Deny', kind: 'deny' },
  ],
  ...over,
})
const option = (label: string, description = '', preview: string | null = null) => ({ label, description, preview })

/** Longer than a page shows at once, and its last line is the one that matters. */
const LONG = [
  'cat > labels/table.csv <<EOF',
  ...Array.from({ length: 260 }, (_, n) => `parcel-${String(n + 1).padStart(4, '0')},shelf ${(n % 12) + 1},"label ${n + 1} of 260"`),
  'EOF',
  'npm run labels -- --from labels/table.csv --delete-old',
].join('\n')

/** What Codex asks before it changes files: more of them than fit on the screen, and three are deleted. */
const SIZES = ['small', 'middle', 'large']
const CHANGES = Array.from({ length: 42 }, (_, n) => ({ path: `labels/shelf-${String(Math.floor(n / 3) + 1).padStart(2, '0')}/${SIZES[n % 3]}.csv`, kind: { type: n > 38 ? 'delete' : 'update' }, diff: '' }))

const MAIL = [
  '+--------------------------------------------+',
  '| Your refund is on its way                  |',
  '| It reaches your card on Friday, 8 January. |',
  '+--------------------------------------------+',
].join('\n')

/** A kind of request this app does not know, as a newer worfy may send it. */
const STRANGE = { type: 'signature_request', requestId: 's1' } as unknown as OpenRequestEvent

/** By the id of the Session, in the order they were asked. */
export const REQUESTS: Readonly<Record<string, readonly OpenRequestEvent[]>> = {
  'live-label': [
    permission('r1', 'npm install label-printer@4', 'Installs the driver of the label printer', { reason: 'npm install is not in the list of what may run without a question' }),
    permission('r2', LONG, 'Writes the table of the labels and prints them again'),
  ],
  'live-shelf': [
    permission('c1', '', '', {
      subject: CHANGES.map(({ path }) => path).join(', '), toolName: 'fileChange', title: 'Codex wants to change files', description: 'The labels get the new shelf numbers', input: { changes: CHANGES },
      options: [
        { id: 'accept', label: 'Accept', kind: 'allow' },
        { id: 'acceptForSession', label: 'Accept for this Session', kind: 'allow_always' },
        { id: 'decline', label: 'Decline', kind: 'deny' },
        { id: 'cancel', label: 'Decline and stop the turn', kind: 'deny' },
      ],
    }),
  ],
  'live-mail': [
    {
      type: 'question_request', requestId: 'q1', toolUseId: null,
      questions: [{ question: 'Two texts are ready, a short one and one that names the day the money comes. Which one goes out?', header: 'Text', multiSelect: false, options: [option('The short one', 'Two lines, no date'), option('The one with the day', 'It names the day the money comes', MAIL)] }],
    },
  ],
  'live-undo': [
    {
      type: 'question_request', requestId: 'q2', toolUseId: null,
      questions: [
        { question: 'Until when can a customer undo a return?', header: 'Limit', multiSelect: false, options: [option('Until the parcel is sent', 'Nothing has to come back'), option('For 14 days')] },
        { question: 'Who hears of it?', header: 'Mail', multiSelect: true, options: [option('The customer'), option('The shop'), option('The warehouse', 'It stops the parcel')] },
      ],
    },
  ],
  'live-list': [
    permission('p1', '', '', {
      subject: 'worfy:profile-change', toolName: 'profile_propose', description: null,
      input: { field: 'commands.test', current: 'npm test', proposed: 'npm test -- --run', reason: 'Without --run the tests wait for the next change and never end.' },
      options: [{ id: 'accept', label: 'Accept', kind: 'allow' }, { id: 'decline', label: 'Decline', kind: 'deny' }],
    }),
  ],
  'live-photo': [STRANGE],
}
