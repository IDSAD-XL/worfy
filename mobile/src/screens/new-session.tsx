// A new chat in a Project: its first message, its model and effort, and Start. What is written here stays until the chat has it, also
// when the page is left or the app is ended; what becomes of a Start that did not get through, src/data/new-session.ts says.
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { Keyboard, StyleSheet, View } from 'react-native'
import { vendorLabel } from '../../../src/shared/vendors/vendor'
import type { Pages } from '../App'
import type { Step } from '../data/new-session'
import { isOld, oldWords } from '../data/projects'
import { newChats, useNewChat, useOffer } from '../data/use-chat'
import { useProject } from '../data/use-home'
import { Button } from '../kit/button'
import { Field } from '../kit/field'
import { FIELD, KeyboardPage } from '../kit/keyboard-page'
import { Page } from '../kit/page'
import { Problem } from '../kit/problem'
import { size } from '../kit/theme'
import { Fixed, Words } from '../kit/words'
import { wordsFor } from '../link/words'
import { ModelPicks } from './model-picks'
import { useGone } from './project'

const START: Readonly<Record<Exclude<Step, 'unknown'>, string>> = { idle: 'Start', making: 'Starting\u2026', setting: 'Setting the model\u2026' }
/** What a chat is called until worfy has a name for it: the beginning of its first message. */
const nameOf = (text: string): string => text.trim().split('\n')[0]!.slice(0, 70)

export function NewSessionScreen({ navigation, route }: NativeStackScreenProps<Pages, 'NewSession'>) {
  const { computer, project: id } = route.params
  const { view, home, project } = useProject(route.params)
  const { text, plan, step, problem, note } = useNewChat(route.params)
  const full = view?.access === 'all'
  const can = view?.state === 'on' && full && !isOld(view, home)
  const { offer, problem: unread } = useOffer(route.params, can)
  useGone(navigation, view === undefined || project === undefined)
  if (view === undefined || project === undefined) return null

  const busy = step === 'making' || step === 'setting'
  const vendor = plan.vendor ?? offer?.defaultVendor ?? ''
  const why = full ? oldWords(view, home) : wordsFor(view).long
  const start = async (): Promise<void> => {
    Keyboard.dismiss()
    const title = nameOf(text)
    const at = await newChats.start(computer, id)
    // The person may have gone on meanwhile: then the chat is in the list of the Project.
    if (at !== null && navigation.isFocused()) navigation.replace('Chat', { ...at, title })
  }
  const anew = (): void => {
    newChats.settle(computer, id)
    void start()
  }
  return (
    <KeyboardPage
      foot={
        <Fixed>
          <View style={styles.foot}>
            {why !== '' && (
              <Words look="small" color="muted" testID="new-why">
                {why}
              </Words>
            )}
            <Problem text={problem} testID="new-problem" />
            {note !== '' && (
              <Words look="small" color="muted" testID="new-note">
                {note}
              </Words>
            )}
            {step === 'unknown' ? (
              <>
                <Button title={`Look in ${project.name}`} onPress={() => navigation.goBack()} />
                <Button title="There is none: make a new chat" look="plain" disabled={!can || text.trim() === ''} onPress={anew} />
              </>
            ) : (
              full && (
                <>
                  <Button title={START[step]} disabled={!can || busy || text.trim() === ''} onPress={() => void start()} />
                  {note !== '' && problem !== '' && <Button title="Make another chat" look="plain" disabled={!can || text.trim() === ''} onPress={anew} />}
                </>
              )
            )}
          </View>
        </Fixed>
      }
    >
      <Page>
        <Field
          kept
          tall
          testID="first-message"
          nativeID={FIELD}
          label="First message"
          placeholder={vendor === '' ? 'What should the agent do?' : `What should ${vendorLabel(vendor, 'short')} do?`}
          editable={full && !busy}
          value={text}
          onChangeText={(next) => newChats.type(computer, id, next)}
        />
        {full && offer !== null && (
          <View style={styles.part}>
            <Words look="section">Model</Words>
            {offer === undefined ? (
              <Words look="small" color="muted" testID="models-unread">
                {unread !== '' ? `The models could not be read: ${unread}` : can ? 'Reading the models\u2026' : 'The phone has not read the models yet.'}
              </Words>
            ) : (
              <ModelPicks
                vendors={offer.vendors.filter((each) => plan.made === null || plan.vendor === null || each.vendor === plan.vendor)}
                vendor={vendor}
                model={plan.model}
                effort={plan.effort}
                disabled={!can || busy}
                // The keyboard covers the other half of the choice.
                onModel={(of, model, models) => (Keyboard.dismiss(), newChats.pickModel(computer, id, of, model, models))}
                onEffort={(effort) => (Keyboard.dismiss(), newChats.pickEffort(computer, id, vendor, effort))}
              />
            )}
          </View>
        )}
        <Words look="small" color="muted" testID="new-where">
          {`It works in the folder of ${project.name} on ${view.name}. What it needs from you comes into Needs you.`}
        </Words>
      </Page>
    </KeyboardPage>
  )
}

const styles = StyleSheet.create({
  foot: { paddingHorizontal: size.page, paddingVertical: 10, gap: 8 },
  part: { gap: 10 },
})
