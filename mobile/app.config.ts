// What Expo writes the Xcode project from. The bundle id and the Team ID of a person stand in mobile/local.json, which git does
// not know: { "bundleId": "com.example.me.worfy", "teamId": "..." }. Without the file the app is built for a Simulator only.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExpoConfig } from 'expo/config'
import { version } from './package.json'

const file = join(__dirname, 'local.json')
const local = (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) as { bundleId?: string; teamId?: string }

const config: ExpoConfig = {
  name: 'worfy',
  slug: 'worfy-mobile',
  version,
  platforms: ['ios'],
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: local.bundleId ?? 'com.example.worfy',
    ...(local.teamId === undefined ? {} : { appleTeamId: local.teamId }),
    supportsTablet: false,
    deploymentTarget: '17.0',
    infoPlist: { NSLocalNetworkUsageDescription: 'worfy connects to your computer in this network.', NSBonjourServices: ['_worfy._tcp'] },
  },
}
export default config
