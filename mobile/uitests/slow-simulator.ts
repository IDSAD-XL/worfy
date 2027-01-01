/**
 * The message of a test in which XCUITest gave up waiting for the Simulator, and nothing else was wrong: a slow runner does not start
 * the app, or does not answer what is on its page (CI run 53087032351, 2027-01-01, both). It says nothing of the app, so such a test
 * runs once more (vitest.config.ts). A test that found a fault beside it does not.
 */
export const SLOW_SIMULATOR = /^(?![^]*error: (?![^\n]*Timed out (?:attempting to launch app|while evaluating UI query)))[^]*error: /
