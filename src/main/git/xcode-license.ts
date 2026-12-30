// Whether git of this Mac stands still because nobody accepted the license of Xcode (worfy-polish ticket 593). The git of
// macOS then answers every call with exit code 69 and these words, and each screen of worfy shows an empty list or an
// error of its own. The readers of the workflow, which ask git all the time (src/main/workflow/main-ref.ts, reader.ts),
// hand each answer to noteGit, and its fetch each failure: it may run another git, so its success ends no refusal. The
// listeners hear of the first refusal and of the first answer after it.
// Health then asks git itself (src/main/first-run/git-row.ts): a note alone is not the row. Nothing here runs a program.

/** What git says then: "You have not agreed to the Xcode license agreements. Please run 'sudo xcodebuild -license' ..."; older ones differ but for the command. */
const LICENSE_WORDS = /\bxcodebuild -license\b/u

/** Whether what git wrote, or the message of its failure, is the refusal of the license. */
export const refusedByXcodeLicense = (text: string): boolean => LICENSE_WORDS.test(text)

let refused = false
const listeners = new Set<() => void>()

/** An answer of git: null when it worked, else the error of execFile, whose message holds what git wrote. Any other failure says nothing. */
export function noteGit(error: Error | null): void {
  const now = error === null ? false : refusedByXcodeLicense(error.message) ? true : refused
  if (now === refused) return
  refused = now
  for (const listener of listeners) listener()
}

/** Calls `listener` when git begins to refuse for the license, and when it answers again; returns the unsubscribe. */
export function onXcodeLicense(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
