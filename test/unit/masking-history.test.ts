// The history a Linked machine reads (worfy-prompt-privacy ticket 10, HistoryMasker in
// src/main/agent/session/masking.ts): each value of the Session's table becomes its placeholder, the Project's
// detectors mask the rest into the same table — in Mask even when the Project is in Detect only —, the fields that name
// an event's kind or link it stay as they are, and the Project's path is kept.
// A value a detector finds is hidden whole also when a value of the table stands inside it or across its edge, and a text
// of an object is looked at with the name it stands under (worfy-polish ticket 437).
// The keys are put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { describe, expect, it, vi } from 'vitest'
import { cutMasked, EVENT_SHAPE, historyMaskers, NOT_SHOWN, type HistoryMasking, type HistoryShape } from '../../src/main/agent/session/masking'
import type { MaskedSession } from '../../src/main/masking/store'
import { toolUse } from '../../src/main/vendors/codex/items'
import type { ThreadItem } from '../../src/main/vendors/codex/protocol/ts/v2/ThreadItem'
import type { AgentEvent } from '../../src/shared/agent/events'
import { enabledCategories } from '../../src/shared/masking/categories'
import { findValues } from '../../src/shared/masking/detectors'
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
        table.hide('Nightjar')
        table.hide('Project Nightjar\n  launch')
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
      (table) => void table.hide('user'),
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
        table.hide('run-1')
        table.hide('task-1')
        table.hide('file')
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
        table.hide('KEY')
      },
    )
    expect(b.maskers(SESSION).text('the KEY: ‹API_KEY_1› is the KEY')).toBe('the ‹SECRET_1›: ‹API_KEY_1› is the ‹SECRET_1›')
  })

  it('cuts a field that masking made longer to its limit, before a placeholder the limit would cut in two', () => {
    const b = bench(
      () => ({ level: 'off' }),
      (table) => void table.hide('Vq9'),
    )
    const shape: HistoryShape = { keep: new Set(['kind']), limits: { text: 12, title: 20 } }
    expect(b.maskers(SESSION).masked({ kind: 'result', text: 'ab Vq9 cd', title: 'Vq9 Vq9' }, shape)).toEqual({ kind: 'result', text: 'ab ', title: '‹SECRET_1› ' })
    // A text within its limit stays whole, and so does a field with no limit.
    expect(b.maskers(SESSION).masked({ kind: 'result', text: 'Vq9 x', other: 'Vq9 Vq9 Vq9' }, shape)).toEqual({ kind: 'result', text: '‹SECRET_1› x', other: '‹SECRET_1› ‹SECRET_1› ‹SECRET_1›' })
    expect(cutMasked('‹SECRET_1›‹SECRET_2›', 15)).toBe('‹SECRET_1›')
    expect(cutMasked('ab‹SECRET_1›', 5)).toBe('ab')
    expect(cutMasked(`a${'\u{1F600}'}`, 2)).toBe('a')
  })

  it('a bracket that begins no placeholder moves no cut, and no cut leaves a part of a placeholder', () => {
    expect(cutMasked('\u2039 Back to the list', 10)).toBe('\u2039 Back to ')
    expect(cutMasked('\u2039Back\u2039 to the list', 12)).toBe('\u2039Back\u2039 to th')
    for (const placeholder of ['\u2039A_1\u203a', '\u2039SECRET_12\u203a', `\u2039${'A'.repeat(41)}_123456789\u203a`]) {
      for (let max = 1; max < placeholder.length; max++) expect(cutMasked(`${placeholder} and more`, max)).toBe('')
      expect(cutMasked(`${placeholder} and more`, placeholder.length)).toBe(placeholder)
    }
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
      table.hide(`${long}!`)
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
      table.hide('ORION')
    })
    expect(text('Orion Labs, Orion, ORION and orion')).toBe('‹WORD_2›, ‹WORD_1›, ‹SECRET_1› and ‹WORD_1›')
  })

  it('never writes into a placeholder it has just put, whatever the value', () => {
    const text = byTable((table) => {
      table.placeholderFor('EMAIL', 'alice@example.com')
      table.placeholderFor('WORD', 'Email')
      table.hide('MAIL')
    })
    expect(text('email: Alice@Example.com, MAIL')).toBe('‹WORD_1›: ‹EMAIL_1›, ‹SECRET_1›')
  })

  it('keeps the Project’s path when a value of the table in another case is a part of it', () => {
    const text = byTable((table) => void table.placeholderFor('WORD', 'Demo'))
    expect(text(`cd ${CWD}/src && open demo`)).toBe(`cd ${CWD}/src && open ‹WORD_1›`)
  })
})

