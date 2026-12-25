// The history a Linked machine reads (worfy-prompt-privacy ticket 10, HistoryMasker in
// src/main/agent/session/masking.ts): each value of the Session's table becomes its placeholder, the Project's
// detectors mask the rest into the same table — in Mask even when the Project is in Detect only —, the fields that name
// an event's kind or link it stay as they are, and the Project's path is kept.
// The keys are put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { describe, expect, it, vi } from 'vitest'
import { cutMasked, EVENT_SHAPE, historyMaskers, NOT_SHOWN, type HistoryMasking, type HistoryShape } from '../../src/main/agent/session/masking'
import type { MaskedSession } from '../../src/main/masking/store'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'

/** A GitHub token of the right shape, made up. */
const KEY = `gh${'p'}_${'q7W8e9R0'.repeat(5).slice(0, 36)}`
/** A second one, made up the same way: in no table. */
const OTHER_KEY = `gh${'p'}_${'z1X2c3V4'.repeat(5).slice(0, 36)}`
const EMAIL = 'anna.made-up@example.com'
const CWD = '/projects/demo'
const SESSION: MaskedSession = { vendor: 'claude', id: 'session-1' }

function bench(settings: () => MaskingSettings | null, seed: (table: PlaceholderTable) => void = () => undefined) {
  const tables = new Map<string, PlaceholderTable>()
  const saved: string[] = []
  const first = new PlaceholderTable()
  seed(first)
  tables.set(`${SESSION.vendor}:${SESSION.id}`, first)
  const deps: HistoryMasking = {
    settings,
    store: {
      table: ({ vendor, id }) => PlaceholderTable.restore((tables.get(`${vendor}:${id}`) ?? new PlaceholderTable()).snapshot()),
      saveTable: ({ vendor, id }, table) => {
        saved.push(`${vendor}:${id}`)
        tables.set(`${vendor}:${id}`, PlaceholderTable.restore(table.snapshot()))
      },
    },
  }
  const values = (session: MaskedSession = SESSION) => tables.get(`${session.vendor}:${session.id}`)?.snapshot().values ?? {}
  return { maskers: historyMaskers(deps, CWD), saved, values }
}

