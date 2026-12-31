/** One phone, or one Simulator, by its name or its id. */
export type Target = { device: string; simulator?: undefined } | { simulator: string; device?: undefined }

/** How the app is started anew: with `check` it writes the file with its device token and key, without it takes that file away. */
export function startCommand(target: Target, bundleId: string, check: boolean): { args: string[]; env: Record<string, string> }
/** How that file is copied from a phone to `to`. */
export function copyCommand(device: string, bundleId: string, to: string): string[]

/** The address a push goes to. Throws, without the text, when it is no https address of a push server. */
export function serverUrl(text: string): string
/** The key of the sender. Throws, without the text, when it has not the form of one. */
export function senderKey(text: string): string

/** The sealed text of a made-up push; `broken`: with one byte changed. `key` in hex. */
export function madeUp(key: string, number: number, options?: { broken?: boolean; now?: Date; place?: { computer: string; project: string; ask: string } }): Promise<string>
/** What Apple would hand to the phone. */
export function payloadOf(text: string): object

/** The device token and the key of the phone, both in hex; a Simulator has no token. */
export function secretsOf(target: Target, bundleId: string): Promise<{ key: string; device: string }>
export function pushToSimulator(simulator: string, bundleId: string, text: string): void
/** What the push server answered, in its own words. */
export function send(url: string, sender: string, device: string, text: string, fetcher?: typeof fetch): Promise<string>
