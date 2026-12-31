// The Story view (Epic worfy-code-stories, ticket 09): a Code story over the whole main area, beside Run history,
// in the presentation «Stories» — variant B of docs/product/code-stories/prototype-story-ui-variants.html, the
// owner's decision 26. One screen at a time; over it the bar of segments, one per screen, the screens already seen
// marked; a click on the right half of the screen or → goes on, on the left half or ← goes back. A wide window puts
// the code on the left and the text on the right, a narrow one (under NARROW_WIDTH) one column, text first. An
// Epic story has its chapters over the segments: Start, a ring per PR of the Epic, Seams between tickets, Summary
// and Check, then Check yourself when the story has questions. Esc goes back to where the story was opened
// (worfy-project-panel ticket 10).
//
// What a screen shows is the story's own words, in its language: the field labels, the frame titles and "not
// recorded" come from labels.json, and "not recorded" is shown as it is. The words of the view itself are English.
// The code of a fragment comes through `codeOf` (open.ts): the view reads no file and no git.
//
// Lines selected in the code of a step, or the whole fragment with "Ask a question", open a question field after them
// (LineQuestion.tsx, ticket 12); the answers show after the lines they were asked about. Only with a Project.
//
// The screens read stay marked after a restart (ticket 13): with a Project, main keeps each screen shown in worfy's data
// (story-marks.ts) — a step by its Ticket and its number inside it, so a mark stays on its step when an earlier chapter
// of an Epic becomes ready. The last screen, "Check yourself", takes an answer to each question before it shows the
// right one, with links to the steps that show its lines (SelfCheck.tsx).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import {
  notRecorded,
  seamsStepNumber,
  storyLabels,
  type StoryChapter,
  type StoryFile,
  type StoryFragment,
  type StoryHandoff,
  type StoryLabels,
  type StoryLanguage,
  type StoryQuestion,
  type StoryStep,
} from '../../shared/stories/schema'
import type { StoryAnswer, StoryQuestionLines, StoryReadMark } from '../../shared/ipc/stories'
import { Markdown } from '../markdown/Markdown'
import { leaveReturnable, setView, useNavigation } from '../session/navigation'
import { Button } from '../theme/Button'
import { Chip } from '../theme/Chip'
import { SpinnerWords } from '../theme/kit/Spinner'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import { layerOf, openLayers } from '../theme/open-layers'
import { JunctionsDiagram } from './JunctionsDiagram'
import { LineAnswer, LineQuestion } from './LineQuestion'
import { addStoryAnswer, useStoryAnswers } from './story-answers'
import { markRead, sameMark, useStoryMarks } from './story-marks'
import { SelfCheck, type LinesStep } from './SelfCheck'
import { useStoryView, type FragmentCode, type FragmentCodeSource } from './open'
import './stories.css'

/** Under this width of the view the code goes under the text, in one column (the prototype's 760 px). */
const NARROW_WIDTH = 760

/** One screen of the story. */
type Screen =
  | { kind: 'step'; step: StoryStep; number: number; place: StepPlace; head: string | null; pr: number | null; chapter: StoryChapter | null }
  | { kind: 'start'; text: string; requirement: string }
  | { kind: 'not-ready'; chapter: StoryChapter }
  | { kind: 'seams'; number: number; text: string; handoffs: readonly StoryHandoff[] }
  | { kind: 'summary'; text: string }
  | { kind: 'check'; text: string }
  | { kind: 'check-yourself'; questions: readonly StoryQuestion[] }

/** A chapter of an Epic story over the segments: its ring, its name and the screens it holds. */
interface Chapter {
  id: string
  ring: string
  label: string
  title: string
  from: number
  to: number
  ready: boolean
}

