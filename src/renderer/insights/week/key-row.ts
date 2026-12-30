// The words of the row of OwnerKey.tsx, which the search of Settings reads too (../../settings/search.ts).
import type { SettingsRow } from '../../settings/search'
import { useWeeks } from './store'

/** Whether the row is on its page: with a key, or asked for by "Show weekly analytics" of the Command palette. */
export const keyRowShown = ({ has, asked }: Pick<ReturnType<typeof useWeeks.getState>, 'has' | 'asked'>): boolean => has === true || asked

export const ownerKeyRow = {
  label: 'Owner key',
  description: 'The key of the server the daily reports go to. With it worfy shows its developer what breaks and what is used, week by week. It stays on this computer.',
  words: 'weekly analytics server',
  available: () => keyRowShown(useWeeks.getState()),
} satisfies SettingsRow
