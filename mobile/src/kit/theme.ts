// The colours and sizes of the accepted prototype, the same as those of the desktop app where it has them.
import { useColorScheme, useWindowDimensions } from 'react-native'

const light = {
  bg: '#f7f7f9',
  surface: '#ffffff',
  raised: '#f2f2f5',
  border: '#cfcfd4',
  hair: 'rgba(0, 0, 0, 0.075)',
  text: '#1d1d1f',
  text2: '#48484a',
  muted: '#636366',
  primary: '#0071e3',
  primaryText: '#ffffff',
  accent: '#0062cc',
  press: '#f2f2f5',
  ready: '#30b07e',
  working: '#0071e3',
  blocked: '#ff9f0a',
  critical: '#d70015',
  workingText: '#0062cc',
  blockedText: '#a84b00',
  /** Letters on blockedText. */
  onBadge: '#ffffff',
  /** Under a field to search in, and what is not ready yet in a bar. */
  track: '#e4e4e9',
  /** Under what the person wrote themselves. */
  selected: '#e1ecfb',
  /** Under the answer an agent advises. */
  advised: '#e1ecfb',
  /** Under code and a command. */
  code: '#f2f2f5',
  /** What was done, and its words. */
  readyBg: '#e4f4ec',
  readyText: '#146b4b',
  /** The Orchestrator. */
  orch: '#a0527f',
  orchTint: '#f6eaf1',
  orchText: '#84406a',
  orchInner: '#ffffff',
}
export type Theme = typeof light
const dark: Theme = {
  bg: '#121110',
  surface: '#1b1a18',
  raised: '#22201e',
  border: '#3b3834',
  hair: 'rgba(255, 255, 255, 0.075)',
  text: '#ece8e1',
  text2: '#c2bcb2',
  muted: '#9c968d',
  primary: '#c8f25a',
  primaryText: '#121110',
  accent: '#c8f25a',
  press: '#2b2926',
  ready: '#c8f25a',
  working: '#5e9bff',
  blocked: '#ffae5c',
  critical: '#ff6b5e',
  workingText: '#5e9bff',
  blockedText: '#ffae5c',
  onBadge: '#121110',
  track: '#35322e',
  selected: '#2a2825',
  advised: '#2d3221',
  code: '#0b0a09',
  readyBg: '#23281a',
  readyText: '#c8f25a',
  orch: '#cc79a7',
  orchTint: '#2d2028',
  orchText: '#e3a3c5',
  orchInner: '#3a2a33',
}

export const useTheme = (): Theme => (useColorScheme() === 'dark' ? dark : light)

/** With the largest letters of iOS two texts have no room beside each other: the second goes under the first. */
export const useStacked = (): boolean => useWindowDimensions().fontScale > 1.3

/** Letters grow with the text size of the phone, so a height is only ever the smallest one. 44 is the smallest a finger hits. */
export const size = {
  page: 16,
  card: 14,
  button: 12,
  row: 48,
  touch: 44,
  letter: { title: 28, section: 19, name: 18, body: 16, line: 15, small: 14, tiny: 13 },
}
