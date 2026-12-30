// The materials of an Epic (worfy-epic-overview ticket 04, Seam 2 of its spec): links resolved against the folder of
// the file they are in, `ADR-NNNN` found in the ADR folder of the mode, the read boundary (the Tickets root and the
// Workflow folder), and where the materials lie in Silent mode. Pure: no file is read, the paths are those of a
// Project in Full mode (/repo) and of a Silent Project whose Workflow folder lies outside its repository (/wf).
import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  adrNumbers,
  locateLink,
  markdownLinks,
  planMaterials,
  type MaterialPlaces,
  type MaterialSource,
  type PlannedMaterial,
} from '../../src/shared/workflow/epic-materials'

const FULL: MaterialPlaces = { mode: 'full', ticketsRoot: '/repo/.scratch', workflowFolder: '/repo' }
const SILENT: MaterialPlaces = { mode: 'silent', ticketsRoot: '/wf/.scratch', workflowFolder: '/wf' }

const spec = (places: MaterialPlaces, text: string): MaterialSource => ({ path: posix.join(places.ticketsRoot, 'demo-shop', 'spec.md'), text })
const ticket = (places: MaterialPlaces, name: string, text: string): MaterialSource => ({ path: posix.join(places.ticketsRoot, 'demo-shop', 'issues', name), text })

function plan(places: MaterialPlaces, sources: MaterialSource[], options: { adrFiles?: string[]; epicFiles?: string[] } = {}): PlannedMaterial[] {
  return planMaterials({ places, epic: 'demo-shop', sources, adrFiles: options.adrFiles ?? [], epicFiles: options.epicFiles ?? [], paths: posix })
}

const at = (materials: PlannedMaterial[], path: string | null) => materials.find((each) => each.path === path)

describe('markdownLinks', () => {
  it('finds inline links, images and reference definitions, decoded and without the fragment, outside code', () => {
    const text = [
      '# demo-shop',
      '',
      'Source: [map](../../docs/product/shop/map.md#top) and `[not](a link.md)`',
      'Critic: [review](<../../docs/product/critic/demo shop.md> "title")',
      '',
      '## Решение',
      '',
      '![the cart](cart%20view.png) and [anchor](#only) and [site](https://example.com/x)',
      '```',
      '[in code](code.md)',
      '```',
      '[ref]: notes/plan.md?x=1',
    ].join('\n')
    expect(markdownLinks(text)).toStrictEqual([
      { target: '../../docs/product/shop/map.md', line: 3, field: 'Source' },
      { target: '../../docs/product/critic/demo shop.md', line: 4, field: 'Critic' },
      { target: 'cart view.png', line: 8, field: null },
      { target: 'https://example.com/x', line: 8, field: null },
      { target: 'notes/plan.md', line: 12, field: null },
    ])
  })
})

describe('a link with a place in the file (worfy-polish ticket 605)', () => {
  it('names the file; an address keeps its port', () => {
    const targets = ['notes.md:42', '../notes.md:42:7', 'store.ts:42-50', '<a note.md:3>', '../Makefile:12', 'notes.md:x', 'https://example.com:8080', 'https://example.com/a.md:42', 'localhost:5173', 'tel:42']
    expect(markdownLinks(targets.map((target) => `[a](${target})`).join('\n')).map(({ target }) => target)).toEqual([
      ...['notes.md', '../notes.md', 'store.ts', 'a note.md', '../Makefile', 'notes.md:x', 'https://example.com:8080', 'https://example.com/a.md:42', 'localhost:5173', 'tel:42'],
    ])
  })

  it('is one material with the plain link to that file', () => {
    const materials = plan(FULL, [spec(FULL, '# demo-shop\n\n[a](notes.md:42) and [b](notes.md)')])
    expect(materials).toMatchObject([{ path: '/repo/.scratch/demo-shop/notes.md', refs: ['notes.md'], inside: true }])
  })
})

describe('adrNumbers', () => {
  it('reads each ADR-NNNN once, outside fenced code, and not a number of other digits', () => {
    expect(adrNumbers('ADR-0107 and `ADR-0005`, ADR-0107 again, ADR-12345, ADR-12\n```\nADR-0999\n```\n')).toStrictEqual(['0107', '0005'])
  })
})