/** The screens of a story in order, and the chapters of an Epic story (none for the story of a PR). */
function screensOf(story: StoryFile): { screens: Screen[]; chapters: Chapter[] } {
  const labels = storyLabels(story.header.language)
  const screens: Screen[] = []
  const chapters: Chapter[] = []
  const chapter = (id: string, ring: string, label: string, title: string, add: () => void, ready = true) => {
    const from = screens.length
    add()
    chapters.push({ id, ring, label, title, from, to: screens.length - 1, ready })
  }
  if (story.kind === 'pr') {
    story.steps.forEach((step, index) =>
      screens.push({ kind: 'step', step, number: index + 1, place: { ticket: story.header.ticket, step: index + 1 }, head: story.header.commit, pr: story.header.pr, chapter: null }),
    )
  } else {
    let number = 0
    chapter('start', '!', labels.start, labels.start, () => screens.push({ kind: 'start', text: story.start.text, requirement: story.start.requirement }))
    for (const each of story.chapters) {
      const name = each.pr === null ? 'PR -' : `#${String(each.pr)}`
      chapter(
        `ticket-${each.ticket}`,
        each.ticket,
        name,
        `${each.pr === null ? 'PR -' : `PR #${String(each.pr)}`} · ${each.ticket} — ${each.title}`,
        () => {
          if (!each.ready) screens.push({ kind: 'not-ready', chapter: each })
          else
            each.steps.forEach((step, index) =>
              screens.push({ kind: 'step', step, number: (number += 1), place: { ticket: each.ticket, step: index + 1 }, head: each.head, pr: each.pr, chapter: each }),
            )
        },
        each.ready,
      )
    }
    chapter('seams', '⇄', labels.seams, labels.seams, () => screens.push({ kind: 'seams', number: seamsStepNumber(story), text: story.seams.text, handoffs: story.seams.handoffs }))
    chapter('summary', '✓', labels.summary, labels.summary, () => screens.push({ kind: 'summary', text: story.summary }))
    chapter('check', '✓', labels.check, labels.check, () => screens.push({ kind: 'check', text: story.check }))
  }
  if (story.checkYourself.length > 0) {
    const add = () => screens.push({ kind: 'check-yourself', questions: story.checkYourself })
    if (story.kind === 'epic') chapter('check-yourself', '?', labels.checkYourself, labels.checkYourself, add)
    else add()
  }
  return { screens, chapters }
}

/** The mark of a screen read: a step by its Ticket and number, another screen by its kind; none for a chapter not ready. */
function markOf(screen: Screen): StoryReadMark | null {
  switch (screen.kind) {
    case 'step':
      return { ticket: screen.place.ticket, step: screen.place.step }
    case 'not-ready':
      return null
    default:
      return { screen: screen.kind }
  }
}

/** The fragments a step screen shows: a code step's one, the lines review checked; none for another screen. */
function fragmentsOf(screen: Screen): readonly StoryFragment[] {
  if (screen.kind !== 'step') return []
  if (screen.step.kind === 'code') return [screen.step.fragment]
  return screen.step.frame === 'review' ? screen.step.fragments : []
}

/** The first step among `screens` that shows `lines` (`path:line` or `path:from-to`) of an answer; null when none does. */
function stepWithLines(screens: readonly Screen[], lines: string, labels: StoryLabels): LinesStep | null {
  const match = /^(.+):(\d+)(?:-(\d+))?$/u.exec(lines)
  if (match === null) return null
  const [, path, first, last] = match
  const from = Number(first)
  const to = last === undefined ? from : Number(last)
  const index = screens.findIndex((screen) => fragmentsOf(screen).some((fragment) => fragment.path === path && fragment.startLine <= to && fragment.endLine >= from))
  return index < 0 ? null : { index, name: screenName(screens[index]!, labels) }
}

/** What a segment and the meta line call a screen. */
function screenName(screen: Screen, labels: StoryLabels): string {
  switch (screen.kind) {
    case 'step':
      return `${String(screen.number)}. ${screen.step.kind === 'code' ? screen.step.title : labels[screen.step.frame]}`
    case 'start':
      return labels.start
    case 'not-ready':
      return `${screen.chapter.ticket} — ${screen.chapter.title}`
    case 'seams':
      return `${String(screen.number)}. ${labels.seams}`
    case 'summary':
      return labels.summary
    case 'check':
      return labels.check
    case 'check-yourself':
      return labels.checkYourself
  }
}

