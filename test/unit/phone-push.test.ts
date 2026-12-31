// What a push to an iPhone holds and how it is sealed (src/shared/phone-push.ts, worfy-mobile ticket 23). The samples are the ones
// the tests of the Swift module open: mobile/modules/worfy-link/Tests/PushTests.swift.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pushSchema } from '../../push-server/src/body'
import { type PushInside, sealPush } from '../../src/shared/phone-push'
import { openPush } from '../sealed-push'

const key = randomBytes(32)
const inside: PushInside = { computer: '11111111-1111-4111-8111-111111111111', project: 'lantern', ask: 'session:s1:request:r1', kind: 'answer', title: 'lantern', text: 'Which plan?', waits: 3, at: 1_798_700_000_000 }
const opened = async (given: PushInside): Promise<PushInside> => JSON.parse(openPush(await sealPush(given, key), key)) as PushInside
const bytes = (text: string): number => Buffer.byteLength(text)

describe('a sealed push', () => {
  it('opens to what was put in', async () => {
    expect(await opened(inside)).toEqual(inside)
    expect(await opened({ ...inside, ask: null })).toEqual({ ...inside, ask: null })
  })

  it('has one size whatever it says, and one the push server takes', async () => {
    const texts = ['', 'Which plan?', 'a'.repeat(300), '\u0436'.repeat(300), '\u{1f98a}'.repeat(300), '"\\\n'.repeat(100), 'x'.repeat(5000)]
    for (const text of texts) {
      const sealed = await sealPush({ ...inside, text }, key)
      expect(sealed).toHaveLength(1404)
      expect(bytes(openPush(sealed, key))).toBe(1024)
      expect(pushSchema.safeParse({ device: 'ab'.repeat(32), text: sealed, kind: 'normal' }).success).toBe(true)
    }
  })

  it('is another one each time', async () => {
    const sealed = await Promise.all(Array.from({ length: 50 }, () => sealPush(inside, key)))
    expect(new Set(sealed.map((text) => Buffer.from(text, 'base64').subarray(1, 13).toString('hex'))).size).toBe(50)
  })

  it('cuts a long text to 300 signs, and to fewer when they do not fit', async () => {
    expect((await opened({ ...inside, text: 'x'.repeat(300) })).text).toBe('x'.repeat(300))
    expect((await opened({ ...inside, text: 'x'.repeat(301) })).text).toBe(`${'x'.repeat(299)}\u2026`)
    const foxes = (await opened({ ...inside, text: '\u{1f98a}'.repeat(300) })).text
    expect(foxes).toMatch(/^\u{1f98a}{100,299}\u2026$/u)
    // The place of what waits is never cut.
    const long = await opened({ ...inside, title: '\u0436'.repeat(400), text: '\u0436'.repeat(400), ask: `ticket:${'e'.repeat(180)}/01:answer` })
    expect(long.ask).toBe(`ticket:${'e'.repeat(180)}/01:answer`)
    expect(long.title).toMatch(/^\u0436{79}\u2026$/)
    expect(long.text).toMatch(/^\u0436{50,299}\u2026$/)
  })

  it('has no half of a sign, which Swift refuses in the whole text', async () => {
    // A text that worfy cut at 300 may end in the middle of one.
    expect(await opened({ ...inside, title: '\ud83e', text: 'a fox \u{1f98a}'.slice(0, -1) })).toMatchObject({ title: '\ufffd', text: 'a fox \ufffd' })
  })

  it('is refused without a whole key, and with a place that does not fit', async () => {
    await expect(sealPush(inside, key.subarray(0, 16))).rejects.toThrow('32 bytes')
    await expect(sealPush({ ...inside, computer: '' }, key)).rejects.toThrow()
    await expect(sealPush({ ...inside, project: '\u0436'.repeat(200), ask: '\u0436'.repeat(200), computer: '\u0436'.repeat(200) }, key)).rejects.toThrow('does not fit')
  })
})

interface Sample {
  name: string
  key: string
  text: string
  inside?: PushInside
}
const { samples } = JSON.parse(readFileSync(join(__dirname, '../../mobile/modules/worfy-link/Tests/sealed-pushes.json'), 'utf8')) as { samples: Sample[] }

describe('the samples the Swift module reads', () => {
  it('are there, those that open and those that do not', () => {
    expect(samples.filter(({ inside }) => inside !== undefined).length).toBeGreaterThanOrEqual(3)
    expect(samples.filter(({ inside }) => inside === undefined).map(({ name }) => name)).toEqual(expect.arrayContaining(['a changed byte', 'a cut text', 'another key', 'an unknown version', 'the version changed after it was sealed']))
  })

  it.each(samples)('$name', ({ key, text, inside }) => {
    const open = (): unknown => JSON.parse(openPush(text, Buffer.from(key, 'hex')))
    if (inside === undefined) expect(open).toThrow()
    else expect(open()).toEqual(inside)
  })
})
