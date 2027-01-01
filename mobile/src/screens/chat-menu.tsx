// The menu of a chat: a sheet over its page, with its model and effort, the way to its Project, and Interrupt. Model and the question
// before an Interrupt come into the place of the rows. What a press comes to, src/data/chat-menu.ts says; the words of the question
// are those of the window (src/shared/agent/background-work.ts).
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { useEffect, useState } from 'react'
import { interruptText, interruptTitle, workNames, workUnknown } from '../../../src/shared/agent/background-work'
import { modelChange } from '../../../src/shared/agent/settings'
import { tasksWords } from '../../../src/shared/home/words'
import type { Pages } from '../App'
import type { ChatMenu } from '../data/chat-menu'
import { chatPage, isOld, oldWords } from '../data/projects'
import { useChatMenu } from '../data/use-chat'
import { useProject } from '../data/use-home'
import { Button } from '../kit/button'
import { Card } from '../kit/card'
import { Problem } from '../kit/problem'
import { Row } from '../kit/row'
import { Sheet } from '../kit/sheet'
import { Words } from '../kit/words'
import { wordsFor } from '../link/words'
import { modelName, ModelPicks } from './model-picks'

const NOTHING = { items: [], sure: false, tasks: 0 }

export function ChatMenuScreen({ navigation, route }: NativeStackScreenProps<Pages, 'ChatMenu'>) {
  const { computer, project: id, node, session, title } = route.params
  const { view, home, project } = useProject(route.params)
  const [part, setPart] = useState<'menu' | 'model'>('menu')
  const old = view === undefined || isOld(view, home)
  const full = view?.access === 'all'
  const can = full && view.state === 'on' && !old
  const { menu, now } = useChatMenu({ computer, project: id, node, session }, can)
  const over = now.interrupt === 'over' && now.said === ''
  useEffect(() => {
    if (over) navigation.goBack()
  }, [over, navigation])
  if (view === undefined || project === undefined) return null

  const close = (words = 'Close') => <Button title={words} look="plain" onPress={() => navigation.goBack()} />
  const why = can ? '' : full ? oldWords(view, home) : wordsFor(view).long
  const reason = (
    <>
      {why !== '' && (
        <Words look="small" color="muted" testID="menu-why">
          {why}
        </Words>
      )}
    </>
  )
  const { settings, models, interrupt } = now

  if (interrupt !== 'no' && interrupt !== 'reading') {
    if (interrupt !== 'asks') {
      return (
        <Sheet key="said" title="Interrupt">
          <Words testID="interrupt-words">{interrupt === 'sending' ? 'Interrupting\u2026' : now.said}</Words>
          {close()}
        </Sheet>
      )
    }
    return (
      // A sheet of its own: with large letters the menu was scrolled, and this has to begin at its title.
      <Sheet key="asks" title={interruptTitle('Interrupt', now.turn !== false, now.work ?? NOTHING)}>
        <Question now={now} name={view.name} />
        {reason}
        <Button title="Interrupt" look="critical" disabled={!can} onPress={() => void menu.agree()} />
        {close('Keep working')}
      </Sheet>
    )
  }

  if (part === 'model' && settings !== null && models !== null) {
    return (
      <Sheet key="model" title="Model">
        <Words look="line" color="text2">
          It changes from the next message on.
        </Words>
        <ModelPicks
          vendors={[{ vendor: '', refusal: null, models: [...models], efforts: [] }]}
          vendor=""
          model={settings.model}
          effort={settings.effort}
          disabled={!can || now.setting}
          onModel={(_, model, all) => void menu.configure(modelChange(all, settings.effort, model))}
          onEffort={(effort) => void menu.configure({ effort })}
        />
        {reason}
        <Problem text={now.refusal} testID="model-refusal" />
        {close('Done')}
      </Sheet>
    )
  }

  const { tone } = chatPage(project, { node, session }, old)
  const runs = now.turn ?? (tone === 'works' || tone === 'waits')
  // worfy keeps a Product Session on its model.
  const fixed = project.live.some(({ nodeId, kind }) => nodeId === node && kind === 'product')
  const tasks = now.work === null ? '' : tasksWords(now.work.items.length)
  return (
    <Sheet title={title}>
      <Card>
        {can && !fixed && settings !== null && models !== null && (
          <Row testID="menu-model" leads title="Model and effort" note={settings.effort === null ? modelName(models, settings.model) : `${modelName(models, settings.model)}, ${settings.effort}`} onPress={() => setPart('model')} />
        )}
        <Row
          testID="menu-project"
          leads
          title={`Open ${project.name}`}
          note={`On ${view.name}`}
          onPress={() => navigation.popTo('Home', { screen: 'ProjectsTab', params: { screen: 'Project', initial: false, params: { computer, project: id, name: project.name } } })}
        />
        {can && settings !== null && runs && (
          <Row testID="menu-interrupt" critical title="Interrupt" note={tasks === '' ? 'What is written stays. Your next message starts it again' : `The turn and ${tasks}`} onPress={() => void menu.interrupt()} />
        )}
      </Card>
      {reason}
      <Problem text={can ? now.problem : ''} testID="menu-problem" />
    </Sheet>
  )
}

/** What ends with the turn, by name. */
function Question({ now, name }: { now: ChatMenu; name: string }) {
  const { work } = now
  const { names, more } = workNames(work ?? NOTHING)
  return (
    <>
      <Words testID="interrupt-words">
        {work === null ? `worfy on ${name} is older than this app: ${workUnknown('Interrupt')}` : now.blind ? `worfy on ${name} does not say which agents work in this turn. Interrupt may stop them too.` : interruptText('Interrupt', now.turn !== false, work)}
      </Words>
      {work !== null && now.blind && work.items.length > 0 && <Words>{interruptText('Interrupt', now.turn !== false, work)}</Words>}
      {names.length > 0 && (
        <Card>
          {names.map((one) => (
            <Row key={one.id} testID="interrupt-task" title={one.name} />
          ))}
          {more > 0 && <Row title={`and ${more} more`} />}
        </Card>
      )}
    </>
  )
}
