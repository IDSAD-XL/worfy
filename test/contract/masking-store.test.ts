// The store of Masking (worfy-prompt-privacy ticket 04): the table "placeholder → value" of each Session and the
// Project's own word list, in one file of worfy's data folder, 0600 in a 0700 folder, as the link's secrets
// (src/main/link/secrets.ts). A new store over the same file stands for a restart of worfy. A table goes when its
// Session has no history left: Claude Code deleted its transcript (cleanupPeriodDays), Codex its rollout. Real
// folders under the system's temporary folder, made-up values only; no Electron, no real Claude or Codex home.
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { historyMaskers, MODEL_LINE, SessionMasker } from '../../src/main/agent/session/masking'
import { FileSecretStore } from '../../src/main/link/secrets'
import { maskText, type MaskingSettings } from '../../src/shared/masking/engine'
import { PlaceholderTable } from '../../src/shared/masking/placeholders'
import { MaskingStore, maskingFile, SHOWN_SESSIONS, sessionHistoryLeft, type MaskedSession } from '../../src/main/masking/store'
import { readProjectSettings, writeProjectSettings } from '../../src/main/projects/settings'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { removeTestTree } from '../remove'

const EMAIL = 'anna.made-up@example.com'
const OTHER_EMAIL = 'boris.made-up@example.org'
const WORD = 'Zorblax Industries'

const CLAUDE_SESSION: MaskedSession = { vendor: 'claude', id: '0d6f4c9e-1111-4222-8333-944455556666' }
const CODEX_SESSION: MaskedSession = { vendor: 'codex', id: '019a0b1c-2d3e-7f40-8152-6374a5b6c7d8' }

/** The files under `dir` whose text holds `text`, relative to `dir`. */
function filesHolding(dir: string, text: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    if (readFileSync(path, 'utf8').includes(text)) out.push(relative(dir, path))
  }
  return out.sort()
}

const sha = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')

let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-masking-store-')))
})

afterEach(() => {
  removeTestTree(root)
})

describe('the table of a Session', () => {
  it('is written to the file and read again by a new store after a restart; the file is 0600 in a 0700 folder', () => {
    const data = join(root, 'data')
    const store = new MaskingStore(maskingFile(data))
    const table = store.table(CLAUDE_SESSION)
    // A placeholder of an older Session stood in the text: no value of this one may take its number.
    const first = maskText(`mail ${EMAIL} and ‹EMAIL_2›`, { level: 'secretsContacts' }, table)
    expect(first.text).toBe('mail ‹EMAIL_1› and ‹EMAIL_2›')
    store.saveTable(CLAUDE_SESSION, table)

    const file = maskingFile(data)
    if (process.platform !== 'win32') {
      // On Windows a file has no POSIX mode: the folder is the user's own AppData (link-pairing.test.ts does the same).
      expect(statSync(file).mode & 0o777).toBe(0o600)
      expect(statSync(join(data, 'masking')).mode & 0o777).toBe(0o700)
    }

    const again = new MaskingStore(maskingFile(data)).table(CLAUDE_SESSION)
    expect(again.valueOf('‹EMAIL_1›')).toBe(EMAIL)
    // The same value keeps its placeholder after the restart, a new one takes the next number free of the foreign one.
    expect(maskText(`again ${EMAIL.toUpperCase()}, now ${OTHER_EMAIL}`, { level: 'secretsContacts' }, again).text).toBe('again ‹EMAIL_1›, now ‹EMAIL_3›')
    expect(again.valueOf('‹EMAIL_2›')).toBeUndefined()
    expect(new MaskingStore(maskingFile(data)).table(CODEX_SESSION).valueOf('‹EMAIL_1›')).toBeUndefined()
  })

  it('gives one map of the values while they are the same, a new one when they change, and none once the table is gone (worfy-polish ticket 524)', () => {
    let now = 1
    const store = new MaskingStore(maskingFile(root), { now: () => now++ })
    const save = (session: MaskedSession, value: string): void => {
      const table = store.table(session)
      table.placeholderFor('EMAIL', value)
      store.saveTable(session, table)
    }
    save(CLAUDE_SESSION, EMAIL)
    const first = store.values(CLAUDE_SESSION)
    expect([...first]).toEqual([['‹EMAIL_1›', EMAIL]])
    // Saved anew with the same values, as each message does.
    save(CLAUDE_SESSION, EMAIL)
    expect(store.values(CLAUDE_SESSION)).toBe(first)
    save(CLAUDE_SESSION, OTHER_EMAIL)
    const second = store.values(CLAUDE_SESSION)
    expect([...second]).toEqual([['‹EMAIL_1›', EMAIL], ['‹EMAIL_2›', OTHER_EMAIL]])
    store.dropTable(CLAUDE_SESSION)
    // Gone at once, not at the next question: a table of the same values made in between has a map of its own.
    save(CLAUDE_SESSION, EMAIL)
    save(CLAUDE_SESSION, OTHER_EMAIL)
    const again = store.values(CLAUDE_SESSION)
    expect([...again]).toEqual([...second])
    expect(again).not.toBe(second)
    // The Sessions asked last keep theirs: with one Session more than that, the one asked longest ago does not.
    const others = Array.from({ length: SHOWN_SESSIONS }, (_, at): MaskedSession => ({ vendor: 'codex', id: `thread-${at}` }))
    for (const other of others) save(other, EMAIL)
    for (const other of others.slice(1)) store.values(other)
    expect(store.values(CLAUDE_SESSION)).toBe(again)
    store.values(others[0]!)
    expect(store.values(CLAUDE_SESSION)).toBe(again)
    for (const other of others) store.values(other)
    expect(store.values(CLAUDE_SESSION)).not.toBe(again)
    store.dropTable(CLAUDE_SESSION)
    expect(store.values(CLAUDE_SESSION).size).toBe(0)
  })

  it('says after a restart which values only followed another one, and reads a table saved before as one of whole values (worfy-polish ticket 459)', () => {
    const password = ['Tr0uKq', 'N9wXe2'].join('')
    const settings = { level: 'secrets' } as const
    const store = new MaskingStore(maskingFile(root))
    const table = store.table(CLAUDE_SESSION)
    maskText(`DB_PASSWORD=${password}|production`, settings, table)
    store.saveTable(CLAUDE_SESSION, table)
    const read = (from: MaskingStore): string => historyMaskers({ settings: () => settings, store: from }, '/projects/demo')(CLAUDE_SESSION).text(`the job |production is up; ${password}|production`)
    const again = new MaskingStore(maskingFile(root))
    expect(again.table(CLAUDE_SESSION).snapshot()).toEqual(table.snapshot())
    expect(read(again)).toBe('the job |production is up; ‹PASSWORD_1›‹PASSWORD_2›')

    const word = again.table(CLAUDE_SESSION)
    maskText('DB_PASS=kestrel\nX_KEY=kestrel', settings, word)
    again.saveTable(CLAUDE_SESSION, word)
    expect(new MaskingStore(maskingFile(root)).table(CLAUDE_SESSION).snapshot().sought).toEqual(['‹PASSWORD_3›'])

    const { values, foreign } = table.snapshot()
    again.saveTable(CLAUDE_SESSION, PlaceholderTable.restore({ values, foreign }))
    expect(read(new MaskingStore(maskingFile(root)))).toBe('the job ‹PASSWORD_2› is up; ‹PASSWORD_1›‹PASSWORD_2›')
  })

  /** `text` of the history of CLAUDE_SESSION as a Linked machine reads it from the tables of `store`. */
  const linked = (store: MaskingStore, text: string): string => {
    const masker = historyMaskers({ settings: () => ({ level: 'secrets' }), store }, '/projects/demo')(CLAUDE_SESSION)
    const shown = masker.text(text)
    masker.save()
    return shown
  }

  it('says after a restart which plain words a person hid: those are looked for, one a detector found is not (worfy-polish ticket 512)', () => {
    const store = new MaskingStore(maskingFile(root))
    const masker = new SessionMasker({ settings: () => ({ level: 'secrets' }), store, copiesDir: join(root, 'masked') }, 'claude', '/projects/demo', CLAUDE_SESSION.id)
    masker.paste("API_KEY='meadow'", CLAUDE_SESSION.id)
    // A word secrets are called by among them: a person chose it.
    expect(masker.maskPiece('sunshine', CLAUDE_SESSION.id)).toBe('‹SECRET_2›')
    expect(masker.maskPiece('access', CLAUDE_SESSION.id)).toBe('‹SECRET_3›')
    const again = new MaskingStore(maskingFile(root))
    expect(again.table(CLAUDE_SESSION).snapshot().byHand).toEqual(['‹SECRET_2›', '‹SECRET_3›'])
    expect(linked(again, 'Full access, sunshine in the meadow')).toBe('Full ‹SECRET_3›, ‹SECRET_2› in the meadow')
  })

  it('of a worfy before ticket 512 stops hiding `access` at once, hides `sunshine` as before, and gives both values back', () => {
    // The file as worfy 0.4 wrote it: `access`, `meadow` and `battery` were found by the detectors, `sunshine` hidden by hand.
    const file = maskingFile(root)
    mkdirSync(join(root, 'masking'), { recursive: true })
    const table = '{"version":1,"values":{"‹SECRET_1›":"access","‹SECRET_2›":"meadow","‹PASSWORD_1›":"battery","‹SECRET_3›":"sunshine"},"foreign":[],"savedAt":1800000000000,"lineDue":true}'
    writeFileSync(file, JSON.stringify({ version: 1, secrets: { [`table:claude:${CLAUDE_SESSION.id}`]: table } }, null, 2))
    const text = 'Full access, sunshine in the meadow, a battery'
    // Nothing tells `meadow` from a word hidden by hand there, so it stays hidden.
    const hidden = 'Full access, ‹SECRET_3› in the ‹SECRET_2›, a battery'
    expect(linked(new MaskingStore(file), text)).toBe(hidden)
    const read = new MaskingStore(file).table(CLAUDE_SESSION)
    expect(read.valueOf('‹SECRET_1›')).toBe('access')
    expect(read.valueOf('‹SECRET_3›')).toBe('sunshine')

    // Saved by this version with a new find, and read after a restart: the same, and the new word stays.
    expect(linked(new MaskingStore(file), "API_KEY='orchard'")).toBe("API_KEY='‹SECRET_4›'")
    const saved = new MaskingStore(file)
    expect(saved.table(CLAUDE_SESSION).snapshot().byHand).toEqual(['‹SECRET_2›', '‹SECRET_3›'])
    expect(linked(saved, `${text}, an orchard`)).toBe(`${hidden}, an orchard`)
    expect(saved.table(CLAUDE_SESSION).valueOf('‹SECRET_1›')).toBe('access')
  })

  it('of a worfy before ticket 512 hides a password that reads as a name of code as before', () => {
    // As worfy 0.4 wrote it, after `DB_PASSWORD=…` for each: base looked for all four.
    const passwords = ['my_staging_db_password', 'correct_horse_battery_staple_key', 'summer_pass', 'HUNTER_KEY']
    const file = maskingFile(root)
    mkdirSync(join(root, 'masking'), { recursive: true })
    const table = '{"version":1,"values":{"‹PASSWORD_1›":"my_staging_db_password","‹PASSWORD_2›":"correct_horse_battery_staple_key","‹PASSWORD_3›":"summer_pass","‹PASSWORD_4›":"HUNTER_KEY"},"foreign":[],"savedAt":1800000000000,"lineDue":true}'
    writeFileSync(file, JSON.stringify({ version: 1, secrets: { [`table:claude:${CLAUDE_SESSION.id}`]: table } }, null, 2))
    expect(linked(new MaskingStore(file), `try ${passwords.join(' or ')} now`)).toBe('try ‹PASSWORD_1› or ‹PASSWORD_2› or ‹PASSWORD_3› or ‹PASSWORD_4› now')
  })

  it('of one Session is apart from the table of another, and a Session with no table gets an empty one', () => {
    const store = new MaskingStore(maskingFile(root))
    const claude = store.table(CLAUDE_SESSION)
    claude.placeholderFor('EMAIL', EMAIL)
    store.saveTable(CLAUDE_SESSION, claude)
    const codex = store.table(CODEX_SESSION)
    codex.placeholderFor('EMAIL', OTHER_EMAIL)
    store.saveTable(CODEX_SESSION, codex)

    const read = new MaskingStore(maskingFile(root))
    expect(read.table(CLAUDE_SESSION).valueOf('‹EMAIL_1›')).toBe(EMAIL)
    expect(read.table(CODEX_SESSION).valueOf('‹EMAIL_1›')).toBe(OTHER_EMAIL)
    expect(read.table({ vendor: 'claude', id: 'never-seen' }).valueOf('‹EMAIL_1›')).toBeUndefined()
  })
})

