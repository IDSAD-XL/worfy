// What the shared code does in place of forms that Hermes, the engine of the phone app, reads otherwise than Node
// (worfy-mobile ticket 01): execAll for matchAll, the search for hosts and the host of a typed address label by label. Here
// each is held against the form it replaced, in Node. mobile/hermes/check.mjs runs the shared code in Hermes itself.
import { describe, expect, it } from 'vitest'
import { execAll } from '../../src/shared/exec-all'
import { parseLinkAddress } from '../../src/shared/ipc/link'
import { CATEGORIES } from '../../src/shared/masking/categories'
import { findValues } from '../../src/shared/masking/detectors'
import { runnableText } from '../../src/shared/terminal/snippet'

/** Made-up texts of `parts`, the same ones on every run. */
function madeUp(parts: readonly string[], count: number): string[] {
  let state = 7
  const next = (below: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
    return (state >> 8) % below
  }
  return Array.from({ length: count }, () => Array.from({ length: 1 + next(9) }, () => parts[next(parts.length)]).join(''))
}

describe('execAll', () => {
  it.each([
    ['named groups and their places', /(?<name>[a-z]+)=(?<value>\d*)/dg, 'a=1 b= c=33'],
    ['empty matches', /x*/g, 'axxb'],
    ['empty matches between letters of two code units', /(?:)/gu, 'a\u{1f600}b'],
    ['the same with the flag v', new RegExp('(?:)', 'gv'), 'a\u{1f600}b'],
    ['nothing', /z/g, 'abc'],
  ])('gives what matchAll gives: %s', (_what, pattern, text) => {
    const shown = (matches: Iterable<RegExpExecArray>) => [...matches].map((match) => ({ all: [...match], index: match.index, groups: match.groups, places: match.indices?.groups }))
    const expected = shown(text.matchAll(pattern))
    expect(shown(execAll(text, pattern))).toEqual(expected)
    expect(pattern.lastIndex).toBe(0)
  })

  it('refuses a pattern without the flag g, as matchAll does: it would find the first match for ever', () => {
    expect(() => 'aa'.matchAll(/a/)).toThrow(TypeError)
    expect(() => execAll('aa', /a/).next()).toThrow(TypeError)
  })

  it('goes on from the lastIndex of the pattern, and two loops over one pattern do not meet', () => {
    const pattern = /\d/g
    pattern.lastIndex = 2
    expect([...execAll('1 2 3', pattern)].map(([digit]) => digit)).toEqual(['2', '3'])
    pattern.lastIndex = 0
    const pairs = [...execAll('12', pattern)].flatMap(([one]) => [...execAll('34', pattern)].map(([other]) => one + other))
    expect(pairs).toEqual(['13', '14', '23', '24'])
  })
})

/** The search for hosts as one expression, as it stood until worfy-mobile ticket 01. */
const ONE_EXPRESSION =
  /(?<![A-Za-z0-9.-])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.(?:internal|intranet|intra|corp|lan|local|home\.arpa)(?![A-Za-z0-9-]|\.[A-Za-z0-9])/gi

describe('the hosts of internal domains', () => {
  const hosts = (text: string): string[] =>
    findValues(text, new Set(CATEGORIES), [])
      .filter(({ type }) => type === 'HOST')
      .map(({ start, end }) => text.slice(start, end))

  it('are those the one expression found', () => {
    const label = 'a'.repeat(63)
    const parts = ['db', '-', '.', '..', '.lan', '.corp', '.internal', '.home.arpa', '.INTRA', ' ', ',', '_', 'x1', label, `${label}b`, '.example', '/', ':80', '\n']
    let found = 0
    for (const text of madeUp(parts, 20_000)) {
      // An email or a password in a URL takes its host with it, so neither stands in the parts.
      const expected = [...text.matchAll(ONE_EXPRESSION)].map(([host]) => host)
      expect(hosts(text), JSON.stringify(text)).toEqual(expected)
      found += expected.length
    }
    expect(found).toBeGreaterThan(1_000)
  })

  it('end before the full stop of a sentence', () => {
    expect(hosts('It runs on db-1.corp. Then app.example.lan, and not on db.corp.example.com')).toEqual(['db-1.corp', 'app.example.lan'])
  })
})

describe('the host of a typed address', () => {
  const label = 'a'.repeat(63)

  it.each([`${label}.${label}.example.com`, 'studio.example.com.', 'a-1.b--c'])('takes %s', (host) => {
    expect(parseLinkAddress(`${host}:52000`)).toEqual({ ok: true, address: { host, port: 52000 } })
  })

  it.each([`${label}a.example.com`, `${label}.${label}.${label}.${label}`, 'studio-.example.com', 'studio..example.com', '.example.com', '.'])('refuses %s', (host) => {
    expect(parseLinkAddress(`${host}:52000`)).toEqual({ ok: false, error: `Not a host name or address: ${host}` })
  })
})

describe('Run of a code block', () => {
  it('is refused for each character that does not show, and not for a tab or a new line', () => {
    const { lost, wrong } = { lost: [] as string[], wrong: [] as string[] }
    for (let code = 0; code <= 0x10ffff; code++) {
      const character = String.fromCodePoint(code)
      const hidden = /[^\P{C}\n\t]|\p{DI}|[^\P{Z} ]/u.test(character)
      if (hidden && runnableText(`ls${character}-l`)) lost.push(code.toString(16))
      // A tab may stand in a long gap, which is refused for another reason.
      if (!hidden && !runnableText(`ls${character}-l`)) wrong.push(code.toString(16))
    }
    expect({ lost, wrong }).toEqual({ lost: [], wrong: [] })
  })
})
