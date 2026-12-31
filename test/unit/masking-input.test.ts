// The Masking of the input field in main (worfy-prompt-privacy ticket 06, src/main/agent/session/masking.ts): a paste
// is masked into the Session's table at once, by the Project's settings or by the level the shield's menu chose for
// this message — which never changes the Project's settings; «Mask» on a selection gives it a placeholder of its own;
// «Always mask» puts the value on the Project's own word list; «Send as is» gives the agent the real value of one
// placeholder; and the preview is the text exactly as the driver gets it, the model's line included, written nowhere.
// The keys are put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { describe, expect, it, vi } from 'vitest'
import { HistoryMasker, MaskingUnreadable, MODEL_LINE, SessionMasker, type SessionMasking } from '../../src/main/agent/session/masking'
import type { MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'

/** A GitHub token of the right shape, made up. */
const KEY = `gh${'p'}_${'q7W8e9R0'.repeat(5).slice(0, 36)}`
/** A second one, made up the same way. */
const OTHER_KEY = `gh${'p'}_${'z1X2c3V4'.repeat(5).slice(0, 36)}`
const EMAIL = 'anna.made-up@example.com'
const CWD = '/projects/demo'

interface Bench {
  masker: SessionMasker
  deps: SessionMasking
  /** The Project's settings as the test set them; the masker never writes them. */
  project: MaskingSettings
  /** The own word lists written through addOwnWord, by cwd. */
  words: Map<string, string[]>
  /** The table the store keeps, by the Vendor's id of the Session. */
  tables: Map<string, PlaceholderTable>
}

function bench(project: MaskingSettings, options: { addOwnWord?: boolean } = {}): Bench {
  const tables = new Map<string, PlaceholderTable>()
  const words = new Map<string, string[]>()
  const deps: SessionMasking = {
    settings: () => project,
    store: {
      table: ({ id }) => PlaceholderTable.restore((tables.get(id) ?? new PlaceholderTable()).snapshot()),
      saveTable: ({ id }, table) => void tables.set(id, PlaceholderTable.restore(table.snapshot())),
    },
    copiesDir: '/nowhere',
    ...(options.addOwnWord === false ? {} : { addOwnWord: (cwd: string, word: string) => void words.set(cwd, [...(words.get(cwd) ?? []), word]) }),
  }
  return { masker: new SessionMasker(deps, 'claude', CWD, undefined), deps, project, words, tables }
}

describe('a paste into the input field', () => {
  it('is masked into the Session table at once, and Session.send gives the agent the same placeholder', () => {
    const { masker } = bench({ level: 'secrets' })
    const pasted = masker.paste(`error: token ${KEY} refused`, null)
    expect(pasted).toBe('error: token ‹API_KEY_1› refused')
    expect(pasted).not.toContain(KEY)
    expect(masker.values(null)).toEqual({ '‹API_KEY_1›': KEY })
    // The message holds the placeholder already: the agent gets it as it is.
    expect(masker.message(`look: ${pasted}`, [], null).text).toBe('look: error: token ‹API_KEY_1› refused')
  })

  it('takes the level the shield chose for it and leaves the Project setting as it was', () => {
    const b = bench({ level: 'off', mode: 'mask' })
    const before = structuredClone(b.project)
    const pasted = b.masker.paste(`mail ${EMAIL} key ${KEY}`, null, { level: 'secretsContacts', mode: 'mask' })
    expect(pasted).toBe('mail ‹EMAIL_1› key ‹API_KEY_1›')
    expect(b.project).toEqual(before)
    expect(b.masker.projectSettings()).toEqual({ level: 'off', mode: 'mask' })
    // The next message without the shield's choice goes by the Project setting: off, the key as it is.
    expect(b.masker.message(`again ${OTHER_KEY}`, [], null).text).toBe(`again ${OTHER_KEY}`)
  })

  it('keeps the text in Detect only and with Masking off', () => {
    expect(bench({ level: 'secrets', mode: 'detect' }).masker.paste(`key ${KEY}`, null)).toBe(`key ${KEY}`)
    expect(bench({ level: 'off' }).masker.paste(`key ${KEY}`, null)).toBe(`key ${KEY}`)
  })

  it('goes into the table of the Vendor id once the Session knows it', () => {
    const b = bench({ level: 'secrets' })
    b.masker.paste(`key ${KEY}`, 'vendor-1')
    expect(b.tables.get('vendor-1')?.valueOf('‹API_KEY_1›')).toBe(KEY)
  })

  it('notes what stands after a password as its rest: a Linked machine reads the same text elsewhere (worfy-polish ticket 459)', () => {
    const b = bench({ level: 'secrets' })
    const password = ['Tr0uKq', 'N9wXe2'].join('')
    const line = `DB_PASSWORD=${password},production`
    const pasted = 'DB_PASSWORD=‹PASSWORD_1›‹PASSWORD_2›'
    expect(b.masker.paste(line, 'vendor-1')).toBe(pasted)
    const history = new HistoryMasker(b.deps.store, { vendor: 'claude', id: 'vendor-1' }, CWD, { level: 'secrets' })
    expect(history.text('the job ,production is up')).toBe('the job ,production is up')
    expect(history.text(line)).toBe(pasted)
  })
})

describe('Mask on a selection', () => {
  it('gives the piece a placeholder of its own, kept for the Session, whatever the level', () => {
    const { masker } = bench({ level: 'off' })
    const placeholder = masker.maskPiece('Project Nightjar', null)
    expect(placeholder).toBe('‹SECRET_1›')
    expect(masker.maskPiece('Project Nightjar', null)).toBe(placeholder)
    expect(masker.values(null)).toEqual({ [placeholder]: 'Project Nightjar' })
  })
})

describe('one placeholder for a value masked by hand and by the own words (worfy-polish ticket 311)', () => {
  it('«Mask», then «Always mask»: the detector of the own words gives the placeholder the piece has, in any case, after a restart too', () => {
    const b = bench({ level: 'secrets', ownWords: [] })
    const placeholder = b.masker.maskPiece('Zorblax  Ltd', 'vendor-1')
    b.masker.alwaysMask(placeholder, 'vendor-1')
    b.project.ownWords = b.words.get(CWD)!
    expect(b.masker.message('ask Zorblax  Ltd or zorblax ltd', [], 'vendor-1').text).toBe('ask ‹SECRET_1› or ‹SECRET_1›')
    expect(b.masker.values('vendor-1')).toEqual({ '‹SECRET_1›': 'Zorblax  Ltd' })
    // The table is read back from the store each time; a second Session of the conversation reads the same one.
    // The field may send this spelling as is, so it has one of its own there; the model gets the first one.
    const pasted = b.masker.paste('ZORBLAX LTD', 'vendor-1')
    expect(pasted).toBe('‹WORD_1›')
    expect(b.masker.message(pasted, [], 'vendor-1').text).toBe('‹SECRET_1›')
  })

  it('a word masked by the own words first keeps its placeholder when a selection of it is masked by hand', () => {
    const { masker } = bench({ level: 'secretsContacts', ownWords: ['Zorblax'] })
    expect(masker.message(`ask Zorblax at ${EMAIL}`, [], null).text).toBe('ask ‹WORD_1› at ‹EMAIL_1›')
    expect(masker.maskPiece('Zorblax', null)).toBe('‹WORD_1›')
    expect(masker.maskPiece(EMAIL, null)).toBe('‹EMAIL_1›')
    // Another letter case may be another secret: the piece must come back as it was selected.
    expect(masker.maskPiece('ZORBLAX', null)).toBe('‹SECRET_1›')
    // Both names were given to the model: the own word keeps the one it had.
    expect(masker.message('zorblax', [], null).text).toBe('‹WORD_1›')
  })

  it('values of other kinds stay apart: a password or a key that is an own word too has a placeholder of each kind', () => {
    const { masker } = bench({ level: 'secrets', ownWords: ['Zorblax77'] })
    expect(masker.message('DB_PASSWORD=Zorblax77', [], null).text).toBe('DB_PASSWORD=‹PASSWORD_1›')
    expect(masker.message('ask Zorblax77', [], null).text).toBe('ask ‹WORD_1›')
  })
})

describe('Always mask', () => {
  it('puts the real value of the placeholder on the own word list of the Project the Session is in', () => {
    const b = bench({ level: 'secrets' })
    b.masker.paste(`key ${KEY}`, null)
    b.masker.alwaysMask('‹API_KEY_1›', null)
    expect(b.words.get(CWD)).toEqual([KEY])
  })

  it('looks for the word in every text of the Session from then on, a plain word a detector found too (worfy-polish ticket 512)', () => {
    const b = bench({ level: 'secrets' })
    // A Linked machine reads the history with the list as it was before: the table alone knows the word.
    const read = (text: string): string => new HistoryMasker(b.deps.store, { vendor: 'claude', id: 'vendor-1' }, CWD, { level: 'secrets' }).text(text)
    b.masker.paste("API_KEY='meadow'", 'vendor-1')
    expect(read('in the meadow')).toBe('in the meadow')
    b.masker.alwaysMask('‹SECRET_1›', 'vendor-1')
    expect(read('in the meadow')).toBe('in the ‹SECRET_1›')
  })

  it('puts the word on the list also when the table cannot be saved, and the log names no value (worfy-polish ticket 512)', () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const b = bench({ level: 'secrets' })
      b.masker.paste("API_KEY='meadow'", 'vendor-1')
      b.deps.store.saveTable = () => {
        throw new Error('ENOSPC')
      }
      b.masker.alwaysMask('‹SECRET_1›', 'vendor-1')
      expect(b.words.get(CWD)).toEqual(['meadow'])
      expect(warned).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(warned.mock.calls)).not.toContain('meadow')
    } finally {
      warned.mockRestore()
    }
  })

  it('refuses a placeholder that is not of this Session, and a Session outside a Project', () => {
    const b = bench({ level: 'secrets' })
    expect(() => b.masker.alwaysMask('‹API_KEY_9›', null)).toThrow(/not a masked value of this Session/u)
    expect(b.words.size).toBe(0)
    const outside = bench({ level: 'secrets' }, { addOwnWord: false })
    outside.masker.paste(`key ${KEY}`, null)
    expect(() => outside.masker.alwaysMask('‹API_KEY_1›', null)).toThrow(/no own word list/u)
  })
})

