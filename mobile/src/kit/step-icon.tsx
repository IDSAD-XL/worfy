// The icon of one step of an agent's work: the same strokes as in worfy (src/shared/chat/step-paths.ts). Words say what it is
// wherever it stands, so VoiceOver passes over it.
import Svg, { Path } from 'react-native-svg'
import { STEP_PATHS } from '../../../src/shared/chat/step-paths'
import type { StepKind } from '../../../src/shared/chat/steps'
import { type Theme, useTheme } from './theme'

/** Signs of the phone itself, in the same square. */
const SIGNS = { agent: 'M2.5 3h5v4h-5zM8.500 9.500h5v4h-5zM5 7v4.500h3.500', send: 'M8 13.2V3M3.6 7.2L8 2.8l4.4 4.400' }

export function StepIcon({ kind, color = 'muted', width = 16, stroke = 1.4 }: { kind: StepKind | keyof typeof SIGNS; color?: keyof Theme; width?: number; stroke?: number }) {
  const theme = useTheme()
  return (
    <Svg width={width} height={width} viewBox="0 0 16 16" accessibilityElementsHidden>
      <Path d={kind === 'agent' || kind === 'send' ? SIGNS[kind] : STEP_PATHS[kind]} fill="none" stroke={theme[color]} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}