/** A Russian word and a Latin one with a Russian letter: the password and the token of an example. */
const RU_WORD = '\u0432\u043e\u0440\u043e\u0431\u0435\u0439'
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
    const commands = `curl -u bob:${RU_WORD} https://example.com\ndeploy --token ${MIXED_WORD} --password battery`
    const hidden = 'curl -u bob:‹PASSWORD_1› https://example.com\ndeploy --token ‹TOKEN_1› --password ‹PASSWORD_2›'
    const first = b.maskers(SESSION)
    expect(first.text(commands)).toBe(hidden)
    first.save()
    const prose = `The word ${RU_WORD}, a ${MIXED_WORD} and the battery field.`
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
        table.placeholderFor('PASSWORD', `battery${marks}`)
      },
    )
    const prose = `The ${RU_WORD}${marks} and old_battery${marks} next`
    expect(b.maskers(SESSION).text(prose)).toBe(prose)
    expect(b.maskers(SESSION).text(`curl -u user:battery${marks}`)).toMatch(/^curl -u user:‹PASSWORD_[23]›/)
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

  it('leaves the word alone after `--password battery.` at the end of a sentence', () => {
    const b = bench(() => ({ level: 'secrets' }))
    const first = b.maskers(SESSION)
    expect(first.text('run it --password battery.')).toBe('run it --password ‹PASSWORD_1›')
    first.save()
    expect(b.maskers(SESSION).text('Take the battery. Then go on.')).toBe('Take the battery. Then go on.')
  })

  it('judges a secret by what stands before its closing marks, and looks for it with them', () => {
    const text = byTable((table) => {
      table.placeholderFor('PASSWORD', 'abcd123`')
      table.placeholderFor('PASSWORD', 'abcdefg1.')
      table.placeholderFor('PASSWORD', 'ab.c,d1')
      // A mark a password may end with, with no inline code before it.
      table.placeholderFor('PASSWORD', 'hunter!')
      // A person hid these marks by hand: they are a part of the piece.
      table.hide('Acme Co.')
    })
    expect(text('abcd123` xabcd123` abcd123')).toBe('‹PASSWORD_1› xabcd123` abcd123')
    expect(text('xabcdefg1. abcdefg1')).toBe('x‹PASSWORD_2› abcdefg1')
    expect(text('ab.c,d1, hunter!')).toBe('‹PASSWORD_3›, ‹PASSWORD_4›')
    expect(text('theAcme Co.')).toBe('the‹SECRET_1›')
  })

  it('leaves the word BATTERY alone after `curl -u USER:BATTERY`', () => {
    const b = bench(() => ({ level: 'secrets' }))
    const first = b.maskers(SESSION)
    expect(first.text('curl -u USER:BATTERY https://example.com')).toBe('curl -u USER:‹PASSWORD_1› https://example.com')
    first.save()
    expect(b.maskers(SESSION).text('set DB_PASSWORD= and the BATTERY field')).toBe('set DB_PASSWORD= and the BATTERY field')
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
      table.hide('ab')
      table.hide('`')
      table.hide('kestrel')
      table.hide('nightjar')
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
    const text = byTable((table) => void table.hide('IP_1'))
    expect(text('‹IP_1› of IP_1')).toBe('‹IP_1› of ‹SECRET_1›')
  })
})

