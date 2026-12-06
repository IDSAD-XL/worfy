# Code story — worfy-schedules 09: Assistant — карточка Schedule и карточка «было → станет» в чате

Kind: pr · Epic: worfy-schedules · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Assistant не умел предложить Schedule: tools `worfy-app` не знали о Schedule-ах, а карточка «было → станет» была только у
настроек Assistant-а. Q9 grilling-а: удаляет только кнопка Delete, tool-а, который пишет Schedule, быть не должно.

- Требование: [Что происходит](../issues/09-assistant-карточки-schedule.md#что-происходит)

## 2. Tools видят только читающие функции store

Code: `src/main/mcp/app-server.ts:224-233` · key lines: 228, 229, 230, 232

```ts
/**
 * The Schedules as the tools read them: only reading functions of the store (src/main/schedules/store.ts). No tool makes,
 * changes or deletes a Schedule: the person's click on a card does, through the window's own channels.
 */
export interface AppSchedules {
  list(): readonly Schedule[]
  stateOf(schedule: Schedule): ScheduleState
  /** The runs of a Schedule, newest first. */
  history(id: string): readonly ScheduledRun[]
}
```

- Что делает: задаёт, что сервер `worfy-app` получает от Schedules: список, состояние и историю. В приложении это обёртка
  из трёх функций над `scheduleStore()`, а не сам store, так что `create`, `accept`, `pause`, `remove` до handler-а не
  доходят.
- Почему здесь: Ticket называет `src/main/mcp/app-server.ts` среди своих файлов; «Tool-а, который пишет сам, нет» —
  строка «Что строить».
- Без него: handler мог бы вызвать пишущий метод store, и граница 3 ADR-0114 держалась бы только на правилах Assistant-а.
- Требование: [Что строить](../issues/09-assistant-карточки-schedule.md#что-строить)
- Риски и пробелы test-ов: unit-test подаёт stand-in со шпионами на пишущих методах и проверяет, что их не вызвали;
  обёртку приложения (`appWorfyAppDeps`) test не исполняет.

## 3. schedule_propose: main проверяет поля и считает даты

Code: `src/main/mcp/app-server.ts:799-809` · key lines: 802, 803, 804, 805, 807, 808

```ts
    // A card of a new Schedule: main checks the fields and counts the dates; only the person's Accept on the card makes it.
    schedule_propose: ({ title, why, schedule }) => {
      schedulesHere()
      ownProject(schedule.projectId, 'A Schedule is proposed only in a Project of this Machine')
      const rule = checkedRule(schedule.rule)
      refuseNoDates(rule)
      const fields = scheduleFieldsSchema.parse({ ...schedule, prompt: redactSecrets(schedule.prompt), rule, limits: schedule.limits ?? 'global', modelAlias: null })
      const draft = clean({ title, why })
      const proposal = deps.proposals.create({ title: draft.title, why: draft.why, item: null, prepare: null, schedule: { kind: 'new', fields } })
      return { proposal: proposalView(proposal), when: describeRule(rule), next: nextDates(rule, deps.now()), accept: 'Nothing is scheduled until the user presses Accept on its card.' }
    },
```

- Что делает: отказывает Project-у не этой Machine, правилу, которое не проходит общую проверку (`parseRule`, отказ с её
  текстом), и правилу без дат после now; иначе кладёт Proposal с полями и отвечает правилом словами и тремя датами по
  часам main, названными по часам правила с его поясом (`2026-11-30T07:30 Europe/Berlin`): Assistant повторяет их, не
  переводя. Секреты из prompt-а убираются до хранения, как у Prepare.
- Почему здесь: «Поля правила Assistant заполняет; main проверяет их (Ticket 02) и сам считает три даты для карточки» —
  строка «Что строить».
- Без него: Assistant называл бы даты сам, а правило чаще раза в час или без дат дошло бы до карточки.
- Требование: [Что строить](../issues/09-assistant-карточки-schedule.md#что-строить)
- Риски и пробелы test-ов: проверка «чаще раза в час» срабатывает уже на схеме аргументов (`BYMINUTE` — одно значение);
  проверку правила целиком в handler-е test ловит на `FREQ=WEEKLY` с `BYMONTHDAY`.

## 4. schedule_change_propose: правка, Pause, Resume, Delete — только предложение

Code: `src/main/mcp/app-server.ts:811-833` · key lines: 815, 824, 825, 829, 830, 833

```ts
    // A card «before → after»: the Schedule stays as it is until the person's click on the card.
    schedule_change_propose: ({ title, why, id, action, fields }) => {
      const store = schedulesHere()
      const schedule = store.list().find((each) => each.id === id)
      if (schedule === undefined) throw new ToolError(`No schedule ${id}: schedules_list lists them. Nothing was proposed.`)
      let change: ScheduleChangeFields | undefined
      if (action === 'edit') {
        const named: ScheduleChangeFields = {
          ...fields,
          ...(fields?.prompt === undefined ? {} : { prompt: redactSecrets(fields.prompt) }),
          ...(fields?.rule === undefined ? {} : { rule: checkedRule(fields.rule) }),
        }
        if (named.projectId !== undefined) ownProject(named.projectId, 'A Schedule moves only to a Project of this Machine')
        change = changedFields(schedule, named)
        if (Object.keys(change).length === 0) throw new ToolError('This edit changes nothing: name the fields that change, with their new values. Nothing was proposed.')
        if (change.rule !== undefined) refuseNoDates(change.rule)
      } else {
        if (fields !== undefined) throw new ToolError(`${action} takes no fields. Nothing was proposed.`)
        if (action === 'pause' && schedule.paused !== null) throw new ToolError(`The schedule ${schedule.name} is already paused. Nothing was proposed.`)
        if (action === 'resume' && schedule.paused === null) throw new ToolError(`The schedule ${schedule.name} is not paused. Nothing was proposed.`)
      }
      const draft = clean({ title, why })
      const proposal = deps.proposals.create({ title: draft.title, why: draft.why, item: null, prepare: null, schedule: { kind: 'change', scheduleId: id, action, ...(change === undefined ? {} : { fields: change }) } })
```

- Что делает: кладёт Proposal с изменением одного Schedule и ничего в Schedule не пишет. В правку попадают только поля,
  которые отличаются от записанных; правка без отличий, поля рядом с Pause, Pause Schedule-а на паузе и Resume активного
  отказываются.
- Почему здесь: «`schedule_change_propose` — карточка «было → станет», в том числе Pause, Resume и Delete как
  предложенная правка» — строка «Что строить».
- Без него: удаление и пауза были бы действиями Assistant-а, а не щелчком пользователя (Q9).
- Требование: [Что строить](../issues/09-assistant-карточки-schedule.md#что-строить)
- Риски и пробелы test-ов: Resume паузы `after 3 failed runs` разрешён, как и кнопка Resume вида Schedules; отдельного
  test-а на это нет.

## 5. Строка новой Accept называет поле, которое меняется

Code: `src/shared/assistant/schedule-proposal.ts:45-57` · key lines: 48, 53, 56

```ts
/** The consented fields the change makes different, in the order of CONSENT_FIELDS. */
export function consentChanges(before: ScheduleFields, change: ScheduleChangeFields): ConsentField[] {
  const changed = changedFields(before, change)
  return CONSENT_FIELDS.filter((field) => field in changed)
}

/** «Changing the model needs a new Accept», naming each consented field the change makes different; null for none. */
export function needsAcceptLine(fields: readonly ConsentField[]): string | null {
  if (fields.length === 0) return null
  const words = fields.map((field) => `the ${CONSENT_WORDS[field]}`)
  const named = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
  return `Changing ${named} needs a new Accept`
}
```

- Что делает: из четырёх полей согласия (prompt, Project, Vendor, модель) отбирает изменённые и строит строку карточки.
  Тот же код решает в окне, уходит ли Accept в `schedules.accept` (новое согласие) или в `schedules.update`.
- Почему здесь: «Правка четырёх полей на карточке «было → станет» — строка «Changing the model needs a new Accept» (или
  поле, которое меняется)» — строка «Что строить»; четыре поля — Q3 grilling-а и Amendment ADR-0114.
- Без него: смена модели сохранилась бы через Save без нового согласия.
- Требование: [Что строить](../issues/09-assistant-карточки-schedule.md#что-строить)
- Риски и пробелы test-ов: нет.

## 6. Accept новой карточки — поля, как их видит человек

Code: `src/renderer/assistant/ScheduleProposalCard.tsx:73-87` · key lines: 74, 77, 84, 87

```tsx
  const accept = async (): Promise<void> => {
    if (!ready || state.fields === null) return
    setPending(true)
    setRefused(null)
    const result = await invoke('schedules.create', { fields: state.fields, from: { kind: 'chat', proposalId: proposal.id } })
    setPending(false)
    if (!result.ok) {
      setRefused(reasonOf('schedules.create', result.error))
      return
    }
    await readSchedules()
    await dismissProposal(proposal.id)
  }

  const edit = (): void => editScheduleDraft({ fields: state.fields ?? fields, proposalId: proposal.id, onAccepted: () => void dismissProposal(proposal.id) })
```

- Что делает: Accept отправляет поля формы карточки (с правками человека) в тот же канал, что редактор, с `from: chat` и id
  Proposal, и только когда форма полна и main ответил датами (`ready`). Edit… открывает редактор вида Schedules с полями
  карточки. После успеха Proposal уходит.
- Почему здесь: Ticket называет `src/renderer/assistant/` для карточек; «Accept, Edit… (редактор Ticket-а 08 с полями
  карточки), Dismiss» — строка «Что строить». Поля карточки — `ScheduleFormFields` и `useScheduleForm`
  (`src/renderer/schedules/schedule-form.ts`), общие с редактором.
- Без него: Schedule создавался бы с полями Assistant-а, а не с теми, что человек видел и поправил.
- Требование: [Что строить](../issues/09-assistant-карточки-schedule.md#что-строить)
- Риски и пробелы test-ов: e2e `schedules-assistant.spec.ts` проверяет путь на собранном приложении, локально он не
  запускался.

## 7. Accept карточки «было → станет»

Code: `src/renderer/assistant/ScheduleProposalCard.tsx:125-153` · key lines: 127, 128, 139, 141, 143, 144, 145

```tsx
  // A Schedule in Needs Accept waits for Review and Accept of all four consent fields, which this card does not show:
  // its Accept only saves the change, and the card names no consent of its own.
  const waiting = schedule?.state === 'Needs Accept' && change.action === 'edit'
  const consent = schedule === undefined || change.action !== 'edit' || waiting ? [] : consentChanges(schedule, fields)
  const line = needsAcceptLine(consent)
  const newRule = change.action === 'edit' && schedule !== undefined ? (fields.rule ?? null) : null
  const next = useNextRuns(newRule)

  const accept = async (): Promise<void> => {
    if (schedule === undefined || pending) return
    setPending(true)
    setRefused(null)
    const { id } = schedule
    const [channel, result] =
      change.action === 'pause'
        ? (['schedules.pause', await invoke('schedules.pause', { id })] as const)
        : change.action === 'resume'
          ? (['schedules.resume', await invoke('schedules.resume', { id })] as const)
          : consent.length > 0
            ? (['schedules.accept', await invoke('schedules.accept', { id, fields: fieldsAfter(schedule, fields), from: { kind: 'chat', proposalId: proposal.id } })] as const)
            : (['schedules.update', await invoke('schedules.update', { id, fields: changedFields(schedule, fields) })] as const)
    setPending(false)
    if (!result.ok) {
      setRefused(reasonOf(channel, result.error))
      return
    }
    await readSchedules()
    await dismissProposal(proposal.id)
  }
```

- Что делает: Pause и Resume идут в свои каналы; правка одного из четырёх полей — Accept всех полей с новым согласием,
  остальное — Save изменённых. У Schedule в Needs Accept Accept всегда только сохраняет изменённые поля: карточка не
  показывает prompt и модель, которые ждут согласия, и отсылает к Review and Accept в виде Schedules (второй раунд
  review). При смене правила карточка спрашивает у main три даты нового правила. Delete у карточки удаления — отдельная
  кнопка с вопросом `DeleteDialog` вида Schedules.
- Почему здесь: «Delete на карточке удаления — щелчок пользователя с тем же подтверждением, что в виде Schedules» —
  строка «Что строить»; spec: правка имени, правила или Limits согласия не трогает.
- Без него: правка модели не меняла бы отпечаток согласия, и scheduled run шёл бы на модели без Accept; а у Needs
  Accept правка имени дала бы согласие на prompt, которого человек не видел.
- Требование: [Что строить](../issues/09-assistant-карточки-schedule.md#что-строить)
- Риски и пробелы test-ов: Resume и Save правила с карточки в test-ах не нажимаются, только Pause, Accept модели, Save
  имени и Delete.

## 8. Как проверено

- Сначала красный: `test/unit/assistant-schedule-tools.test.ts` — 8 из 11 упали (tools ещё не было), exit 1; после —
  exit 0. `test/unit/assistant-schedule-card.test.tsx` написан после карточки и зелёный с первого запуска; его держат
  мутанты ниже.
- Unit- и contract-test-ы затронутых модулей, 22 файла — exit 0. `pnpm lint`, `pnpm typecheck` — exit 0.
- Мутанты 6 из 6 красные: без отказа правилу без дат, даты у Schedule на паузе, Pause Schedule-а на паузе, смена модели
  без новой Accept (в shared и в карточке), Accept новой карточки с полями Assistant-а вместо полей формы.
- Второй раунд (review REJECTED): test-ы карточки у Needs Accept (смена имени, смена модели) и трёх дат нового правила
  сначала красные — 3 из 13, exit 1; после — 13 из 13. Мутанты 5 из 5 красные: снова `|| schedule.state === 'Needs
  Accept'`, без ветки Needs Accept, без дат нового правила, без проверки Project-а в `schedule_change_propose`, даты
  tools в UTC ISO.
- `test/e2e/schedules-assistant.spec.ts` локально не запускался: только в CI.

## Проверить себя

1. Почему Assistant не может удалить Schedule, даже если очень захочет?
   - Ответ: сервер получает только `list`, `stateOf` и `history`; `schedule_change_propose` с `delete` кладёт Proposal,
     а удаляет только Delete на карточке.
   - Строки: `src/main/mcp/app-server.ts:224-233`
2. Что уходит в main, если человек на карточке модели нажал Accept, и почему не Save?
   - Ответ: `schedules.accept` со всеми полями и `from: chat`: модель — одно из четырёх полей согласия, `consent.length > 0`.
   - Строки: `src/renderer/assistant/ScheduleProposalCard.tsx:143-145`
3. Откуда даты на новой карточке, если Assistant написал в ответе свои?
   - Ответ: даты ответа tool-а считает main (`nextDates` по `deps.now()`), а карточка спрашивает `schedules.nextRuns`; свои
     даты Assistant-а схема аргументов отбрасывает.
   - Строки: `src/main/mcp/app-server.ts:799-809`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of the medium review on 8271e2f66 (rebased on main; `git range-diff`: the four earlier commits unchanged, one new commit for the table).
>
> Closed from round 1:
> 1. A change card of a Needs Accept Schedule sends only `schedules.update` of the changed fields and shows «This schedule needs Review and Accept in the Schedules view…» (`src/renderer/assistant/ScheduleProposalCard.tsx:127,143,186`); the round-1 surviving mutant (`|| schedule.state === 'Needs Accept'`) is red in both cases of `test/unit/assistant-schedule-card.test.tsx:197`.
> 2. `scripts/e2e-specs.table.json`: the Schedules view rule now lists `test/e2e/schedules-assistant.spec.ts` and the paths `src/renderer/assistant/ScheduleProposalCard.tsx` and `src/renderer/schedules/schedule-form.ts`; `e2eSpecs` for a change of `ScheduleEditor.tsx` alone gives the four specs including the new one (the trail names the file since docs PR #2706). The table is a verification path: this PR waits for the owner's «Allow verification change».
> The optional lows are done too: the «Project of this Machine» refusal of `schedule_change_propose` has a test (`test/unit/assistant-schedule-tools.test.ts:184`); tool dates are on the rule's clock with its zone (`src/main/mcp/app-server.ts:249,468`; midnight 00:00, Berlin DST 03:30 / 02:30, a rule zone other than the machine's); a rule change shows the next three dates from `schedules.nextRuns`.
>
> Noted (low): `ScheduleProposalCard.tsx:143` a Needs Accept Schedule accepted with a model alias keeps its old `modelAlias` after a card changes the model; main reads the model from the record (`src/main/schedules/app.ts:38`), so nothing depends on it now.
>
> Checked: assistant-schedule-tools, assistant-schedule-card, schedule-editor, schedules-view, assistant-panel, worfy-app-tools, ci-scope-e2e 265 tests exit 0; `ci-scope-e2e` 58 exit 0 on the new head; `pnpm lint`, `story-check`, `evidence-check --changed` exit 0; 3 round-2 mutants red.
>
> Review depth: medium — ticket header
> Review tokens: 485283

Code: `src/renderer/assistant/ScheduleProposalCard.tsx:127-127` · key lines: 127

```tsx
  const waiting = schedule?.state === 'Needs Accept' && change.action === 'edit'
```

Code: `test/unit/assistant-schedule-card.test.tsx:197-197` · key lines: 197

```tsx
  ])('a Schedule in Needs Accept: a change of %s only saves what the card shows, and the Schedule stays Needs Accept', async (_what, fields) => {
```

Code: `test/unit/assistant-schedule-tools.test.ts:184-184` · key lines: 184

```ts
    expect(refusal(await call('schedule_change_propose', { title: 'x', why: 'y', id: ID, action: 'edit', fields: { projectId: OTHER } }))).toMatch(/not a Project of this Machine/)
```

Code: `src/main/mcp/app-server.ts:249-249` · key lines: 249

```ts
function wallDate(ms: number, timeZone: string): string {
```

Code: `src/main/schedules/app.ts:38-38` · key lines: 38

```ts
    model: (schedule) => Promise.resolve(schedule.model),
```