describe.each([CLAUDE_SESSION, CODEX_SESSION])('the table of a fork of a Session of $vendor (worfy-polish ticket 304)', (source) => {
  const copy: MaskedSession = { vendor: source.vendor, id: 'c0c0c0c0-1111-4222-8333-944455556666' }
  const NOW = 1_800_000_000_000
  const at = (time: number): MaskingStore => new MaskingStore(maskingFile(root), { now: () => time })

  function sourceTable(): void {
    const table = at(NOW - 5 * 3_600_000).table(source)
    table.noteForeign('‹EMAIL_2›')
    table.placeholderFor('EMAIL', EMAIL)
    at(NOW - 5 * 3_600_000).saveTable(source, table)
  }

  it('holds the values and the foreign placeholders of the source, as they were when the fork began', () => {
    sourceTable()
    const store = at(NOW)
    const before = store.table(source).snapshot()
    const save = store.copyTable(source)
    const later = store.table(source)
    later.placeholderFor('EMAIL', OTHER_EMAIL)
    store.saveTable(source, later)
    save(copy.id)
    expect(at(NOW).table(copy).snapshot()).toEqual(before)
    expect(at(NOW).table(source).snapshot()).toEqual(later.snapshot())
    expect(at(NOW).table(copy).placeholderFor('EMAIL', OTHER_EMAIL)).toBe('‹EMAIL_3›')
  })

  it('is fresh from the fork on, whatever the age of the source’s, and then lives by the history of the copy', async () => {
    sourceTable()
    const store = at(NOW)
    store.copyTable(source)(copy.id)
    expect(await store.pruneWithoutHistory(() => Promise.resolve(false))).toEqual([source])
    expect(store.table(copy).valueOf('‹EMAIL_1›')).toBe(EMAIL)
    const later = at(NOW + 2 * 3_600_000)
    expect(await later.pruneWithoutHistory((session) => Promise.resolve(session.id === copy.id))).toEqual([])
    // One a refused fork could not drop has no transcript: it goes here.
    expect(await later.pruneWithoutHistory(() => Promise.resolve(false))).toEqual([copy])
  })

  it('has the line for the model due until it was given, through a save too; the source’s, whose model had it, has not', () => {
    sourceTable()
    const store = at(NOW)
    store.lineGiven(source)
    store.copyTable(source)(copy.id)
    store.saveTable(copy, store.table(copy))
    expect([at(NOW).lineDue(source), at(NOW).lineDue(copy)]).toEqual([false, true])
    const before = store.table(copy).snapshot()
    store.lineGiven(copy)
    expect(at(NOW).lineDue(copy)).toBe(false)
    expect(at(NOW).table(copy).snapshot()).toEqual(before)
  })

  it('is copied from a table with a field this version does not know: another version of worfy saved it, it is not damaged', () => {
    sourceTable()
    const file = maskingFile(root)
    const saved = z.object({ version: z.number(), secrets: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(file, 'utf8')))
    const secrets = Object.fromEntries(
      Object.entries(saved.secrets).map(([key, entry]) => [key, JSON.stringify({ ...z.record(z.string(), z.unknown()).parse(JSON.parse(entry)), ofALaterVersion: true })]),
    )
    writeFileSync(file, JSON.stringify({ ...saved, secrets }))
    expect(readFileSync(file, 'utf8')).toContain('ofALaterVersion')
    at(NOW).copyTable(source)(copy.id)
    expect(at(NOW).table(copy).valueOf('‹EMAIL_1›')).toBe(EMAIL)
  })
})

