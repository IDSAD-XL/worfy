/**
 * Whether git takes `name` as the name of a branch: the rules of `git check-ref-format --branch`, without a git process.
 * Letters of any alphabet, `+` and `#` are fine. A name that starts with `-` is refused, so one that passes is never read
 * as an option by git or gh.
 */
export function validBranchName(name: string): boolean {
  if (name === '@' || name.startsWith('-') || name.endsWith('/') || name.endsWith('.')) return false
  if (name.includes('..') || name.includes('//') || name.includes('@{')) return false
  // eslint-disable-next-line no-control-regex -- control characters are exactly what git refuses
  if (/[\u0000- \u007f~^:?*[\\]/.test(name)) return false
  return name.split('/').every((part) => part !== '' && !part.startsWith('.') && !part.endsWith('.lock'))
}
