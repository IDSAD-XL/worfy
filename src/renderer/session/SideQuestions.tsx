import { Markdown } from '../markdown/Markdown'
import { dismissSideQuestion, isAskedOf, useSideQuestions, type SideQuestion } from './side-questions'
import './side-questions.css'

// The side questions of a Node over its input field (worfy-polish ticket 181): each with its answer, or why there is
// none, until it is dismissed. They are no part of the transcript: the conversation goes on as if they were not asked.
// Only those of the conversation shown are here (side-questions.ts).

const NONE: readonly SideQuestion[] = []

export function SideQuestions({ id, projectId, sessionId, conversation }: { id: string; projectId: string; sessionId: string | null; conversation: string | null }) {
  const questions = useSideQuestions(({ asked }) => asked[id] ?? NONE).filter((each) => isAskedOf(each, sessionId, conversation))
  if (questions.length === 0) return null
  return (
    <section className="w-side" aria-label="Side questions" data-testid="side-questions">
      {questions.map((each) => (
        <article key={each.id} className="w-side__item" data-testid="side-question">
          <div className="w-side__head">
            <span className="w-side__label">Side question · not part of the conversation</span>
            <button type="button" className="w-side__dismiss" aria-label={`Dismiss side question: ${each.question}`} title="Dismiss" onClick={() => dismissSideQuestion(id, each.id)}>
              ×
            </button>
          </div>
          <p className="w-side__question" data-testid="side-question-text">
            {each.question}
          </p>
          <div className="w-side__reply" aria-live="polite" data-testid="side-question-reply">
            {each.reply === null ? (
              <span className="w-side__waiting">Answering…</span>
            ) : each.reply.answer !== null ? (
              <Markdown text={each.reply.answer} projectId={projectId} breaks />
            ) : (
              <span className="w-side__error">{each.reply.error}</span>
            )}
          </div>
        </article>
      ))}
    </section>
  )
}