describe('a value around one the table knows (worfy-polish ticket 437)', () => {
  const known = (level: MaskingSettings['level'], seed: (table: PlaceholderTable) => void) => {
    const b = bench(() => ({ level }), seed)
    const masker = b.maskers(SESSION)
    return { text: (text: string) => masker.text(text), values: () => (masker.save(), b.values()) }
  }
  const acme = (table: PlaceholderTable): void => void table.placeholderFor('WORD', 'Acme')

  it('hides a password with a known word at its start, in its middle and at its end whole, and adds it to the table', () => {
    const b = known('secrets', acme)
    expect(b.text('DB_PASSWORD=Acme-2024-prod\nAPI_TOKEN="x7-Acme-prod"\ncurl -u app:prod-2024-Acme https://example.com')).toBe(
      'DB_PASSWORD=‹PASSWORD_1›\nAPI_TOKEN="‹TOKEN_1›"\ncurl -u app:‹PASSWORD_2› https://example.com',
    )
    expect(b.values()).toEqual({ '‹WORD_1›': 'Acme', '‹PASSWORD_1›': 'Acme-2024-prod', '‹TOKEN_1›': 'x7-Acme-prod', '‹PASSWORD_2›': 'prod-2024-Acme' })
    // The word alone keeps its placeholder.
    expect(b.text('for Acme')).toBe('for ‹WORD_1›')
  })

  it('hides an email whose domain is a known word whole, on the level that looks for emails', () => {
    expect(known('secretsContacts', acme).text('mail anna.made-up@acme.example.com, then Acme')).toBe('mail ‹EMAIL_1›, then ‹WORD_1›')
    expect(known('secrets', acme).text('mail anna.made-up@acme.example.com')).toBe('mail anna.made-up@‹WORD_1›.example.com')
  })

  it('hides the union of a known value and a find that only overlap, and says nothing of either', () => {
    // By hand, with the end of the password and the words after it.
    const b = known('secrets', (table) => void table.hide('prod and more'))
    expect(b.text('DB_PASSWORD=Kestrel-2024-prod and more of it')).toBe('DB_PASSWORD=‹SECRET_2› of it')
    expect(b.values()['‹SECRET_2›']).toBe('Kestrel-2024-prod and more')
  })

  it('gives the union a placeholder of its own, not that of a card or a phone with the same digits', () => {
    const b = known('allPersonal', (table) => void table.placeholderFor('EMAIL', 'anna@example.com'))
    const joined = '4242 4242 4242 4242anna@example.com'
    const seen = b.text(`${joined}; 4242 4242 4242 4242`)
    const values = b.values()
    const [first, second] = seen.split('; ')
    expect(values[first!]).toBe(joined)
    expect(values[second!]).toBe('4242 4242 4242 4242')
  })

  it('keeps the placeholder of a known value a find stands inside, or is the same as', () => {
    const b = known('secrets', (table) => {
      table.hide(`export GITHUB_TOKEN=${KEY}`)
      table.placeholderFor('API_KEY', OTHER_KEY)
    })
    expect(b.text(`run: export GITHUB_TOKEN=${KEY}; GITHUB_TOKEN=${OTHER_KEY}`)).toBe('run: ‹SECRET_1›; GITHUB_TOKEN=‹API_KEY_1›')
    // The key inside the known piece is a value too (worfy-polish ticket 459): a later text may have it alone.
    expect(b.values()).toEqual({ '‹SECRET_1›': `export GITHUB_TOKEN=${KEY}`, '‹API_KEY_1›': OTHER_KEY, '‹API_KEY_2›': KEY })
  })

  it('still hides what a detector finds only once a value glued to it is out of the way', () => {
    const b = known('secrets', (table) => void table.hide('nightjar'))
    // The text itself has no key: a letter stands before it.
    expect(b.text(`see nightjar${KEY} or nightjar`)).toBe('see ‹SECRET_1›‹API_KEY_1› or ‹SECRET_1›')
  })

  it.each<[string, string, string, string]>([
    ['digits before a card number', 'Order 2024', 'Order 2024 4111 1111 1111 1111', '‹WORD_1› ‹CARD_1›'],
    ['digits after a phone number', '1234', 'call +44 20 7946 0958 1234', 'call ‹PHONE_1› ‹WORD_1›'],
    ['a comma in a row of a table', 'Kestrel, Ltd', 'client,password\nKestrel, Ltd,Zx81Qm4wTr7b\n', 'client,password\n‹WORD_1›,‹PASSWORD_1›\n'],
    ['the name of a column', 'ON Semiconductor', 'client,password\nON Semiconductor,Zx81Qm4wTr7b\nKestrel,Yw72Pn5vSq8c', 'client,password\n‹WORD_1›,‹PASSWORD_1›\nKestrel,‹PASSWORD_2›'],
    ['a mark that ends a command', 'Smith & Co', `mysqldump --where="company='Smith & Co'" -pZx81Qm4wTr7b crm`, `mysqldump --where="company='‹WORD_1›'" -p‹PASSWORD_1› crm`],
    ['such a mark inside a word', 'R&D', `mysqldump --where="team='R&D'" -pZx81Qm4wTr7b crm`, `mysqldump --where="team='‹WORD_1›'" -p‹PASSWORD_1› crm`],
  ])('still hides what a detector finds only once a value with %s is out of the way', (_name, word, text, seen) => {
    expect(known('secretsContacts', (table) => void table.placeholderFor('WORD', word)).text(text)).toBe(seen)
  })

  // What a value of the table changes for the detectors around it is not to be guessed from its characters.
  it('leaves nothing open that the detectors find once the known values are out of the way, whatever the values are', () => {
    const words = ['Kestrel', 'Smith & Co', 'R&D', 'ON Semiconductor', 'Kestrel, Ltd', "O'Neil", 'a "q" b', 'x|y', '#ops', '(beta)', 'k=v', '1234', 'and;or', 'C:\\', '$HOME', '-- old', '<b>', 'password']
    const secret = 'Zx81Qm4wTr7b'
    const texts = [
      (word: string) => `mysqldump --where="company='${word}'" -p${secret} crm`,
      (word: string) => `mysql -u ${word} -p${secret} crm`,
      (word: string) => `sshpass -p ${secret} ssh ${word}`,
      (word: string) => `echo ${word} && curl -H "X-Team: ${word}" -u app:${secret} https://example.com`,
      (word: string) => `client,password\n${word},${secret}\nMerlin,Yw72Pn5vSq8c`,
      (word: string) => `client\tpassword\n${word}\t${secret}\n`,
      (word: string) => `| client | password |\n|---|---|\n| ${word} | ${secret} |`,
      (word: string) => `INSERT INTO users (client, password) VALUES ('${word}', '${secret}');`,
      (word: string) => `{"client": "${word}", "password": "${secret}"}`,
      (word: string) => `${word}: password: ${secret}`,
      (word: string) => `DB_CLIENT=${word} DB_PASSWORD=${secret}`,
      (word: string) => `postgres://${word}:${secret}@db.example.com/x`,
      (word: string) => `${word}${KEY} ${KEY}${word}`,
      (word: string) => `${word} 4111 1111 1111 1111 ${word}`,
    ]
    const open: string[] = []
    let finds = 0
    for (const level of ['secrets', 'allPersonal'] as const) {
      for (const word of words) {
        const seed = (table: PlaceholderTable): void => void table.placeholderFor('WORD', word)
        for (const text of texts.map((make) => make(word))) {
          const replaced = byTable(seed)(text)
          // A short word glued to a key is no word of its own.
          if (!replaced.includes('‹WORD_1›')) continue
          const seen = known(level, seed).text(text)
          for (const { start, end } of findValues(replaced, enabledCategories(level), [])) {
            finds += 1
            if (seen.includes(replaced.slice(start, end))) open.push(`${text} -> ${seen}`)
          }
        }
      }
    }
    expect(open).toEqual([])
    // The comparison has something to compare.
    expect(finds).toBeGreaterThan(words.length * texts.length)
  })

  it('finds a short known value beside a longer one it is glued to, as before', () => {
    const text = byTable((table) => {
      table.hide('nightjar')
      table.placeholderFor('PASSWORD', 'ab12')
    })
    expect(text('nightjarab12')).toBe('‹SECRET_1›‹PASSWORD_1›')
  })

  it('leaves the Project’s path and a placeholder already in the text alone', () => {
    const b = known('secrets', (table) => void table.placeholderFor('WORD', 'src'))
    expect(b.text(`PWD_SECRET=${CWD} in src, DB_PASSWORD=‹PASSWORD_7›`)).toBe(`PWD_SECRET=${CWD} in ‹WORD_1›, DB_PASSWORD=‹PASSWORD_7›`)
  })

  it('with Masking off looks for nothing but the values of the table', () => {
    expect(byTable(acme)('DB_PASSWORD=Acme-2024-prod')).toBe('DB_PASSWORD=‹WORD_1›-2024-prod')
  })
})