describe('the history of a Session for a Linked machine', () => {
  it('gives each value of the table its placeholder and masks a new key into the table, saved once', () => {
    const b = bench(
      () => ({ level: 'secrets' }),
      (table) => {
        table.placeholderFor('API_KEY', KEY)
        table.placeholderFor('EMAIL', EMAIL)
      },
    )
    const masker = b.maskers(SESSION)
    expect(masker.text(`deploy with ${KEY}, report to ${EMAIL}`)).toBe('deploy with ‹API_KEY_1›, report to ‹EMAIL_1›')
    expect(masker.text(`GITHUB_TOKEN=${OTHER_KEY}`)).toBe('GITHUB_TOKEN=‹API_KEY_2›')
    expect(b.saved).toEqual([])
    masker.save()
    expect(b.saved).toEqual(['claude:session-1'])
    expect(b.values()).toEqual({ '‹API_KEY_1›': KEY, '‹EMAIL_1›': EMAIL, '‹API_KEY_2›': OTHER_KEY })
  })

  it('keeps a field that names a kind only as a string, or a list of them: a record there is masked as any other text (worfy-polish ticket 427)', () => {
    const shape: HistoryShape = { keep: new Set(['kind', 'actions', 'id']) }
    const masker = bench(() => ({ level: 'secrets' }), (table) => void table.placeholderFor('WORD', 'user')).maskers(SESSION)
    expect(masker.masked({ kind: 'user', actions: ['user', 'turn-off'], id: 'user' }, shape)).toEqual({ kind: 'user', actions: ['user', 'turn-off'], id: 'user' })
    expect(masker.masked({ kind: { note: KEY }, actions: ['turn-off', { note: KEY }], id: [[KEY]] }, shape)).toEqual({ kind: { note: '‹API_KEY_1›' }, actions: ['turn-off', { note: '‹API_KEY_1›' }], id: [['‹API_KEY_1›']] })
  })

  it('saves nothing when the table already had every value', () => {
    const b = bench(
      () => ({ level: 'secrets' }),
      (table) => void table.placeholderFor('API_KEY', KEY),
    )
    const masker = b.maskers(SESSION)
    expect(masker.text(`token ${KEY}`)).toBe('token ‹API_KEY_1›')
    masker.save()
    expect(b.saved).toEqual([])
  })

  it('masks in Mask when the Project is in Detect only, and by the table alone when Masking is off', () => {
    const detect = bench(() => ({ level: 'secrets', mode: 'detect' })).maskers(SESSION)
    expect(detect.text(`token ${OTHER_KEY}`)).toBe('token ‹API_KEY_1›')
    const off = bench(
      () => ({ level: 'off' }),
      (table) => void table.placeholderFor('EMAIL', EMAIL),
    ).maskers(SESSION)
    expect(off.text(`token ${OTHER_KEY} to ${EMAIL}`)).toBe(`token ${OTHER_KEY} to ‹EMAIL_1›`)
    // A cwd in no Project: the table alone too.
    expect(bench(() => null).maskers(SESSION).text(`token ${OTHER_KEY}`)).toBe(`token ${OTHER_KEY}`)
  })

  it('shows no text when the settings cannot be read (worfy-polish ticket 427), and reads them once for all the Sessions of an answer', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const settings = vi.fn((): MaskingSettings => {
        throw new Error('settings.json is broken')
      })
      const b = bench(settings)
      expect(b.maskers(SESSION).text(`token ${OTHER_KEY}`)).toBe(NOT_SHOWN)
      // A text with nothing a detector knows is not shown either: it may hold a word of the Project's own list.
      expect(b.maskers({ vendor: 'codex', id: 'thread-1' }).text('hello')).toBe(NOT_SHOWN)
      expect(b.maskers(SESSION).text(' \n')).toBe(' \n')
      expect(settings).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('finds a value of the table spelled with its whitespace collapsed, as the search keeps a message, and a longer value before one inside it', () => {
    const b = bench(
      () => ({ level: 'off' }),
      (table) => {
        table.placeholderFor('SECRET', 'Nightjar')
        table.placeholderFor('SECRET', 'Project Nightjar\n  launch')
      },
    )
    const masker = b.maskers(SESSION)
    expect(masker.text('about Project Nightjar launch and Nightjar')).toBe('about ‹SECRET_2› and ‹SECRET_1›')
    expect(masker.text('about Project Nightjar\n  launch')).toBe('about ‹SECRET_2›')
  })

  it('masks every text of the events and leaves the fields that name their kind or link them as they are', () => {
    const b = bench(
      () => ({ level: 'secrets' }),
      // A piece masked by hand that is a common word.
      (table) => void table.placeholderFor('SECRET', 'user'),
    )
    const events: AgentEvent[] = [
      { type: 'notice', kind: 'user', text: 'the user said hi' },
      { type: 'tool_use', id: 'user', name: 'Bash', input: { command: `curl -H "token: ${OTHER_KEY}" ${CWD}/user` }, parentToolUseId: null },
      { type: 'tool_result', toolUseId: 'user', content: OTHER_KEY, isError: false, parentToolUseId: 'user' },
    ]
    const masker = b.maskers(SESSION)
    expect(masker.masked(events, EVENT_SHAPE)).toEqual([
      { type: 'notice', kind: 'user', text: 'the ‹SECRET_1› said hi' },
      { type: 'tool_use', id: 'user', name: 'Bash', input: { command: `curl -H "token: ‹API_KEY_1›" ${CWD}/‹SECRET_1›` }, parentToolUseId: null },
      { type: 'tool_result', toolUseId: 'user', content: '‹API_KEY_1›', isError: false, parentToolUseId: 'user' },
    ])
    // The events given are not changed.
    expect(events[2]).toMatchObject({ content: OTHER_KEY })
  })

  it('masks a tool’s input whole, its fields named like an event’s and the keys of its maps included', () => {
    const b = bench(
      () => ({ level: 'secrets' }),
      (table) => void table.placeholderFor('API_KEY', KEY),
    )
    const event: AgentEvent = {
      type: 'tool_use',
      id: 'toolu_9',
      name: 'mcp__vault__put',
      input: { id: KEY, type: OTHER_KEY, status: [OTHER_KEY], answers: { [`Is ${KEY} the key?`]: 'yes' } },
      parentToolUseId: null,
    }
    expect(b.maskers(SESSION).masked([event], EVENT_SHAPE)).toEqual([
      {
        type: 'tool_use',
        id: 'toolu_9',
        name: 'mcp__vault__put',
        input: { id: '‹API_KEY_1›', type: '‹API_KEY_2›', status: ['‹API_KEY_2›'], answers: { 'Is ‹API_KEY_1› the key?': 'yes' } },
        parentToolUseId: null,
      },
    ])
  })

  it('keeps the service fields of known nested places: a hook run’s id, a task’s id, an attachment’s kind', () => {
    const b = bench(
      () => ({ level: 'off' }),
      // Pieces masked by hand that happen to be such values.
      (table) => {
        table.placeholderFor('SECRET', 'run-1')
        table.placeholderFor('SECRET', 'task-1')
        table.placeholderFor('SECRET', 'file')
      },
    )
    const events: AgentEvent[] = [
      { type: 'alive', hook: { id: 'run-1', phase: 'running' } },
      { type: 'background_tasks', tasks: [{ taskId: 'task-1', taskType: 'local_bash', description: 'tail run-1' }] },
      { type: 'notice', kind: 'user', text: 'see file', attachments: [{ kind: 'file', name: 'file.txt', ext: 'txt' }] },
    ]
    expect(b.maskers(SESSION).masked(events, EVENT_SHAPE)).toEqual([
      { type: 'alive', hook: { id: 'run-1', phase: 'running' } },
      { type: 'background_tasks', tasks: [{ taskId: 'task-1', taskType: 'local_bash', description: 'tail ‹SECRET_1›' }] },
      { type: 'notice', kind: 'user', text: 'see ‹SECRET_3›', attachments: [{ kind: 'file', name: '‹SECRET_3›.txt', ext: 'txt' }] },
    ])
  })

  it('never writes into a placeholder already in the text', () => {
    const b = bench(
      () => ({ level: 'off' }),
      (table) => {
        table.placeholderFor('API_KEY', KEY)
        // A piece masked by hand that is a part of a placeholder's name.
        table.placeholderFor('SECRET', 'KEY')
      },
    )
    expect(b.maskers(SESSION).text('the KEY: ‹API_KEY_1› is the KEY')).toBe('the ‹SECRET_1›: ‹API_KEY_1› is the ‹SECRET_1›')
  })

  it('cuts a field that masking made longer to its limit, before a placeholder the limit would cut in two', () => {
    const b = bench(
      () => ({ level: 'off' }),
      (table) => void table.placeholderFor('SECRET', 'Vq9'),
    )
    const shape: HistoryShape = { keep: new Set(['kind']), limits: { text: 12, title: 20 } }
    expect(b.maskers(SESSION).masked({ kind: 'result', text: 'ab Vq9 cd', title: 'Vq9 Vq9' }, shape)).toEqual({ kind: 'result', text: 'ab ', title: '‹SECRET_1› ' })
    // A text within its limit stays whole, and so does a field with no limit.
    expect(b.maskers(SESSION).masked({ kind: 'result', text: 'Vq9 x', other: 'Vq9 Vq9 Vq9' }, shape)).toEqual({ kind: 'result', text: '‹SECRET_1› x', other: '‹SECRET_1› ‹SECRET_1› ‹SECRET_1›' })
    expect(cutMasked('‹SECRET_1›‹SECRET_2›', 15)).toBe('‹SECRET_1›')
    expect(cutMasked('ab‹SECRET_1›', 5)).toBe('ab')
    expect(cutMasked(`a${'\u{1F600}'}`, 2)).toBe('a')
  })

  it('keeps the Project’s path, as Session.send keeps the cwd', () => {
    const b = bench(() => ({ level: 'secrets', ownWords: ['demo'] }))
    expect(b.maskers(SESSION).text(`cd ${CWD} && cat demo.txt`)).toMatch(new RegExp(`^cd ${CWD} && cat ‹[A-Z_]+_1›\\.txt$`, 'u'))
  })
})

/** The text of a masker of the table alone: Masking is off, so no detector finds a value anew. */
function byTable(seed: (table: PlaceholderTable) => void): (text: string) => string {
  const masker = bench(() => null, seed).maskers(SESSION)
  return (text) => masker.text(text)
}

describe('a value of the table in another spelling (audit-2026-12-21 ticket 15)', () => {
  it('masks an email, a host and a client’s name in another letter case as the same placeholder', () => {
    const text = byTable((table) => {
      table.placeholderFor('EMAIL', 'alice@example.com')
      table.placeholderFor('HOST', 'db-1.corp.internal')
      table.placeholderFor('WORD', 'Nightjar')
      table.placeholderFor('NAME', 'Anna Testova')
    })
    expect(text('to Alice@Example.COM, not alice@example.com')).toBe('to ‹EMAIL_1›, not ‹EMAIL_1›')
    expect(text('ssh DB-1.corp.Internal')).toBe('ssh ‹HOST_1›')
    expect(text('git switch feature/nightjar-api for NIGHTJAR')).toBe('git switch feature/‹WORD_1›-api for ‹WORD_1›')
    expect(text('ANNA  TESTOVA and anna\ntestova')).toBe('‹NAME_1› and ‹NAME_1›')
  })

  it('masks a card, a phone and an IBAN with other separators as the same placeholder', () => {
    const text = byTable((table) => {
      table.placeholderFor('CARD', '4111 1111 1111 1111')
      table.placeholderFor('PHONE', '+1 (415) 555-2671')
      table.placeholderFor('IBAN', 'GB82 WEST 1234 5698 7654 32')
    })
    expect(text('4111-1111-1111-1111, 4111111111111111 and 4111 1111 1111 1111')).toBe('‹CARD_1›, ‹CARD_1› and ‹CARD_1›')
    expect(text('call +1-415-555-2671 or 1.415.555.2671')).toBe('call ‹PHONE_1› or ‹PHONE_1›')
    expect(text('iban GB82WEST12345698765432, gb82 west 123456 987654 32.')).toBe('iban ‹IBAN_1›, ‹IBAN_1›.')
    // The digits inside a longer number are another number.
    expect(text('id 94111111111111111, 41111111111111112')).toBe('id 94111111111111111, 41111111111111112')
  })

  it('finds another spelling with the detectors on as well, before they number it anew', () => {
    const b = bench(
      () => ({ level: 'secrets' }),
      (table) => void table.placeholderFor('EMAIL', 'alice@example.com'),
    )
    const masker = b.maskers(SESSION)
    expect(masker.text('to Alice@Example.COM')).toBe('to ‹EMAIL_1›')
    masker.save()
    expect(b.saved).toEqual([])
  })

  it('leaves ordinary words alone: a short word or a bare host only as it is, a one-word name never in lower case, no part of a word', () => {
    const text = byTable((table) => {
      table.placeholderFor('WORD', 'US')
      table.placeholderFor('NAME', 'Mark')
      table.placeholderFor('NAME', 'May')
      table.placeholderFor('HOST', 'primary')
      table.placeholderFor('WORD', 'Orion')
      table.placeholderFor('PHONE', '12 34')
    })
    const ordinary = 'let us mark it: Us, MAY, may. Primary orionids, 1234 of 1-2-3-4'
    expect(text(ordinary)).toBe(ordinary)
    expect(text('US Mark MARK May primary orion 12 34')).toBe('‹WORD_1› ‹NAME_1› ‹NAME_1› ‹NAME_2› ‹HOST_1› ‹WORD_2› ‹PHONE_1›')
  })

  it('still masks a value of eight characters or more as it stands inside a longer word, one with a capital sigma included', () => {
    const text = byTable((table) => {
      table.placeholderFor('WORD', 'Nightjar')
      // Greek: its last capital sigma is another small letter at the end of a word than before a letter.
      table.placeholderFor('WORD', '\u0391\u0398\u039f\u03a3-\u0391\u0398\u039f\u03a3')
    })
    expect(text('NightjarClient, \u0391\u0398\u039f\u03a3-\u0391\u0398\u039f\u03a3\u0391')).toBe('‹WORD_1›Client, ‹WORD_2›\u0391')
  })

  it('masks a value too long for a pattern as it stands', () => {
    const long = 'Anna Testova, '.repeat(10_000).trim()
    const text = byTable((table) => {
      table.placeholderFor('NAME', long)
      table.placeholderFor('SECRET', `${long}!`)
    })
    expect(text(`a ${long} b ${long}! c`)).toBe('a ‹NAME_1› b ‹SECRET_1› c')
  })

  it('keeps the spelling of a secret as it is: another letter case is another value', () => {
    const text = byTable((table) => void table.placeholderFor('PASSWORD', 'Tr0ub4dor'))
    expect(text('Tr0ub4dor, not tr0ub4dor')).toBe('‹PASSWORD_1›, not tr0ub4dor')
  })

  it('takes the longer value first in any spelling, and an exact value before another’s spelling', () => {
    const text = byTable((table) => {
      table.placeholderFor('WORD', 'Orion')
      table.placeholderFor('WORD', 'orion labs')
      table.placeholderFor('SECRET', 'ORION')
    })
    expect(text('Orion Labs, Orion, ORION and orion')).toBe('‹WORD_2›, ‹WORD_1›, ‹SECRET_1› and ‹WORD_1›')
  })

  it('never writes into a placeholder it has just put, whatever the value', () => {
    const text = byTable((table) => {
      table.placeholderFor('EMAIL', 'alice@example.com')
      table.placeholderFor('WORD', 'Email')
      table.placeholderFor('SECRET', 'MAIL')
    })
    expect(text('email: Alice@Example.com, MAIL')).toBe('‹WORD_1›: ‹EMAIL_1›, ‹SECRET_1›')
  })

  it('keeps the Project’s path when a value of the table in another case is a part of it', () => {
    const text = byTable((table) => void table.placeholderFor('WORD', 'Demo'))
    expect(text(`cd ${CWD}/src && open demo`)).toBe(`cd ${CWD}/src && open ‹WORD_1›`)
  })
})

/** A Russian word and a Latin one with a Russian letter: the password and the token of an example. */
const RU_WORD = '\u043f\u0430\u0440\u043e\u043b\u044c'
const MIXED_WORD = 'test-\u0430'

describe('a short value and a value that reads as a word (worfy-polish ticket 361)', () => {
  it('after `curl -u a:b` leaves the letter alone in every text of the history, and hides it in the command', () => {
    const b = bench(() => ({ level: 'secrets' }))
    const first = b.maskers(SESSION)
    first.text('curl -u a:b https://example.com')
    first.save()
    expect(b.values()).toEqual({ '‹PASSWORD_1›': 'b' })
    const events: AgentEvent[] = [
      { type: 'text', text: 'The batch of a Subagent: a, b and c', messageId: 'm1', parentToolUseId: null, synthetic: false },
      { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'curl -u a:b https://example.com', description: 'run the batch' }, parentToolUseId: null },
      { type: 'tool_result', toolUseId: 't1', content: 'batch b done', isError: false, parentToolUseId: null },
    ]
    const masker = b.maskers(SESSION)
    expect(masker.masked(events, EVENT_SHAPE)).toEqual([
      events[0],
      { ...events[1], input: { command: 'curl -u a:‹PASSWORD_1› https://example.com', description: 'run the batch' } },
      events[2],
    ])
    expect(masker.grew()).toBe(false)
  })

  it('leaves a word alone that stood as a password or a token once, and hides it in the command', () => {
    const b = bench(() => ({ level: 'secrets' }))
    const commands = `curl -u bob:${RU_WORD} https://example.com\ndeploy --token ${MIXED_WORD} --password password`
    const hidden = 'curl -u bob:‹PASSWORD_1› https://example.com\ndeploy --token ‹TOKEN_1› --password ‹PASSWORD_2›'
    const first = b.maskers(SESSION)
    expect(first.text(commands)).toBe(hidden)
    first.save()
    const prose = `The word ${RU_WORD}, a ${MIXED_WORD} and the password field.`
    expect(b.maskers(SESSION).text(prose)).toBe(prose)
    expect(b.maskers(SESSION).text(commands)).toBe(hidden)
  })

  it.each([
    ['the end of inline code', '`'],
    ['the end of inline code and a comma', '`,'],
    ['a comma', ','],
    ['a full stop', '.'],
    ['a colon', ':'],
    ['a bracket', ')'],
    ['a square bracket and a full stop', '].'],
    ['a semicolon', ';'],
    ['a brace', '}'],
    ['an angle bracket', '>'],
    ['an ellipsis', '\u2026'],
    ['a closing quotation mark', '\u201d'],
    ['a closing angle quotation mark', '\u00bb'],
    ['the end of inline code in bold', '`**'],
    ['the end of inline code and an exclamation mark', '`!'],
    ['the end of inline code and a bar', '`|'],
    ['the end of inline code and a brace', '`}'],
    ['the end of inline code and an angle bracket', '`>'],
    ['the end of inline code and an ellipsis', '`\u2026'],
    ['the end of inline code and a slash', '`/'],
  ])('leaves the word alone when the table of an earlier version holds %s in the value', (_name, marks) => {
    const b = bench(
      () => ({ level: 'secrets' }),
      (table) => {
        table.placeholderFor('PASSWORD', `${RU_WORD}${marks}`)
        table.placeholderFor('PASSWORD', `password${marks}`)
      },
    )
    const prose = `The ${RU_WORD}${marks} and old_password${marks} next`
    expect(b.maskers(SESSION).text(prose)).toBe(prose)
    expect(b.maskers(SESSION).text(`curl -u user:password${marks}`)).toMatch(/^curl -u user:‹PASSWORD_[23]›/)
  })

  it.each([
    ['the end of inline code', '`curl -u bob:hunter2madeup`, then'],
    ['the end of inline code and a slash', '`curl -u bob:hunter2madeup`/`wget`'],
    ['the end of a table cell', '|curl -u bob:hunter2madeup|'],
    ['a brace', '{ curl -u bob:hunter2madeup}'],
    ['an angle bracket', '< curl -u bob:hunter2madeup>'],
    ['an ellipsis', 'curl -u bob:hunter2madeup\u2026'],
    ['a slash', 'curl -u bob:hunter2madeup/'],
  ])('hides a password anywhere in the chat after a command where %s stands right behind it (worfy-polish ticket 379)', (_name, command) => {
    const b = bench(() => ({ level: 'secrets' }))
    const first = b.maskers(SESSION)
    expect(first.text(command)).toBe(command.replace('hunter2madeup', '‹PASSWORD_1›'))
    first.save()
    expect(b.values()).toEqual({ '‹PASSWORD_1›': 'hunter2madeup' })
    expect(b.maskers(SESSION).text('It answers to hunter2madeup now.')).toBe('It answers to ‹PASSWORD_1› now.')
  })

  it('leaves the word alone after `--password password.` at the end of a sentence', () => {
    const b = bench(() => ({ level: 'secrets' }))
    const first = b.maskers(SESSION)
    expect(first.text('run it --password password.')).toBe('run it --password ‹PASSWORD_1›')
    first.save()
    expect(b.maskers(SESSION).text('Type the password. Then go on.')).toBe('Type the password. Then go on.')
  })

  it('judges a secret by what stands before its closing marks, and looks for it with them', () => {
    const text = byTable((table) => {
      table.placeholderFor('PASSWORD', 'abcd123`')
      table.placeholderFor('PASSWORD', 'abcdefg1.')
      table.placeholderFor('PASSWORD', 'ab.c,d1')
      // A mark a password may end with, with no inline code before it.
      table.placeholderFor('PASSWORD', 'hunter!')
      // A person hid these marks by hand: they are a part of the piece.
      table.placeholderFor('SECRET', 'Acme Co.')
    })
    expect(text('abcd123` xabcd123` abcd123')).toBe('‹PASSWORD_1› xabcd123` abcd123')
    expect(text('xabcdefg1. abcdefg1')).toBe('x‹PASSWORD_2› abcdefg1')
    expect(text('ab.c,d1, hunter!')).toBe('‹PASSWORD_3›, ‹PASSWORD_4›')
    expect(text('theAcme Co.')).toBe('the‹SECRET_1›')
  })

  it('leaves the word PASSWORD alone after `curl -u USER:PASSWORD`', () => {
    const b = bench(() => ({ level: 'secrets' }))
    const first = b.maskers(SESSION)
    expect(first.text('curl -u USER:PASSWORD https://example.com')).toBe('curl -u USER:‹PASSWORD_1› https://example.com')
    first.save()
    expect(b.maskers(SESSION).text('set DB_PASSWORD= and the PASSWORD field')).toBe('set DB_PASSWORD= and the PASSWORD field')
  })

  it.each([
    ['one letter', 'PASSWORD', 'b'],
    ['three characters', 'API_KEY', 'x9!'],
    ['a backtick', 'PASSWORD', '`'],
    ['a word', 'PASSWORD', 'password'],
    ['a word with a capital first', 'TOKEN', 'Password'],
    ['a word with an apostrophe', 'PASSWORD', 'don\u2019t'],
    ['a word with a straight apostrophe', 'PASSWORD', "won't"],
    ['a Russian word whose letter is two characters', 'PASSWORD', '\u0438\u0306\u043e\u0434'],
    ['words of 15 characters', 'PASSWORD', 'correct-horse-b'],
    ['a word in capitals', 'TOKEN', 'MY-TOKEN'],
    ['three characters and a full stop', 'PASSWORD', 'x9q.'],
    ['words of 15 characters and a comma', 'PASSWORD', 'correct-horse-b,'],
  ] as const)('does not look for a secret of the table that is %s', (_name, type, value) => {
    const text = byTable((table) => void table.placeholderFor(type, value))
    expect(text(`see ${value}, and x${value}x`)).toBe(`see ${value}, and x${value}x`)
  })

  it.each([
    ['four characters', 'ab12'],
    ['seven characters', 'abcd123'],
    ['letters with a capital inside', 'abCd'],
    ['a mark at its end', 'abc!'],
    ['a mark at its start', '$x12'],
    ['marks a pattern would read', '(.*)x'],
  ])('looks for a secret of %s as a whole word: no letter, digit or `_` beside it', (_name, value) => {
    const text = byTable((table) => void table.placeholderFor('PASSWORD', value))
    expect(text(`${value} (${value}) "${value}" -${value}- ${value}`)).toBe('‹PASSWORD_1› (‹PASSWORD_1›) "‹PASSWORD_1›" -‹PASSWORD_1›- ‹PASSWORD_1›')
    for (const beside of ['z', 'Z', '7', '_', '\u0436']) {
      const glued = `${beside}${value} ${value}${beside}`
      expect(text(glued)).toBe(glued)
    }
  })

  it.each([
    ['eight characters with a digit', 'abcdefg1'],
    ['letters with capitals inside', 'qWeRtYui'],
    ['a word with a digit', 'password1'],
    ['two words with a full stop between', 'pass.word'],
    ['letters of 16 characters', 'correct-horse-ba'],
  ])('looks for a secret of %s anywhere, inside a word too', (_name, value) => {
    const text = byTable((table) => void table.placeholderFor('PASSWORD', value))
    expect(text(`${value} x${value}x _${value}`)).toBe('‹PASSWORD_1› x‹PASSWORD_1›x _‹PASSWORD_1›')
  })

  it('looks for a piece hidden by hand whatever it is: a short one as a whole word, one of eight characters or more anywhere', () => {
    const text = byTable((table) => {
      table.placeholderFor('SECRET', 'ab')
      table.placeholderFor('SECRET', '`')
      table.placeholderFor('SECRET', 'kestrel')
      table.placeholderFor('SECRET', 'nightjar')
    })
    expect(text('ab, about, cab ab')).toBe('‹SECRET_1›, about, cab ‹SECRET_1›')
    expect(text('kestrel, kestrels, ` and `ls`')).toBe('‹SECRET_3›, kestrels, ‹SECRET_2› and `ls`')
    expect(text('nightjar, mcp__nightjars')).toBe('‹SECRET_4›, mcp__‹SECRET_4›s')
  })

  it('looks for a short word, a name and a host as a whole word', () => {
    const text = byTable((table) => {
      table.placeholderFor('WORD', 'US')
      table.placeholderFor('NAME', 'Mark')
      table.placeholderFor('HOST', 'db')
    })
    expect(text('US USER, Mark Marketing, db dbname')).toBe('‹WORD_1› USER, ‹NAME_1› Marketing, ‹HOST_1› dbname')
  })

  it('still hides the Project’s own word when the same word stood as a password too', () => {
    const text = byTable((table) => {
      table.placeholderFor('PASSWORD', 'orion')
      table.placeholderFor('WORD', 'orion')
    })
    expect(text('orion and Orion')).toBe('‹WORD_1› and ‹WORD_1›')
  })

  it('leaves a placeholder in the text whole when a short value is all of its name', () => {
    const text = byTable((table) => void table.placeholderFor('SECRET', 'IP_1'))
    expect(text('‹IP_1› of IP_1')).toBe('‹IP_1› of ‹SECRET_1›')
  })
})
