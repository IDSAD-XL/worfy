// Whether the window of a check is open (src/main/acceptance/check-copy-driver.ts): "Restart when idle" counts it as work
// (src/main/update/idle.ts, worfy-guided-acceptance ticket 06), since the exit of worfy closes it with the words the person types there.
// A module of its own, so that the rule of the restart does not load the driver.
let open = false

export const checkWindowOpen = (): boolean => open

export function setCheckWindowOpen(now: boolean): void {
  open = now
}