describe.each([CLAUDE_SESSION, CODEX_SESSION])('the line for the model of a Session of $vendor (worfy-polish ticket 306)', (session) => {
  const CWD = '/projects/demo'
  const settings = (): MaskingSettings => ({ level: 'secretsContacts' })
  const store = (): MaskingStore => new MaskingStore(maskingFile(root))
  const masker = (resume?: string): SessionMasker => new SessionMasker({ settings, store: store(), copiesDir: join(root, 'masked') }, session.vendor, CWD, resume)
  /** What the driver gets for `text`, as Session.send gives it; its turn begins. */
  const give = (of: SessionMasker, text: string, id: string | null = session.id): string => {
    const given = of.forDriver(of.message(text, [], id).text, [], id)
    of.turnBegan(id)
    return given
  }

  it('is not due in a table a worfy without the field saved, nor once that table takes a new value', () => {
    masker().paste(EMAIL, session.id)
    const file = maskingFile(root)
    const saved = z.object({ version: z.number(), secrets: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(file, 'utf8')))
    const secrets = Object.fromEntries(
      Object.entries(saved.secrets).map(([key, entry]) => {
        const { lineDue, ...rest } = z.record(z.string(), z.unknown()).parse(JSON.parse(entry))
        expect(lineDue).toBe(true)
        return [key, JSON.stringify(rest)]
      }),
    )
    writeFileSync(file, JSON.stringify({ ...saved, secrets }))
    const old = masker(session.id)
    expect(old.preview(`ask ${EMAIL}`, session.id)).toBe('ask ‹EMAIL_1›')
    old.paste(OTHER_EMAIL, session.id)
    const history = historyMaskers({ settings, store: store() }, CWD)(session)
    history.text('clara.made-up@example.net')
    history.save()
    expect(give(old, `ask ${EMAIL}`)).toBe('ask ‹EMAIL_1›')
    expect(give(masker(session.id), `ask ${EMAIL}`)).toBe('ask ‹EMAIL_1›')
  })

  it('is not due under the id the Session learns after its message had the line, and is when only a paste came before', () => {
    const talked = masker()
    expect(give(talked, `ask ${EMAIL}`, null)).toBe(`ask ‹EMAIL_1›\n\n${MODEL_LINE}`)
    talked.rekey(session.id)
    expect(give(masker(session.id), `ask ${EMAIL}`)).toBe('ask ‹EMAIL_1›')

    const pasted = masker()
    pasted.paste(EMAIL, null)
    pasted.rekey('learned-later')
    expect(give(masker('learned-later'), `ask ${EMAIL}`, 'learned-later')).toBe(`ask ‹EMAIL_1›\n\n${MODEL_LINE}`)
  })

  it('stays given when a masker or a history read made before it saves after it', () => {
    const shared = store()
    const one = (resume?: string): SessionMasker => new SessionMasker({ settings, store: shared, copiesDir: join(root, 'masked') }, session.vendor, CWD, resume)
    const [first, second] = [one(), one(session.id)]
    const history = historyMaskers({ settings, store: shared }, CWD)(session)
    history.text(OTHER_EMAIL)
    expect(give(second, `ask ${EMAIL}`)).toContain(MODEL_LINE)
    history.save()
    first.paste('clara.made-up@example.net', session.id)
    expect(shared.lineDue(session)).toBe(false)
  })

  it('stays given when the process goes after the turn of its message began, whatever turn it never began then', () => {
    const talked = masker()
    expect(give(talked, `ask ${EMAIL}`)).toContain(MODEL_LINE)
    talked.turnNeverBegan()
    expect(give(talked, `ask ${EMAIL}`)).toBe('ask ‹EMAIL_1›')
    expect(store().lineDue(session)).toBe(false)
  })

  it('is due when the history held only a placeholder of no value here', () => {
    const history = historyMaskers({ settings, store: store() }, CWD)(session)
    history.text('see ‹EMAIL_7›')
    history.save()
    expect(store().table(session).snapshot()).toEqual({ values: {}, foreign: ['‹EMAIL_7›'], byHand: [] })
    const resumed = masker(session.id)
    expect(give(resumed, 'what is ‹EMAIL_7›')).toBe(`what is ‹EMAIL_7›\n\n${MODEL_LINE}`)
    expect(give(masker(session.id), 'what is ‹EMAIL_7›')).toBe('what is ‹EMAIL_7›')
  })
})

describe('the table a Session takes over from the last one of its Node (worfy-polish ticket 308)', () => {
  const NODE = { projectId: 'demo-0000000d', nodeId: 'node-1' }
  const CLARA = 'clara.made-up@example.net'
  const on = (store: MaskingStore, resume?: string): SessionMasker =>
    new SessionMasker({ settings: () => ({ level: 'secretsContacts' }), store, copiesDir: join(root, 'masked') }, 'claude', '/projects/demo', resume, NODE)

  it('is taken over by a resumed one too, whose own values and placeholders stay as its history has them', () => {
    const store = new MaskingStore(maskingFile(root))
    on(store).paste(EMAIL, 'first')
    // The next one took the table over, and masked two more; then the first goes on, its history read meanwhile.
    expect(on(store).paste(`${OTHER_EMAIL} ${CLARA}`, 'second')).toBe('‹EMAIL_2› ‹EMAIL_3›')
    const table = store.table({ vendor: 'claude', id: 'first' })
    table.placeholderFor('EMAIL', CLARA)
    store.saveTable({ vendor: 'claude', id: 'first' }, table)
    const again = on(store, 'first')
    again.started('first')
    expect(store.table({ vendor: 'claude', id: 'first' }).snapshot().values).toEqual({ '‹EMAIL_1›': EMAIL, '‹EMAIL_2›': CLARA, '‹EMAIL_3›': CLARA })
    expect(again.paste(`${CLARA} ${EMAIL} ${OTHER_EMAIL}`, 'first')).toBe('‹EMAIL_2› ‹EMAIL_1› ‹EMAIL_4›')
  })

  it('takes over what only followed another value as that, unless one of the two tables has it by itself or means another value (worfy-polish ticket 459)', () => {
    const [first, other] = [['Tr0uKq', 'N9wXe2'].join(''), ['q7Wb', 'Zp4s'].join('')]
    const of = (...texts: string[]): PlaceholderTable => {
      const table = new PlaceholderTable()
      for (const text of texts) maskText(text, { level: 'secrets' }, table)
      return table
    }
    const line = `DB_PASSWORD=${first}|production`
    const rests = (own: PlaceholderTable, taken: PlaceholderTable) => (own.takeOver(taken.snapshot()), own.snapshot().rests)
    expect(rests(of(), of(line))).toEqual({ '‹PASSWORD_2›': ['‹PASSWORD_1›'] })
    expect(rests(of(line), of(line, `DB_PASSWORD=${other}|production`))).toEqual({ '‹PASSWORD_2›': ['‹PASSWORD_1›', '‹PASSWORD_3›'] })
    const alone = of(line)
    alone.placeholderFor('PASSWORD', '|production')
    expect(rests(of(line), alone)).toBeUndefined()
    // ‹PASSWORD_1› is another password here: nothing tells what the rest followed.
    expect(rests(of(`DB_PASSWORD=${other}`), of(line))).toBeUndefined()
  })

  it('knows which plain words a person hid in the last one (worfy-polish ticket 512)', () => {
    const store = new MaskingStore(maskingFile(root))
    const first = on(store)
    first.paste("API_KEY='meadow'", 'first')
    first.maskPiece('sunshine', 'first')
    const next = on(store)
    next.started('second')
    next.paste(EMAIL, 'second')
    const read = historyMaskers({ settings: () => ({ level: 'secrets' }), store: new MaskingStore(maskingFile(root)) }, '/projects/demo')({ vendor: 'claude', id: 'second' })
    expect(read.text('sunshine in the meadow')).toBe('‹SECRET_2› in the meadow')
  })

  it('a word a person hid in the new Session is hidden back in the old one, where it has another number (worfy-polish ticket 512)', () => {
    const store = new MaskingStore(maskingFile(root))
    const first = { vendor: 'claude', id: 'first' } as const
    on(store).paste("API_KEY='meadow'", 'first')
    const next = on(store)
    next.started('second')
    expect(next.maskPiece('sunshine', 'second')).toBe('‹SECRET_2›')
    // Meanwhile a Linked machine read more of the old one: `sunshine` was found there as the third value.
    const history = historyMaskers({ settings: () => ({ level: 'secrets' }), store }, '/projects/demo')
    const more = history(first)
    more.text("API_KEY='orchard'\nAPI_KEY='sunshine'")
    more.save()
    expect(store.table(first).snapshot().values).toMatchObject({ '‹SECRET_2›': 'orchard', '‹SECRET_3›': 'sunshine' })
    const again = on(store, 'first')
    again.started('first')
    again.paste(EMAIL, 'first')
    expect(historyMaskers({ settings: () => ({ level: 'secrets' }), store: new MaskingStore(maskingFile(root)) }, '/projects/demo')(first).text('sunshine in the orchard')).toBe('‹SECRET_3› in the orchard')
  })

  it('holds the foreign placeholders too: no value takes their number', () => {
    const store = new MaskingStore(maskingFile(root))
    expect(on(store).paste(`see ‹EMAIL_1› and ${EMAIL}`, 'first')).toBe('see ‹EMAIL_1› and ‹EMAIL_2›')
    expect(on(store).paste(OTHER_EMAIL, 'second')).toBe('‹EMAIL_3›')
  })

  it('a disk that refuses the write: the values are right all the same, and are saved once it takes them', () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const secrets = new FileSecretStore(maskingFile(root), 'masking')
    const store = new MaskingStore(maskingFile(root), { secrets })
    on(store).paste(EMAIL, 'first')
    // Every write of the store goes through update.
    const update = secrets.update.bind(secrets)
    secrets.update = (changes) => {
      if (Object.keys(changes).some((key) => key.startsWith('table:'))) throw new Error('ENOSPC')
      update(changes)
    }
    const next = on(store)
    next.started('second')
    expect(next.values('second')).toEqual({ '‹EMAIL_1›': EMAIL })
    expect(next.message('nothing hidden here', [], 'second').text).toBe('nothing hidden here')
    // On the disk the Node still names the Session whose table is there.
    expect(new MaskingStore(maskingFile(root)).sessionOfNode(NODE)).toEqual({ vendor: 'claude', id: 'first' })
    secrets.update = update
    expect(next.paste(OTHER_EMAIL, 'second')).toBe('‹EMAIL_2›')
    expect(next.values('second')).toEqual({ '‹EMAIL_1›': EMAIL, '‹EMAIL_2›': OTHER_EMAIL })
    expect(new MaskingStore(maskingFile(root)).table({ vendor: 'claude', id: 'second' }).snapshot().values).toEqual({ '‹EMAIL_1›': EMAIL, '‹EMAIL_2›': OTHER_EMAIL })
    expect(new MaskingStore(maskingFile(root)).sessionOfNode(NODE)).toEqual({ vendor: 'claude', id: 'second' })
    expect(JSON.stringify(warned.mock.calls)).not.toContain('made-up')
    warned.mockRestore()
  })
})

