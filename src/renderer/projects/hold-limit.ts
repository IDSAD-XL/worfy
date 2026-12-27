// Apart from switch-hold.ts, so that the end-to-end test of the change of Project reads it without the page's code.

/**
 * How long the Project before stays on screen at most while one the window opens for the first time is read. By the
 * measure of the change (test/e2e/project-switch.spec.ts) with a Project of the size of worfy's own repository: its
 * Epics come 0.6–0.7 s after the click, the slowest of its parts.
 */
export const HOLD_MS = 800

/** A Project read sooner than this is not said to be opening: the words and the pointer of a wait would only flicker. */
export const SIGN_MS = 150
