// The night Run's gh answers with returns of Ticket 07 (worfy-ticket-path ticket 02): its row of Stages has arcs.
// test/contract/flight-recorder-night-returns.test.ts checks what main makes of it, test/e2e/flight-recorder-detail.spec.ts
// draws it in the built app.
//
// In the night fixture both commits of PR 460 (Ticket 07) were committed after the PR opened, so the PR opens with
// no head and the Gate's REJECTED comment (00:19:24) is on no head. Here the first commit is committed before the PR
// opened: REJECTED sends Ticket 07 back from Agent review to Implementing, VERIFIED (00:39:35) passes the review, and
// the second commit (00:39:42) is a new head, back from Gate & merge to Agent review.

/** The PR whose answer changes, and the branch of its Ticket. */
export const RETURNS_PR = 460
export const RETURNS_TICKET = 'worfy-pipeline/07'
const FIRST_COMMIT_AT = '2026-10-18T00:10:00Z'

interface PrAnswer {
  number?: number
  commits?: { committedDate?: string }[]
}

/** A gh answer of the night fixture (`pr-view-<n>.json`, `run-list-*.json`) as the variant gives it. */
export function withReturns<T>(answer: T): T {
  const pr = answer as PrAnswer
  if (pr === null || typeof pr !== 'object' || pr.number !== RETURNS_PR || !Array.isArray(pr.commits)) return answer
  return { ...pr, commits: pr.commits.map((commit, index) => (index === 0 ? { ...commit, committedDate: FIRST_COMMIT_AT } : commit)) } as T
}
