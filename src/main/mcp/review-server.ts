// The MCP server `worfy-review` (worfy-polish ticket 372): one tool, by which the Session of a scheduled run starts the
// review draft of a pull request in worfy's Review mode. Only a scheduled run on Claude Code gets it: the run brings the
// function that starts a draft with its launch (SessionLaunch.startReview, src/main/schedules/run.ts), and the driver
// serves it only beside the guard of the run's writes to GitHub (sessionOptions). An Agent review the person starts gets
// its draft from worfy before its first word, so no other Session has a way to start one.
//
// The tool takes the name of a pull request and nothing else: what a run may review is decided in main
// (src/main/schedules/reviews.ts), never by the call. A refusal is a result with `isError`, which the agent reads.
import { z } from 'zod'
import { REVIEW_SERVER_NAME } from '../../shared/agent/mcp-status'
import type { McpServer, McpToolResult } from '../vendors/mcp'
import type { ReviewStarter } from '../vendors/session'
import instructions from './agent-instructions-review.md?raw'

export const REVIEW_TOOL_NAME = 'review_draft_start'

const shape = {
  pull: z.string().min(1).max(200).describe('The pull request to review, as <owner>/<name>#<N>'),
}

/** Appended to the system prompt of the run's Session, beside SCHEDULED_RUN_INSTRUCTIONS. */
export const reviewInstructions = (): string => instructions.trim()

const text = (words: string, isError = false): McpToolResult => ({ content: [{ type: 'text', text: words }], ...(isError ? { isError } : {}) })

/** The server of one scheduled run; `start` opens the draft and answers what the agent does next. */
export function reviewServer(start: ReviewStarter): McpServer {
  return {
    name: REVIEW_SERVER_NAME,
    version: '1',
    tools: [
      {
        name: REVIEW_TOOL_NAME,
        description:
          "Start the review draft of one open pull request of somebody else in this Project's repositories, before you write the review: worfy opens it in Review mode on the user's machine, and you write it with bin/pr-review-draft. The answer names the commit to review. A refusal says why: go on with the next pull request. Nothing goes to GitHub.",
        shape,
        call: async (args) => {
          const parsed = z.object(shape).safeParse(args)
          if (!parsed.success) return text('Name one pull request as <owner>/<name>#<N>', true)
          try {
            return text(await start(parsed.data.pull))
          } catch (error) {
            return text(`Not started: ${error instanceof Error ? error.message : String(error)}`, true)
          }
        },
      },
    ],
  }
}