describe('Send as is', () => {
  it('gives the driver the real value of that placeholder only; the masked message keeps the placeholder', () => {
    const { masker } = bench({ level: 'secretsContacts' })
    const pasted = masker.paste(`key ${KEY} mail ${EMAIL}`, null)
    const sent = masker.message(pasted, [], null, { reveal: ['‹API_KEY_1›'] })
    expect(sent.text).toBe('key ‹API_KEY_1› mail ‹EMAIL_1›')
    expect(masker.forDriver(sent.text, [], null, { reveal: ['‹API_KEY_1›'], maskedIn: { masker, id: null } })).toBe(`key ${KEY} mail ‹EMAIL_1›\n\n${MODEL_LINE}`)
  })

  it('gives the driver and the preview the value byte for byte, its `$` signs included', () => {
    // String.prototype.replaceAll reads `$$`, `$&`, `` $` `` and `$'` in a replacement string as patterns.
    const { masker } = bench({ level: 'secrets' })
    const value = 'pa$$w$&rd'
    const placeholder = masker.maskPiece(value, null)
    const choice = { reveal: [placeholder] }
    const sent = masker.message(`login ${placeholder} now`, [], null, choice)
    expect(sent.text).toBe(`login ${placeholder} now`)
    const driver = masker.forDriver(sent.text, [], null, { ...choice, maskedIn: { masker, id: null } })
    // Its only placeholder goes as it is, so no model line follows.
    expect(driver).toBe(`login ${value} now`)
    expect(masker.preview(`login ${placeholder} now`, null, choice)).toBe(driver)
  })

  it('opens nothing for a placeholder of no value in this Session', () => {
    const { masker } = bench({ level: 'secrets' })
    expect(masker.forDriver('see ‹API_KEY_4›', [], null, { reveal: ['‹API_KEY_4›'], maskedIn: { masker, id: null } })).toBe(`see ‹API_KEY_4›\n\n${MODEL_LINE}`)
  })

  it("opens only by the table the message was masked by: another Session's table, or none named, opens nothing", () => {
    const first = bench({ level: 'secrets' })
    const pasted = first.masker.paste(`key ${KEY}`, 'conversation-1')
    const next = bench({ level: 'secrets' })
    expect(next.masker.paste(`old ${OTHER_KEY}`, 'conversation-2')).toBe('old ‹API_KEY_1›')
    const reveal = ['‹API_KEY_1›']
    // A fresh Session took the queue over: its table is under another id.
    expect(next.masker.forDriver(pasted, [], 'conversation-2', { reveal, maskedIn: { masker: first.masker, id: 'conversation-1' } })).not.toContain(OTHER_KEY)
    expect(next.masker.forDriver(pasted, [], 'conversation-2', { reveal })).not.toContain(OTHER_KEY)
    // A Session that resumes the same conversation reads the same table of the store.
    expect(next.masker.forDriver(pasted, [], 'conversation-2', { reveal, maskedIn: { masker: first.masker, id: 'conversation-2' } })).toContain(OTHER_KEY)
    // The masker's own table follows the Session's ids: masked while the id was unknown, sent once it is known.
    const own = bench({ level: 'secrets' })
    const early = own.masker.paste(`key ${KEY}`, null)
    own.masker.rekey('conversation-3')
    expect(own.masker.forDriver(early, [], 'conversation-3', { reveal, maskedIn: { masker: own.masker, id: null } })).toContain(KEY)
  })

  it('opens the value with Masking off too: the placeholder came from the paste', () => {
    const b = bench({ level: 'secrets' })
    const pasted = b.masker.paste(`key ${KEY}`, null)
    b.project.level = 'off'
    expect(b.masker.message(pasted, [], null, { reveal: ['‹API_KEY_1›'] }).text).toBe('key ‹API_KEY_1›')
    expect(b.masker.forDriver(pasted, [], null, { reveal: ['‹API_KEY_1›'], maskedIn: { masker: b.masker, id: null } })).toBe(`key ${KEY}`)
  })
})

