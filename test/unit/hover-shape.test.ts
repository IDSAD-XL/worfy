// The shape of hover in the renderer (worfy-polish ticket 221). A block under the pointer shows its veil inside a
// rounded box with room around its content, like the rows of In work; a text link shows an underline and no box.
// The control rules of theme/tokens.css lay the veil over the whole box of a control, so a control with no padding
// and no radius got a bare rectangle: these checks read the renderer's CSS and list the rules that would draw one.
// How it looks is a manual check of the ticket; test/e2e/controls.spec.ts checks the computed styles in the app.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const RENDERER = join(import.meta.dirname, '../../src/renderer')

interface Rule {
  /** `file:line` of the rule's selector. */
  at: string
  selectors: string[]
  declarations: Map<string, string>
}

function cssUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return cssUnder(path)
    return entry.name.endsWith('.css') ? [path] : []
  })
}

/** A selector list split at its top-level commas: `:is(a, b)` stays whole. */
function splitSelectors(list: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let index = 0; index < list.length; index++) {
    const char = list[index]
    if (char === '(') depth++
    else if (char === ')') depth--
    else if (char === ',' && depth === 0) {
      parts.push(list.slice(start, index))
      start = index + 1
    }
  }
  parts.push(list.slice(start))
  return parts.map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/** Every style rule of the file, those inside `@media` included; comments become blanks, so lines keep their numbers. */
function rulesOf(path: string): Rule[] {
  const text = readFileSync(path, 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
  const file = relative(RENDERER, path).replace(/\\/g, '/')
  const rules: Rule[] = []
  for (const match of text.matchAll(/([^{}@;]+)\{([^{}]*)\}/g)) {
    const head = match[1] ?? ''
    const line = text.slice(0, (match.index ?? 0) + head.length - head.trimStart().length).split('\n').length
    const declarations = new Map<string, string>()
    for (const declaration of (match[2] ?? '').split(';')) {
      const colon = declaration.indexOf(':')
      if (colon > 0) declarations.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim())
    }
    rules.push({ at: `${file}:${line}`, selectors: splitSelectors(head), declarations })
  }
  return rules
}

const rules = cssUnder(RENDERER).flatMap(rulesOf)
const tokens = rules.filter((rule) => rule.at.startsWith('theme/tokens.css:'))

/** The last compound selector: the element the rule styles (`.a:hover .b` → `.b`). */
function lastCompound(selector: string): string {
  let depth = 0
  for (let index = selector.length - 1; index >= 0; index--) {
    const char = selector[index]
    if (char === ')') depth++
    else if (char === '(') depth--
    else if (depth === 0 && /[\s>+~]/.test(char ?? '')) return selector.slice(index + 1)
  }
  return selector
}

/** The classes of the element the selector styles, its own state (`:hover`, `[aria-…]`) left out. */
const classesOf = (selector: string): string[] => [...lastCompound(selector).replace(/:(?:where|not|has)\([^)]*\)/g, '').matchAll(/\.([\w-]+)/g)].map((found) => found[1] ?? '')

/**
 * The classes some rule gives a rounded corner at rest: a radius set only under `:hover` or `:focus…` does not shape
 * the veil of the pointer before it arrives, nor the box of an element that is not focused.
 */
const rounded = new Set(
  rules
    .filter((rule) => !/^0(px)?$/.test(rule.declarations.get('border-radius') ?? '0'))
    .flatMap((rule) => rule.selectors.filter((selector) => !/:(hover|focus)/.test(selector)).flatMap(classesOf)),
)

const isRounded = (selector: string): boolean => classesOf(selector).some((name) => rounded.has(name))

