/** How xcodebuild names a Simulator: by its id or by its name. */
export function simulatorDestination(simulator: string): string

/** The commands that build the app and put it on one phone or into one Simulator: each its folder, the program and its arguments. */
export function commandsFor(target: { simulator?: string; device?: string; buildOnly?: boolean }, bundleId: string): string[][]