describe('Send as is and Insert as is give each spelling as it stood in the text (worfy-polish ticket 427)', () => {
  const card = ['4111', '1111', '1111', '1111']
  const phone = ['+44', '20', '7946', '0958']
  const CASES: [string, MaskingSettings, string[]][] = [
    ['an own word in three letter cases', { level: 'secrets', ownWords: ['zorblax'] }, ['Zorblax', 'zorblax', 'ZORBLAX']],
    ['an email in two letter cases', { level: 'secretsContacts' }, ['Anna.Made-Up@Example.com', EMAIL]],
    ['a card number with other separators', { level: 'allPersonal' }, [card.join(' '), card.join('-'), card.join('')]],
    ['a phone number with other separators', { level: 'allPersonal' }, [phone.join(' '), phone.join('-')]],
  ]
  const textOf = (spellings: string[]): string => spellings.map((each, index) => `line ${'abc'[index]!}: ${each};`).join('\n')
  const placeholders = (text: string): string[] => text.match(/‹[A-Z_]+_\d+›/gu) ?? []

  it.each(CASES)('%s: the agent and the preview get the text as it was pasted', (_what, project, spellings) => {
    const b = bench(project)
    const text = textOf(spellings)
    const pasted = b.masker.paste(text, 'vendor-1')
    for (const each of spellings) expect(pasted).not.toContain(each)
    const choice = { reveal: placeholders(pasted) }
    expect(b.masker.preview(pasted, 'vendor-1', choice)).toBe(text)
    const sent = b.masker.message(pasted, [], 'vendor-1', choice)
    // worfy's own copy of the message, its queue and its events, stays masked.
    for (const each of spellings) expect(sent.text).not.toContain(each)
    expect(b.masker.forDriver(sent.text, [], 'vendor-1', { ...choice, maskedIn: { masker: b.masker, id: 'vendor-1' } })).toBe(text)
  })

  it.each(CASES)('%s: left masked, the model knows it as one value', (_what, project, spellings) => {
    const b = bench(project)
    const pasted = b.masker.paste(textOf(spellings), 'vendor-1')
    const sent = b.masker.message(pasted, [], 'vendor-1').text
    expect(placeholders(sent)).toHaveLength(spellings.length)
    expect(new Set(placeholders(sent)).size).toBe(1)
    expect(b.masker.preview(pasted, 'vendor-1')).toBe(`${sent}\n\n${MODEL_LINE}`)
    // The table read back from the store, as after a restart, says the same, and so does a text typed by hand.
    const later = b.masker.message(`${pasted}\n${textOf(spellings)}`, [], 'vendor-1').text
    expect(new Set(placeholders(later))).toEqual(new Set(placeholders(sent)))
  })

  it.each(['‹WORD_1›', '‹WORD_2›'])('chosen on one spelling, %s, it opens the value in every spelling and nothing else; what is typed beside it too', (chosen) => {
    const b = bench({ level: 'secrets', ownWords: ['zorblax', 'Nightjar'] })
    const pasted = b.masker.paste('Zorblax and ZORBLAX and Nightjar', null)
    expect(pasted).toBe('‹WORD_1› and ‹WORD_2› and ‹WORD_3›')
    const typed = `${pasted}, then zorblax`
    const reveal = [chosen]
    const preview = b.masker.preview(typed, null, { reveal })
    expect(preview).toBe(`Zorblax and ZORBLAX and ‹WORD_3›, then zorblax\n\n${MODEL_LINE}`)
    const sent = b.masker.message(typed, [], null, { reveal })
    expect(sent.text).not.toMatch(/zorblax/iu)
    expect(b.masker.forDriver(sent.text, [], null, { reveal, maskedIn: { masker: b.masker, id: null } })).toBe(preview)
  })

  it('with Masking off by the time it goes, the model still knows a value left closed by one placeholder', () => {
    const b = bench({ level: 'secrets', ownWords: ['zorblax'] })
    const pasted = b.masker.paste('Zorblax ZORBLAX', null)
    b.project.level = 'off'
    expect(b.masker.message(pasted, [], null).text).toBe('‹WORD_1› ‹WORD_1›')
    expect(b.masker.message(pasted, [], null, { reveal: ['‹WORD_1›'] }).text).toBe(pasted)
  })

  it('the review sheet shows the placeholder the model gets, and numbers the next value as the paste does', () => {
    const b = bench({ level: 'secrets', ownWords: ['zorblax', 'Nightjar'] })
    const text = 'Zorblax ZORBLAX Nightjar'
    expect(b.masker.review(text, null, ['ownWords']).planned.map((each) => each.placeholder)).toEqual(['‹WORD_1›', '‹WORD_1›', '‹WORD_3›'])
    const pasted = b.masker.paste(text, null, { level: 'off', categories: { ownWords: true }, mode: 'mask' })
    expect(b.masker.message(pasted, [], null).text).toBe('‹WORD_1› ‹WORD_1› ‹WORD_3›')
  })
})