/** A value that draws something: not `none`, not transparent. */
const paints = (value: string | undefined): boolean => value !== undefined && !/^(none|transparent|0 0 #0000)$/.test(value)

/**
 * Hover rules that paint a box with square corners on purpose, each with its reason. The key is the selector as the
 * failure message prints it.
 */
const SQUARE_HOVER: Record<string, string> = {
  ":where( button, [role='button'], a[href], summary, label:has(input[type='checkbox'], input[type='radio']), [role='menuitem'], [role='menuitemradio'], [role='menuitemcheckbox'], [role='tab'], [role='option'], [role='switch'], [role='link'] ):where(:hover:not(:disabled, [aria-disabled='true'], :has(input:disabled)))":
    'the veil of every control: the shape is the control’s own, .w-hover-block or .w-link give it one',
  "*:hover::-webkit-scrollbar-thumb": 'the scrollbar thumb, rounded by its own rule (border-radius 999px)',
  "*::-webkit-scrollbar-thumb:hover": 'the scrollbar thumb, rounded by its own rule (border-radius 999px)',
  '.w-acc-row:hover': 'a full-width row of a list with the bar of the selected row on its left edge: a radius would bend the bar',
  '.w-pr-inbox-item:hover': 'a full-width row of a list with the bar of the selected row on its left edge: a radius would bend the bar',
  '.w-fr-row:hover': 'a lane of the Flight Recorder timeline, edge to edge between its separator lines; not a control',
  '.w-wt-lane:hover': 'a lane of the Work track timeline, edge to edge between its separator lines; not a control',
  '.w-focus__divider:hover': 'the drag handle between two panes, drawn as a line',
  '.w-split-divider:hover': 'the drag handle between two panes, drawn as a line',
  '.w-project-panel__resize:hover::after': 'the drag handle of the panel’s edge, drawn as a line',
  '.w-sidebar__resize:hover::after': 'the drag handle of the sidebar’s edge, drawn as a line',
  ".w-terminal__fix:hover:where(:not(:disabled, [aria-disabled='true']))": 'rounded by .w-terminal__button on the same element',
  '.w-stepper__flag--button:hover': 'rounded by .w-stepper__flag on the same element',
  ".w-session__toggle[aria-pressed='true']:hover:where(:not(:disabled, [aria-disabled='true']))": 'rounded by .w-session__button on the same element',
  ".w-button--icon:hover:not(:disabled, [aria-disabled='true'])": 'rounded by .w-button on the same element',
}

/**
 * Buttons reset to bare text (`padding: 0`, no background) with no radius, each with its reason: not a control, or a
 * control the ticket left as it is.
 */
const BARE_BUTTONS: Record<string, string> = {
  '.w-md pre code': 'code inside a block of code, not a control',
  '.w-md .w-md__story-code code': 'code inside a block of code, not a control',
}

describe('the shared hover shapes of the theme', () => {
  const rule = (selector: string): Rule | undefined => tokens.find((candidate) => candidate.selectors.includes(selector))

  it('has a block with the room and the radius of the In work rows', () => {
    const block = rule('.w-hover-block')
    expect(block?.declarations.get('padding')).toBe('6px 8px')
    expect(block?.declarations.get('border-radius')).toBe('var(--radius-button)')
    // Where the layout must not move, the block takes its room back from the margin.
    expect(rule('.w-hover-block--flush')?.declarations.get('margin')).toBe('-6px -8px')
  })

  it('has a text link that underlines on hover and on keyboard focus and draws no box', () => {
    const link = rule('.w-link')
    expect(link?.declarations.get('padding')).toBe('0')
    expect(link?.declarations.get('background')).toBe('none')
    const hover = tokens.find((candidate) => candidate.selectors.some((selector) => selector.startsWith('.w-link:hover')))
    expect(hover?.declarations.get('box-shadow')).toBe('none')
    expect(hover?.declarations.get('text-decoration-line')).toBe('underline')
    const focus = tokens.find((candidate) => candidate.selectors.some((selector) => selector.startsWith('.w-link:focus-visible')))
    expect(focus?.declarations.get('text-decoration-line')).toBe('underline')
    // The ring of keyboard focus stays the one of every control: the link sets no outline of its own.
    expect(tokens.filter((candidate) => candidate.selectors.some((selector) => selector.startsWith('.w-link')) && candidate.declarations.has('outline'))).toEqual([])
  })
})

describe('hover in the renderer', () => {
  it('paints a background or a veil only on a rounded box', () => {
    const square = rules.flatMap((rule) => {
      if (!['background', 'background-color', 'box-shadow'].some((property) => paints(rule.declarations.get(property)))) return []
      return rule.selectors.filter((selector) => selector.includes(':hover') && !isRounded(selector) && !(selector in SQUARE_HOVER)).map((selector) => `${rule.at} ${selector}`)
    })
    expect(square).toEqual([])
  })

  it('leaves no button reset to bare text without the link or the block', () => {
    const bare = rules.flatMap((rule) => {
      if (!/^0(px)?$/.test(rule.declarations.get('padding') ?? '') || !/^(none|transparent)$/.test(rule.declarations.get('background') ?? '')) return []
      return rule.selectors.filter((selector) => !isRounded(selector) && !(selector in BARE_BUTTONS) && selector !== '.w-link').map((selector) => `${rule.at} ${selector}`)
    })
    expect(bare).toEqual([])
  })

  it('lists no exception that no longer matches a rule', () => {
    const selectors = new Set(rules.flatMap((rule) => rule.selectors))
    expect(Object.keys({ ...SQUARE_HOVER, ...BARE_BUTTONS }).filter((selector) => !selectors.has(selector))).toEqual([])
  })
})
