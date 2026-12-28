// The own words of a Project in another Unicode form and of any length (worfy-polish ticket 532): a name typed in one form stands
// in the names of files of macOS in the other one, and a piece of thousands of characters may be put on the list by «Always mask».
import { describe, expect, it } from 'vitest'
import { HistoryMasker, SessionMasker, type SessionMasking } from '../../src/main/agent/session/masking'
import { maskText, replaced, type MaskingSettings } from '../../src/shared/masking/engine'
import { PLACEHOLDER, PlaceholderTable } from '../../src/shared/masking/placeholders'

// Russian, Vietnamese and Korean input on purpose, as escapes: their letters come apart in one, two and three pieces.
const NAMES = ['\u0410\u043d\u0434\u0440\u0435\u0439 \u041a\u043e\u0442\u0451\u043d\u043e\u0432', 'M\u00fcller GmbH', 'Nguy\u1ec5n Ti\u1ebfn', '\ud55c\uae00\uc0c1\uc0ac', 'Acme (R&D) C++']
const FORMS = ['NFC', 'NFD'] as const
/** `\u1ebf` as `\u00ea` and the accent apart: neither of the two forms. */
const between = (text: string): string => text.replaceAll('\u1ebf', '\u00ea\u0301').replaceAll('\u1ec5', '\u00ea\u0303')

const settingsOf = (...ownWords: string[]): MaskingSettings => ({ level: 'secrets', ownWords })
const mask = (text: string, ...words: string[]): string => maskText(text, settingsOf(...words), new PlaceholderTable()).text

describe('an own word in another Unicode form', () => {
  it.each(NAMES)('%s is hidden in each form, whichever the list has', (name) => {
    for (const listed of FORMS) {
      for (const written of [...FORMS.map((form) => name.normalize(form)), between(name.normalize('NFC')), name.normalize('NFD').toUpperCase(), name.normalize('NFD').replaceAll(' ', '\n')]) {
        expect(mask(`from ${written}, 2026`, name.normalize(listed))).toBe('from \u2039WORD_1\u203a, 2026')
      }
    }
  })

  it('has one placeholder in both, and each text comes back as it was', () => {
    for (const name of NAMES) {
      const texts = [...FORMS, ...FORMS].map((form) => `scan of ${name.normalize(form)}.pdf`)
      const table = new PlaceholderTable()
      expect(texts.map((text) => maskText(text, settingsOf(name), table).text)).toEqual(texts.map(() => 'scan of \u2039WORD_1\u203a.pdf'))
      // As the input field masks a text the person may still send as it is.
      const spelled = new PlaceholderTable()
      const masked = texts.map((text) => replaced(text, maskText(text, { ...settingsOf(name), mode: 'detect' }, spelled).found, spelled, true))
      expect(masked.map((text) => text.replace(PLACEHOLDER, (placeholder) => spelled.valueOf(placeholder)!))).toEqual(texts)
      expect(masked.map((text) => text.replace(PLACEHOLDER, (placeholder) => spelled.first(placeholder)))).toEqual(texts.map(() => 'scan of \u2039WORD_1\u203a.pdf'))
    }
  })

  it('is hidden in the other form in the history a Linked machine reads, and so is a name and an email', () => {
    for (const [type, value] of [...NAMES.map((name) => ['WORD', name] as const), ['NAME', 'M\u00fcller'] as const, ['EMAIL', 'm\u00fcller@example.com'] as const]) {
      for (const form of FORMS) {
        const table = new PlaceholderTable()
        table.placeholderFor(type, value.normalize(form))
        const history = new HistoryMasker({ table: () => table, saveTable: () => undefined }, { vendor: 'claude', id: 'session-1' }, '/projects/demo', null)
        for (const other of FORMS) expect(history.text(`from ${value.normalize(other)} now`)).toBe(`from \u2039${type}_1\u203a now`)
      }
    }
  })

  it('is no part of a longer word, and another letter is another word', () => {
    for (const text of ['M\u00fcllers', 'Muller', 'Miller', 'xM\u00fcller'].flatMap((word) => FORMS.map((form) => word.normalize(form)))) expect(mask(text, 'M\u00fcller')).toBe(text)
  })
})

describe('a very long own word', () => {
  const PIECE = 'lorem Ipsum9 M\u00fcller (x) '.repeat(4000).trim()

  it('is hidden whole, in another case and form too, and only whole', () => {
    expect(mask(`a ${PIECE} b`, PIECE)).toBe('a \u2039WORD_1\u203a b')
    expect(mask(`a ${PIECE.normalize('NFD').toUpperCase().replaceAll(' ', '\n')} b`, PIECE)).toBe('a \u2039WORD_1\u203a b')
    for (const text of [`a ${PIECE}x b`, `a ${PIECE.slice(0, -4)} b`, `a x${PIECE} b`]) expect(mask(text, PIECE)).toBe(text)
    // Its start stands in the text before it.
    expect(mask(`lorem Ipsum9 M\u00fcller (x) ${PIECE.slice(0, 5000)} ${PIECE}`, PIECE)).toContain('\u2039WORD_1\u203a')
    for (const length of [999, 1000, 1001, 2000, 2001]) {
      const word = 'a1b2'.repeat(501).slice(0, length)
      expect(mask(`a ${word} b`, word)).toBe('a \u2039WORD_1\u203a b')
      expect(mask(`a ${word}c b`, word)).toBe(`a ${word}c b`)
    }
  })

  it('stops no message after «Mask» and «Always mask»', () => {
    const words: string[] = []
    const table = new PlaceholderTable()
    const deps: SessionMasking = {
      settings: () => ({ level: 'secrets', ownWords: words }),
      store: { table: () => table, saveTable: () => undefined },
      copiesDir: '/nowhere',
      addOwnWord: (_cwd, word) => void words.push(word),
    }
    const masker = new SessionMasker(deps, 'claude', '/projects/demo', undefined)
    const placeholder = masker.maskPiece(PIECE, null)
    masker.alwaysMask(placeholder, null)
    expect(words).toEqual([PIECE])
    expect(masker.message('hello', [], null).text).toBe('hello')
    expect(masker.message(`see ${PIECE}`, [], null).text).toBe(`see ${placeholder}`)
  })
})