describe('the line for the model in another conversation (worfy-polish ticket 427)', () => {
  it('the first id of a Session gives no second line, another one does, and the id it had already does not', () => {
    const { masker } = bench({ level: 'secrets' })
    const text = masker.message(`key ${KEY}`, [], null).text
    expect(masker.forDriver(text, [], null)).toContain(MODEL_LINE)
    masker.turnBegan(null)
    masker.rekey('conversation-1')
    expect(masker.forDriver(text, [], 'conversation-1')).toBe(text)
    masker.turnBegan('conversation-1')
    expect(masker.forDriver(text, [], 'conversation-1')).toBe(text)
    masker.turnBegan('conversation-1', true)
    masker.rekey('conversation-2')
    expect(masker.forDriver(text, [], 'conversation-2')).toBe(`${text}\n\n${MODEL_LINE}`)
    masker.turnBegan('conversation-2')
    expect(masker.forDriver(text, [], 'conversation-2')).toBe(text)
  })
})

describe('settings that cannot be read (worfy-polish ticket 427)', () => {
  function broken(): Bench & { mend(): void } {
    const b = bench({ level: 'secrets', ownWords: ['Kestrel'] })
    const spy = vi.spyOn(b.deps, 'settings').mockImplementation(() => {
      throw new Error('settings.json cannot be read')
    })
    return { ...b, mend: () => spy.mockRestore() }
  }

  it('refuse the message, the preview and an answer with the reason; a paste stays in the field as it is', () => {
    const b = broken()
    const refused = 'Not sent: worfy could not read the Masking settings of the Project: settings.json cannot be read'
    const text = `ask Kestrel ${KEY}`
    for (const go of [() => b.masker.message(text, [], null), () => b.masker.preview(text, null), () => b.masker.answer(text, null)]) {
      expect(go).toThrow(MaskingUnreadable)
      expect(go).toThrow(refused)
      // The refusal is shown and logged: no value of the text in it.
      expect(go).not.toThrow(KEY)
    }
    expect(b.masker.paste(text, null)).toBe(text)
    expect(b.masker.unreadable()).toBe(refused)
    b.mend()
    expect(b.masker.unreadable()).toBeNull()
    expect(b.masker.message(text, [], null).text).toBe('ask ‹WORD_1› ‹API_KEY_1›')
  })

  it('the level the person chose goes when it needs no own words, which cannot be read; else it is refused too', () => {
    const { masker } = broken()
    const text = `ask Kestrel ${KEY}`
    expect(masker.message(text, [], null, { override: { level: 'off', mode: 'mask' } }).text).toBe(text)
    expect(masker.message(text, [], null, { override: { level: 'secrets', mode: 'detect' } }).text).toBe(text)
    expect(() => masker.message(text, [], null, { override: { level: 'secrets', mode: 'mask' } })).toThrow(MaskingUnreadable)
  })
})

