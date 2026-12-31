#!/usr/bin/env node
// Builds the app and puts it on a phone or into a Simulator. macOS with Xcode and CocoaPods:
//
//   node scripts/install.mjs                       the iPhone connected to this Mac
//   node scripts/install.mjs --device <name or id> another one
//   node scripts/install.mjs --simulator [<name or id>]  a Simulator; "iPhone 17" without a name
//   --build-only                                   builds and installs nothing
//   --dry-run                                      prints the commands and runs none
//
// A phone needs mobile/local.json with the bundle id and the Team ID of your own Apple account (app.config.ts reads it). A
// Simulator needs neither: nothing is signed for it. ios/ is written anew each time: change app.config.ts, never ios/.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'

const mobile = resolve(import.meta.dirname, '..')
const ios = join(mobile, 'ios')
const built = join(mobile, 'build', 'xcode')

/** How xcodebuild names a Simulator: by its id, or by its name, which several may have, one for each iOS. */
export const simulatorDestination = (simulator) => `platform=iOS Simulator,${/^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i.test(simulator) ? 'id' : 'name'}=${simulator}`

/**
 * The commands of one run, each with its folder. `target`: `{ simulator }` or `{ device }`; `bundleId`: what app.config.ts gives.
 */
export function commandsFor({ simulator, device, buildOnly = false }, bundleId) {
  const kind = simulator === undefined ? 'iphoneos' : 'iphonesimulator'
  const app = join(built, 'Build', 'Products', `Release-${kind}`, 'worfy.app')
  const destination = simulator === undefined ? 'generic/platform=iOS' : simulatorDestination(simulator)
  // The app and its extension have a bundle id each (plugins/push-extension.ts). By the Apple account it knows, Xcode registers
  // what is not registered yet, pushes for the app too, and makes a profile for each.
  const signing = simulator === undefined ? ['-allowProvisioningUpdates'] : []
  // Without it a Release build for a Simulator is made twice, for the Macs with Intel too.
  const archs = simulator === undefined ? [] : ['ONLY_ACTIVE_ARCH=YES']
  const commands = [
    [mobile, process.execPath, join(mobile, 'node_modules', 'expo', 'bin', 'cli'), 'prebuild', '--platform', 'ios', '--no-install', '--clean'],
    [ios, 'pod', 'install'],
    [ios, 'xcodebuild', '-workspace', 'worfy.xcworkspace', '-scheme', 'worfy', '-configuration', 'Release', '-destination', destination, '-derivedDataPath', built, '-quiet', ...signing, ...archs, 'build'],
  ]
  if (buildOnly) return commands
  if (simulator === undefined) commands.push([mobile, 'xcrun', 'devicectl', 'device', 'install', 'app', '--device', device, app], [mobile, 'xcrun', 'devicectl', 'device', 'process', 'launch', '--device', device, bundleId])
  else commands.push([mobile, 'xcrun', 'simctl', 'bootstatus', simulator, '-b'], [mobile, 'xcrun', 'simctl', 'install', simulator, app], [mobile, 'xcrun', 'simctl', 'launch', simulator, bundleId])
  return commands
}

/** The iPhones of what `devicectl list devices` says. It names each Simulator too, as an iPhone that is paired with this Mac. */
export const phonesOf = ({ result }) =>
  result.devices.filter(({ hardwareProperties, connectionProperties }) => hardwareProperties.deviceType === 'iPhone' && hardwareProperties.reality !== 'simulated' && connectionProperties.pairingState === 'paired').map(({ identifier }) => identifier)

/** The one phone this Mac sees; with none or several the person has to say which. */
export function connectedPhone() {
  const folder = mkdtempSync(join(tmpdir(), 'worfy-devices-'))
  try {
    const file = join(folder, 'devices.json')
    const { status, stderr } = spawnSync('xcrun', ['devicectl', 'list', 'devices', '--json-output', file], { encoding: 'utf8' })
    if (status !== 0) throw new Error(`the phones cannot be listed: ${stderr.trim()}`)
    const phones = phonesOf(JSON.parse(readFileSync(file, 'utf8')))
    if (phones.length !== 1) throw new Error(`${phones.length} phones are paired with this Mac: name one with --device`)
    return phones[0]
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

function main() {
  const { values, positionals } = parseArgs({
    options: { simulator: { type: 'boolean' }, device: { type: 'string' }, 'build-only': { type: 'boolean' }, 'dry-run': { type: 'boolean' } },
    allowPositionals: true,
  })
  const dry = values['dry-run'] === true
  const local = join(mobile, 'local.json')
  const { bundleId, teamId } = existsSync(local) ? JSON.parse(readFileSync(local, 'utf8')) : {}
  const target = values.simulator ? { simulator: positionals[0] ?? 'iPhone 17' } : { device: values.device ?? (dry || values['build-only'] ? 'the-phone' : connectedPhone()) }
  if (target.device !== undefined && !dry && (bundleId === undefined || teamId === undefined)) throw new Error('a phone takes only a signed app: write { "bundleId": "...", "teamId": "..." } into mobile/local.json')
  for (const [cwd, command, ...args] of commandsFor({ ...target, buildOnly: values['build-only'] }, bundleId ?? 'com.example.worfy')) {
    process.stdout.write(`${[command, ...args].join(' ')}\n`)
    if (dry) continue
    // CocoaPods stops at a path with other letters than ASCII when the language of the shell is not UTF-8.
    const { error, status } = spawnSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, LANG: 'en_US.UTF-8' } })
    if (error) throw error
    if (status !== 0) throw new Error(`${command} ended with ${status}`)
  }
}

if (process.argv[1] === import.meta.filename) {
  try {
    main()
  } catch (error) {
    process.stderr.write(`install: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
