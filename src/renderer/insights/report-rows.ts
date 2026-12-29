// The words of the rows of DailyReports.tsx, which the search of Settings reads too (../settings/search.ts).
import type { SettingsRows } from '../settings/search'
import { useInsights } from './store'

const available = (): boolean => useInsights.getState().state?.available === true

export const reportRows = {
  reports: {
    label: 'Send daily reports',
    description: 'Once a day worfy sends its developer errors of worfy with a few cleaned lines of its log, which features you used, and how many lines of code were merged. Off, worfy counts none of it, and what was not sent yet is deleted.',
    words: 'telemetry analytics statistics privacy errors crash',
  },
  last: { label: 'Last report', words: 'show what was sent telemetry privacy', available },
  install: { label: 'Installation ID', words: 'copy telemetry', available },
} satisfies SettingsRows
