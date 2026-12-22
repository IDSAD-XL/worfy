import { describe, expect, it } from 'vitest'
import { docHeadings } from '../../src/shared/workflow/doc-headings'
import { manualChecks } from '../../src/shared/workflow/manual-checks'

const ticket = (done: string, rest = ''): string =>
  ['# 05 — A Ticket', '', 'Status: done', '', '## Что делаем', '', '- [ ] (вручную) not a check: wrong section', '', '## Готово, когда', '', done, '', '## Тесты', '', rest].join('\n')

describe('manual checks of a Ticket', () => {
  it('takes the unchecked and the checked manual items of the done section, in file order', () => {
    const markdown = ticket(['- [ ] Unit tests pass.', '- [ ] (вручную) Stable copy after the merge: the palette lists it.', '- [x] (вручную) The owner saw the frame.', '- [X] (вручную) Upper-case mark.'].join('\n'))
    expect(manualChecks(markdown)).toEqual([
      { text: 'Stable copy after the merge: the palette lists it.', checked: false },
      { text: 'The owner saw the frame.', checked: true },
      { text: 'Upper-case mark.', checked: true },
    ])
  })

  it('takes manual items with a note and keeps the note in parentheses at the start of the text', () => {
    const markdown = ticket(['- [ ] (вручную, владелец) Stable copy: ⌘, opens Settings.', '- [x] (вручную,после влития) done'].join('\n'))
    expect(manualChecks(markdown)).toEqual([
      { text: '(владелец) Stable copy: ⌘, opens Settings.', checked: false },
      { text: '(после влития) done', checked: true },
    ])
  })

  it('skips items without the manual mark and items where it is not the first word', () => {
    const markdown = ticket(['- [ ] `pnpm test` exit 0 (вручную not here)', '- [x] Пункт 4 (вручную): not first', '- (вручную) no checkbox'].join('\n'))
    expect(manualChecks(markdown)).toEqual([])
  })

  it('reads no other section', () => {
    const markdown = ticket('- [ ] lint is green', '- [ ] (вручную) in the Tests section\n\n## Итог\n\n- [ ] (вручную) in the result')
    expect(manualChecks(markdown)).toEqual([])
  })

  it('joins the continuation lines of an item with one space and stops at the next item or a blank line', () => {
    const markdown = ticket(
      ['- [ ] (вручную) Stable copy after the merge: open the palette,', '      type «Stable» and pick the row;', '  the Canvas centers the Ticket.', '- [ ] next item', 'lazy line of the next item', '- [ ] (вручную) last', '', 'A paragraph after the list.'].join('\n'),
    )
    expect(manualChecks(markdown)).toEqual([
      { text: 'Stable copy after the merge: open the palette, type «Stable» and pick the row; the Canvas centers the Ticket.', checked: false },
      { text: 'last', checked: false },
    ])
  })

  it('ends an item at a nested list item', () => {
    const markdown = ticket(['- [ ] (вручную) Check both themes:', '  - light', '  - dark'].join('\n'))
    expect(manualChecks(markdown)).toEqual([{ text: 'Check both themes:', checked: false }])
  })

  it('gives [] when there is no done section, and ignores code fences', () => {
    expect(manualChecks('# 01\n\n## Что делаем\n\n- [ ] (вручную) elsewhere\n')).toEqual([])
    const fenced = ticket('```\n## Готово, когда\n```\n- [ ] (вручную) real', '```md\n- [ ] (вручную) in a fence\n```')
    expect(manualChecks(fenced)).toEqual([{ text: 'real', checked: false }])
  })

  it('ends a code block only at its own fence: a ~~~ line inside a ``` block is text of the block', () => {
    const inside = '~~~\n- [ ] (вручную) in a fence\n~~~\n- [ ] (вручную) still in it'
    expect(manualChecks(ticket(`\`\`\`md\n${inside}\n\`\`\`\n- [ ] (вручную) real`))).toEqual([{ text: 'real', checked: false }])
    expect(manualChecks(ticket('````md\n```\n- [ ] (вручную) in a fence\n```\n````\n- [ ] (вручную) real'))).toEqual([{ text: 'real', checked: false }])
  })

  it('reads CRLF files', () => {
    const markdown = ticket('- [ ] (вручную) first,\n  second').replace(/\n/g, '\r\n')
    expect(manualChecks(markdown)).toEqual([{ text: 'first, second', checked: false }])
  })
})