describe('links resolve against the folder of the file they are in', () => {
  it('from the spec: ../../docs/product of the Project root; from a Ticket: one folder deeper', () => {
    const materials = plan(FULL, [
      spec(FULL, 'Source: [draft](../../docs/product/shop/drafts/demo-shop.md)\n'),
      ticket(FULL, '02-checkout.md', '# 02\n\nSee [the note](../../../docs/product/shop/research.md) and [the same draft](../../../docs/product/shop/drafts/demo-shop.md).\n'),
    ])
    expect(at(materials, '/repo/docs/product/shop/drafts/demo-shop.md')).toStrictEqual({
      kind: 'draft',
      path: '/repo/docs/product/shop/drafts/demo-shop.md',
      refs: ['../../docs/product/shop/drafts/demo-shop.md', '../../../docs/product/shop/drafts/demo-shop.md'],
      from: ['spec.md', 'issues/02-checkout.md'],
      inside: true,
    })
    expect(at(materials, '/repo/docs/product/shop/research.md')).toMatchObject({ kind: 'note', inside: true, from: ['issues/02-checkout.md'] })
  })

  it('leaves out the spec and the Epic’s own Tickets, and web addresses', () => {
    const materials = plan(FULL, [ticket(FULL, '03-pay.md', '[spec](../spec.md) [other](./01-cart.md) [web](https://example.com) [mail](mailto:a@example.com)\n')])
    expect(materials).toStrictEqual([])
  })

  it('names the kinds: critic by folder or by the Critic line, prototype, image, PDF, file of the Epic folder', () => {
    const materials = plan(FULL, [
      spec(
        FULL,
        [
          '# demo-shop',
          'Critic: [review](../../docs/product/critic/demo-shop-2026-12-01.md)',
          'Source: [proto](../../docs/product/shop/prototype.html)',
          '',
          '## Материалы',
          '[pic](evidence/01-cart.png) [doc](spec-print.pdf) [log](notes/run.txt)',
        ].join('\n'),
      ),
    ])
    expect(materials.map((each) => [each.kind, each.path])).toStrictEqual([
      ['critic', '/repo/docs/product/critic/demo-shop-2026-12-01.md'],
      ['prototype', '/repo/docs/product/shop/prototype.html'],
      ['image', '/repo/.scratch/demo-shop/evidence/01-cart.png'],
      ['pdf', '/repo/.scratch/demo-shop/spec-print.pdf'],
      ['epic-file', '/repo/.scratch/demo-shop/notes/run.txt'],
    ])
  })
})

describe('ADR-NNNN', () => {
  it('is docs/adr/NNNN-*.md of the Project root in Full mode', () => {
    const materials = plan(FULL, [spec(FULL, 'Decided in ADR-0107.\n')], { adrFiles: ['0106-x.md', '0107-workflow-read-from-main.md'] })
    expect(materials).toStrictEqual([{ kind: 'adr', path: '/repo/docs/adr/0107-workflow-read-from-main.md', refs: ['ADR-0107'], from: ['spec.md'], inside: true }])
  })

  it('is <Workflow folder>/docs/adr/NNNN-*.md in Silent mode', () => {
    const materials = plan(SILENT, [spec(SILENT, 'ADR-0042\n')], { adrFiles: ['0042-silent-mode.md'] })
    expect(materials).toStrictEqual([{ kind: 'adr', path: '/wf/docs/adr/0042-silent-mode.md', refs: ['ADR-0042'], from: ['spec.md'], inside: true }])
  })

  it('without a file is a material not found, with no path to read', () => {
    expect(plan(FULL, [spec(FULL, 'ADR-0999\n')], { adrFiles: ['0107-x.md'] })).toStrictEqual([{ kind: 'adr', path: null, refs: ['ADR-0999'], from: ['spec.md'], inside: false }])
  })

  it('and a link to the same ADR file are one material', () => {
    const materials = plan(FULL, [spec(FULL, 'ADR-0107, [it](../../docs/adr/0107-read.md)\n')], { adrFiles: ['0107-read.md'] })
    expect(materials).toStrictEqual([{ kind: 'adr', path: '/repo/docs/adr/0107-read.md', refs: ['../../docs/adr/0107-read.md', 'ADR-0107'], from: ['spec.md'], inside: true }])
  })
})

