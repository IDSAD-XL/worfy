// What Expo writes the Xcode project from. The bundle id and the Team ID of a person stand in mobile/local.json, which git does
// not know: { "bundleId": "com.example.me.worfy", "teamId": "..." }. Without the file the app is built for a Simulator only.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExpoConfig } from 'expo/config'
import { version } from './package.json'
import { PUSH_TARGET, withPushExtension } from './plugins/push-extension.ts'

const file = join(__dirname, 'local.json')
const local = (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) as { bundleId?: string; teamId?: string }

/** The Keychain group of the app alone, in the words of Xcode, which knows the prefix of the team. */
const OWN_GROUP = '$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)'

const config: ExpoConfig = {
  name: 'worfy',
  slug: 'worfy-mobile',
  version,
  platforms: ['ios'],
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: local.bundleId ?? 'com.example.worfy',
    ...(local.teamId === undefined ? {} : { appleTeamId: local.teamId }),
    supportsTablet: false,
    deploymentTarget: '17.0',
    infoPlist: {
      NSLocalNetworkUsageDescription: 'worfy connects to your computer in this network.',
      NSBonjourServices: ['_worfy._tcp'],
      WorfyPushGroup: `${OWN_GROUP}.${PUSH_TARGET}`,
    },
    entitlements: {
      // The environment of Apple that an app signed on a Mac belongs to. TestFlight signs it for `production`.
      'aps-environment': 'development',
      // The order matters. iOS adds what names no group to the first one, and that is where the keys of the links have always been:
      // without this entitlement the group is the id of the app too. The extension has the second group alone.
      'keychain-access-groups': [OWN_GROUP, `${OWN_GROUP}.${PUSH_TARGET}`],
    },
  },
}
export default withPushExtension(config)
