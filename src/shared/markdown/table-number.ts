// Which columns of a Markdown table hold numbers (worfy-live-blocks ticket 05, src/renderer/markdown/data-tables.ts), read
// from the words a cell shows. A column is one of numbers when each cell that is not empty holds one number and all of them
// have the same unit: a doubt means text, which is drawn and sorted as text.

/** An empty cell, or one with dashes alone: no value, and no reason to take the column for text. */
export const isBlankCell = (text: string): boolean => /^[-\u2010-\u2015\u2212\s]*$/.test(text)

/** Sign, currency, sign, digits with their separators, and the rest, which may hold no digit: `-$1,234.5 M`. */
const NUMBER = /^([-+\u2212\u2013]?) ?(\p{Sc}?) ?([-+\u2212\u2013]?)(\d(?:[\d ,.]*\d)?) ?(\D*)$/u

/** One or two words, each from a letter, a percent, a degree, a multiplication sign or a currency on. */
const UNIT = /^(?:[\p{L}\p{Sc}%\u2030\u00b0\u00d7][\p{L}\p{Sc}%\u00b0\u00b2\u00b3\u00b7/.-]*(?: |$)){0,2}$/u

/**
 * The names of the months, whole or short, in English and in Russian: "3 Dec" is a date. The Russian ones stand as escapes,
 * January to December: a short name, then its endings.
 */
const MONTH = new RegExp(
  `^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|${[
    '\u044f\u043d\u0432(?:\u0430\u0440\u044f)?',
    '\u0444\u0435\u0432(?:\u0440\u0430\u043b\u044f)?',
    '\u043c\u0430\u0440(?:\u0442\u0430)?',
    '\u0430\u043f\u0440(?:\u0435\u043b\u044f)?',
    '\u043c\u0430\u044f',
    '\u0438\u044e\u043d\u044f?',
    '\u0438\u044e\u043b\u044f?',
    '\u0430\u0432\u0433(?:\u0443\u0441\u0442\u0430)?',
    '\u0441\u0435\u043d\u0442?(?:\u044f\u0431\u0440\u044f)?',
    '\u043e\u043a\u0442(?:\u044f\u0431\u0440\u044f)?',
    '\u043d\u043e\u044f\u0431?(?:\u0440\u044f)?',
    '\u0434\u0435\u043a(?:\u0430\u0431\u0440\u044f)?',
  ].join('|')})\\.?$`,
  'iu',
)

const THOUSANDS_BY_SPACE = /^\d{1,3}(?: \d{3})+(?:[.,]\d+)?$/
const THOUSANDS_BY_COMMA = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/
const PLAIN = /^\d+(?:[.,]\d+)?$/

interface Read {
  negative: boolean
  digits: string
  unit: string
}

function read(text: string): Read | null {
  const [, before = '', currency = '', after = '', digits = '', rest = ''] = NUMBER.exec(text.replace(/\s+/g, ' ').trim()) ?? []
  if (digits === '' || (before !== '' && after !== '')) return null
  // "04" is the number of a ticket, "03.12" a day of a month, "007" a code.
  if (/^0\d/.test(digits)) return null
  if (!THOUSANDS_BY_SPACE.test(digits) && !THOUSANDS_BY_COMMA.test(digits) && !PLAIN.test(digits)) return null
  if (!UNIT.test(rest) || MONTH.test(rest)) return null
  const sign = before + after
  return { negative: sign !== '' && sign !== '+', digits, unit: currency + rest }
}

/** The values of a column of numbers by its cells, null for an empty cell; null for a column that is not one of numbers. */
export function numberColumn(cells: readonly string[]): (number | null)[] | null {
  const reads: (Read | null)[] = []
  for (const cell of cells) {
    const one = isBlankCell(cell) ? null : read(cell)
    if (one === null && !isBlankCell(cell)) return null
    reads.push(one)
  }
  const numbers = reads.filter((one) => one !== null)
  if (numbers.length === 0 || numbers.some(({ unit }) => unit !== numbers[0]!.unit)) return null
  // "1,234" is a thousand, unless another cell says the comma of this column stands before decimals: "2,5".
  const decimalComma = numbers.some(({ digits }) => /,\d+$/.test(digits) && !THOUSANDS_BY_COMMA.test(digits))
  if (decimalComma && numbers.some(({ digits }) => /,.*[,.]/.test(digits))) return null
  const plain = (digits: string): string => digits.replaceAll(' ', '').replaceAll(',', decimalComma ? '.' : '')
  // "1.9" beside "1.10" are versions: a fraction is written with a zero at its end only where all have one length ("$0.50").
  const fractions = numbers.flatMap(({ digits }) => plain(digits).split('.')[1] ?? [])
  if (fractions.some((each) => each.length !== fractions[0]!.length) && fractions.some((each) => each.endsWith('0'))) return null
  return reads.map((one) => {
    if (one === null) return null
    const value = Number(plain(one.digits))
    return one.negative ? -value : value
  })
}
