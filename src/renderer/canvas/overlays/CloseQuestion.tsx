// "Close this Terminal?" (worfy-polish ticket 562): the window before a gesture that ends the shell of a Terminal while a
// command runs in it, or may run (close-question.ts). It shows the command. Esc keeps the Terminal; a press beside the
// window does nothing, because the second click of a double click on the close button falls there.
//
// While it is open the command may end: the window then says so, and both answers still hold. The Terminal may be closed
// on another screen: the question goes away with it.
import { useEffect, useRef, useState } from 'react'
import { MachineDialogFrame } from '../../machines/ChangeAddressDialog'
import { dialogStyles } from '../../machines/machine-dialogs'
import { activeProject, useProjects } from '../../projects/useProjects'
import { Button } from '../../theme/Button'
import { lookAt, startAsking, useCloseQuestionView, type BusyTerminal, type CloseQuestionView, type CloseWay } from '../close-question'
import { useLayout } from '../useLayout'
import './close-question.css'

export const order = 90

/** The pause between two looks at whether the command still runs. */
const LOOK_AGAIN_MS = 2000

const WHY: Record<CloseWay, string> = { close: '', delete: '', undo: 'Undo takes it off the Canvas. ', redo: 'Redo takes it off the Canvas. ' }

/** What stands over the command, or alone when it is not known. */
function saying({ state, command }: BusyTerminal, ended: boolean): string {
  if (ended) return 'The command has ended. Nothing runs now.'
  if (state === 'unknown') return 'A command may be running.'
  const what = state === 'background' ? 'A command runs in the background' : 'A command is running'
  return command === null ? `${what}.` : `${what}:`
}

function Question({ question: { projectId, way, busy, answer } }: { question: CloseQuestionView }) {
  const keep = useRef<HTMLButtonElement>(null)
  const [ended, setEnded] = useState<ReadonlySet<string>>(new Set())
  const nodes = useLayout(projectId).state?.layout.nodes
  const here = nodes === undefined ? busy : busy.filter(({ nodeId }) => nodes.some(({ id }) => id === nodeId))
  const gone = here.length === 0

  useEffect(() => {
    if (gone) answer('gone')
  }, [gone, answer])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let open = true
    const again = () => {
      timer = setTimeout(() => {
        void Promise.all(busy.map(async ({ nodeId }) => ({ nodeId, state: (await lookAt(projectId, nodeId)).state }))).then((looks) => {
          if (!open) return
          setEnded(new Set(looks.filter(({ state }) => state === 'idle').map(({ nodeId }) => nodeId)))
          again()
        })
      }, LOOK_AGAIN_MS)
    }
    again()
    return () => {
      open = false
      clearTimeout(timer)
    }
  }, [projectId, busy])

  const many = busy.length > 1
  const running = here.some(({ nodeId }) => !ended.has(nodeId))
  return (
    // Keep it first: Enter right after opening ends nothing.
    <MachineDialogFrame title={many ? `Close ${busy.length} Terminals?` : 'Close this Terminal?'} testId="close-terminal-question" onClose={() => answer('keep')} initialFocus={() => keep.current} closeOnBackdrop={false}>
      <ul className="w-close-question">
        {here.map((terminal) => (
          <li key={terminal.nodeId}>
            {saying(terminal, ended.has(terminal.nodeId))}
            {terminal.command === null ? null : <code className="w-close-question__command">{terminal.command}</code>}
          </li>
        ))}
      </ul>
      <p style={dialogStyles.text}>
        {WHY[way]}
        {running ? `Closing ${many ? 'the Terminals' : 'the Terminal'} ends what runs in ${many ? 'them' : 'it'}.` : ''}
      </p>
      <div style={dialogStyles.actions}>
        <span style={{ flex: 1 }} />
        <Button ref={keep} onClick={() => answer('keep')}>
          {many ? 'Keep them' : 'Keep it'}
        </Button>
        <Button variant="primary" onClick={() => answer('close')}>
          {many ? 'Close terminals' : 'Close terminal'}
        </Button>
      </div>
    </MachineDialogFrame>
  )
}

export default function CloseQuestion() {
  const projectId = activeProject(useProjects())?.id
  const question = useCloseQuestionView()
  // Another Project on the Canvas: what was asked of this one is answered with "keep".
  useEffect(startAsking, [projectId])
  return question === null ? null : <Question key={question.busy.map(({ nodeId }) => nodeId).join()} question={question} />
}
