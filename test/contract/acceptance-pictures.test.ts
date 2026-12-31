// The pictures of "Something is wrong" on the disk (worfy-guided-acceptance ticket 06, src/main/acceptance/pictures.ts): for their
// user alone, gone with the Pass of their item, after thirty days and with their Project, and named in no log. How the Sitting
// keeps and sends one is in acceptance-sitting.test.ts.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCEPTANCE_PICTURES, AcceptancePictures } from '../../src/main/acceptance/pictures'
import { evidenceItems } from '../../src/shared/workflow/evidence'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { removeTestTree } from '../remove'

const SHOP = 'shop-0000000a'
const PNG = Buffer.from('89504e470d0a1a0a0001', 'hex')
const DAY = 24 * 60 * 60 * 1000
const FIRST = { epic: 'demo', num: 1, text: '(manual) first' }
const SECOND = { epic: 'demo', num: 1, text: '(manual) second' }

let scratch: string
let now: number
let warned: string[]

const folder = (): string => join(scratch, SHOP, ACCEPTANCE_PICTURES)
const files = (): string[] => (existsSync(folder()) ? readdirSync(folder()).sort() : [])
const pictures = (): AcceptancePictures => new AcceptancePictures((id) => join(scratch, id), () => now)

/** The Ticket demo 01 with these lines in its done section. */
const model = (...lines: string[]): Pick<WorkflowModel, 'tickets'> => ({
  tickets: [{ epic: 'demo', num: 1, evidence: evidenceItems(['## Done when', '', ...lines, ''].join('\n'), { doneSection: '## Done when', manualMark: 'manual' }) } as unknown as Ticket],
})
const PASS = '  - evidence: owner-check pass · 2026-12-31: yes · mac stable · 94d475ba'
const FAIL = '  - evidence: owner-check fail · 2026-12-31: not so · mac stable · 94d475ba'

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-pictures-')))
  mkdirSync(join(scratch, SHOP))
  now = Date.parse('2026-12-31T10:00:00Z')
  warned = []
  vi.spyOn(console, 'warn').mockImplementation((...said: unknown[]) => void warned.push(said.map(String).join(' ')))
})
afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(scratch)
})

describe('a picture', () => {
  it('is for its user alone, and the index beside it does not hold the text of the item', () => {
    const store = pictures()
    const name = store.keep(SHOP, FIRST, PNG)
    expect(name).toMatch(/^[0-9a-f]{16}\.png$/u)
    expect(files()).toEqual([name, 'index.json'].sort())
    expect(readFileSync(join(folder(), name))).toEqual(PNG)
    expect(readFileSync(join(folder(), 'index.json'), 'utf8')).not.toContain('first')
    expect(store.path(SHOP, name)).toBe(join(folder(), name))
    expect(store.path(SHOP, 'other.png')).toBeNull()
    if (process.platform !== 'win32') {
      expect(statSync(folder()).mode & 0o777).toBe(0o700)
      for (const file of files()) expect(statSync(join(folder(), file)).mode & 0o777).toBe(0o600)
    }
  })

  it('goes when its item has its Pass, and not at a Fail', () => {
    const store = pictures()
    const first = store.keep(SHOP, FIRST, PNG)
    const second = store.keep(SHOP, SECOND, PNG)
    store.tidy(SHOP, model('- [ ] (manual) first', FAIL, '- [ ] (manual) second', FAIL))
    expect(files()).toEqual([first, second, 'index.json'].sort())
    store.tidy(SHOP, model('- [ ] (manual) first', FAIL, PASS, '- [ ] (manual) second', FAIL))
    expect(files()).toEqual([second, 'index.json'].sort())
    expect(store.path(SHOP, first)).toBeNull()
    store.tidy(SHOP, model('- [x] (manual) first', '- [x] (manual) second'))
    expect(existsSync(folder())).toBe(false)
  })

  it('of one of two items with the same words waits for the Pass of both', () => {
    const store = pictures()
    const name = store.keep(SHOP, FIRST, PNG)
    store.tidy(SHOP, model('- [ ] (manual) first', PASS, '- [ ] (manual) first', FAIL))
    expect(files()).toContain(name)
    store.tidy(SHOP, model('- [ ] (manual) first', PASS, '- [ ] (manual) first', FAIL, PASS))
    expect(files()).toEqual([])
  })

  it('goes after thirty days, whatever became of its item, also when the Tickets do not read', () => {
    const name = pictures().keep(SHOP, FIRST, PNG)
    now += 30 * DAY - 1
    pictures().tidy(SHOP, null)
    expect(files()).toContain(name)
    now += 1
    pictures().tidy(SHOP, null)
    expect(existsSync(folder())).toBe(false)
  })

  it('goes with its Project', () => {
    const store = pictures()
    store.keep(SHOP, FIRST, PNG)
    store.forget(SHOP)
    expect(existsSync(folder())).toBe(false)
    expect(existsSync(join(scratch, SHOP))).toBe(true)
  })

  it('that no index names is removed at the next start', () => {
    const name = pictures().keep(SHOP, FIRST, PNG)
    writeFileSync(join(folder(), '0123456789abcdef.png'), PNG)
    pictures().tidy(SHOP, model('- [ ] (manual) first'))
    expect(files()).toEqual([name, 'index.json'].sort())
  })

  it('that the disk does not take is refused without a path, and leaves nothing', () => {
    writeFileSync(join(scratch, SHOP, ACCEPTANCE_PICTURES), 'a file in its place')
    let said = ''
    try {
      pictures().keep(SHOP, FIRST, PNG)
    } catch (error) {
      said = (error as Error).message
    }
    expect(said).toMatch(/^The picture could not be kept on this computer \([A-Z]+\): try again, or leave it out$/u)
    expect(readFileSync(join(scratch, SHOP, ACCEPTANCE_PICTURES), 'utf8')).toBe('a file in its place')
  })

  it('stands in no log, neither its name nor its folder', () => {
    const store = pictures()
    const name = store.keep(SHOP, FIRST, PNG)
    // A folder where the picture was: it cannot be deleted as a file.
    removeTestTree(join(folder(), name))
    mkdirSync(join(folder(), name, 'held'), { recursive: true })
    store.drop(SHOP, name)
    expect(warned).toHaveLength(1)
    expect(warned[0]).not.toContain(name)
    expect(warned[0]).not.toContain(scratch)
  })
})