describe('Preview for the model', () => {
  it('is the text as the driver gets it, the model line included, and writes nothing into the table', () => {
    const b = bench({ level: 'secrets' })
    const pasted = b.masker.paste(`key ${KEY}`, null)
    const typed = `${pasted} and typed ${OTHER_KEY}`
    const before = b.masker.values(null)
    const preview = b.masker.preview(typed, null)
    expect(preview).toBe(`key ‹API_KEY_1› and typed ‹API_KEY_2›\n\n${MODEL_LINE}`)
    expect(b.masker.values(null)).toEqual(before)
    // What Session.send then gives the driver (deliver: message, then forDriver).
    const sent = b.masker.message(typed, [], null)
    expect(b.masker.forDriver(sent.text, [], null)).toBe(preview)
  })

  it('follows the shield and Send as is, as the send does: the shield at Secrets in a Project with Masking off gives the model line', () => {
    const b = bench({ level: 'off' })
    const shield = { level: 'secrets', mode: 'mask' } as const
    const pasted = b.masker.paste(`key ${KEY} and ${OTHER_KEY}`, null, shield)
    const choice = { override: shield, reveal: ['‹API_KEY_1›'] }
    const preview = b.masker.preview(pasted, null, choice)
    expect(preview).toBe(`key ${KEY} and ‹API_KEY_2›\n\n${MODEL_LINE}`)
    expect(b.masker.preview(`${pasted} ${EMAIL}`, null, { override: { level: 'secrets', mode: 'detect' } })).toBe(`key ‹API_KEY_1› and ‹API_KEY_2› ${EMAIL}\n\n${MODEL_LINE}`)
    // Without the shield the Project's Masking is off: no line.
    expect(b.masker.preview(pasted, null)).toBe(pasted)
    const sent = b.masker.message(pasted, [], null, choice)
    expect(b.masker.forDriver(sent.text, [], null, { ...choice, maskedIn: { masker: b.masker, id: null } })).toBe(preview)
  })

  it('a message all of whose placeholders go as they are gets no model line, and the line waits for the next masked one', () => {
    const b = bench({ level: 'secrets' })
    const pasted = b.masker.paste(`key ${KEY}`, null)
    expect(b.masker.forDriver(pasted, [], null, { reveal: ['‹API_KEY_1›'], maskedIn: { masker: b.masker, id: null } })).toBe(`key ${KEY}`)
    expect(b.masker.forDriver(pasted, [], null)).toBe(`${pasted}\n\n${MODEL_LINE}`)
  })
})

