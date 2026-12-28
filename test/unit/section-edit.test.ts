// The edit of one section of a markdown file (worfy-epic-overview ticket 10; ADR-0123, points 3 and 7): where a section
// ends, a heading inside a code block, the file's line endings kept for the new lines and every other line kept as
// it was, and a Ticket's header, which only bin/ticket writes.
import { describe, expect, it } from 'vitest'
import { editSection, findSection, lineEnding, sectionText } from '../../src/shared/workflow/section-edit'

const BOM = String.fromCharCode(0xfeff)

const TICKET = [
  '# 03: Payment',
  '',
  'Type: task',
  'Status: claimed 2026-12-09T05:00Z',
  'Blocked by: 01',
  '',
  '## What to build',
  '',
  'One button.',
  '',
  '```md',
  '## Not a heading',
  'Status: done',
  '```',
  '',
  '### Detail',
  '',
  'Inside the section.',
  '',
  '## Result',
  '',
  'Paid.',
  '',
].join('\n')

describe('the section', () => {
  it('runs to the next heading of the same or a higher level; a `#` line in a code block is no heading', () => {
    expect(sectionText(TICKET, '## What to build')).toBe(TICKET.slice(TICKET.indexOf('## What to build'), TICKET.indexOf('## Result')))
    expect(sectionText(TICKET, '## Result')).toBe('## Result\n\nPaid.\n')
    expect(sectionText(TICKET, '## Not a heading')).toBeNull()
    expect(findSection(TICKET, '## Missing')).toStrictEqual({ ok: false, reason: 'no-section' })
    expect(findSection('# A\n\n## B\n\n## B\n', '## B')).toStrictEqual({ ok: false, reason: 'ambiguous' })
  })

  it('a line that opens with inline code of three backticks begins no code block', () => {
    const spec = ['# Spec', '', '```pnpm test``` runs it.', '', '## Waves', '', 'One.', ''].join('\n')
    expect(sectionText(spec, '## Waves')).toContain('One.')
  })

  it('a heading of a lower level stays in it; a higher one ends it', () => {
    const file = '# T\n\n## A\n\n### A.1\n\nx\n\n# U\n\ny\n'
    expect(sectionText(file, '## A')).toBe('## A\n\n### A.1\n\nx\n\n')
  })
})

describe('the edit', () => {
  it('changes only the lines of the section', () => {
    const result = editSection(TICKET, '## Result', '## Result\n\nPaid, with a receipt.\n', { ticket: true })
    expect(result).toStrictEqual({ ok: true, text: TICKET.replace('Paid.\n', 'Paid, with a receipt.\n') })
  })

  it('gives the new lines the file’s CRLF and keeps every other line byte for byte', () => {
    const file = '# N\r\n\r\n## A\r\n\r\nold\r\n\r\n## B\r\n\r\nkept  \n'
    expect(lineEnding(file)).toBe('\r\n')
    expect(editSection(file, '## A', '## A\n\nnew\nlines\n\n', { ticket: false })).toStrictEqual({ ok: true, text: '# N\r\n\r\n## A\r\n\r\nnew\r\nlines\r\n\r\n## B\r\n\r\nkept  \n' })
    expect(lineEnding('# N\n')).toBe('\n')
  })

  it('a file of lone CR line endings keeps CR for the new lines', () => {
    expect(lineEnding('# N\r\r## A\r')).toBe('\r')
    expect(editSection('# N\r\r## A\r\rold\r', '## A', '## A\n\nnew\n', { ticket: false })).toStrictEqual({ ok: true, text: '# N\r\r## A\r\rnew\r' })
  })

  it('a BOM before a heading on the first line: the heading is found and the BOM kept', () => {
    expect(sectionText(`${BOM}# T\n\ntext\n`, '# T')).toBe('# T\n\ntext\n')
    expect(editSection(`${BOM}# T\n\ntext\n`, '# T', '# T\n\nnew\n', { ticket: false })).toStrictEqual({ ok: true, text: `${BOM}# T\n\nnew\n` })
  })

  it('a last section of a file without a final line ending keeps it that way', () => {
    expect(editSection('# N\n\n## A\n\nold', '## A', '## A\n\nnew', { ticket: false })).toStrictEqual({ ok: true, text: '# N\n\n## A\n\nnew' })
    expect(editSection('# N\n\n## A\n\nold\n', '## A', '## A\n\nnew', { ticket: false })).toStrictEqual({ ok: true, text: '# N\n\n## A\n\nnew\n' })
  })

  it('refuses a change of a Ticket’s header, and a Status line added anywhere; the same edit of another file goes', () => {
    const header = TICKET.replace('Status: claimed 2026-12-09T05:00Z', 'Status: done 2026-12-09T05:00Z')
    expect(editSection(TICKET, '# 03: Payment', header, { ticket: true })).toStrictEqual({ ok: false, reason: 'header' })
    expect(editSection(TICKET, '# 03: Payment', header, { ticket: false })).toMatchObject({ ok: true })
    expect(editSection(TICKET, '## Result', '## Result\n\nStatus: open\n', { ticket: true })).toStrictEqual({ ok: false, reason: 'header' })
    // A heading line removed: the header would run on into the section.
    expect(editSection(TICKET, '## What to build', 'One button.\n\n', { ticket: true })).toStrictEqual({ ok: false, reason: 'header' })
    // The whole file through its title, the header as it was: allowed.
    expect(editSection(TICKET, '# 03: Payment', TICKET.replace('One button.', 'Two buttons.'), { ticket: true })).toStrictEqual({ ok: true, text: TICKET.replace('One button.', 'Two buttons.') })
  })
})
