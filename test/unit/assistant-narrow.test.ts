// The Assistant's section fits a sidebar of the usual width and of the least one (worfy-polish ticket 609;
// src/renderer/assistant/assistant.css). jsdom lays nothing out, so the rules themselves are pinned: what the section is
// measured by, the row of the four tabs, the lists of «Meet Assistant», and the rows that end in buttons.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SIDEBAR_WIDTH_DEFAULT, SIDEBAR_WIDTH_MIN } from '../../src/shared/settings/app-settings'

const sheet = (file: string): string => readFileSync(join(import.meta.dirname, '../../src/renderer', file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
const css = sheet('assistant/assistant.css')

/** What the sidebar takes of its own width: the rail (its border is in it), the border and the padding of the panel. */
const FRAME = 48 + 1 + 2 * 6
/** The four names with their padding, the gaps of the row, and a count beside Waits and beside Chat, as Chrome measured them. */
const ROW_WITH_COUNTS = 272

/** The declarations of `selector`: outside every at-rule, or, with `within`, in the blocks of that at-rule. */
function rules(selector: string, within?: RegExp): string {
  const found: string[] = []
  let text = css
  const blocks = [...css.matchAll(/(@[^{}]+)\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/gu)]
  if (within === undefined) for (const [whole] of blocks) text = text.replace(whole, '')
  else text = blocks.filter(([, prelude]) => within.test(prelude!)).map(([, , body]) => body!).join('\n')
  for (const [, selectors, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) if (selectors!.split(',').some((each) => each.trim() === selector)) found.push(body!)
  expect(found.length, `${selector}${within === undefined ? '' : ' in the narrow section'}`).toBeGreaterThan(0)
  return found.join(';')
}

const NARROW = /@container w-asst \(width < \d+px\)/u

describe('the Assistant’s section in a narrow sidebar', () => {
  it('takes its narrow look by its own width, at the usual and the least width of the sidebar, until the row of tabs has room', () => {
    expect(sheet('shell/shell.css')).toMatch(/--sidebar-rail-width:\s*48px/u)
    expect(rules('.w-asst')).toMatch(/container:\s*w-asst \/ inline-size/u)
    const limits = [...css.matchAll(/@container w-asst \(width < (\d+)px\)/gu)].map(([, px]) => Number(px))
    expect(limits.length).toBeGreaterThan(0)
    for (const limit of limits) {
      expect(limit).toBeGreaterThan(SIDEBAR_WIDTH_DEFAULT - FRAME)
      expect(limit).toBeGreaterThan(SIDEBAR_WIDTH_MIN - FRAME)
      expect(limit).toBeGreaterThanOrEqual(ROW_WITH_COUNTS)
    }
  })

  it('shows the four tabs in two rows of two, and cuts no name', () => {
    const tabs = rules('.w-asst-tabs', NARROW)
    expect(tabs).toMatch(/display:\s*grid/u)
    // A column is never narrower than the name in it.
    expect(tabs).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(max-content, 1fr\)\)/u)
    expect(`${rules('.w-asst-tabs')};${tabs}`).not.toMatch(/overflow/u)
  })

  it('keeps the lists of «Meet Assistant» inside the card, and two columns where they fit', () => {
    expect(rules('.w-asst-offer__can')).toMatch(/grid-template-columns:\s*repeat\(auto-fit, minmax\(min\(200px, 100%\), 1fr\)\)/u)
  })

  it.each(['.w-asst-offer__row', '.w-asst-change__foot'])('the buttons of %s go to a next line, not past the card', (row) => {
    expect(rules(row)).toMatch(/flex-wrap:\s*wrap/u)
  })

  it.each(['.w-asst-item__top', '.w-asst-change__row', '.w-asst-project', '.w-asst-step', '.w-asst-cause'])('%s takes more lines, not more width', (row) => {
    expect(rules(row, NARROW)).toMatch(/flex-wrap:\s*wrap/u)
  })

  it('reads the item that caused a line of Journal whole', () => {
    const item = rules('.w-asst-cause__item')
    expect(item).toMatch(/overflow-wrap:\s*anywhere/u)
    expect(item).not.toMatch(/nowrap/u)
  })
})
