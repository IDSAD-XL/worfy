import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

// The renderer draws no native select, checkbox or radio (scripts/eslint-own-fields.mjs, worfy-polish ticket 363,
// ADR-0106): Select, Checkbox and RadioGroup of src/renderer/theme are worfy's own. No file is left out but the theme
// itself since ticket 365.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const eslint = new ESLint({ cwd: repoRoot })

async function fieldErrors(code: string, file = 'src/renderer/session/probe.tsx'): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(repoRoot, file) })
  return (result?.messages ?? []).filter((m) => m.ruleId === 'worfy/own-fields').map((m) => m.message)
}
const part = (markup: string): string => `export function P({ on, wide }: { on: boolean; wide: boolean }) {\n  return <div data-on={on} data-wide={wide}>${markup}</div>\n}\n`

describe('the own fields lint rule', () => {
  it.each([
    ['a select', part('<select aria-label="Run"><option>1</option></select>'), 'src/renderer/theme/Select.tsx'],
    ['a checkbox', part('<input type="checkbox" checked={on} readOnly />'), 'src/renderer/theme/kit/Checkbox.tsx'],
    ['a radio', part('<input type="radio" checked={on} readOnly />'), 'src/renderer/theme/kit/RadioGroup.tsx'],
    ['the type in braces', part("<input type={'checkbox'} checked={on} readOnly />"), 'src/renderer/theme/kit/Checkbox.tsx'],
    ['the type in a template', part('<input type={`radio`} checked={on} readOnly />'), 'src/renderer/theme/kit/RadioGroup.tsx'],
    ['a branch of a condition', part("<input type={wide ? 'text' : 'checkbox'} readOnly />"), 'src/renderer/theme/kit/Checkbox.tsx'],
    ['the type with a cast', part("<input type={'checkbox' as const} checked={on} readOnly />"), 'src/renderer/theme/kit/Checkbox.tsx'],
    ['the type with satisfies', part("<input type={'radio' satisfies string} checked={on} readOnly />"), 'src/renderer/theme/kit/RadioGroup.tsx'],
    ['the fallback of a ??', "export function P({ kind }: { kind?: string }) {\n  return <input type={kind ?? 'checkbox'} aria-label=\"On\" readOnly />\n}\n", 'src/renderer/theme/kit/Checkbox.tsx'],
    ['the left side of a ||', "export function P({ kind }: { kind?: string }) {\n  return <input type={(kind && 'radio') || 'text'} aria-label=\"On\" readOnly />\n}\n", 'src/renderer/theme/kit/RadioGroup.tsx'],
    ['createElement of a select', "import { createElement } from 'react'\nexport const run = () => createElement('select')\n", 'src/renderer/theme/Select.tsx'],
    ['React.createElement of a radio', "import * as React from 'react'\nexport const run = () => React.createElement('input', { type: 'radio' })\n", 'src/renderer/theme/kit/RadioGroup.tsx'],
  ])('rejects %s in a new file and names the own field', async (_name, code, own) => {
    const errors = await fieldErrors(code)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain(own)
  })

  it.each([
    ['a text field', part('<input type="text" aria-label="Label" readOnly />')],
    ['a field without a type', part('<input aria-label="Label" readOnly />')],
    ['the own fields', "import { Select } from '../theme/Select'\nimport { Checkbox } from '../theme/kit/Checkbox'\nexport const own = [Select, Checkbox]\n"],
    ['another element', "export const box = () => document.createElement('div')\n"],
  ])('allows %s', async (_name, code) => {
    expect(await fieldErrors(code)).toEqual([])
  })

  const CHECKBOX = part('<input type="checkbox" checked={on} readOnly />')

  it('covers every screen: those of the Integrations, and those that kept a native field until ticket 365', async () => {
    for (const file of ['src/renderer/integrations/IntegrationsSection.tsx', 'src/renderer/settings/IntegrationsSection.tsx', 'src/renderer/schedules/ScheduleEditor.tsx', 'src/renderer/session/composer/Masking.tsx', 'src/renderer/canvas/nodes/BrowserSidebar.tsx']) {
      expect(await fieldErrors(CHECKBOX, file), file).toHaveLength(1)
    }
  })

  it('leaves the theme alone, which holds the own fields, and the code outside the renderer', async () => {
    expect(await fieldErrors(CHECKBOX, 'src/renderer/theme/kit/probe.tsx')).toEqual([])
    expect(await fieldErrors(CHECKBOX, 'test/unit/probe.test.tsx')).toEqual([])
  })
})
