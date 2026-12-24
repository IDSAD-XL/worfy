// The kind of an error as Settings may show it (worfy-polish ticket 366, src/main/assistant/schedule/error-kind.ts): a
// code or a name, never a word of the error's text.
import { describe, expect, it } from 'vitest'
import { errorKind } from '../../src/main/assistant/schedule/error-kind'

const TEXT = 'claude.ai Acme Metrics refused'

describe('errorKind', () => {
  it.each([
    [{ code: 'ENOENT', errorClass: 'spawn_failed' }, 'ENOENT'],
    [{ errorClass: 'process_exited_nonzero', exitCode: 127 }, 'exit code 127'],
    [{ errorCode: 'internal_error', errorClass: 'control_request_failed' }, 'internal_error'],
    [{ errorClass: 'executable_not_found' }, 'executable_not_found'],
    [{ transportError: 'query_closed' }, 'query_closed'],
    [{}, 'Error'],
    [{ name: 'AbortError' }, 'AbortError'],
  ])('is the code or the class the error carries, else its name: %o', (fields, kind) => {
    expect(errorKind(Object.assign(new Error(TEXT), fields))).toBe(kind)
  })

  it.each([
    [{ code: 'mcp.acme.example' }, 'Error'],
    [{ code: 'x'.repeat(65) }, 'Error'],
    [{ exitCode: TEXT }, 'Error'],
    [{ exitCode: 1.5 }, 'Error'],
    [{ code: TEXT, name: TEXT }, 'unknown error'],
  ])('takes no field that is not a plain word or a whole number: %o', (fields, kind) => {
    expect(errorKind(Object.assign(new Error(TEXT), fields))).toBe(kind)
  })

  it.each([[TEXT], [null], [undefined], [{ message: TEXT }]])('tells nothing of a thrown value that is no error: %o', (value) => {
    expect(errorKind(value)).toBe('unknown error')
  })
})
