// The colours and sizes of the accepted prototype, the same as those of the desktop app where it has them.
import { useColorScheme } from 'react-native'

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
}

export const useTheme = (): Theme => (useColorScheme() === 'dark' ? dark : light)

/** Letters grow with the text size of the phone, so a height is only ever the smallest one. 44 is the smallest a finger hits. */
export const size = {
  page: 16,
  card: 14,
  button: 12,
  row: 48,
  touch: 44,
  letter: { title: 28, section: 19, body: 16, small: 14 },
}
