// The Health check row `git` of a Mac whose Xcode has a license nobody accepted (worfy-polish ticket 593): Xcode updates
// itself, and from then on /usr/bin/git answers every call with exit code 69 until a person accepts the license of Apple.
// worfy accepts it for nobody and never runs sudo: it names the command. Pure: main makes the row, the window its toast.
import type { Check } from '../ipc/first-run'

/** The command a person runs in a terminal; it accepts the license of Apple. */
export const XCODE_LICENSE_COMMAND = 'sudo xcodebuild -license accept'

/** Whether the row says that the license of Xcode stops git. */
export const saysXcodeLicense = (check: Pick<Check, 'id' | 'status' | 'command'>): boolean => check.id === 'git' && check.status === 'fail' && check.command === XCODE_LICENSE_COMMAND
