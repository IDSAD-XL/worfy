// What scripts/install.mjs would run. Nothing here builds anything: npm run uitest and the job mobile-ios do.
import { describe, expect, it } from 'vitest'
import { commandsFor, phonesOf, simulatorDestination } from '../scripts/install.mjs'

/** The commands without their folders, each in one line. */
const lines = (...given: Parameters<typeof commandsFor>): string[] => commandsFor(...given).map(([, ...command]) => command.join(' '))

describe('scripts/install.mjs', () => {
  it('names a Simulator by its id when it has one, for several may share a name', () => {
    expect(simulatorDestination('iPhone 17')).toBe('platform=iOS Simulator,name=iPhone 17')
    expect(simulatorDestination('00000000-1111-2222-3333-444444444444')).toBe('platform=iOS Simulator,id=00000000-1111-2222-3333-444444444444')
  })

  it('signs nothing for a Simulator, starts it and puts the app into it', () => {
    const commands = lines({ simulator: 'iPhone 17' }, 'com.example.worfy')
    expect(commands.join('\n')).not.toMatch(/-allowProvisioningUpdates|DEVELOPMENT_TEAM|devicectl/)
    // One processor: a Release build for a Simulator is made twice otherwise.
    expect(commands.find((command) => command.startsWith('xcodebuild'))).toContain('ONLY_ACTIVE_ARCH=YES')
    expect(commands.slice(-3)).toEqual([
      'xcrun simctl bootstatus iPhone 17 -b',
      expect.stringMatching(/^xcrun simctl install iPhone 17 .*Release-iphonesimulator.worfy\.app$/),
      'xcrun simctl launch iPhone 17 com.example.worfy',
    ])
  })

  it('takes a Simulator for no phone: Xcode 27 lists each as an iPhone that is paired', () => {
    const listed = (identifier: string, over: { deviceType?: string; reality?: string; pairingState?: string } = {}) => ({
      identifier,
      hardwareProperties: { deviceType: over.deviceType ?? 'iPhone', reality: over.reality ?? 'physical' },
      connectionProperties: { pairingState: over.pairingState ?? 'paired' },
    })
    const devices = [listed('simulator', { reality: 'simulated' }), listed('phone'), listed('watch', { deviceType: 'appleWatch' }), listed('strange', { pairingState: 'unpaired' })]
    expect(phonesOf({ result: { devices } })).toEqual(['phone'])
    // An older Xcode says nothing of it, and lists no Simulators.
    expect(phonesOf({ result: { devices: [{ ...listed('older'), hardwareProperties: { deviceType: 'iPhone' } }] } })).toEqual(['older'])
  })

  it('builds a signed app for a phone, and installs nothing with --build-only', () => {
    const commands = lines({ device: 'the-phone' }, 'com.example.worfy')
    expect(commands.find((command) => command.startsWith('xcodebuild'))).toMatch(/-destination generic\/platform=iOS .*-allowProvisioningUpdates/)
    expect(commands.at(-1)).toBe('xcrun devicectl device process launch --device the-phone com.example.worfy')
    expect(lines({ device: 'the-phone', buildOnly: true }, 'com.example.worfy').join('\n')).not.toContain('devicectl')
  })
})
