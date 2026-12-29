// Which columns of a Markdown table hold numbers (src/shared/markdown/table-number.ts, worfy-live-blocks ticket 05): one
// number in each cell that is not empty, with an optional sign, thousands, decimals and one unit for the whole column.
import { describe, expect, it } from 'vitest'
import { isBlankCell, numberColumn } from '../../src/shared/markdown/table-number'

describe('a column of numbers', () => {
  it.each<[string, string[], (number | null)[]]>([
    ['whole numbers', ['3', '12', '0'], [3, 12, 0]],
    ['percent, with a space and without', ['94 %', '7%', '100 %'], [94, 7, 100]],
    ['a no-break space before the unit', ['94\u00a0%', '7\u202f%'], [94, 7]],
    ['thousands with a space', ['1 234', '12 345 678', '9'], [1234, 12345678, 9]],
    ['thousands with a no-break space', ['1\u00a0234', '1\u202f234\u202f567'], [1234, 1234567]],
    ['thousands with a comma', ['1,234', '12,345,678.5', '9'], [1234, 12345678.5, 9]],
    ['a decimal comma', ['0,12', '3,5', '1 234,56'], [0.12, 3.5, 1234.56]],
    ['a decimal comma decides for the whole column', ['1,234', '2,5'], [1.234, 2.5]],
    ['a decimal point', ['0.12', '3.5', '1 234.56'], [0.12, 3.5, 1234.56]],
    ['both minus signs and a plus', ['-5', '\u22125', '+5'], [-5, -5, 5]],
    ['an en dash before a digit is a minus', ['\u20135 %', '3 %'], [-5, 3]],
    ['a currency before the number', ['$0.12', '$1,234', '-$5', '$-5'], [0.12, 1234, -5, -5]],
    ['a currency after the number', ['12 \u20ac', '1 234,5 \u20ac'], [12, 1234.5]],
    ['a unit in Russian', ['11 \u043c\u0438\u043d', '7 \u043c\u0438\u043d'], [11, 7]],
    ['a unit of two words, or with a slash', ['3 req/s', '4 req/s'], [3, 4]],
    ['a zero alone and before a fraction', ['0', '0.5', '-0.25'], [0, 0.5, -0.25]],
    ['prices, their fractions of one length', ['$0.50', '$0.12', '$12.00'], [0.5, 0.12, 12]],
    ['fractions of different lengths, none with a zero at its end', ['1.5', '0.25', '10'], [1.5, 0.25, 10]],
    ['a dash and an empty cell are no number and do not spoil it', ['3', '\u2014', '', '-', '\u2013', '\u2212', '5'], [3, null, null, null, null, null, 5]],
  ])('%s', (_, cells, values) => {
    expect(numberColumn(cells)).toEqual(values)
  })

  it.each<[string, string[]]>([
    ['a time of two parts', ['11 \u043c\u0438\u043d 20 \u0441', '7 \u043c\u0438\u043d 5 \u0441']],
    ['a clock', ['12:30', '9:05']],
    ['a date', ['2026-12-29', '2026-12-30']],
    ['a date with points', ['29.12.2026', '30.12.2026']],
    ['a day of a month', ['3 Dec', '12 Dec']],
    ['a day of a month in Russian', ['3 \u0434\u0435\u043a\u0430\u0431\u0440\u044f', '12 \u0434\u0435\u043a\u0430\u0431\u0440\u044f']],
    ['a version', ['0.4.0', '0.5.1']],
    ['a version of two parts', ['1.9', '1.10', '1.2']],
    ['a version of two parts beside a whole one', ['1.9', '2', '1.10']],
    ['a day and a month without a year', ['12.05', '03.12']],
    ['a number of a ticket', ['04', '05', '12']],
    ['a code', ['007']],
    ['a version with a comma for the point', ['1,9', '1,10']],
    ['different units', ['5 min', '7 h']],
    ['a unit in one cell and none in another', ['5 %', '7']],
    ['a word among the numbers', ['5', 'none', '7']],
    ['two numbers', ['3 of 5', '4 of 5']],
    ['a range', ['5-10', '7-12']],
    ['a mark after the number', ['5?', '7?']],
    ['two signs', ['-$-5']],
    ['thousands that are not', ['1 23', '12 34']],
    ['nothing but dashes', ['', '\u2014', '-']],
    ['no cells', []],
  ])('is not one: %s', (_, cells) => {
    expect(numberColumn(cells)).toBeNull()
  })

  it('tells an empty cell from a full one', () => {
    expect(['', '  ', '\u2014', '-', '--'].every(isBlankCell)).toBe(true)
    expect(['0', '-5', 'n/a'].some(isBlankCell)).toBe(false)
  })
})
