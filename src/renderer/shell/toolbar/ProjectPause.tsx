import { useState } from 'react'
import { failureReason } from '../../../shared/ipc/channels'
import { invoke, readableReason } from '../../ipc'
import { writeAction } from '../../projects/read-only'
import { readOnlyNow } from '../../projects/read-only-now'
import { acceptProjectsState, activeProject, useProjects, useReadOnly } from '../../projects/useProjects'
import { showToast } from '../../toast/toasts'

// The pause of the window's Project (worfy-polish ticket 183, src/main/projects/pause.ts): one button. Not paused, it is
// an icon that pauses; paused, it says «Paused» and lifts the pause. The state comes with the list of Projects
// (`projects.changed`), so every window and Linked machine's window shows it; a window on a Linked machine acts on that
// Machine, inactive where its access is read-only. The Projects card shows «Paused» too (sidebar/ProjectsSection.tsx).

export const order = 50

const PAUSE_TITLE =
  'Pause the Project: worfy starts nothing new in it by itself — no continuation after a restart, no Auto-continue, and the Assistant does not Wake the Orchestrator or Continue the Session. Running turns and an Autopilot run go on, and what you start by hand starts.'
const RESUME_TITLE = 'The Project is paused: worfy starts nothing new in it by itself. Resume it: what waited goes on.'

export default function ProjectPause() {
  const project = activeProject(useProjects())
  const readOnly = useReadOnly()
  const [acting, setActing] = useState(false)
  if (project === undefined) return null
  const paused = project.paused === true

  const press = (): void => {
    // readOnlyNow: the access may have gone read-only since the button was drawn.
    if (acting || readOnlyNow() !== null) return
    setActing(true)
    void invoke('projects.pause', { id: project.id, paused: !paused }).then((result) => {
      setActing(false)
      if (result.ok) acceptProjectsState(result.value)
      else {
        const text = `The Project was not ${paused ? 'resumed' : 'paused'}: ${readableReason(failureReason('projects.pause', result.error))}`
        showToast({ kind: 'error', key: 'project-pause', projectId: project.id, text, testId: 'project-pause-toast' })
      }
    })
  }

  return (
    <button
      type="button"
      className={`w-toolbar__icon-button${paused ? ' w-toolbar__icon-button--paused' : ''}`}
      aria-label={paused ? 'Paused: resume Project' : 'Pause Project'}
      data-testid="project-pause"
      data-paused={paused ? '' : undefined}
      {...writeAction(readOnly, press, paused ? RESUME_TITLE : PAUSE_TITLE)}
    >
      <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        {paused ? <path d="M4.5 2.5v11l9-5.5z" /> : <path d="M4 2.5h3v11H4zM9 2.5h3v11H9z" />}
      </svg>
      {paused ? <span>Paused</span> : null}
    </button>
  )
}