describe('a secret in the arguments of a tool, by the name it stands under (worfy-polish ticket 437)', () => {
  const PASSWORD = 'kestrel-mews-9'
  const call = (input: unknown): AgentEvent => ({ type: 'tool_use', id: 't1', name: 'mcp__db__connect', input, parentToolUseId: null })
  const inputOf = (settings: () => MaskingSettings | null, input: unknown, seed?: (table: PlaceholderTable) => void) => {
    const b = bench(settings, seed)
    const masker = b.maskers(SESSION)
    const [event] = masker.masked([call(input)], EVENT_SHAPE)
    masker.save()
    return { input: (event as { input: unknown }).input, values: b.values() }
  }
  const secrets = (): MaskingSettings => ({ level: 'secrets' })

  it('hides it in an object, a nested one and an array, and puts it into the table of the Session', () => {
    const { input, values } = inputOf(secrets, {
      user: 'app',
      password: PASSWORD,
      connection: { host: 'db', auth: [{ clientSecret: 'made up, with spaces' }], tokens: [], accessToken: ['first-made-up', 'second-made-up'] },
      env: { STRIPE_KEY: 'made"up\\quoted' },
      headers: { Authorization: 'token made-up-1234' },
      pinPassword: 48151623,
    })
    expect(input).toEqual({
      user: 'app',
      password: '‹PASSWORD_1›',
      connection: { host: 'db', auth: [{ clientSecret: '‹SECRET_1›' }], tokens: [], accessToken: ['‹TOKEN_1›', '‹TOKEN_2›'] },
      env: { STRIPE_KEY: '‹SECRET_2›' },
      headers: { Authorization: '‹TOKEN_3›' },
      pinPassword: '‹PASSWORD_2›',
    })
    expect(Object.values(values)).toEqual([PASSWORD, 'made up, with spaces', 'first-made-up', 'second-made-up', 'made"up\\quoted', 'token made-up-1234', '48151623'])
  })

  it('leaves what is no secret: another name, a reference, an empty or a plain value, a number under another name', () => {
    const input = { url: 'https://example.com', key: 'created_at', primary_key: 'id-1', password: '$DB_PASSWORD', apiKey: '<your key>', token: '', secret: 'none', clientSecret: null, maxTokens: 4096, port: 48151623, pwd: CWD, dryRun: true }
    expect(inputOf(secrets, input)).toEqual({ input, values: {} })
  })

  it('leaves the Project’s path alone under a name of a secret, and hides a longer value that begins with it', () => {
    const { input, values } = inputOf(secrets, { password: CWD, clientSecret: [CWD, `${CWD}/made-up-1`] })
    expect(input).toEqual({ password: CWD, clientSecret: [CWD, '‹SECRET_1›'] })
    expect(values).toEqual({ '‹SECRET_1›': `${CWD}/made-up-1` })
  })

  it.each(['"', "'", '`', '\\', '\n', ' '])('hides a value whole whose first character is %j, which in a text would end it', (mark) => {
    const value = `${mark}x7${mark}kestrel-mews-9`
    const { input, values } = inputOf(secrets, { password: value })
    expect(input).toEqual({ password: '‹PASSWORD_1›' })
    expect(values).toEqual({ '‹PASSWORD_1›': value })
  })

  it('with a value of the table inside, a key inside, or as the table has it', () => {
    const { input } = inputOf(secrets, { password: 'Acme-2024-prod', secret: `prefix ${KEY}`, note: 'Acme', token: 'by-hand-1' }, (table) => {
      table.placeholderFor('WORD', 'Acme')
      table.hide('by-hand-1')
    })
    expect(input).toEqual({ password: '‹PASSWORD_1›', secret: '‹SECRET_2›', note: '‹WORD_1›', token: '‹SECRET_1›' })
  })

  it('hides nothing with Masking off, nor on a level without secrets; a placeholder stays', () => {
    const input = { password: PASSWORD, token: '‹TOKEN_5›' }
    expect(inputOf(() => ({ level: 'off' }), input).input).toEqual(input)
    expect(inputOf(() => ({ level: 'secrets', categories: { secrets: false } }), input).input).toEqual(input)
    expect(inputOf(secrets, input).input).toEqual({ password: '‹PASSWORD_1›', token: '‹TOKEN_5›' })
  })

  describe('a number the detectors know as a text (worfy-polish ticket 482)', () => {
    const CARD = 4111111111111111
    const MOMENT = 1_766_735_580_123
    /** `input` of an MCP call as the driver of each Vendor gives it, for a Linked machine. */
    const shown = (vendor: 'claude' | 'codex', input: unknown, seed?: (table: PlaceholderTable) => void): unknown => {
      const item = { type: 'mcpToolCall', id: 'c1', server: 'db', tool: 'connect', status: 'inProgress', arguments: input } as unknown as ThreadItem
      const event = vendor === 'codex' ? toolUse(item)! : call(input)
      const table = new PlaceholderTable()
      seed?.(table)
      const store = { table: () => table, saveTable: () => undefined }
      return (historyMaskers({ settings: () => ({ level: 'secretsContacts' }), store }, CWD)({ vendor, id: 'session-1' }).masked(event, EVENT_SHAPE) as { input: unknown }).input
    }

    it.each(['claude', 'codex'] as const)('goes as its placeholder on %s, and the rest of the object as it was', (vendor) => {
      expect(shown(vendor, { card: CARD, order: { cards: [CARD, 5555555555554444, 7], paid: true, note: null } })).toEqual({
        card: '\u2039CARD_1\u203a',
        order: { cards: ['\u2039CARD_1\u203a', '\u2039CARD_2\u203a', 7], paid: true, note: null },
      })
      // A phone has no separators as a number: it is known by the table alone, as the same digits in a text are.
      expect(shown(vendor, { phone: 15550100199 }, (table) => void table.placeholderFor('PHONE', '+1 555 010 0199'))).toEqual({ phone: '\u2039PHONE_1\u203a' })
    })

    it.each(['claude', 'codex'] as const)('goes as its placeholder in a list of its own on %s (worfy-polish ticket 487)', (vendor) => {
      expect(shown(vendor, [CARD, 7, [5555555555554444, MOMENT], 'by hand', null])).toEqual(['\u2039CARD_1\u203a', 7, ['\u2039CARD_2\u203a', MOMENT], 'by hand', null])
      // A list under a name of a secret is asked about by that name, few digits or many.
      expect(shown(vendor, [{ password: [4815] }, 4815])).toEqual([{ password: ['\u2039PASSWORD_1\u203a'] }, 4815])
    })

    it.each(['claude', 'codex'] as const)('stays when it is a line, a size, a time or a share on %s', (vendor) => {
      const input = { offset: 1200, limit: 4096, bytes: 5_368_709_120, at: MOMENT, seconds: 1_766_735_580, micros: 1_766_735_580_123_456, ratio: 0.4111111111111111, share: 41.11111111111111, zero: 0, below: -12, rows: [1, 20, 300] }
      expect(shown(vendor, input)).toEqual(input)
      // Not even when the table has the same few digits, from a password or a word of the list.
      expect(shown(vendor, input, (table) => {
        table.placeholderFor('PASSWORD', '4096')
        table.placeholderFor('WORD', '1200')
      })).toEqual(input)
    })

    it('is known by seven digits, and stays when it has a fraction', () => {
      const seed = (table: PlaceholderTable): void => {
        table.placeholderFor('PASSWORD', '4821335')
        table.placeholderFor('PHONE', '+1 555 010 0199')
      }
      expect(shown('claude', { pin: 4821335, amount: 1555010.0199 }, seed)).toEqual({ pin: '\u2039PASSWORD_1\u203a', amount: 1555010.0199 })
    })

    it('stays a number in worfy\u2019s own fields of a record, whatever the table has', () => {
      const event: AgentEvent = { type: 'result', subtype: 'success', isError: false, error: null, text: null, costUsd: 1, durationMs: CARD, numTurns: 1, usage: { inputTokens: CARD, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, terminalReason: null, interrupted: false }
      expect(bench(secrets, (table) => void table.placeholderFor('CARD', String(CARD))).maskers(SESSION).masked(event, EVENT_SHAPE)).toEqual(event)
    })
  })

  it.each(['claude', 'codex'] as const)('a password goes from Markdown and a block of YAML into the table alone, and the next text of a Session on %s hides it (worfy-polish ticket 487)', (vendor) => {
    const b = bench(secrets)
    const masker = b.maskers({ vendor, id: 'session-1' })
    expect(masker.text('**`password`: Tr0u.Kq9**')).toBe('**`password`: \u2039PASSWORD_1\u203a**')
    expect(masker.text('password: |\n  Kq9x.Wm4z"]')).toBe('password: |\n  \u2039PASSWORD_2\u203a"]')
    // A bracket the password opens is not closed by the one of the array.
    expect(masker.text("const rows = ['- **token**: Tr0u[Kq9xWm'],")).toBe("const rows = ['- **token**: \u2039TOKEN_1\u203a'],")
    expect(masker.text('password: |\n  Summer*')).toBe('password: |\n  \u2039PASSWORD_3\u203a')
    masker.save()
    expect(b.maskers({ vendor, id: 'session-1' }).text('login with Tr0u.Kq9, then with Kq9x.Wm4z, Tr0u[Kq9xWm or Summer*')).toBe('login with \u2039PASSWORD_1\u203a, then with \u2039PASSWORD_2\u203a, \u2039TOKEN_1\u203a or \u2039PASSWORD_3\u203a')
  })

  it('does so for a call of an MCP tool from Codex, as its item gives the arguments', () => {
    const item = { type: 'mcpToolCall', id: 'c1', server: 'db', tool: 'connect', status: 'inProgress', arguments: { user: 'app', password: PASSWORD } } as unknown as ThreadItem
    const event = toolUse(item)!
    expect(event.input).toEqual({ user: 'app', password: PASSWORD })
    expect(bench(secrets).maskers(SESSION).masked(event, EVENT_SHAPE).input).toEqual({ user: 'app', password: '‹PASSWORD_1›' })
  })
})
