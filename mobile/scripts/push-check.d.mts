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

/** How often the script looks for the file of the app, and the pause between two looks in ms. */
export const LOOKS: number
export const EVERY: number
/** Runs xcrun with these arguments and waits for its end. */
export type Run = (args: string[], env?: Record<string, string>) => { status: number | null; stdout: string; stderr: string }
/**
 * The device token and the key of the phone, both in hex. A Simulator, which only simulator.test.ts asks, has no token. `signals`: who
 * tells of SIGINT, SIGTERM and SIGHUP, `every`: the pause between two looks, in ms.
 */
export function secretsOf(target: Target, bundleId: string, options?: { run?: Run; signals?: NodeJS.EventEmitter; every?: number }): Promise<{ key: string; device: string }>
/** One line from the person. `hidden`: the question is shown and the answer is not. */
export function ask(question: string, options?: { hidden?: boolean; input?: NodeJS.ReadableStream & { isTTY?: boolean }; output?: NodeJS.WritableStream }): Promise<string>
/** What the push server answered, in its own words. */
export function send(url: string, sender: string, device: string, text: string, fetcher?: typeof fetch): Promise<string>
