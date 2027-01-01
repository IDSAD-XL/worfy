// The model and the effort of a chat: on the page of a new one, and in the menu of one that is there. The models of each Vendor are a
// card of their own, and the levels of effort are those of the chosen model, named as the window names them (composer/Pickers.tsx).
import { StyleSheet, View } from 'react-native'
import type { SessionModels } from '../../../src/shared/ipc/sessions'
import { vendorLabel } from '../../../src/shared/vendors/vendor'
import { Card } from '../kit/card'
import { Chips, Pick } from '../kit/pick'
import { Words } from '../kit/words'

type Offer = SessionModels['vendors'][number]
export type Models = Offer['models']
const DEFAULT = 'default'

/** `chosen`: the model of this Vendor the chat is on, undefined when it is on another one. It stands there also when it is not listed. */
function rowsOf(models: readonly Models[number][], chosen: string | null | undefined): { value: string | null; title: string }[] {
  const rows = models.map(({ value, displayName }) => ({ value, title: displayName }))
  if (!rows.some(({ value }) => value === null)) rows.unshift({ value: null, title: 'Default model' })
  if (chosen != null && !rows.some(({ value }) => value === chosen)) rows.push({ value: chosen, title: chosen })
  return rows
}
/** The name of a model, for a row that leads to its choice. */
export const modelName = (models: readonly Models[number][], model: string | null): string => rowsOf(models, model).find(({ value }) => value === model)!.title

interface Props {
  vendors: readonly Offer[]
  /** What is chosen now. */
  vendor: string
  model: string | null
  effort: string | null
  disabled: boolean
  onModel: (vendor: string, model: string | null, models: Models) => void
  onEffort: (effort: string | null) => void
}

export function ModelPicks({ vendors, vendor, model, effort, disabled, onModel, onEffort }: Props) {
  const own = vendors.find((each) => each.vendor === vendor)
  const levels = own === undefined ? [] : (own.models.find(({ value }) => value === model)?.efforts ?? own.efforts)
  const efforts = effort === null || levels.includes(effort) ? levels : [...levels, effort]
  return (
    <>
      {vendors.map((each) => (
        <View key={each.vendor} style={styles.part}>
          {vendors.length > 1 && (
            <Words look="small" color="text2">
              {vendorLabel(each.vendor)}
            </Words>
          )}
          {each.refusal === null ? (
            <Card>
              {rowsOf(each.models, each.vendor === vendor ? model : undefined).map(({ value, title }) => (
                <Pick key={value ?? ''} title={title} chosen={each.vendor === vendor && value === model} disabled={disabled} onPress={() => onModel(each.vendor, value, each.models)} />
              ))}
            </Card>
          ) : (
            <Words look="small" color="muted" testID="vendor-refusal">
              {each.refusal}
            </Words>
          )}
        </View>
      ))}
      {efforts.length > 0 && (
        <View style={styles.part}>
          <Words look="small" color="text2">
            Effort
          </Words>
          <Chips label="Effort" all={[DEFAULT, ...efforts].map((key) => ({ key, title: key }))} chosen={effort ?? DEFAULT} disabled={disabled} onPress={(key) => onEffort(key === DEFAULT ? null : key)} />
        </View>
      )}
    </>
  )
}

const styles = StyleSheet.create({ part: { gap: 8 } })