describe('a table the disk refuses (worfy-polish ticket 475)', () => {
  const CLARA = 'clara.made-up@example.net'
  const warned = vi.fn<(...args: unknown[]) => void>()
  let clock = 0

  beforeEach(() => {
    warned.mockReset()
    vi.spyOn(console, 'warn').mockImplementation(warned)
    clock = 100_000
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
  })
  /** The pause after a refused write is over: the next read of a held table tries the disk again. */
  const afterPause = (): void => void (clock += 5_000)
  afterEach(() => {
    // The log says what failed, and no value of the table.
    expect(JSON.stringify(warned.mock.calls.map((call) => call.map(String)))).not.toContain('made-up')
    vi.restoreAllMocks()
  })

  /** A store whose file takes no table until `accept`. */
  function refusing() {
    const secrets = new FileSecretStore(maskingFile(root), 'masking')
    const update = secrets.update.bind(secrets)
    const tried = vi.fn()
    const refuse = (): void => {
      secrets.update = (changes) => {
        if (Object.entries(changes).some(([key, value]) => key.startsWith('table:') && value !== undefined)) {
          tried()
          throw new Error('ENOSPC')
        }
        update(changes)
      }
    }
    refuse()
    return { store: new MaskingStore(maskingFile(root), { secrets }), secrets, tried, refuse, accept: () => void (secrets.update = update) }
  }
  const maskerOn = (store: MaskingStore, { vendor }: MaskedSession, resume?: string): SessionMasker =>
    new SessionMasker({ settings: () => ({ level: 'secretsContacts' }), store, copiesDir: join(root, 'masked') }, vendor, '/projects/demo', resume)
  const history = (store: MaskingStore, session: MaskedSession) => historyMaskers({ settings: () => ({ level: 'secretsContacts' }), store }, '/projects/demo')(session)
  /** What a worfy started now reads from the file. */
  const onDisk = (session: MaskedSession): Record<string, string> => new MaskingStore(maskingFile(root)).table(session).snapshot().values

  describe.each([CLAUDE_SESSION, CODEX_SESSION])('of a new Session on $vendor', (session) => {
    it('keeps its placeholders in memory when the Session gets its id, and is written at the next use', () => {
      const { store, accept } = refusing()
      const masker = maskerOn(store, session)
      expect(masker.message(`mail ${EMAIL}`, [], null).text).toBe('mail ‹EMAIL_1›')
      // The Session goes on: the message is already with the agent.
      masker.rekey(session.id)
      expect(onDisk(session)).toEqual({})
      expect(masker.values(session.id)).toEqual({ '‹EMAIL_1›': EMAIL })

      accept()
      expect(masker.message(`now ${OTHER_EMAIL}, not ${EMAIL}`, [], session.id).text).toBe('now ‹EMAIL_2›, not ‹EMAIL_1›')
      expect(onDisk(session)).toEqual({ '‹EMAIL_1›': EMAIL, '‹EMAIL_2›': OTHER_EMAIL })
    })

    it('is written by a use that finds no new value too', () => {
      const { store, accept } = refusing()
      const masker = maskerOn(store, session)
      masker.message(`mail ${EMAIL}`, [], null)
      masker.rekey(session.id)
      accept()
      afterPause()
      expect(masker.values(session.id)).toEqual({ '‹EMAIL_1›': EMAIL })
      expect(onDisk(session)).toEqual({ '‹EMAIL_1›': EMAIL })
    })

    it('stays whole while the disk goes on refusing: a message with a new value is refused, one with a known value goes', () => {
      const { store, accept } = refusing()
      const masker = maskerOn(store, session)
      masker.message(`mail ${EMAIL}`, [], null)
      masker.rekey(session.id)
      for (let i = 0; i < 2; i++) expect(() => masker.message(`mail ${OTHER_EMAIL}`, [], session.id)).toThrow(/Masking/)
      expect(masker.message(`again ${EMAIL}`, [], session.id).text).toBe('again ‹EMAIL_1›')
      accept()
      // Nothing of the refused message stayed: the next value has the next number.
      expect(masker.message(`mail ${CLARA}`, [], session.id).text).toBe('mail ‹EMAIL_2›')
      expect(onDisk(session)).toEqual({ '‹EMAIL_1›': EMAIL, '‹EMAIL_2›': CLARA })
    })

    it('is read by a Linked machine meanwhile, and what that read finds is written with the rest', () => {
      const { store, accept } = refusing()
      const masker = maskerOn(store, session)
      masker.message(`mail ${EMAIL}`, [], null)
      masker.rekey(session.id)
      for (let i = 0; i < 2; i++) {
        const linked = history(store, session)
        expect(linked.text(`${EMAIL} wrote to ${CLARA}`)).toBe('‹EMAIL_1› wrote to ‹EMAIL_2›')
        linked.save()
      }
      accept()
      expect(masker.message(`mail ${OTHER_EMAIL}`, [], session.id).text).toBe('mail ‹EMAIL_3›')
      expect(onDisk(session)).toEqual({ '‹EMAIL_1›': EMAIL, '‹EMAIL_2›': CLARA, '‹EMAIL_3›': OTHER_EMAIL })
    })

    it('has the line for the model due as before', () => {
      const { store, accept } = refusing()
      const masker = maskerOn(store, session)
      masker.message(`mail ${EMAIL}`, [], null)
      masker.rekey(session.id)
      expect(store.lineDue(session)).toBe(true)
      expect(masker.forDriver('mail ‹EMAIL_1›', [], session.id)).toContain(MODEL_LINE)
      masker.turnBegan(session.id)
      accept()
      masker.message(`and ${OTHER_EMAIL}`, [], session.id)
      expect(store.lineDue(session)).toBe(false)
      expect(maskerOn(new MaskingStore(maskingFile(root)), session, session.id).preview('mail ‹EMAIL_1›', session.id)).toBe('mail ‹EMAIL_1›')
    })
  })

  it('of a conversation after /clear keeps its placeholders, and the conversation before keeps its own on the disk', () => {
    const { store, refuse, accept } = refusing()
    accept()
    const masker = maskerOn(store, CLAUDE_SESSION)
    masker.message(`mail ${EMAIL}`, [], CLAUDE_SESSION.id)
    refuse()
    masker.rekey('cleared-1')
    expect(masker.message(`again ${EMAIL}`, [], 'cleared-1').text).toBe('again ‹EMAIL_1›')
    accept()
    expect(masker.message(`now ${OTHER_EMAIL}`, [], 'cleared-1').text).toBe('now ‹EMAIL_2›')
    expect(onDisk({ vendor: 'claude', id: 'cleared-1' })).toEqual({ '‹EMAIL_1›': EMAIL, '‹EMAIL_2›': OTHER_EMAIL })
    expect(onDisk(CLAUDE_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL })
  })

  it('that cannot be read either stops no Session: the table waits, and joins what the file has', () => {
    const { store, secrets, accept } = refusing()
    const masker = maskerOn(store, CODEX_SESSION)
    masker.message(`mail ${EMAIL}`, [], null)
    const get = vi.spyOn(secrets, 'get').mockImplementation(() => {
      throw new Error('EIO')
    })
    masker.rekey(CODEX_SESSION.id)
    get.mockRestore()
    accept()
    const there = store.table(CODEX_SESSION)
    there.placeholderFor('PHONE', '+1 555 0100')
    store.saveTable(CODEX_SESSION, there)
    expect(masker.values(CODEX_SESSION.id)).toEqual({ '‹EMAIL_1›': EMAIL, '‹PHONE_1›': '+1 555 0100' })
    expect(onDisk(CODEX_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL, '‹PHONE_1›': '+1 555 0100' })
  })

  it('that cannot be read at a message either gets nothing of a message it refused', () => {
    const { store, secrets, accept } = refusing()
    const masker = maskerOn(store, CODEX_SESSION)
    masker.message(`mail ${EMAIL}`, [], null)
    const get = vi.spyOn(secrets, 'get').mockImplementation(() => {
      throw new Error('EIO')
    })
    for (let i = 0; i < 2; i++) expect(() => masker.message(`mail ${OTHER_EMAIL}`, [], CODEX_SESSION.id)).toThrow(/Masking/)
    get.mockRestore()
    accept()
    expect(masker.message(`mail ${CLARA}`, [], CODEX_SESSION.id).text).toBe('mail ‹EMAIL_2›')
    expect(onDisk(CODEX_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL, '‹EMAIL_2›': CLARA })
  })

  it('found in a text for a Linked machine is kept in memory: the next read gives each value the same placeholder', () => {
    const { store, refuse, accept } = refusing()
    accept()
    // The table on the disk, which the one in memory goes before.
    history(store, CLAUDE_SESSION).save()
    maskerOn(store, CLAUDE_SESSION).message(`mail ${CLARA}`, [], CLAUDE_SESSION.id)
    refuse()
    const first = history(store, CLAUDE_SESSION)
    expect(first.text(`mail ${EMAIL}`)).toBe('mail ‹EMAIL_2›')
    first.save()
    const second = history(store, CLAUDE_SESSION)
    expect(second.text(`${OTHER_EMAIL}, then ${EMAIL}`)).toBe('‹EMAIL_3›, then ‹EMAIL_2›')
    accept()
    second.save()
    expect(onDisk(CLAUDE_SESSION)).toEqual({ '‹EMAIL_1›': CLARA, '‹EMAIL_2›': EMAIL, '‹EMAIL_3›': OTHER_EMAIL })
  })

  it('of the last Session of the Node is written into the resumed one at the next use, one with no new value too', () => {
    const { store, refuse, accept } = refusing()
    const node = { projectId: 'demo-0000000d', nodeId: 'node-1' }
    const on = (resume?: string): SessionMasker =>
      new SessionMasker({ settings: () => ({ level: 'secretsContacts' }), store, copiesDir: join(root, 'masked') }, 'claude', '/projects/demo', resume, node)
    accept()
    on().paste(EMAIL, 'last')
    refuse()
    const resumed = on('resumed')
    resumed.started('resumed')
    accept()
    afterPause()
    expect(resumed.values('resumed')).toEqual({ '‹EMAIL_1›': EMAIL })
    expect(onDisk({ vendor: 'claude', id: 'resumed' })).toEqual({ '‹EMAIL_1›': EMAIL })
  })

  it('of the conversation before /clear that cannot be read stops no Session: the next use reads it again', () => {
    const { store, secrets, accept } = refusing()
    accept()
    const masker = maskerOn(store, CLAUDE_SESSION)
    masker.message(`mail ${EMAIL}`, [], CLAUDE_SESSION.id)
    const get = vi.spyOn(secrets, 'get').mockImplementation(() => {
      throw new Error('EIO')
    })
    masker.rekey('cleared-1')
    get.mockRestore()
    expect(warned).toHaveBeenCalledWith(expect.stringContaining('could not read the table'), expect.any(Error))
    expect(masker.message(`${OTHER_EMAIL}, ${EMAIL}`, [], 'cleared-1').text).toBe('‹EMAIL_2›, ‹EMAIL_1›')
  })

  it('has the line for the model due as the saved one had it, or as its Session says', () => {
    const { store, accept } = refusing()
    const table = new PlaceholderTable()
    table.placeholderFor('EMAIL', EMAIL)
    store.holdTable(CODEX_SESSION, table, true)
    expect(store.lineDue(CODEX_SESSION)).toBe(false)
    accept()
    store.saveTable(CLAUDE_SESSION, table)
    store.lineGiven(CLAUDE_SESSION)
    store.holdTable(CLAUDE_SESSION, table)
    expect(store.lineDue(CLAUDE_SESSION)).toBe(false)
  })

  it('is held only until one is saved, goes to a fork, and is dropped with its Session', () => {
    const { store, accept } = refusing()
    const held = new PlaceholderTable()
    held.placeholderFor('EMAIL', EMAIL)
    store.holdTable(CLAUDE_SESSION, held)
    const fork = store.copyTable(CLAUDE_SESSION)
    accept()
    fork('fork-1')
    expect(onDisk({ vendor: 'claude', id: 'fork-1' })).toEqual({ '‹EMAIL_1›': EMAIL })

    store.dropTable(CLAUDE_SESSION)
    expect(store.table(CLAUDE_SESSION).snapshot().values).toEqual({})

    store.holdTable(CLAUDE_SESSION, held)
    // Read before the other was held: the two are joined.
    const saved = new PlaceholderTable()
    saved.placeholderFor('PHONE', '+1 555 0100')
    store.saveTable(CLAUDE_SESSION, saved)
    expect(onDisk(CLAUDE_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL, '‹PHONE_1›': '+1 555 0100' })
    // It is held no more: what is saved next stands as it is.
    const next = new PlaceholderTable()
    next.placeholderFor('EMAIL', OTHER_EMAIL)
    store.saveTable(CLAUDE_SESSION, next)
    expect(onDisk(CLAUDE_SESSION)).toEqual({ '‹EMAIL_1›': OTHER_EMAIL })
  })

  describe('and the disk that takes writes again', () => {
    /** A table the disk refused, of a Session that has closed since. */
    function closedWith(store: MaskingStore, session: MaskedSession, value: string): void {
      const masker = maskerOn(store, session)
      masker.message(`mail ${value}`, [], null)
      masker.rekey(session.id)
    }

    it('gets it after any other write: of another Session, of the own word list', () => {
      const { store, refuse, accept } = refusing()
      closedWith(store, CLAUDE_SESSION, EMAIL)
      accept()
      closedWith(store, CODEX_SESSION, OTHER_EMAIL)
      expect(onDisk(CLAUDE_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL })
      expect(onDisk(CODEX_SESSION)).toEqual({ '‹EMAIL_1›': OTHER_EMAIL })

      const third: MaskedSession = { vendor: 'claude', id: 'third' }
      refuse()
      closedWith(store, third, CLARA)
      accept()
      store.setWords('repo-0a1b2c3d', [WORD])
      expect(onDisk(third)).toEqual({ '‹EMAIL_1›': CLARA })

      // The removal of an entry is a write too; it waits for the pause, as a read does.
      const fourth: MaskedSession = { vendor: 'claude', id: 'fourth' }
      refuse()
      closedWith(store, fourth, EMAIL)
      accept()
      afterPause()
      store.setWords('repo-0a1b2c3d', [])
      expect(onDisk(fourth)).toEqual({ '‹EMAIL_1›': EMAIL })
    })

    it('gets the finds of two texts read at once: the later one does not take the place of the first', () => {
      const { store, accept } = refusing()
      const [first, second] = [history(store, CLAUDE_SESSION), history(store, CLAUDE_SESSION)]
      first.text(`mail ${EMAIL}`)
      second.text('password: hunter22x')
      first.save()
      second.save()
      accept()
      expect(store.saveHeld()).toBe(true)
      expect(onDisk(CLAUDE_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL, '‹PASSWORD_1›': 'hunter22x' })
    })

    it('gets it at the quit, and a quit with nothing held writes nothing', () => {
      const { store, secrets, accept } = refusing()
      closedWith(store, CODEX_SESSION, EMAIL)
      expect(store.saveHeld()).toBe(false)
      expect(warned).toHaveBeenCalledWith(expect.stringContaining('could not be saved yet'), expect.any(Error))
      accept()
      expect(store.saveHeld()).toBe(true)
      expect(onDisk(CODEX_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL })
      const update = vi.spyOn(secrets, 'update')
      expect(store.saveHeld()).toBe(true)
      expect(update).not.toHaveBeenCalled()
    })

    it('gets it at the next read by a Linked machine, one that finds nothing new: a placeholder means one value after a restart too', () => {
      const { store, accept } = refusing()
      const first = history(store, CLAUDE_SESSION)
      first.text(`mail ${EMAIL}`)
      first.save()
      accept()
      afterPause()
      const second = history(store, CLAUDE_SESSION)
      expect(second.text(`again ${EMAIL}`)).toBe('again ‹EMAIL_1›')
      second.save()
      const restarted = history(new MaskingStore(maskingFile(root)), CLAUDE_SESSION)
      expect(restarted.text(`${OTHER_EMAIL}, ${EMAIL}`)).toBe('‹EMAIL_2›, ‹EMAIL_1›')
    })

    it('gets the tables of both conversations after two /clear in a row', () => {
      const { store, refuse, accept } = refusing()
      accept()
      const masker = maskerOn(store, CLAUDE_SESSION)
      masker.message(`mail ${EMAIL}`, [], CLAUDE_SESSION.id)
      refuse()
      masker.rekey('cleared-1')
      masker.rekey('cleared-2')
      accept()
      expect(masker.message(`now ${OTHER_EMAIL}`, [], 'cleared-2').text).toBe('now ‹EMAIL_2›')
      expect(onDisk({ vendor: 'claude', id: 'cleared-1' })).toEqual({ '‹EMAIL_1›': EMAIL })
      expect(onDisk({ vendor: 'claude', id: 'cleared-2' })).toEqual({ '‹EMAIL_1›': EMAIL, '‹EMAIL_2›': OTHER_EMAIL })
    })

    it('is not asked at each character typed: once after a pause', () => {
      const { store, tried } = refusing()
      const masker = maskerOn(store, CODEX_SESSION)
      masker.message(`mail ${EMAIL}`, [], null)
      masker.rekey(CODEX_SESSION.id)
      tried.mockClear()
      const type = (): void => {
        for (let i = 0; i < 20; i++) expect(masker.preview(`mail ${EMAIL}`, CODEX_SESSION.id)).toContain('‹EMAIL_1›')
      }
      type()
      expect(tried).not.toHaveBeenCalled()
      afterPause()
      type()
      expect(tried).toHaveBeenCalledTimes(1)
    })

    it('gets no table of a Session whose history is gone, one it never had among them', async () => {
      const HOUR = 60 * 60 * 1000
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T10:00:00Z'))
      const { store, accept } = refusing()
      const old = new MaskingStore(maskingFile(root))
      const table = new PlaceholderTable()
      table.placeholderFor('EMAIL', EMAIL)
      old.saveTable(CODEX_SESSION, table)
      closedWith(store, CLAUDE_SESSION, OTHER_EMAIL)
      const more = store.table(CODEX_SESSION)
      more.placeholderFor('EMAIL', CLARA)
      store.holdTable(CODEX_SESSION, more)
      now.mockReturnValue(Date.parse('2026-12-01T10:00:00Z') + 2 * HOUR)
      const dropped = await store.pruneWithoutHistory(() => Promise.resolve(false))
      expect(dropped).toHaveLength(2)
      expect(dropped).toEqual(expect.arrayContaining([CLAUDE_SESSION, CODEX_SESSION]))
      accept()
      expect(store.saveHeld()).toBe(true)
      for (const session of [CLAUDE_SESSION, CODEX_SESSION]) {
        expect(store.table(session).snapshot().values).toEqual({})
        expect(onDisk(session)).toEqual({})
      }
    })

    it('gets it with a message that has nothing new, without the pause', () => {
      const { store, accept } = refusing()
      const masker = maskerOn(store, CODEX_SESSION)
      masker.message(`mail ${EMAIL}`, [], null)
      masker.rekey(CODEX_SESSION.id)
      accept()
      expect(masker.preview(`mail ${EMAIL}`, CODEX_SESSION.id)).toContain('‹EMAIL_1›')
      expect(onDisk(CODEX_SESSION)).toEqual({})
      expect(masker.message(`mail ${EMAIL}`, [], CODEX_SESSION.id).text).toBe('mail ‹EMAIL_1›')
      expect(onDisk(CODEX_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL })
    })

    it('gets it with an answer to a question too', () => {
      const { store, accept } = refusing()
      const masker = maskerOn(store, CODEX_SESSION)
      masker.message(`mail ${EMAIL}`, [], null)
      masker.rekey(CODEX_SESSION.id)
      accept()
      expect(masker.answer(`mail ${EMAIL}`, CODEX_SESSION.id)).toBe('mail ‹EMAIL_1›')
      expect(onDisk(CODEX_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL })
    })

    it('gets the Session a Node ran last, whose table was saved before the disk refused', () => {
      const { store, secrets, accept } = refusing()
      const node = { projectId: 'demo-0000000d', nodeId: 'node-1' }
      const table = new PlaceholderTable()
      table.placeholderFor('EMAIL', EMAIL)
      accept()
      store.saveTable(CLAUDE_SESSION, table)
      secrets.update = () => {
        throw new Error('ENOSPC')
      }
      store.noteNode(node, CLAUDE_SESSION)
      expect(store.sessionOfNode(node)).toEqual(CLAUDE_SESSION)
      expect(new MaskingStore(maskingFile(root)).sessionOfNode(node)).toBeNull()
      accept()
      expect(store.saveHeld()).toBe(true)
      expect(new MaskingStore(maskingFile(root)).sessionOfNode(node)).toEqual(CLAUDE_SESSION)
    })

    it('gives the table of a Session that closed meanwhile to the next one of its Node', () => {
      const { store, accept } = refusing()
      const node = { projectId: 'demo-0000000d', nodeId: 'node-1' }
      const on = (from: MaskingStore): SessionMasker =>
        new SessionMasker({ settings: () => ({ level: 'secretsContacts' }), store: from, copiesDir: join(root, 'masked') }, 'claude', '/projects/demo', undefined, node)
      const first = on(store)
      first.message(`mail ${EMAIL}`, [], null)
      first.rekey('first')
      expect(first.values('first')).toEqual({ '‹EMAIL_1›': EMAIL })
      // The file names no Session it has no table of.
      expect(new MaskingStore(maskingFile(root)).sessionOfNode(node)).toBeNull()
      expect(on(store).values('second')).toEqual({ '‹EMAIL_1›': EMAIL })
      accept()
      expect(store.saveHeld()).toBe(true)
      expect(on(new MaskingStore(maskingFile(root))).values('third')).toEqual({ '‹EMAIL_1›': EMAIL })
    })

    it('stays with the last Session of a Node that may have a draft, whatever its history', async () => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T10:00:00Z'))
      const { store } = refusing()
      const table = new PlaceholderTable()
      table.placeholderFor('EMAIL', EMAIL)
      store.holdTable(CLAUDE_SESSION, table)
      store.noteNode({ projectId: 'demo-0000000d', nodeId: 'node-1' }, CLAUDE_SESSION)
      now.mockReturnValue(Date.parse('2026-12-01T12:00:00Z'))
      expect(await store.pruneWithoutHistory(() => Promise.resolve(false))).toEqual([])
      expect(store.table(CLAUDE_SESSION).valueOf('‹EMAIL_1›')).toBe(EMAIL)
    })

    it('names the Session on its Node in the file only once its table is there', () => {
      const { store, accept } = refusing()
      const node = { projectId: 'demo-0000000d', nodeId: 'node-1' }
      const table = new PlaceholderTable()
      table.placeholderFor('EMAIL', EMAIL)
      store.holdTable(CLAUDE_SESSION, table)
      store.noteNode(node, CLAUDE_SESSION)
      expect(store.sessionOfNode(node)).toEqual(CLAUDE_SESSION)
      expect(new MaskingStore(maskingFile(root)).sessionOfNode(node)).toBeNull()
      accept()
      afterPause()
      store.table(CLAUDE_SESSION)
      expect(new MaskingStore(maskingFile(root)).sessionOfNode(node)).toEqual(CLAUDE_SESSION)
      expect(onDisk(CLAUDE_SESSION)).toEqual({ '‹EMAIL_1›': EMAIL })
    })
  })
})