// The section and the mark come from the Project's Profile (tickets.done_section, tickets.manual_mark);
// without them they are the English defaults. The Russian ones above are read for one more release.
describe('manual checks named by the Profile', () => {
  const english = (done: string): string => ['# 05 — A Ticket', '', '## What we do', '', '- [ ] (manual) wrong section', '', '## Done when', '', done, '', '## Tests', '', '- [ ] (manual) in Tests'].join('\n')

  it('reads "(manual)" items of "## Done when" with no headings given', () => {
    const markdown = english(['- [ ] `pnpm test` exit 0', '- [ ] (manual) Stable copy: the palette lists it.', '- [x] (manual, owner) The owner saw the frame.', '- [ ] Point (manual) not first'].join('\n'))
    expect(manualChecks(markdown)).toEqual([
      { text: 'Stable copy: the palette lists it.', checked: false },
      { text: '(owner) The owner saw the frame.', checked: true },
    ])
  })

  it('reads the section the Profile names and not the English one then, and its mark beside the default one', () => {
    const headings = docHeadings({ doneSection: '## Fini quand', manualMark: 'à la main' })
    const french = ['# 05', '', '## Fini quand', '', '- [ ] (à la main) vérifier (a+b)', '- [ ] (manual) the default mark', '- [ ] (by hand) not a mark', '', '## Done when', '', '- [ ] (à la main) not the section'].join('\n')
    expect(manualChecks(french, headings)).toEqual([
      { text: 'vérifier (a+b)', checked: false },
      { text: 'the default mark', checked: false },
    ])
    expect(manualChecks(english('- [ ] (manual) English'), headings)).toEqual([])
  })

  it('reads the default mark when the Profile names the old Russian one, and the old Russian one when it names the default', () => {
    const markdown = ticket(['- [ ] (manual) Default mark.', '- [x] (вручную) Old mark.', '- [ ] (manual, owner) With a note.', '- [ ] Not manual.'].join('\n'))
    const expected = [
      { text: 'Default mark.', checked: false },
      { text: 'Old mark.', checked: true },
      { text: '(owner) With a note.', checked: false },
    ]
    expect(manualChecks(markdown, docHeadings({ doneSection: '## Готово, когда', manualMark: 'вручную' }))).toEqual(expected)
    expect(manualChecks(markdown, docHeadings({ doneSection: '## Готово, когда', manualMark: 'manual' }))).toEqual(expected)
  })

  it('takes the characters of the Profile\'s values as they are, not as a pattern', () => {
    const headings = docHeadings({ doneSection: '## Done (when?)', manualMark: 'by hand.' })
    const markdown = ['## Done (when?)', '', '- [ ] (by hand.) yes', '- [ ] (by handX) no'].join('\n')
    expect(manualChecks(markdown, headings)).toEqual([{ text: 'yes', checked: false }])
    expect(manualChecks(['## Done when?', '', '- [ ] (by hand.) no'].join('\n'), headings)).toEqual([])
  })

  it('keeps reading the section past a deeper heading, and reads a third-level Profile heading beside the old one', () => {
    const headings = docHeadings({ doneSection: '### Fini quand', manualMark: 'à la main' })
    const markdown = ['## Готово, когда', '', '- [ ] (вручную) old', '', '### Stable copy', '', '- [ ] (à la main) under a sub-heading', '', '## Тесты', '', '- [ ] (вручную) no',
      '', '### Fini quand', '', '- [ ] (à la main) new', '', '#### Détails', '', '- [ ] (à la main) deeper', '', '### Autre', '', '- [ ] (à la main) no'].join('\n')
    expect(manualChecks(markdown, headings).map((check) => check.text)).toEqual(['old', 'under a sub-heading', 'new', 'deeper'])
  })
})
