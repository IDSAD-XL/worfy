// The Masking of the input field in main (worfy-prompt-privacy ticket 06, src/main/agent/session/masking.ts): a paste
// is masked into the Session's table at once, by the Project's settings or by the level the shield's menu chose for
// this message — which never changes the Project's settings; «Mask» on a selection gives it a placeholder of its own;
// «Always mask» puts the value on the Project's own word list; «Send as is» gives the agent the real value of one
// placeholder; and the preview is the text exactly as the driver gets it, the model's line included, written nowhere.
// The keys are put together when the test runs: scripts/check-personal.mjs would see a whole one in the file.
import { describe, expect, it } from 'vitest'
import { MODEL_LINE, SessionMasker, type SessionMasking } from '../../src/main/agent/session/masking'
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
  return { masker: new SessionMasker(deps, 'claude', CWD, undefined), project, words, tables }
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

describe('Always mask', () => {
  it('puts the real value of the placeholder on the own word list of the Project the Session is in', () => {
    const b = bench({ level: 'secrets' })
    b.masker.paste(`key ${KEY}`, null)
    b.masker.alwaysMask('‹API_KEY_1›', null)
    expect(b.words.get(CWD)).toEqual([KEY])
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
  it('gives the agent the real value of that placeholder only', () => {
    const { masker } = bench({ level: 'secretsContacts' })
    const pasted = masker.paste(`key ${KEY} mail ${EMAIL}`, null)
    const sent = masker.message(pasted, [], null, { reveal: ['‹API_KEY_1›'] })
    expect(sent.text).toBe(`key ${KEY} mail ‹EMAIL_1›`)
  })

  it('opens nothing for a placeholder of no value in this Session', () => {
    const { masker } = bench({ level: 'secrets' })
    expect(masker.message('see ‹API_KEY_4›', [], null, { reveal: ['‹API_KEY_4›'] }).text).toBe('see ‹API_KEY_4›')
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
    // What Session.send then gives the driver (deliver: message, then the model line).
    const sent = b.masker.message(typed, [], null)
    expect(b.masker.withModelLine(sent.text, [])).toBe(preview)
  })

  it('follows the shield and Send as is, as the send does', () => {
    const b = bench({ level: 'off' })
    const pasted = b.masker.paste(`key ${KEY}`, null, { level: 'secrets', mode: 'mask' })
    expect(b.masker.preview(pasted, null, { override: { level: 'secrets', mode: 'mask' }, reveal: ['‹API_KEY_1›'] })).toBe(`key ${KEY}`)
    expect(b.masker.preview(`${pasted} ${OTHER_KEY}`, null, { override: { level: 'secrets', mode: 'detect' } })).toBe(`key ‹API_KEY_1› ${OTHER_KEY}`)
  })
})