describe('a table only a Linked machine\u2019s read has filled (worfy-polish ticket 482)', () => {
  const settings = (): MaskingSettings => ({ level: 'secretsContacts' })

  describe.each([CLAUDE_SESSION, CODEX_SESSION])('of a new Session on $vendor', (session) => {
    const setUp = () => {
      const store = new MaskingStore(maskingFile(root))
      const masker = new SessionMasker({ settings, store, copiesDir: join(root, 'masked') }, session.vendor, '/projects/demo', undefined)
      const linked = (id: string) => historyMaskers({ settings, store }, '/projects/demo')({ vendor: session.vendor, id })
      masker.rekey(session.id)
      const read = linked(session.id)
      expect(read.text(`the tool said ${EMAIL}`)).toBe('the tool said \u2039EMAIL_1\u203a')
      read.save()
      return { store, masker, linked }
    }

    it('goes on under the id after /clear: its placeholder stands for no other value', () => {
      const { store, masker, linked } = setUp()
      masker.rekey('cleared-1')
      expect(masker.values('cleared-1')).toEqual({ '\u2039EMAIL_1\u203a': EMAIL })
      expect(masker.message(`mail ${OTHER_EMAIL}`, [], 'cleared-1').text).toBe('mail \u2039EMAIL_2\u203a')
      expect(linked('cleared-1').text(`${EMAIL}, ${OTHER_EMAIL}`)).toBe('\u2039EMAIL_1\u203a, \u2039EMAIL_2\u203a')
      // The conversation before keeps its own, and the model of the new one has had no line.
      expect(store.table(session).snapshot().values).toEqual({ '\u2039EMAIL_1\u203a': EMAIL })
      expect(store.lineDue({ vendor: session.vendor, id: 'cleared-1' })).toBe(true)
    })

    it('goes on after two /clear in a row, and one before it was filled', () => {
      const { masker, linked } = setUp()
      masker.rekey('cleared-1')
      masker.rekey('cleared-2')
      expect(masker.values('cleared-2')).toEqual({ '\u2039EMAIL_1\u203a': EMAIL })

      const other = new SessionMasker({ settings, store: new MaskingStore(maskingFile(root)), copiesDir: join(root, 'masked') }, session.vendor, '/projects/demo', undefined)
      for (const id of ['empty-1', 'empty-2']) other.rekey(id)
      expect(other.values('empty-2')).toEqual({})
      expect(linked('empty-2').values).toEqual([])
    })
  })
})