describe('the review sheet of a long paste (worfy-prompt-privacy ticket 07)', () => {
  it('finds the values of every category with their places, and plans the placeholders of the chosen ones, writing nothing', () => {
    const b = bench({ level: 'secrets', ownWords: ['Nightjar'] })
    b.masker.paste(`old ${OTHER_KEY}`, null)
    const before = b.masker.values(null)
    const text = `ask Nightjar: key ${KEY} for ${EMAIL} in ${CWD}`
    const review = b.masker.review(text, null, ['contacts', 'ownWords'])
    const at = (value: string) => ({ start: text.indexOf(value), end: text.indexOf(value) + value.length })
    // Every category, the Project's own words included; the Project's own folder is kept, as the send keeps it.
    expect(review.found).toEqual([
      { ...at('Nightjar'), category: 'ownWords' },
      { ...at(KEY), category: 'secrets' },
      { ...at(EMAIL), category: 'contacts' },
    ])
    // The chosen categories only, numbered after what the table holds: the paste then gives the same placeholders.
    expect(review.planned).toEqual([
      { ...at('Nightjar'), category: 'ownWords', placeholder: '‹WORD_1›' },
      { ...at(EMAIL), category: 'contacts', placeholder: '‹EMAIL_1›' },
    ])
    expect(b.masker.values(null)).toEqual(before)
    const override = { level: 'off', categories: { contacts: true, ownWords: true }, mode: 'mask' } as const
    expect(b.masker.paste(text, null, override)).toBe(`ask ‹WORD_1›: key ${KEY} for ‹EMAIL_1› in ${CWD}`)
  })

  it('plans nothing when no category is chosen, and still finds', () => {
    const b = bench({ level: 'secrets' })
    const review = b.masker.review(`key ${KEY}`, null, [])
    expect(review.planned).toEqual([])
    expect(review.found).toEqual([{ start: 4, end: 4 + KEY.length, category: 'secrets' }])
  })
})
