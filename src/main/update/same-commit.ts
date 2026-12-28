/** Two SHAs of one commit, either of them perhaps short. */
export function sameCommit(a: string, b: string): boolean {
  if (a === '' || b === '') return false
  return a.startsWith(b) || b.startsWith(a)
}