describe('the own word list of a Project', () => {
  it('is kept in the same file, read after a restart, and never reaches worfy’s settings', () => {
    const data = join(root, 'data')
    // The Project's own folder in worfy's data folder, with its settings.json beside the store.
    const projectData = join(data, 'projects', 'repo-0a1b2c3d')
    mkdirSync(projectData, { recursive: true })
    writeProjectSettings(projectData, defaultProjectSettings('plugin'), 'plugin')
    const settingsBefore = sha(join(projectData, 'settings.json'))

    const store = new MaskingStore(maskingFile(data))
    store.setWords('repo-0a1b2c3d', [WORD, 'Project Kestrel'])
    expect(new MaskingStore(maskingFile(data)).words('repo-0a1b2c3d')).toEqual([WORD, 'Project Kestrel'])
    expect(new MaskingStore(maskingFile(data)).words('another-9f8e7d6c')).toEqual([])

    // The one file under worfy's data folder that holds the word is the store's.
    expect(filesHolding(data, WORD)).toEqual([relative(data, maskingFile(data))])
    expect(sha(join(projectData, 'settings.json'))).toBe(settingsBefore)
    expect(JSON.stringify(readProjectSettings(projectData, 'plugin'))).not.toContain(WORD)

    // An empty list removes the Project's entry.
    store.setWords('repo-0a1b2c3d', [])
    expect(filesHolding(data, WORD)).toEqual([])
    expect(JSON.parse(readFileSync(maskingFile(data), 'utf8'))).toEqual({ version: 1, secrets: {} })
    expect(new MaskingStore(maskingFile(data)).words('repo-0a1b2c3d')).toEqual([])
  })
})

