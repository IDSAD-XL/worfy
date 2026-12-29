// The form of the text of Summary read into data (src/shared/assistant/summary-marks.ts; worfy-polish tickets 516 and 589):
// a part per Project, its name once, and the text of before without `## `. What the window draws of it:
// assistant-summary-text.test.tsx.
import { describe, expect, it } from 'vitest'
import { summaryParts, type SummaryBlock } from '../../src/shared/assistant/summary-marks'

const wordsOf = (words: readonly { text: string }[]): string => words.map((each) => each.text).join('')
const plain = (block: SummaryBlock): string => {
  if (block.kind === 'heading') return `# ${wordsOf(block.words)}`
  return block.kind === 'list' ? block.lines.map((line) => `${line.label}: ${wordsOf(line.words)}`).join(' | ') : wordsOf(block.words)
}
/** The name of each part and its blocks, a block as one string. */
const parts = (text: string): [string | null, string[]][] => summaryParts(text).map(({ name, blocks }) => [name, blocks.map(plain)])

describe('the parts of the text of Summary', () => {
  it('a `## ` line begins a Project; what stands before the first one is of no Project', () => {
    expect(parts('Nothing waits.\r\n\r\n## Shop\r\n### Search\r\n- [ready] The list.\r\n\r\n  ## **Mobile** \r\n- [waits] Which colour?')).toEqual([
      [null, ['Nothing waits.']],
      ['Shop', ['# Search', 'ready: The list.']],
      ['Mobile', ['waits: Which colour?']],
    ])
  })

  it('a line without a label under a `### ` line is a point of its list; a label nobody knows stays words, as does a line above every feature', () => {
    expect(parts('- Alone.\n### Small fixes\n- [ready] The list.\n- The **gear**.\n- [the page](x) opens.\n- [done] The cart.\n- [ready]\n## Shop\n- Alone.\n### Search\n- Shop: the list.')).toEqual([
      [null, ['- Alone.', '# Small fixes', 'ready: The list. | null: The gear. | null: [the page](x) opens.', '- [done] The cart.\n- [ready]']],
      ['Shop', ['- Alone.', '# Search', 'null: the list.']],
    ])
  })

  it('two blocks of one name are one Project: what waits stays above its features', () => {
    expect(parts('## Shop\n- [waits] Which store?\n### Search\n- [ready] The list.\n## Mobile\n### Login\n- [work] The code.\n## shop\n- [waits] Which bank?\n### Small fixes\n- [ready] The gear.')).toEqual([
      ['Shop', ['waits: Which store? | waits: Which bank?', '# Search', 'ready: The list.', '# Small fixes', 'ready: The gear.']],
      ['Mobile', ['# Login', 'work: The code.']],
    ])
  })

  it.each([
    ['### Shop: faster search', '# faster search'],
    ['### **Shop**: faster search', '# faster search'],
    ['### **SHOP: faster** search', '# faster search'],
    ['### Shop \u2014 faster search', '# faster search'],
    ['### Shop - faster search', '# faster search'],
    ['- [waits] Shop: which store?', 'waits: which store?'],
    // Not the name before the words, but a part of them.
    ['### Shopping: a list', '# Shopping: a list'],
    ['### Shop window', '# Shop window'],
    ['### Shop-wide search', '# Shop-wide search'],
    ['### Shop:', '# Shop:'],
    ['### Mobile: login', '# Mobile: login'],
  ])('under `## Shop` the line %s reads %s', (line, said) => {
    expect(parts(`## Shop\n${line}`)).toEqual([['Shop', [said]]])
  })

  it('the bold after a name taken away stays bold, and a name with signs of a pattern is only a name', () => {
    expect(summaryParts('## a.b (c)\n### a.b (c): the **cart**\n### axb (c): more')).toMatchObject([
      { blocks: [{ words: [{ text: 'the ', bold: false }, { text: 'cart', bold: true }] }, { words: [{ text: 'axb (c): more', bold: false }] }] },
    ])
  })

  it('a text of before, without `## `, is one part, its names as they were', () => {
    expect(parts('- [waits] Answer in Shop.\n\n### Shop: faster search\n- [ready] The list.\nWords.')).toEqual([[null, ['waits: Answer in Shop.', '# Shop: faster search', 'ready: The list.', 'Words.']]])
    expect(parts('Only words.\nMore.')).toEqual([[null, ['Only words.\nMore.']]])
  })

  it('a name with nothing under it is left out, unless the text has nothing else', () => {
    expect(parts('## Mobile\n\n## Shop\n- [work] The cart.')).toEqual([['Shop', ['work: The cart.']]])
    expect(parts('## Shop')).toEqual([[null, ['## Shop']]])
    expect(parts('')).toEqual([])
  })
})