describe('the read boundary', () => {
  it('takes an absolute path inside the Tickets root or the Workflow folder', () => {
    const materials = plan(FULL, [spec(FULL, '[a](/repo/.scratch/other-epic/spec.md) [b](/repo/docs/design/brief.md)\n')])
    expect(materials.map((each) => [each.path, each.inside])).toStrictEqual([
      ['/repo/.scratch/other-epic/spec.md', true],
      ['/repo/docs/design/brief.md', true],
    ])
  })

  it('refuses an absolute path outside, ../ past the boundary and a ..  written as %2e%2e', () => {
    const materials = plan(FULL, [spec(FULL, '[a](/etc/passwd) [b](../../../outside/secret.md) [c](%2e%2e/%2e%2e/%2e%2e/outside/x.md) [d](file:///etc/hosts)\n')])
    expect(materials.map((each) => [each.path, each.inside])).toStrictEqual([
      ['/etc/passwd', false],
      ['/outside/secret.md', false],
      ['/outside/x.md', false],
      [null, false],
    ])
  })

  it('in Silent mode the repository is outside: a link from the Workflow folder into it is not found', () => {
    const silentInRepo: MaterialPlaces = { ...SILENT }
    const materials = plan(silentInRepo, [spec(SILENT, '[code](../../../repo/src/main.ts) [note](../../product/sync/research.md)\n')])
    expect(materials.map((each) => [each.kind, each.path, each.inside])).toStrictEqual([
      ['note', '/repo/src/main.ts', false],
      ['note', '/wf/product/sync/research.md', true],
    ])
  })

  it('refuses a Windows drive or UNC path on POSIX, and a drive-relative path anywhere, without resolving it', () => {
    for (const target of ['C:/data/secret.md', 'C:\\x.md', 'C:x.md', '\\\\host\\share\\x.md', '//host/share/x.md']) {
      const where = locateLink(target, '/repo/.scratch/demo-shop/spec.md', FULL, posix)
      expect(where, target).toMatchObject({ at: 'outside' })
    }
  })

  it('on Windows takes a drive path inside the boundary and refuses a UNC path and another drive', () => {
    const places: MaterialPlaces = { mode: 'full', ticketsRoot: 'C:\\repo\\.scratch', workflowFolder: 'C:\\repo' }
    const from = 'C:\\repo\\.scratch\\demo-shop\\spec.md'
    expect(locateLink('C:\\repo\\docs\\adr\\0001-a.md', from, places, win32)).toStrictEqual({ at: 'inside', path: 'C:\\repo\\docs\\adr\\0001-a.md' })
    expect(locateLink('c:/REPO/docs/x.md', from, places, win32)).toMatchObject({ at: 'inside' })
    expect(locateLink('\\\\host\\share\\x.md', from, places, win32)).toMatchObject({ at: 'outside' })
    expect(locateLink('//host/share/x.md', from, places, win32)).toMatchObject({ at: 'outside' })
    expect(locateLink('D:\\x.md', from, places, win32)).toMatchObject({ at: 'outside' })
    expect(locateLink('C:x.md', from, places, win32)).toMatchObject({ at: 'outside' })
    expect(locateLink('..\\..\\..\\x.md', from, places, win32)).toMatchObject({ at: 'outside' })
  })
})

describe('where the materials lie in Silent mode', () => {
  it('drafts and the critic’s reviews in <Workflow folder>/product, not docs/product', () => {
    const materials = plan(SILENT, [
      spec(SILENT, ['# demo-sync', 'Status: принят из [черновика](../../product/sync/drafts/demo-sync.md)', 'Critic: [разбор](../../product/critic/demo-sync-2026-12-01.md)'].join('\n')),
    ])
    expect(materials.map((each) => [each.kind, each.path, each.inside])).toStrictEqual([
      ['draft', '/wf/product/sync/drafts/demo-sync.md', true],
      ['critic', '/wf/product/critic/demo-sync-2026-12-01.md', true],
    ])
  })

  it('a docs/product path of a Silent Workflow folder is a note, not a draft', () => {
    const materials = plan(SILENT, [spec(SILENT, '[x](../../docs/product/sync/drafts/demo-sync.md)\n')])
    expect(materials).toMatchObject([{ kind: 'note', path: '/wf/docs/product/sync/drafts/demo-sync.md', inside: true }])
  })
})

describe('the files of the Epic folder', () => {
  it('are materials besides the spec and issues/*.md, merged with the links to them', () => {
    const materials = plan(SILENT, [spec(SILENT, '[proto](prototype.html)\n')], { epicFiles: ['spec.md', 'issues/01-a.md', 'map.md', 'prototype.html', 'evidence/01-x.png', '../escape.md'] })
    expect(materials.map((each) => [each.kind, each.path, each.from, each.refs])).toStrictEqual([
      ['prototype', '/wf/.scratch/demo-shop/prototype.html', ['spec.md'], ['prototype.html']],
      ['epic-file', '/wf/.scratch/demo-shop/map.md', [], ['map.md']],
      ['image', '/wf/.scratch/demo-shop/evidence/01-x.png', [], ['evidence/01-x.png']],
    ])
  })
})
