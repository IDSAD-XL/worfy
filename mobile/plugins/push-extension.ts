// Puts the extension that opens a push (targets/push) into the Xcode project, which `expo prebuild --clean` writes anew each time:
// Expo itself knows no extensions. Its files stay where they are, the project only points at them.
import { createHash } from 'node:crypto'
import { globSync } from 'node:fs'
import { join } from 'node:path'
import { type ConfigPlugin, type XcodeProject, withXcodeProject } from 'expo/config-plugins'

/** Of the target, of its product and of the end of its bundle id. */
export const PUSH_TARGET = 'push'

/** All it is compiled from, seen from mobile/: its own file, and those it shares with the app. */
const sources = (mobile: string): string[] => globSync(['targets/push/*.swift', 'modules/worfy-link/ios/Push/*.swift'], { cwd: mobile }).map((file) => file.replaceAll('\\', '/')).sort()

export interface PushTarget {
  /** The bundle id of the app. */
  app: string
  /** iOS refuses an extension of another version than its app. */
  version: string
  build: string
  ios: string
  team?: string | undefined
}

/** Adds the target to `project`, whose folder is mobile/ios. Changes nothing but `project`. */
export function addPushTarget(project: XcodeProject, mobile: string, { app, version, build, ios, team }: PushTarget): void {
  // The ids of the library are random. These are the same each time, and so is the project that comes out.
  const random = project.generateUuid
  let made = 0
  project.generateUuid = () => createHash('sha256').update(`${PUSH_TARGET} ${made++}`).digest('hex').slice(0, 24).toUpperCase()
  try {
    // Without these two sections the library leaves out, silently, that the app needs the extension built first.
    const { objects } = project.hash.project
    objects.PBXTargetDependency ??= {}
    objects.PBXContainerItemProxy ??= {}
    const target = project.addTarget(PUSH_TARGET, 'app_extension', PUSH_TARGET, `${app}.${PUSH_TARGET}`)
    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', target.uuid)
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid)
    const group = project.addPbxGroup([], PUSH_TARGET, '..')
    project.addToPbxGroup(group.uuid, project.getFirstProject().firstProject.mainGroup)
    for (const file of sources(mobile)) project.addSourceFile(file, { target: target.uuid }, group.uuid)

    const settings: Record<string, string> = {
      APPLICATION_EXTENSION_API_ONLY: 'YES',
      CODE_SIGN_ENTITLEMENTS: '"../targets/push/push.entitlements"',
      CODE_SIGN_STYLE: 'Automatic',
      CURRENT_PROJECT_VERSION: `"${build}"`,
      GENERATE_INFOPLIST_FILE: 'NO',
      INFOPLIST_FILE: '"../targets/push/Info.plist"',
      IPHONEOS_DEPLOYMENT_TARGET: ios,
      MARKETING_VERSION: `"${version}"`,
      SWIFT_VERSION: '5.0',
      TARGETED_DEVICE_FAMILY: '"1"',
      ...(team === undefined ? {} : { DEVELOPMENT_TEAM: `"${team}"` }),
    }
    const configurations = project.pbxXCBuildConfigurationSection()
    const list = project.pbxXCConfigurationList()[target.pbxNativeTarget.buildConfigurationList]
    for (const { value } of list.buildConfigurations) Object.assign(configurations[value].buildSettings, settings)
  } finally {
    project.generateUuid = random
  }
}

export const withPushExtension: ConfigPlugin = (config) =>
  withXcodeProject(config, (mod) => {
    const { bundleIdentifier, buildNumber, deploymentTarget, appleTeamId } = mod.ios ?? {}
    if (bundleIdentifier === undefined || deploymentTarget === undefined || mod.version === undefined) throw new Error('app.config.ts names no bundle id, no version or no iOS')
    addPushTarget(mod.modResults, join(mod.modRequest.projectRoot), { app: bundleIdentifier, version: mod.version, build: buildNumber ?? '1', ios: deploymentTarget, team: appleTeamId })
    return mod
  })
