// The moves of workflow files that run now (profileEdit.move, src/main/ipc/profile-edit.ts): "Restart when idle" counts
// them as work (src/main/update/idle.ts, worfy-polish ticket 505), since the exit of worfy cuts off the git a move runs. A
// module of its own, so that the rule of the restart does not load the handlers of the form.
let inFlight = 0

/** How many moves run in this process. */
export const movesInFlight = (): number => inFlight

/** Counts a move from now until the returned function is called. */
export function moveStarted(): () => void {
  inFlight += 1
  let over = false
  return () => {
    if (over) return
    over = true
    inFlight -= 1
  }
}
