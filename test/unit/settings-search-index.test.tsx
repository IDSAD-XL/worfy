// The list the search of the Settings window reads against the screen (worfy-polish ticket 555): the search mounts no
// section, so each section file exports its rows (`searchRows`, src/renderer/settings/search.ts). Here every section is
// mounted, over a fake preload that gives it all it can show, and the two must be the same: no row on screen is missing
// from the list, none of the list from the screen, and a row found by its name is one the person sees.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findIn, wordsOf } from '../../src/renderer/settings/search'
import { settingsSections, type SettingsSection } from '../../src/renderer/settings/sections'
import { SettingsDialogView } from '../../src/renderer/settings/SettingsDialog'
import { openSettings, useSettingsSearch, useSettingsWindow } from '../../src/renderer/settings/settings-window'
import { useUpdateStore } from '../../src/renderer/update/store'
import { installSettingsBridge, UPDATE } from './settings-bridge'

installSettingsBridge()

/** Rows of what worfy keeps, not settings with a name: a Linked machine, a machine the Assistant could be shared with, a day and a line of the logs. */
const LIVE = /^settings-(machines-level-row-|assistant-pair-|diagnostics-(day|recent)$)/

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

beforeEach(() => {
  // The version chip of the shell reads the Update long before Settings opens.
  useUpdateStore.setState({ snapshot: UPDATE })
})

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.platform
  useSettingsWindow.setState({ open: false })
  useSettingsSearch.setState({ query: '', kept: null })
})

interface OnScreen {
  label: string
  text: string
}

/** What stands on the screen now under a name of the list. */
function onScreen(container: HTMLElement): OnScreen[] {
  const rows = [...container.querySelectorAll<HTMLElement>('.w-setting-row')].filter((row) => !LIVE.test(row.dataset.testid ?? ''))
  for (const row of rows) expect(row.dataset.setting, `the row "${row.textContent}" is not in searchRows`).toBe(row.querySelector('.w-setting-row__label')?.textContent)
  return [
    ...[...container.querySelectorAll<HTMLElement>('[data-setting]')].map((each) => ({ label: each.dataset.setting ?? '', text: each.textContent ?? '' })),
    ...[...container.querySelectorAll('.w-shortcut-list__title')].map((each) => ({ label: each.textContent ?? '', text: '' })),
    ...[...container.querySelectorAll<HTMLElement>('[data-testid="vendor-row-badge"]')].map((each) => ({ label: each.textContent ?? '', text: '' })),
  ]
}

/** The section with each of its tabs, if it has any, on screen in turn. */
async function wholeSection(section: SettingsSection): Promise<OnScreen[]> {
  const { container } = render(<section.Component />)
  await settle()
  const tabs = screen.queryAllByRole('tab')
  if (tabs.length === 0) return onScreen(container)
  // What stands above the tabs is there with each of them: it counts once.
  return tabs.flatMap((tab, index) => {
    fireEvent.click(tab)
    return onScreen(index === 0 ? container : screen.getByRole('tabpanel'))
  })
}

const listed = (section: SettingsSection) => section.rows.filter((row) => row.available?.() !== false)
const sorted = (labels: readonly string[]) => [...labels].sort()

describe.each(['mac', 'windows'] as const)('the rows the search knows and the rows on screen, on %s', (platform) => {
  it.each(settingsSections.map((section) => [section.title, section] as const))('%s', async (_title, section) => {
    document.documentElement.dataset.platform = platform
    const drawn = await wholeSection(section)
    expect(sorted(drawn.map((row) => row.label))).toEqual(sorted(listed(section).map((row) => row.label)))
    for (const row of listed(section)) {
      if (row.description !== undefined) expect(drawn.some((each) => each.label === row.label && each.text.includes(row.description!)), row.label).toBe(true)
    }
  })
})

describe('a section made of rows', () => {
  it.each(settingsSections.filter((section) => section.rows.length > 0).map((section) => [section.title, section] as const))('%s: each row is on screen when its own name is searched', async (_title, section) => {
    document.documentElement.dataset.platform = 'windows'
    render(<SettingsDialogView sections={[section]} />)
    act(() => openSettings())
    await settle()
    for (const row of listed(section)) {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: row.label } })
      const seen = onScreen(screen.getByRole('dialog')).map((each) => each.label)
      expect(seen, row.label).toContain(row.label)
      const element = [...document.querySelectorAll<HTMLElement>('[data-setting]')].filter((each) => each.dataset.setting === row.label)
      if (element.length > 0) expect(element.some((each) => each.closest('[hidden]') === null), row.label).toBe(true)
    }
  })
})

describe('Health', () => {
  it('is found by the name of every check main has', () => {
    const health = settingsSections.find((each) => each.id === 'HealthSection')!
    const titles = ['checks.ts', 'health-reports.ts'].flatMap((file) =>
      [...readFileSync(join(import.meta.dirname, '../../src/main/first-run', file), 'utf8').matchAll(/title: '([^']+)'/g)].map((match) => match[1]!),
    )
    expect(titles.length).toBeGreaterThan(20)
    expect(titles.filter((title) => findIn(health, wordsOf(title)) === null)).toEqual([])
  })
})
