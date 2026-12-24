// The kind of an error for the reason of a failed check (worfy-polish ticket 366): Settings show it, so it is a code, a
// class or a name, never the error's text, which may hold what a source wrote, an address or the name of another
// connector. Beside `code` and `exitCode` it reads the fields the Agent SDK puts on its errors (sdk.mjs 0.3.354:
// errorCode, errorClass, transportError).

const FIELDS = ['code', 'errorCode', 'errorClass', 'transportError', 'name'] as const
/** One plain word, as every code and class is: no space, dot, slash or @. */
const WORD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/u

/** `ENOENT`, `exit code 1`, `executable_not_found`, else the error's name; `unknown error` when it has none of them. */
export function errorKind(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error'
  const read = error as unknown as Record<string, unknown>
  if (Number.isInteger(read.exitCode)) return `exit code ${String(read.exitCode)}`
  const word = FIELDS.map((field) => read[field]).find((value) => typeof value === 'string' && WORD.test(value))
  return typeof word === 'string' ? word : 'unknown error'
}