describe('a table goes with the history of its Session', () => {
  const OLD = Date.parse('2026-11-01T10:00:00Z')
  const NOW = Date.parse('2026-12-04T10:00:00Z')

  /** A store with a table for each of `sessions`, saved at OLD. */
  function storeWith(sessions: readonly MaskedSession[]): MaskingStore {
    const store = new MaskingStore(maskingFile(join(root, 'data')), { now: () => OLD })
    for (const session of sessions) {
      const table = store.table(session)
      table.placeholderFor('EMAIL', `${session.id}@example.com`)
      store.saveTable(session, table)
    }
    return new MaskingStore(maskingFile(join(root, 'data')), { now: () => NOW })
  }

  function claudeTranscript(home: string, folder: string, id: string): string {
    mkdirSync(join(home, 'projects', folder), { recursive: true })
    const path = join(home, 'projects', folder, `${id}.jsonl`)
    writeFileSync(path, '{"type":"user"}\n')
    return path
  }

  /** A rollout of Codex thread `id` under the name `name` gives it (`<id>.jsonl` by default). */
  function codexRollout(home: string, id: string, name = `${id}.jsonl`): string {
    mkdirSync(join(home, 'sessions', '2026', '11', '01'), { recursive: true })
    const path = join(home, 'sessions', '2026', '11', '01', `rollout-2026-11-01T10-00-00-${name}`)
    writeFileSync(path, '{"type":"session_meta"}\n')
    return path
  }

  /** Every file under `dir` with its sha256: the homes of Claude Code and Codex are read, never written. */
  function filesUnder(dir: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      const path = join(entry.parentPath, entry.name)
      out[relative(dir, path)] = entry.isFile() ? sha(path) : 'folder'
    }
    return out
  }

  /** `files` without the file at `path` under `dir`. */
  function without(files: Record<string, string>, dir: string, path: string): Record<string, string> {
    const rest = { ...files }
    delete rest[relative(dir, path)]
    return rest
  }

  it('Claude Code deleted the transcript: the table of that Session is deleted, the table of a Session with a transcript stays', async () => {
    const claudeHome = join(root, 'claude')
    const codexHome = join(root, 'codex')
    mkdirSync(codexHome)
    const kept: MaskedSession = { vendor: 'claude', id: '5a5a5a5a-1111-4222-8333-944455556666' }
    const transcript = claudeTranscript(claudeHome, '-work-repo', CLAUDE_SESSION.id)
    claudeTranscript(claudeHome, '-work-repo--claude-worktrees-07', kept.id)
    const store = storeWith([CLAUDE_SESSION, kept])
    const claudeBefore = filesUnder(claudeHome)

    const homes = { claudeHomes: [claudeHome], codexHomes: [codexHome] }
    expect(await store.pruneWithoutHistory((session) => sessionHistoryLeft(session, homes))).toEqual([])
    unlinkSync(transcript)
    expect(await store.pruneWithoutHistory((session) => sessionHistoryLeft(session, homes))).toEqual([CLAUDE_SESSION])

    const read = new MaskingStore(maskingFile(join(root, 'data')))
    expect(read.table(CLAUDE_SESSION).valueOf('‹EMAIL_1›')).toBeUndefined()
    expect(read.table(kept).valueOf('‹EMAIL_1›')).toBe(`${kept.id}@example.com`)
    expect(filesHolding(join(root, 'data'), CLAUDE_SESSION.id)).toEqual([])
    // Nothing was written into either home: only the transcript the test removed is gone.
    expect(filesUnder(claudeHome)).toEqual(without(claudeBefore, claudeHome, transcript))
    expect(filesUnder(codexHome)).toEqual({})
  })

  it('Codex deleted the rollout: the table of that thread is deleted; an archived, compressed or reverted rollout is history that stays', async () => {
    const claudeHome = join(root, 'claude')
    const codexHome = join(root, 'codex')
    const archived: MaskedSession = { vendor: 'codex', id: '019a0b1c-0000-7f40-8152-6374a5b6c7d8' }
    // Codex compresses a rollout older than 7 days (ADR-0094) and names a reverted thread's rollout `<id>_<rollout id>`.
    const compressed: MaskedSession = { vendor: 'codex', id: '019a0b1c-1111-7f40-8152-6374a5b6c7d8' }
    const reverted: MaskedSession = { vendor: 'codex', id: '019a0b1c-2222-7f40-8152-6374a5b6c7d8' }
    const revertedCompressed: MaskedSession = { vendor: 'codex', id: '019a0b1c-3333-7f40-8152-6374a5b6c7d8' }
    const rollout = codexRollout(codexHome, CODEX_SESSION.id)
    codexRollout(codexHome, compressed.id, `${compressed.id}.jsonl.zst`)
    codexRollout(codexHome, reverted.id, `${reverted.id}_019a0b1d-aaaa-7f40-8152-6374a5b6c7d8.jsonl`)
    codexRollout(codexHome, revertedCompressed.id, `${revertedCompressed.id}_019a0b1d-bbbb-7f40-8152-6374a5b6c7d8.jsonl.zst`)
    mkdirSync(join(codexHome, 'archived_sessions'), { recursive: true })
    writeFileSync(join(codexHome, 'archived_sessions', `rollout-2026-10-30T08-00-00-${archived.id}.jsonl`), '{}\n')
    // Neither a Claude transcript under the same id nor a file of another kind is a rollout of the thread.
    claudeTranscript(claudeHome, '-work-repo', CODEX_SESSION.id)
    writeFileSync(join(codexHome, 'sessions', '2026', '11', '01', `rollout-2026-11-01T10-00-00-${CODEX_SESSION.id}.jsonl.bak`), '{}\n')
    writeFileSync(join(codexHome, 'sessions', '2026', '11', '01', `notes-2026-11-01T10-00-00-${CODEX_SESSION.id}.jsonl`), '{}\n')
    const sessions = [CODEX_SESSION, archived, compressed, reverted, revertedCompressed]
    const store = storeWith(sessions)
    const claudeBefore = filesUnder(claudeHome)
    const codexBefore = filesUnder(codexHome)

    const homes = { claudeHomes: [claudeHome], codexHomes: [codexHome] }
    expect(await store.pruneWithoutHistory((session) => sessionHistoryLeft(session, homes))).toEqual([])
    unlinkSync(rollout)
    expect(await store.pruneWithoutHistory((session) => sessionHistoryLeft(session, homes))).toEqual([CODEX_SESSION])
    const read = new MaskingStore(maskingFile(join(root, 'data')))
    expect(read.table(CODEX_SESSION).valueOf('‹EMAIL_1›')).toBeUndefined()
    for (const session of sessions.slice(1)) expect(read.table(session).valueOf('‹EMAIL_1›')).toBe(`${session.id}@example.com`)
    expect(filesUnder(codexHome)).toEqual(without(codexBefore, codexHome, rollout))
    expect(filesUnder(claudeHome)).toEqual(claudeBefore)
  })

  // A folder the owner cannot read: POSIX modes only; a process running as root reads it anyway.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a history folder that cannot be read rejects the check, and the table stays', async () => {
    const claudeHome = join(root, 'claude')
    const codexHome = join(root, 'codex')
    codexRollout(codexHome, 'another-thread')
    mkdirSync(join(claudeHome, 'projects'), { recursive: true })
    const shut = [join(codexHome, 'sessions', '2026'), join(claudeHome, 'projects')]
    const store = storeWith([CLAUDE_SESSION, CODEX_SESSION])
    const before = sha(maskingFile(join(root, 'data')))
    for (const dir of shut) chmodSync(dir, 0o000)
    try {
      const homes = { claudeHomes: [claudeHome], codexHomes: [codexHome] }
      await expect(sessionHistoryLeft(CODEX_SESSION, homes)).rejects.toThrow(/EACCES/)
      await expect(sessionHistoryLeft(CLAUDE_SESSION, homes)).rejects.toThrow(/EACCES/)
      expect(await store.pruneWithoutHistory((session) => sessionHistoryLeft(session, homes))).toEqual([])
    } finally {
      for (const dir of shut) chmodSync(dir, 0o700)
    }
    expect(sha(maskingFile(join(root, 'data')))).toBe(before)
  })

  it.each([
    ['on a disk that is not there', (home: string) => join(root, 'Volumes', 'Backup', home)],
    [
      'behind a link to such a disk',
      (home: string) => {
        const link = join(root, home)
        symlinkSync(join(root, 'Volumes', 'Backup'), link, 'junction')
        return link
      },
    ],
  ])('a history folder %s tells nothing, and the table stays; one deleted out of its folder has no history (worfy-polish ticket 521)', async (_what, away) => {
    const store = storeWith([CLAUDE_SESSION, CODEX_SESSION])
    const there = join(root, 'claude')
    mkdirSync(join(there, 'projects'), { recursive: true })
    const homes = { claudeHomes: [away('claude-work'), there], codexHomes: [away('codex-work')] }
    await expect(sessionHistoryLeft(CLAUDE_SESSION, homes)).rejects.toThrow(/ENOENT/)
    expect(await store.pruneWithoutHistory((session) => sessionHistoryLeft(session, homes))).toEqual([])
    // Found in another home, it is history whatever the one away has.
    claudeTranscript(there, '-work-repo', CLAUDE_SESSION.id)
    expect(await sessionHistoryLeft(CLAUDE_SESSION, homes)).toBe(true)
    const gone = { claudeHomes: [join(root, 'claude-gone')], codexHomes: [join(root, 'codex-gone')] }
    expect(await store.pruneWithoutHistory((session) => sessionHistoryLeft(session, gone))).toEqual([CLAUDE_SESSION, CODEX_SESSION])
  })

  it.each([
    ['projects', CLAUDE_SESSION],
    ['sessions', CODEX_SESSION],
    ['archived_sessions', CODEX_SESSION],
  ] as const)('a home that is there, whose `%s` is a link to a disk that is not, tells nothing either; without that folder it has no history (worfy-polish ticket 521)', async (folder, session) => {
    const store = storeWith([session])
    const home = join(root, 'home')
    mkdirSync(home)
    const homes = { claudeHomes: [home], codexHomes: [home] }
    symlinkSync(join(root, 'Volumes', 'Backup'), join(home, folder), 'junction')
    expect(await store.pruneWithoutHistory((each) => sessionHistoryLeft(each, homes))).toEqual([])
    unlinkSync(join(home, folder))
    expect(await store.pruneWithoutHistory((each) => sessionHistoryLeft(each, homes))).toEqual([session])
  })

  it.each([
    ['the folder of a repository', join('projects', '-work-repo'), CLAUDE_SESSION],
    ['a year of the rollouts', join('sessions', '2025'), CODEX_SESSION],
    ['a month of them', join('sessions', '2026', '10'), CODEX_SESSION],
    ['a day of them', join('sessions', '2026', '11', '02'), CODEX_SESSION],
  ] as const)('%s that is a link to a disk that is not there tells nothing either; found beside it, the history is there (worfy-polish ticket 521)', async (_what, link, session) => {
    const store = storeWith([session])
    const home = join(root, 'home')
    const homes = { claudeHomes: [home], codexHomes: [home] }
    claudeTranscript(home, '-other-repo', 'another-session')
    codexRollout(home, 'another-thread')
    mkdirSync(dirname(join(home, link)), { recursive: true })
    symlinkSync(join(root, 'Volumes', 'Backup'), join(home, link), 'junction')
    await expect(sessionHistoryLeft(session, homes)).rejects.toThrow(/ENOENT/)
    expect(await store.pruneWithoutHistory((each) => sessionHistoryLeft(each, homes))).toEqual([])
    const found = session === CLAUDE_SESSION ? claudeTranscript(home, '-z-repo', session.id) : codexRollout(home, session.id)
    // The walk of Codex's folders ends at the link when it meets it first; the table stays all the same.
    if (session === CLAUDE_SESSION) expect(await sessionHistoryLeft(session, homes)).toBe(true)
    expect(await store.pruneWithoutHistory((each) => sessionHistoryLeft(each, homes))).toEqual([])
    unlinkSync(found)
    unlinkSync(join(home, link))
    expect(await store.pruneWithoutHistory((each) => sessionHistoryLeft(each, homes))).toEqual([session])
  })

  // A junction leads to a folder only; a link to a file needs a right on Windows.
  it.skipIf(process.platform === 'win32')('a transcript that is a link to a disk that is not there tells nothing either (worfy-polish ticket 521)', async () => {
    const home = join(root, 'home')
    mkdirSync(join(home, 'projects', '-work-repo'), { recursive: true })
    symlinkSync(join(root, 'Volumes', 'Backup', 'x.jsonl'), join(home, 'projects', '-work-repo', `${CLAUDE_SESSION.id}.jsonl`))
    await expect(sessionHistoryLeft(CLAUDE_SESSION, { claudeHomes: [home], codexHomes: [] })).rejects.toThrow(/ENOENT/)
  })

  it('keeps a table saved within the last hour, whose agent may not have written its transcript yet, and one whose check failed', async () => {
    const data = join(root, 'data')
    const fresh: MaskedSession = { vendor: 'claude', id: 'fresh-0001' }
    const store = new MaskingStore(maskingFile(data), { now: () => NOW - 30 * 60_000 })
    const table = store.table(fresh)
    table.placeholderFor('EMAIL', EMAIL)
    store.saveTable(fresh, table)
    const failing = storeWith([CODEX_SESSION])
    const before = sha(maskingFile(data))

    const later = new MaskingStore(maskingFile(data), { now: () => NOW })
    expect(
      await later.pruneWithoutHistory(async (session) => {
        if (session.vendor === 'codex') throw new Error('EACCES')
        return false
      }),
    ).toEqual([])
    expect(sha(maskingFile(data))).toBe(before)
    expect(new MaskingStore(maskingFile(data)).table(fresh).valueOf('‹EMAIL_1›')).toBe(EMAIL)
    expect(failing.table(CODEX_SESSION).valueOf('‹EMAIL_1›')).toBe(`${CODEX_SESSION.id}@example.com`)
  })

  it('keeps the table of the last Session of a Node that may have a draft, whatever its history; a former one goes', async () => {
    const node = (nodeId: string) => ({ projectId: 'demo-0000000d', nodeId })
    const file = maskingFile(join(root, 'data'))
    const of = (id: string): MaskedSession => ({ vendor: 'claude', id })
    const store = storeWith([of('former'), of('kept'), of('gone'), of('unknown')])
    store.noteNode(node('a'), of('former'))
    store.noteNode(node('a'), of('kept'))
    store.noteNode(node('b'), of('gone'))
    store.noteNode(node('c'), of('unknown'))
    const dropped = await store.pruneWithoutHistory(
      () => Promise.resolve(false),
      ({ nodeId }) => {
        if (nodeId === 'c') throw new Error('No Project with id demo-0000000d')
        return nodeId === 'a'
      },
    )
    expect(dropped).toEqual([of('former'), of('gone')])
    const secrets = z.object({ secrets: z.record(z.string(), z.string()) }).parse(JSON.parse(readFileSync(file, 'utf8'))).secrets
    expect(Object.keys(secrets).sort()).toEqual(['node:demo-0000000d/a', 'node:demo-0000000d/c', 'table:claude:kept', 'table:claude:unknown'])
  })

  it('keeps the table of a Session that came to a Node while its history was looked for', async () => {
    const store = storeWith([CLAUDE_SESSION])
    const dropped = await store.pruneWithoutHistory(async () => {
      await Promise.resolve()
      store.noteNode({ projectId: 'demo-0000000d', nodeId: 'a' }, CLAUDE_SESSION)
      return false
    })
    expect(dropped).toEqual([])
    expect(store.table(CLAUDE_SESSION).valueOf('‹EMAIL_1›')).toBe(`${CLAUDE_SESSION.id}@example.com`)
  })
})
