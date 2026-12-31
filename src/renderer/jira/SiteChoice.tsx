// Which Jira site a Project works with (worfy-polish ticket 564; src/main/jira/link.ts): the question of the Jira view while
// the Project reaches several and none is chosen, and the line «Jira site» of Project settings → Integrations, where the
// choice shows and changes. Main asks each Integration for its sites; one that does not answer is named with its reason.
import { useEffect, useId, useRef, useState } from 'react'
import type { IpcResult } from '../../shared/ipc/channels'
import type { JiraScreen, JiraSitePlace } from '../../shared/ipc/jira'
import { invoke, readableReason, subscribe } from '../ipc'
import { Button } from '../theme/Button'
import { RadioGroup, RadioOption } from '../theme/kit/RadioGroup'
import { SpinnerWords } from '../theme/kit/Spinner'
import './site-choice.css'

type Site = NonNullable<JiraScreen['site']>
/** One site read through two Integrations is two choices. */
const valueOf = (integrationId: string, siteId: string): string => JSON.stringify([integrationId, siteId])

export interface SiteChoiceProps {
  projectId: string
  /** The site the Project has now. */
  chosen?: Site | undefined
  call?: typeof invoke
  onChosen: (screen: JiraScreen) => void
  /** Leaves the choice as it is; absent where the person has none yet. */
  onCancel?: () => void
}

export function SiteChoice({ projectId, chosen, call = invoke, onChosen, onCancel }: SiteChoiceProps) {
  const [places, setPlaces] = useState<IpcResult<{ places: JiraSitePlace[] }>>()
  const [picked, setPicked] = useState<string | null>(chosen === undefined ? null : valueOf(chosen.integrationId, chosen.id))
  const [taking, setTaking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const here = useRef(true)
  const titleId = useId()
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  useEffect(() => {
    let current = true
    void call('jira.sites', { projectId }).then((answer) => {
      if (current) setPlaces(answer)
    })
    return () => {
      current = false
    }
  }, [call, projectId, round])

  const known = places?.ok === true ? places.value.places : []
  const options = known.flatMap(({ integrationId, label, sites }) => sites.map(({ id, name }) => ({ value: valueOf(integrationId, id), integrationId, id, name, label })))
  const option = options.find(({ value }) => value === picked)
  const failures = known.filter(({ reason }) => reason !== null)
  const again = (): void => {
    setPlaces(undefined)
    setProblem(null)
    setRound((before) => before + 1)
  }
  const take = async (): Promise<void> => {
    if (option === undefined || taking) return
    setTaking(true)
    const answer = await call('jira.chooseSite', { projectId, integrationId: option.integrationId, siteId: option.id })
    if (!here.current) return
    setTaking(false)
    if (answer.ok) onChosen(answer.value)
    else setProblem(readableReason(answer.error))
  }
  return (
    <div className="w-jira-site" data-testid="jira-site-choice">
      <h2 id={titleId} className="w-jira-site__title">
        Which Jira is this Project’s?
      </h2>
      <p className="w-jira-site__text">A Project works with one Jira site, and worfy reads the epics of that one alone. You can change it in Project settings → Integrations while no epic is In work.</p>
      {places === undefined ? (
        <p className="w-jira-site__text" role="status">
          <SpinnerWords>Asking Jira for your sites…</SpinnerWords>
        </p>
      ) : null}
      {places?.ok === false ? (
        <p className="w-jira-site__bad" role="alert">
          {readableReason(places.error)}
        </p>
      ) : null}
      {options.length === 0 ? null : (
        <RadioGroup value={picked} onValueChange={setPicked} readOnly={taking} aria-labelledby={titleId} className="w-jira-site__options">
          {options.map(({ value, name, label }) => (
            <RadioOption key={value} card value={value}>
              {name}
              <span className="w-jira-site__by">Integration «{label}»</span>
            </RadioOption>
          ))}
        </RadioGroup>
      )}
      {failures.map(({ integrationId, label, reason }) => (
        <p key={integrationId} className="w-jira-site__bad">
          The sites of the Integration «{label}» are not known. {reason}
        </p>
      ))}
      {problem === null ? null : (
        <p className="w-jira-site__bad" role="alert">
          {problem}
        </p>
      )}
      <div className="w-jira-site__buttons">
        {onCancel === undefined ? null : <Button onClick={onCancel}>Cancel</Button>}
        {places !== undefined && (!places.ok || failures.length > 0) ? <Button onClick={again}>Ask again</Button> : null}
        <Button variant="primary" aria-disabled={option === undefined || taking} onClick={() => void take()}>
          Use this site
        </Button>
      </div>
    </div>
  )
}

export interface ProjectSiteProps {
  projectId: string
  call: typeof invoke
  /** The Integrations «Jira and Confluence» that are on in the Project: another text, and the line is asked for again. */
  integrations: string
}

/** The line «Jira site» of Project settings → Integrations; nothing while there is neither a site nor a choice to make. */
export function ProjectSite({ projectId, call, integrations }: ProjectSiteProps) {
  const [screen, setScreen] = useState<JiraScreen>()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const closed = useRef(false)
  useEffect(() => {
    let last = 0
    const read = (): void => {
      last += 1
      const mine = last
      void call('jira.list', { projectId }).then((answer) => {
        if (mine === last && answer.ok) setScreen(answer.value)
      })
    }
    read()
    const stop = subscribe('jira.changed', (change) => {
      if (change.projectId === projectId) read()
    })
    return () => {
      last = -1
      stop()
    }
  }, [call, projectId, integrations])
  // The button that was pressed is gone with the choice: the focus goes back to the one that opened it.
  useEffect(() => {
    if (open || !closed.current) return
    closed.current = false
    button.current?.focus()
  }, [open])
  if (screen === undefined) return null
  const { state, site, inWork, newer } = screen
  const wanted = state.kind === 'choose-site'
  if (site === undefined && !wanted && inWork.length + newer === 0) return null
  const close = (): void => {
    closed.current = true
    setOpen(false)
  }
  if (open)
    return (
      <SiteChoice
        projectId={projectId}
        chosen={site}
        call={call}
        onCancel={close}
        onChosen={(next) => {
          setScreen(next)
          close()
        }}
      />
    )
  return (
    <div className="w-jira-site w-jira-site--line" data-testid="project-jira-site">
      <p className="w-jira-site__text">
        Jira site: <span className="w-jira-site__name">{site?.name ?? (wanted ? 'not chosen yet' : 'its Integration is off here')}</span>
      </p>
      <Button ref={button} onClick={() => setOpen(true)}>
        {site === undefined ? 'Choose the site' : 'Change the site'}
      </Button>
    </div>
  )
}
