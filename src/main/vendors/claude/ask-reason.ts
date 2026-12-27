// Why Claude Code asks, in words for the person at the permission card (worfy-polish ticket 507). Claude Code names the
// check that fired (canUseTool's `decisionReason`) in words of its own; those worfy has seen it send, or found whole in
// the installed package (SDK 0.3.354), are worded here. Any other goes on as it is: the reason of a hook is written for a
// person already, and one with more text than is known here must lose none of it. The model reads the raw reason still
// (unattendedDeniedMessage, session.ts).
import { stripVTControlCharacters } from 'node:util'

/** Reasons without a part that changes. */
const KNOWN: ReadonlyMap<string, string> = new Map([
  ['This command requires approval', 'No permission rule allows this command'],
  ['Path is outside allowed working directories', 'The path is outside the folders this Session works in'],
  ['This shell -c script runs rm and could not be checked', 'The script in this command deletes files with rm, and Claude Code could not check which ones'],
])

/** `rm` of what is known only when the command runs (a variable, the output of another command), and that target when it is named. */
const UNKNOWN_TARGET = /^Dangerous (rm|rmdir) operation on statically-unresolvable target(?:: (.+))?$/su

/**
 * The reason of a request in plain words, one worfy does not know as Claude Code gave it; null: none. Without its terminal
 * codes, which the SDK says it may carry: Masking reads it next, and does not know a key that stands right after one.
 */
export function askReason(given: string | undefined): string | null {
  const raw = stripVTControlCharacters(given ?? '').trim()
  if (raw === '') return null
  const known = KNOWN.get(raw)
  if (known !== undefined) return known
  const unknown = UNKNOWN_TARGET.exec(raw)
  if (unknown === null) return raw
  const [, command = 'rm', target] = unknown
  return `Claude Code cannot tell before the command runs what its ${command} would delete${target === undefined ? '' : `: ${target}`}`
}
