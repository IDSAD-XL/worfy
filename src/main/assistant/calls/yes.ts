// The fields of an input that say «the person has agreed» (worfy-polish ticket 557): the window sets them after a question of
// its own — what goes, what stops, what is lost — and the handler does without them only what needs no question.
//
// The model never sets one. What it writes there is taken out of the input before anything is shown or run, and worfy_find
// does not show the field. So the handler asks, its question comes on the card (outcomes.ts, `asks`), and only the person's
// next Accept puts the yes in (cards.ts).
//
// A field that means a loss but answers no question of the handler stays in the input, and the card says the loss in words
// (present.ts). test/unit/assistant-calls-catalog.test.ts names each field that sounds like a yes and is decided neither way.

/** By function: the field, and what stands there while nobody has agreed; undefined leaves it out. */
export const YES_FIELDS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  // How many background tasks the person agreed to end.
  'agent.close': { endTasks: undefined },
  // Without the field the handler takes the call for one of a window, which has asked already.
  'agent.interrupt': { endTasks: 0 },
  'agent.restart': { endTasks: undefined },
  'memory.interrupt': { endTasks: undefined },
  'orchestrator.newConversation': { endTasks: undefined },
  // The model has no field to put the queued messages back into.
  'sessions.close': { endTasks: undefined, takeQueue: undefined },
  // «Start anyway», past a run of the Epic somewhere else.
  'autopilot.start': { override: undefined },
  // «Send again» of edits that were sent before.
  'epic.save': { again: undefined },
  // Other Projects that use it lose it too.
  'integrations.remove': { confirmed: undefined },
  'vendors.removeAccount': { confirmed: false },
  // The Sessions that stop with the change of the account.
  'projects.accounts.set': { stop: undefined, takeQueue: undefined },
  // What is not saved of its Canvas.
  'projects.remove': { loseCanvas: undefined },
  'projects.removeProject': { loseCanvas: undefined },
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The input of `channel` with nothing in it that says the person has agreed. */
export function withoutYes(channel: string, input: unknown): unknown {
  const fields = Object.hasOwn(YES_FIELDS, channel) ? YES_FIELDS[channel] : undefined
  if (fields === undefined || !isRecord(input)) return input
  const kept = Object.entries(input).filter(([key]) => !Object.hasOwn(fields, key))
  return Object.fromEntries([...kept, ...Object.entries(fields).filter(([, none]) => none !== undefined)])
}

/** The schema of the input of `channel` as the model gets it: without those fields. */
export function schemaWithoutYes(channel: string, schema: unknown): unknown {
  const names = Object.keys((Object.hasOwn(YES_FIELDS, channel) ? YES_FIELDS[channel] : undefined) ?? {})
  if (names.length === 0) return schema
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk)
    if (!isRecord(value)) return value
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => {
        if (key === 'properties' && isRecord(inner)) return [key, Object.fromEntries(Object.entries(inner).filter(([name]) => !names.includes(name)).map(([name, each]) => [name, walk(each)]))]
        if (key === 'required' && Array.isArray(inner)) return [key, inner.filter((name) => !names.includes(String(name)))]
        return [key, walk(inner)]
      }),
    )
  }
  return walk(schema)
}
