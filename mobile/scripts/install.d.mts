/** How xcodebuild names a Simulator: by its id or by its name. */
export function simulatorDestination(simulator: string): string

/** The commands that build the app and put it on one phone or into one Simulator: each its folder, the program and its arguments. */
export function commandsFor(target: { simulator?: string; device?: string; buildOnly?: boolean }, bundleId: string): string[][]

/** One device as `devicectl list devices` tells it, as far as anything here reads it. */
interface Listed {
  identifier: string
  hardwareProperties: { deviceType: string; reality?: string }
  connectionProperties: { pairingState: string }
}
/** The ids of the iPhones paired with this Mac; no Simulators. */
export function phonesOf(list: { result: { devices: Listed[] } }): string[]
/** The one iPhone paired with this Mac. Throws when there is none, or several. */
export function connectedPhone(): string
