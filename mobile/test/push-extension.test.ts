// The extension that opens a push, as plugins/push-extension.ts puts it into the project Expo writes, and what app.config.ts asks for
// it. That Xcode builds it: the job mobile-ios.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterAll, describe, expect, it } from 'vitest'
import { removeTestTree } from '../../test/remove'

const MOBILE = join(import.meta.dirname, '..')

interface Project {
  hash: { project: { objects: Record<string, Record<string, Record<string, unknown>>> } }
  parseSync(): Project
  writeSync(): string
}
const { project: read } = createRequire(join(MOBILE, 'package.json'))('xcode') as { project(file: string): Project }
// By a name and not by an import: the type check of the root reads this file without the packages of mobile/.
const load = <Module>(file: string): Promise<Module> => import(join(MOBILE, file)) as Promise<Module>
const { addPushTarget } = await load<{ addPushTarget(project: Project, mobile: string, target: { app: string; version: string; build: string; ios: string; team?: string }): void }>('plugins/push-extension.ts')

/** The project of the template that `expo prebuild` starts from: a file of a tar archive. */
function template(): string {
  const tar = gunzipSync(readFileSync(join(MOBILE, 'node_modules/expo/template.tgz')))
  for (let at = 0; at < tar.length; ) {
    const field = (from: number, length: number): string => tar.toString('utf8', at + from, at + from + length).replace(/\0.*$/s, '')
    const size = parseInt(field(124, 12), 8) || 0
    if (field(0, 100).endsWith('.xcodeproj/project.pbxproj')) return tar.toString('utf8', at + 512, at + 512 + size)
    at += 512 + Math.ceil(size / 512) * 512
  }
  throw new Error('The template of Expo has no Xcode project')
}

const folder = mkdtempSync(join(tmpdir(), 'worfy-push-extension-'))
afterAll(() => removeTestTree(folder))
const TARGET = { app: 'com.example.worfy', version: '0.1.0', build: '7', ios: '17.0', team: 'EXAMPLE123' }

function built(target: Parameters<typeof addPushTarget>[2] = TARGET): Project {
  const file = join(folder, 'project.pbxproj')
  writeFileSync(file, template())
  const project = read(file).parseSync()
  addPushTarget(project, MOBILE, target)
  return project
}
/** What stands in a section, without the comments of Xcode. */
const all = (project: Project, section: string): Record<string, unknown>[] => Object.entries(project.hash.project.objects[section] ?? {}).filter(([id]) => !id.endsWith('_comment')).map(([, one]) => one)
const bare = (value: unknown): string => String(value).replaceAll('"', '')

describe('the extension in the Xcode project', () => {
  it('is the same each time', () => {
    expect(built().writeSync()).toBe(built().writeSync())
  })

  it('has the bundle id under that of the app, its version, its team, and its own entitlements', () => {
    const settings = all(built(), 'XCBuildConfiguration').map(({ buildSettings }) => buildSettings as Record<string, unknown>).filter((one) => bare(one.PRODUCT_NAME) === 'push')
    expect(settings).toHaveLength(2)
    for (const one of settings) {
      expect(Object.fromEntries(['PRODUCT_BUNDLE_IDENTIFIER', 'MARKETING_VERSION', 'CURRENT_PROJECT_VERSION', 'DEVELOPMENT_TEAM', 'IPHONEOS_DEPLOYMENT_TARGET', 'CODE_SIGN_STYLE', 'CODE_SIGN_ENTITLEMENTS'].map((name) => [name, bare(one[name])]))).toEqual({
        PRODUCT_BUNDLE_IDENTIFIER: 'com.example.worfy.push',
        MARKETING_VERSION: '0.1.0',
        CURRENT_PROJECT_VERSION: '7',
        DEVELOPMENT_TEAM: 'EXAMPLE123',
        IPHONEOS_DEPLOYMENT_TARGET: '17.0',
        CODE_SIGN_STYLE: 'Automatic',
        CODE_SIGN_ENTITLEMENTS: '../targets/push/push.entitlements',
      })
    }
    expect(built({ ...TARGET, team: undefined }).writeSync()).not.toContain('EXAMPLE123')
  })

  it('is built before the app, goes into it, and is compiled from its own file and the shared ones', () => {
    const project = built()
    const [app, push] = all(project, 'PBXNativeTarget') as { name: string; productType: string; dependencies: unknown[]; buildPhases: { value: string }[] }[]
    expect([bare(push?.name), bare(push?.productType)]).toEqual(['push', 'com.apple.product-type.app-extension'])
    expect(app?.dependencies).toHaveLength(1)
    // 13: the folder PlugIns of the app.
    expect(all(project, 'PBXCopyFilesBuildPhase')).toMatchObject([{ dstSubfolderSpec: 13, files: [{ comment: 'push.appex in Copy Files' }] }])
    const phases = project.hash.project.objects.PBXSourcesBuildPhase ?? {}
    const files = push?.buildPhases.flatMap(({ value }) => (phases[value]?.files as { comment: string }[] | undefined) ?? []).map(({ comment }) => comment)
    expect(files?.sort()).toEqual(['NotificationService.swift in Sources', 'PushKey.swift in Sources', 'PushNotice.swift in Sources', 'SealedPush.swift in Sources'])
  })
})

describe('what app.config.ts asks for', () => {
  it('is the group of the app first and the one it shares second: iOS puts the keys of the links into the first', async () => {
    const { default: config } = await load<{ default: { ios: { entitlements: Record<string, unknown>; infoPlist: Record<string, unknown> } } }>('app.config.ts')
    const own = '$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)'
    expect(config.ios.entitlements).toEqual({ 'aps-environment': 'development', 'keychain-access-groups': [own, `${own}.push`] })
    expect(config.ios.infoPlist.WorfyPushGroup).toBe(`${own}.push`)
    // The extension has the second alone: it is the one of its own bundle id.
    const groupsOf = (file: string): string[] => [...readFileSync(join(MOBILE, 'targets/push', file), 'utf8').matchAll(/<string>(\$\(AppIdentifierPrefix\)[^<]*)<\/string>/g)].map(([, group]) => group ?? '')
    expect(groupsOf('push.entitlements')).toEqual([own])
    expect(groupsOf('Info.plist')).toEqual([own])
  })
})