/** A fence longer than any run of backticks in the code, so no line of it closes the block. */
function fenced(code: string, head: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((match) => match[0].length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${head}\n${code}\n${fence}`
}

/** The fragment as a ```story block of the Markdown renderer: line numbers from its first line, its key lines. */
const storyCodeMarkdown = (shown: FragmentCode): string => fenced(shown.code, `story from=${String(shown.startLine)} key=${shown.keyLines.join(',')}`)

interface Context {
  story: StoryFile
  language: StoryLanguage
  labels: StoryLabels
  missing: string
  codeOf: FragmentCodeSource
  projectId: string | undefined
  storyDir: string | undefined
  /** The step that shows lines of an answer of "Check yourself", and the opening of a screen. */
  stepOf: (lines: string) => LinesStep | null
  open: (index: number) => void
}

/** A field of the story: "not recorded" as it is, anything else as Markdown. */
function Value({ text, context }: { text: string; context: Context }) {
  if (text.trim() === context.missing) return <p className="w-story__missing">{text}</p>
  return <Markdown text={text} projectId={context.storyDir === undefined ? undefined : context.projectId} baseDir={context.storyDir} />
}

/** Above the story's own code when the anchor commit holds other code there (`stories.code`, reason `changed`). */
const CHANGED_NOTE = 'The code of the PR head: the main branch no longer holds it in this form.'
/**
 * Above the story's own code when main answers `no-anchor`: no anchor commit, a commit git cannot read (a shallow clone, a
 * PR head not fetched), or a path outside the repository.
 */
const NO_ANCHOR_NOTE = "The code as the story quotes it: git cannot read the code at this story's commit."

/** The first and the last line of the selection inside `container`, by their `data-line`; null when it holds none. */
function selectedLines(container: Element): { from: number; to: number } | null {
  const selection = globalThis.getSelection?.()
  if (selection === null || selection === undefined || selection.isCollapsed || selection.anchorNode === null || selection.focusNode === null) return null
  const lineOf = (node: Node): number | null => {
    const element = node instanceof Element ? node : node.parentElement
    const line = element?.closest('[data-line]')
    return line === null || line === undefined || !container.contains(line) ? null : Number(line.getAttribute('data-line'))
  }
  const anchor = lineOf(selection.anchorNode)
  const focus = lineOf(selection.focusNode)
  if (anchor === null || focus === null) return null
  return { from: Math.min(anchor, focus), to: Math.max(anchor, focus) }
}

/** Where a step is: its Ticket (a PR story's own, an Epic story's chapter's) and its number inside it, as answers name it. */
type StepPlace = Pick<StoryQuestionLines, 'ticket' | 'step'>

/** The answers about step `place`: those asked about it, whichever chapters were ready then. */
const answersOfStep = (answers: readonly StoryAnswer[], place: StepPlace): StoryAnswer[] =>
  answers.filter((answer) => answer.about.ticket === place.ticket && answer.about.step === place.step)

/**
 * Answers of a step that fit no line it shows — a file or lines the step no longer quotes —, at its end, each marked as
 * asked about an earlier text of the story.
 */
function StrayAnswers({ answers, context, testId }: { answers: readonly StoryAnswer[]; context: Context; testId: string }) {
  if (answers.length === 0) return null
  return (
    <div className="w-story-code__answers" data-testid={testId}>
      {answers.map((answer) => (
        <LineAnswer key={`${answer.at}:${answer.question}`} answer={answer} language={context.language} earlier />
      ))}
    </div>
  )
}

/** The answers of step `place` about none of `paths`, the files its fragments quote: at the end of the step. */
function StepAnswers({ place, paths, context }: { place: StepPlace; paths: readonly string[]; context: Context }) {
  const { answers } = useStoryAnswers(context.projectId, context.story)
  return <StrayAnswers answers={answersOfStep(answers, place).filter((answer) => !paths.includes(answer.about.path))} context={context} testId="story-step-answers" />
}

/**
 * The code of one fragment on the dark card: its path and lines over it, the lines from `codeOf`. With a Project, lines
 * selected in it (or all of them, "Ask a question") open the question field after them, and the answers about them
 * show after their last line; those about lines it no longer shows, after the code.
 */
function FragmentBlock({ fragment, head, pr, place, context }: { fragment: StoryFragment; head: string | null; pr: number | null; place: StepPlace; context: Context }) {
  const [shown, setShown] = useState<{ code: FragmentCode } | { error: string } | null>(null)
  const [asking, setAsking] = useState<{ from: number; to: number } | null>(null)
  // While a question is being answered its field stays: a new selection or «Ask a question» waits for the outcome.
  const [busy, setBusy] = useState(false)
  const askButton = useRef<HTMLButtonElement>(null)
  const { answers, digest } = useStoryAnswers(context.projectId, context.story)
  const { labels } = context
  useEffect(() => {
    let live = true
    context.codeOf(fragment, head, pr).then(
      (code) => {
        if (live) setShown({ code })
      },
      (error: unknown) => {
        if (live) setShown({ error: error instanceof Error ? error.message : String(error) })
      },
    )
    return () => {
      live = false
    }
  }, [context, fragment, head, pr])
  const slash = fragment.path.lastIndexOf('/')
  const code = shown === null ? null : 'code' in shown ? shown.code : { code: fragment.code, startLine: fragment.startLine, keyLines: fragment.keyLines, fromHead: true }
  const lines = code === null ? `${String(fragment.startLine)}–${String(fragment.endLine)}` : `${String(code.startLine)}–${String(code.startLine + code.code.split('\n').length - 1)}`
  const projectId = context.projectId
  const canAsk = projectId !== undefined && code !== null
  const about = (range: { from: number; to: number }): StoryQuestionLines => ({ ...place, path: fragment.path, ...range })
  const textOf = (range: { from: number; to: number }): string =>
    code === null
      ? ''
      : code.code
          .split('\n')
          .slice(range.from - code.startLine, range.to - code.startLine + 1)
          .join('\n')
  const whole = code === null ? null : { from: code.startLine, to: code.startLine + code.code.split('\n').length - 1 }
  const mine = answersOfStep(answers, place).filter((answer) => answer.about.path === fragment.path)
  // An answer about lines the code no longer shows stays visible: after the code, marked as asked about an earlier text.
  const stray = whole === null ? [] : mine.filter((answer) => answer.about.to < whole.from || answer.about.to > whole.to)
  const aside = (line: number): ReactNode => {
    const items: ReactNode[] = mine
      .filter((answer) => answer.about.to === line)
      .map((answer) => <LineAnswer key={`${answer.at}:${answer.question}`} answer={answer} language={context.language} earlier={digest !== null && answer.digest !== digest} />)
    if (asking !== null && asking.to === line && projectId !== undefined) {
      items.push(
        <LineQuestion
          key={`question:${String(asking.from)}-${String(asking.to)}`}
          projectId={projectId}
          story={context.story}
          about={about(asking)}
          code={textOf(asking)}
          onAnswer={(answer) => {
            addStoryAnswer(context.story, answer)
            setAsking(null)
          }}
          onClose={() => {
            setAsking(null)
            askButton.current?.focus()
          }}
          onBusy={setBusy}
        />,
      )
    }
    return items.length > 0 ? items : null
  }
  // A selection made with the mouse: the field opens after its last line, unless one is already being answered.
  const onMouseUp = (event: MouseEvent<HTMLDivElement>) => {
    if (!canAsk || busy) return
    const range = selectedLines(event.currentTarget)
    if (range !== null) setAsking(range)
  }
  return (
    // The keyboard has "Ask a question" in the head row for what a selection with the mouse does.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="w-story-code" data-testid="story-code" data-path={fragment.path} onMouseUp={onMouseUp}>
      <div className="w-story-code__head">
        <span className="w-story-code__path">
          {fragment.path.slice(0, slash + 1)}
          <b>{fragment.path.slice(slash + 1)}</b>
          <span className="w-story-code__lines">:{lines}</span>
        </span>
        {canAsk && whole !== null ? (
          <Button
            ref={askButton}
            variant="link"
            className="w-story-code__ask"
            title={labels.askHint}
            aria-disabled={busy ? 'true' : undefined}
            onClick={() => {
              if (!busy) setAsking(whole)
            }}
          >
            {labels.askQuestion}
          </Button>
        ) : null}
      </div>
      {shown !== null && 'error' in shown ? (
        <p className="w-story-code__note" role="status">
          The code could not be read ({shown.error}): shown as the story quotes it.
        </p>
      ) : code?.fromHead === true ? (
        <p className="w-story-code__note">{code.reason === 'no-anchor' ? NO_ANCHOR_NOTE : CHANGED_NOTE}</p>
      ) : null}
      {code === null ? <p className="w-story-code__note"><SpinnerWords>Reading the code…</SpinnerWords></p> : <Markdown text={storyCodeMarkdown(code)} story storySelected={asking} storyAside={aside} />}
      <StrayAnswers answers={stray} context={context} testId="story-code-answers" />
    </div>
  )
}

/** The fields of a code step after its lead, one tab each, as the prototype's row of details. */
function FieldTabs({ step, context }: { step: Extract<StoryStep, { kind: 'code' }>; context: Context }) {
  const fields = [
    { key: 'whyHere', label: context.labels.whyHere, text: step.whyHere },
    { key: 'withoutIt', label: context.labels.withoutIt, text: step.withoutIt },
    { key: 'requirement', label: context.labels.requirement, text: step.requirement },
    { key: 'risks', label: context.labels.risks, text: step.risks },
  ] as const
  const [tab, setTab] = useState<string>(fields[0].key)
  return (
    <Tabs value={tab} onValueChange={setTab} className="w-story__fields">
      <TabList className="w-story__tabs" aria-label="Fields of the step">
        {fields.map((field) => (
          <Tab key={field.key} value={field.key} className="w-story__tab" data-testid={`story-field-${field.key}`}>
            {field.label}
          </Tab>
        ))}
      </TabList>
      {fields.map((field) => (
        <TabPanel key={field.key} value={field.key} className="w-story__panel" data-testid="story-field-panel">
          <Value text={field.text} context={context} />
        </TabPanel>
      ))}
    </Tabs>
  )
}

/** The small caption over a field's text: the story's own label. */
const Caption = ({ children }: { children: ReactNode }) => <div className="w-story__caption">{children}</div>

/** The row over the title: what kind of screen this is, and the number of the step. */
function Kicker({ label, number, chapter }: { label: string; number?: number | undefined; chapter?: StoryChapter | null | undefined }) {
  return (
    <div className="w-story__kicker">
      <Chip variant="neutral" icon={null} label={label} className="w-story__role" />
      {chapter !== null && chapter !== undefined ? (
        <span className="w-story__chapter">
          {chapter.pr === null ? 'PR -' : `PR #${String(chapter.pr)}`} · Ticket {chapter.ticket}
        </span>
      ) : null}
      {number !== undefined ? <span>Step {number}</span> : null}
    </div>
  )
}

/** One screen: the head row, the text and, for a step that quotes code, the code. */
function ScreenView({ screen, context, narrow }: { screen: Screen; context: Context; narrow: boolean }) {
  const { labels } = context
  let kicker: ReactNode
  let title: string
  let text: ReactNode
  let fragments: { fragments: readonly StoryFragment[]; head: string | null; pr: number | null; place: StepPlace } | null = null
  switch (screen.kind) {
    case 'step': {
      const { step } = screen
      if (step.kind === 'code') {
        kicker = <Kicker label="Code" number={screen.number} chapter={screen.chapter} />
        title = step.title
        text = (
          <>
            <div className="w-story__lead">
              <Caption>{labels.whatItDoes}</Caption>
              <Value text={step.whatItDoes} context={context} />
            </div>
            <FieldTabs step={step} context={context} />
          </>
        )
        fragments = { fragments: [step.fragment], head: screen.head, pr: screen.pr, place: screen.place }
      } else {
        kicker = <Kicker label={labels[step.frame]} number={screen.number} chapter={screen.chapter} />
        title = labels[step.frame]
        text = (
          <>
            <div className="w-story__lead">
              <Value text={step.text} context={context} />
            </div>
            {step.requirement !== null ? (
              <div className="w-story__field">
                <Caption>{labels.requirement}</Caption>
                <Value text={step.requirement} context={context} />
              </div>
            ) : null}
          </>
        )
        // A frame step quotes no fragment; only "What review found and what remains" may (TICKETS.md, "Code story").
        if (step.frame === 'review' && step.fragments.length > 0) fragments = { fragments: step.fragments, head: screen.head, pr: screen.pr, place: screen.place }
      }
      break
    }
    case 'start':
      kicker = <Kicker label={labels.start} />
      title = labels.start
      text = (
        <>
          <div className="w-story__lead">
            <Value text={screen.text} context={context} />
          </div>
          <div className="w-story__field">
            <Caption>{labels.requirement}</Caption>
            <Value text={screen.requirement} context={context} />
          </div>
        </>
      )
      break
    case 'not-ready':
      kicker = <Kicker label="Not ready" chapter={screen.chapter} />
      title = screen.chapter.title
      text = (
        <div className="w-story__lead">
          <Caption>Ready: no</Caption>
          <Value text={screen.chapter.why ?? context.missing} context={context} />
        </div>
      )
      break
    case 'seams':
      kicker = <Kicker label={labels.seams} number={screen.number} />
      title = labels.seams
      text = (
        <>
          <JunctionsDiagram handoffs={screen.handoffs} language={context.language} />
          <div className="w-story__lead">
            <Value text={screen.text} context={context} />
          </div>
          {screen.handoffs.length > 0 ? (
            <ul className="w-story__handoffs">
              {screen.handoffs.map((handoff, index) => (
                <li key={index} data-done={handoff.done ? 'yes' : 'no'}>
                  <span className="w-story__handoff-route">
                    {handoff.from} → {handoff.to}
                  </span>{' '}
                  <Markdown text={handoff.what} />
                  {handoff.done ? (
                    <span className="w-story__handoff-done">done</span>
                  ) : (
                    <span className="w-story__handoff-dropped">
                      dropped — <Markdown text={handoff.why ?? context.missing} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )
      break
    case 'summary':
    case 'check':
      kicker = <Kicker label={labels[screen.kind]} />
      title = labels[screen.kind]
      text = (
        <div className="w-story__lead">
          <Value text={screen.text} context={context} />
        </div>
      )
      break
    case 'check-yourself':
      kicker = <Kicker label={labels.optional} />
      title = labels.checkYourself
      text = <SelfCheck story={context.story} questions={screen.questions} projectId={context.projectId} stepOf={context.stepOf} onOpen={context.open} />
      break
  }
  const code =
    fragments === null ? null : (
      <div className="w-story__code" data-testid="story-code-column">
        {fragments.fragments.map((fragment, index) => (
          <FragmentBlock key={`${String(index)}:${fragment.path}:${String(fragment.startLine)}`} fragment={fragment} head={fragments.head} pr={fragments.pr} place={fragments.place} context={context} />
        ))}
        <StepAnswers place={fragments.place} paths={fragments.fragments.map((fragment) => fragment.path)} context={context} />
      </div>
    )
  const prose = (
    <div className="w-story__text" data-testid="story-text-column">
      {text}
    </div>
  )
  return (
    <article className={code === null ? 'w-story__screen w-story__screen--prose' : 'w-story__screen'} aria-label={screenName(screen, labels)} data-testid="story-screen" data-kind={screen.kind}>
      <div className="w-story__headrow">
        {kicker}
        <h2 className="w-story__title">{title}</h2>
      </div>
      {/* Wide: the code on the left, the text on the right. Narrow: one column, the text first. */}
      {narrow ? (
        <>
          {prose}
          {code}
        </>
      ) : (
        <>
          {code}
          {prose}
        </>
      )}
    </article>
  )
}

/** The glyph of an edge button: a stroke chevron, as the icons of the window draw them. */
const chevron = (path: string) => (
  <svg width="22" height="22" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={path} />
  </svg>
)

/** Whether a key press belongs to something else on the page: a field, a list of tabs, an open layer. */
function takenElsewhere(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return true
  const target = event.target instanceof Element ? event.target : null
  if (layerOf(target) !== null || target?.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="tablist"]')) return true
  // Only one on screen: the hidden views (AppShell keeps them mounted) may hold a dialog of their own.
  return openLayers().length > 0
}

/** Whether a click landed on something with a click of its own, or on the code or the diagram: it does not turn the screen. */
const CLICK_OWNERS = 'a, button, input, textarea, select, label, [role="tab"], [role="tabpanel"], .w-story-code, .w-story-seams, .w-self-check'

export interface StoryViewProps {
  story: StoryFile
  codeOf: FragmentCodeSource
  projectId?: string | undefined
  storyDir?: string | undefined
  /** Whether the view is on screen: only then do the arrow keys turn its screens. */
  active?: boolean
}

export function StoryView({ story, codeOf, projectId, storyDir, active = true }: StoryViewProps) {
  const labels = storyLabels(story.header.language)
  const [{ screens, chapters }] = useState(() => screensOf(story))
  const [index, setIndex] = useState(0)
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set([0]))
  const [narrow, setNarrow] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // The screens read before, kept by main: read first, so the first screen's mark waits for the key main names.
  const { read } = useStoryMarks(projectId, story)

  const go = (next: number) => {
    if (next < 0 || next >= screens.length) return
    setIndex(next)
    setSeen((before) => new Set(before).add(next))
  }
  const latestGo = useRef(go)
  useLayoutEffect(() => {
    latestGo.current = go
  })
  const [context] = useState<Context>(() => ({
    story,
    language: story.header.language,
    labels,
    missing: notRecorded(story.header.language),
    codeOf,
    projectId,
    storyDir,
    stepOf: (lines) => stepWithLines(screens, lines, labels),
    open: (at) => latestGo.current(at),
  }))

  // Each screen shown is read; main keeps it when the view has a Project.
  useEffect(() => {
    const mark = markOf(screens[index]!)
    if (mark !== null) markRead(story, mark)
  }, [index, screens, story])
  /** Whether screen `at` was read: in this opening, or before, as main keeps it. */
  const wasRead = (at: number): boolean => {
    if (seen.has(at)) return true
    const mark = markOf(screens[at]!)
    return mark !== null && read.some((one) => sameMark(one, mark))
  }

  // One column under NARROW_WIDTH. A hidden view measures 0 wide: that is no width, and changes nothing.
  useLayoutEffect(() => {
    const element = root.current
    if (element === null) return
    const measure = (width: number) => {
      if (width > 0) setNarrow(width < NARROW_WIDTH)
    }
    measure(element.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) measure(entry.contentRect.width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // → and ← turn the screens while the view is on screen.
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if ((event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') || takenElsewhere(event)) return
      event.preventDefault()
      const at = Number(root.current?.dataset.index ?? 0)
      latestGo.current(event.key === 'ArrowRight' ? at + 1 : at - 1)
    }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [active])

  // A click on the right half goes on, on the left half back; a click that selected text, or that something on the
  // screen takes, does not. The keyboard has the arrows and the two edge buttons for the same.
  const onStageClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest(CLICK_OWNERS)) return
    const selection = globalThis.getSelection?.()
    if (selection !== null && selection !== undefined && !selection.isCollapsed) return
    const box = event.currentTarget.getBoundingClientRect()
    go(event.clientX - box.left < box.width / 2 ? index - 1 : index + 1)
  }

  const screen = screens[index]!
  const kind = story.kind === 'epic' ? `Epic ${story.header.epic}` : story.header.pr === null ? 'Code story' : `PR #${String(story.header.pr)}`
  const name = story.kind === 'epic' ? story.header.epic : story.header.title
  const segment = (at: number) => {
    const state = at === index ? 'current' : wasRead(at) ? 'read' : 'unread'
    return (
      <button
        key={at}
        type="button"
        className={`w-story__segment w-story__segment--${state}`}
        data-testid="story-segment"
        data-state={state}
        aria-label={screenName(screens[at]!, labels)}
        aria-current={at === index ? 'step' : undefined}
        title={screenName(screens[at]!, labels)}
        onClick={() => go(at)}
      />
    )
  }
  const groups = chapters.length > 0 ? chapters : [{ id: 'all', from: 0, to: screens.length - 1 }]

  return (
    <div className="w-story" role="region" data-testid="story-view" data-layout={narrow ? 'narrow' : 'wide'} data-index={index} aria-label="Code story" ref={root} tabIndex={-1}>
      <div className="w-story__top">
        {chapters.length > 0 ? (
          <nav className="w-story__chapters" aria-label="Chapters">
            {chapters.map((chapter) => {
              const current = index >= chapter.from && index <= chapter.to
              let done = 0
              for (let at = chapter.from; at <= chapter.to; at += 1) if (wasRead(at) && at !== index) done += 1
              const share = Math.round((100 * (current ? done + 1 : done)) / (chapter.to - chapter.from + 1))
              return (
                <button
                  key={chapter.id}
                  type="button"
                  className={`w-story__chapter-button${current ? ' w-story__chapter-button--current' : ''}${chapter.ready ? '' : ' w-story__chapter-button--not-ready'}`}
                  data-testid="story-chapter"
                  data-chapter={chapter.id}
                  aria-current={current ? 'true' : undefined}
                  title={chapter.title}
                  onClick={() => go(chapter.from)}
                >
                  <span className="w-story__ring" style={{ '--share': `${String(share)}%` } as CSSProperties} aria-hidden="true">
                    <span>{chapter.ring}</span>
                  </span>
                  <span className="w-story__chapter-label">{chapter.label}</span>
                </button>
              )
            })}
          </nav>
        ) : null}
        <nav className="w-story__segments" aria-label="Screens">
          {groups.map((group) => (
            <div key={group.id} className="w-story__segment-group" style={{ flexGrow: group.to - group.from + 1 }}>
              {Array.from({ length: group.to - group.from + 1 }, (_, offset) => segment(group.from + offset))}
            </div>
          ))}
        </nav>
        <div className="w-story__meta">
          <Chip variant="neutral" icon={null} label={kind} />
          <span className="w-story__name">{name}</span>
          <b data-testid="story-position">
            {index + 1} of {screens.length}
          </b>
          <span className="w-story__spacer" />
          <span className="w-story__hint">
            <kbd>←</kbd> <kbd>→</kbd> · <kbd>Esc</kbd> Back
          </span>
        </div>
      </div>
      {/* The arrows and the edge buttons do with the keyboard what a click on either half does. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div className="w-story__stage" data-testid="story-stage" onClick={onStageClick}>
        <button type="button" className="w-story__edge w-story__edge--previous" aria-label="Previous screen" disabled={index === 0} onClick={() => go(index - 1)}>
          {chevron('M10 3L5 8l5 5')}
        </button>
        <ScreenView key={index} screen={screen} context={context} narrow={narrow} />
        <button type="button" className="w-story__edge w-story__edge--next" aria-label="Next screen" disabled={index === screens.length - 1} onClick={() => go(index + 1)}>
          {chevron('M6 3l5 5-5 5')}
        </button>
      </div>
    </div>
  )
}

/**
 * The view as the shell mounts it (AppShell.tsx): the story openStory gave, Esc back where it was opened, the focus on
 * the view at each opening, and back to the Canvas when another Project is picked in the sidebar.
 */
export function StoryScreen({ activeProjectId }: { activeProjectId?: string | undefined }) {
  const active = useNavigation((state) => state.view === 'story')
  const story = useStoryView((state) => state.story)
  const codeOf = useStoryView((state) => state.codeOf)
  const projectId = useStoryView((state) => state.projectId)
  const storyDir = useStoryView((state) => state.storyDir)
  const opened = useStoryView((state) => state.opened)
  const holder = useRef<HTMLDivElement>(null)
  const focused = useRef(0)
  const lastProject = useRef(activeProjectId)

  // Another Project picked in the sidebar: the story on screen is not its own.
  useEffect(() => {
    const before = lastProject.current
    lastProject.current = activeProjectId
    if (before === activeProjectId) return
    if (useNavigation.getState().view === 'story') setView('canvas')
  }, [activeProjectId])

  // The focus at each opening, so Esc and the arrows work at once.
  useEffect(() => {
    if (!active || opened === focused.current) return
    focused.current = opened
    holder.current?.querySelector<HTMLElement>('[data-testid="story-view"]')?.focus()
  }, [active, opened])

  // Esc goes back where the story was opened (leaveReturnable), unless something else takes it: an open layer — a
  // dialog, a menu, a Select's list (theme/open-layers.ts) — or a text field. As Run history does
  // (flight-recorder/RunHistoryView.tsx).
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target instanceof Element ? event.target : null
      if (layerOf(target) !== null || target?.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return
      if (openLayers().length > 0) return
      leaveReturnable('story')
    }
    globalThis.addEventListener('keydown', onKey)
    return () => globalThis.removeEventListener('keydown', onKey)
  }, [active])

  return (
    <div className="w-story-holder" ref={holder}>
      {story === null ? (
        <p className="w-story__empty">No Code story is open. A story opens from an Epic, a Ticket or a pull request.</p>
      ) : (
        <StoryView key={opened} story={story} codeOf={codeOf} projectId={projectId ?? undefined} storyDir={storyDir} active={active} />
      )}
    </div>
  )
}
