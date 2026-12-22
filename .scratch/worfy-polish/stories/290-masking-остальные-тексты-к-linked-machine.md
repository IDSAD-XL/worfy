# Code story — worfy-polish 290: Masking: остальные тексты Session, которые уходят на Linked machine как есть

Kind: pr · Epic: worfy-polish · Ticket: 290 · PR: - · Language: ru

## 1. Что было не так

Ticket 272 скрыл значения в Asks, уведомлениях и ошибке Session. Элементы Assistant-а, сообщение Autopilot-а, имена
Session терминала, история Schedule, Run во Flight Recorder, уведомление о Ticket-е и ошибки вызовов уходили на Linked
machine со значениями. А набранное в «Other» уходило агенту мимо Masking.

- Требование: [Что происходит](../issues/290-masking-остальные-тексты-к-linked-machine.md#что-происходит)

## 2. Ответ со многими текстами

Code: `src/main/agent/client-events.ts:167-207` · key lines: 169, 183, 186

```ts
export function linkedAnswer<T>(sessions: MaskedSessions, make: (textsOf: (owner: TextOwner) => LinkedText) => T): T {
  const plain: LinkedText = (words) => words((text) => text)
  if (!masks(sessions)) return make(() => plain)
  const maskers = new Map<string, HistoryMasker>()
  const texts = new Map<string, LinkedText>()
  const failed = (error: unknown): string => {
    console.warn('[masking] a text was not sent to a Linked machine', error)
    return NOT_SHOWN
  }
  const answer = make((owner) => {
    const key = JSON.stringify([owner.id, owner.cwd])
    let text = texts.get(key)
    if (text === undefined) {
      let refused = false
      text = (words) => {
        // Told once: what failed for one text of the owner fails for each.
        if (refused) return NOT_SHOWN
        try {
          let masker = maskers.get(key)
          if (masker === undefined) maskers.set(key, (masker = maskerOf(sessions, owner)))
          const own = masker
          return words((each) => own.text(each))
        } catch (error) {
          refused = true
          return failed(error)
        }
      }
      texts.set(key, text)
    }
    return text
  })
  for (const masker of maskers.values()) {
    try {
      masker.save()
    } catch (error) {
      // The answer holds the names all the same: only the chat of this Machine does not know the new ones.
      console.warn('[masking] the values found in an answer for a Linked machine were not saved', error)
    }
  }
  return answer
}
```

- Что делает: даёт каждой Session или Project один masker на весь ответ; что не удалось замаскировать, заменяет строкой NOT_SHOWN.
- Почему здесь: файл назван в «Где в коде»; здесь же `textForLinked` из ticket-а 272, а способ маскировки должен быть один.
- Без него: на каждый текст Run-а таблица Session читалась бы и сохранялась заново.
- Требование: [Готово, когда](../issues/290-masking-остальные-тексты-к-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: у текстов без Session номера в именах начинаются заново в каждом ответе; это записано в `docs/features/masking.md`.

## 3. Слова worfy перед чужим текстом

Code: `src/main/agent/client-events.ts:214-218` · key lines: 215, 216

```ts
export function maskedQuote(mask: (text: string) => string, text: string): string {
  let masked = mask(text)
  for (let at = masked.indexOf(': '); at !== -1 && at < masked.indexOf('\n'); at = masked.indexOf(': ', at + 2)) masked = masked.slice(0, at + 2) + mask(masked.slice(at + 2))
  return masked
}
```

- Что делает: маскирует весь текст, потом отдельно то, что стоит после каждого `: ` первой строки.
- Почему здесь: часть текстов приходит уже склеенной («Asks: …», «session-error: …»), и своих частей у них нет.
- Без него: таблица `password,id` после «Asks: » не узнаётся по первой строке, и пароль ушёл бы.
- Требование: [Что происходит](../issues/290-masking-остальные-тексты-к-linked-machine.md#что-происходит)
- Риски и пробелы test-ов: приставка worfy без `: ` перед таблицей осталась бы неузнанной; таких в этих путях не найдено.

## 4. Элемент Assistant-а: обрезать после маскировки

Code: `src/main/assistant/window/view.ts:495-500` · key lines: 498, 499

```ts
    const linked = (item: WindowItem): LinkedItem => {
      const mask = maskOf(item, shared.find((project) => project.id === item.projectId)?.path ?? null)
      const whole = wholes.get(item.id)
      const title = mask(whole ?? item.title)
      return linkedItemOf(item, mask, whole !== undefined && title.length > ITEM_LINE_MAX ? `${cutMasked(title, ITEM_LINE_MAX - 1)}…` : title)
    }
```

- Что делает: маскирует целый текст, из которого обрезана строка, и обрезает снова, не внутри имени.
- Почему здесь: `assistant.waiting` назван в Ticket-е; строка обрезана до 160 знаков ещё при записи элемента, поэтому рядом хранится `whole`.
- Без него: половина значения на границе обрезки ушла бы как есть.
- Требование: [Что происходит](../issues/290-masking-остальные-тексты-к-linked-machine.md#что-происходит)
- Риски и пробелы test-ов: у элементов, записанных прежней версией, целого текста нет; это записано в `docs/features/masking.md`.

## 5. Run во Flight Recorder

Code: `src/main/flight-recorder/linked.ts:46-58` · key lines: 48, 52, 56

```ts
  patch(patch: RunPatch): RunPatch {
    const { spans, blocks, orchestratorMarks } = patch.timeline
    return this.answer(spans?.flatMap((piece) => ('put' in piece ? piece.put : [])) ?? [], (masked) => ({
      ...patch,
      timeline: {
        ...patch.timeline,
        ...(spans === undefined ? {} : { spans: eachPut(spans, (span) => this.span(span, masked)) }),
        ...(blocks === undefined ? {} : { blocks: eachPut(blocks, (block) => this.block(block, masked)) }),
        ...(orchestratorMarks === undefined ? {} : { orchestratorMarks: eachPut(orchestratorMarks, (mark) => this.mark(mark, masked)) }),
      },
      set: { ...patch.set, ...this.changed(patch.set, masked) },
    }))
  }
```

- Что делает: маскирует в patch-е только то, что в нём лежит, тем же способом, что целый view.
- Почему здесь: `runs.*` названы в Ticket-е; patch указывает места в списках, поэтому списки не меняют длину.
- Без него: первое чтение пришло бы замаскированным, а следующее изменение — со значением.
- Требование: [Что происходит](../issues/290-masking-остальные-тексты-к-linked-machine.md#что-происходит)
- Риски и пробелы test-ов: текст без Session маскируется таблицами всех Session Run-а по очереди: на очень длинном Run-е это сотни миллисекунд.

## 6. Ошибки вызовов

Code: `src/main/link/ipc-adapter.ts:284-288` · key lines: 285, 288

```ts
    const result = (await entry.listener(event, input)) as IpcResult<unknown>
    if (result.ok) return result
    // What the handler threw may quote the agent, git or a file: masked (caller.ts). The other refusals are worfy's own words.
    const reason = failureReason(channel, result.error)
    return reason === result.error ? result : { ok: false, error: handlerFailure(channel, errorForLinked(input, reason)) }
```

- Что делает: маскирует слова ошибки, которую бросил handler; отказы самого worfy оставляет.
- Почему здесь: Ticket называет ошибки `sessions.start` «и похожих вызовов»; через этот метод идут все вызовы с Linked machine.
- Без него: каждый handler маскировал бы свою ошибку сам, и новый channel об этом забыл бы.
- Требование: [Что происходит](../issues/290-masking-остальные-тексты-к-linked-machine.md#что-происходит)
- Риски и пробелы test-ов: вызов, который не называет ни Session, ни Project, маскируется настройками каждого Project-а по очереди.

## 7. Ответ в поле «Other»

Code: `src/main/agent/session.ts:742-745` · key lines: 744

```ts
  answerQuestion(requestId: string, picks: readonly QuestionPick[] | null, { masked = false } = {}): boolean {
    this.assertOpen()
    return this.permissions.answerQuestion(requestId, masked ? picks : (picks?.map((pick) => ({ ...pick, other: this.maskedAnswer(pick.other) })) ?? null))
  }
```

- Что делает: маскирует набранное, как сообщение; выбранные варианты — слова агента, они остаются.
- Почему здесь: файл и поле названы в Ticket-е.
- Без него: ключ, набранный в ответе на вопрос, дошёл бы до model.
- Требование: [Готово, когда](../issues/290-masking-остальные-тексты-к-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: кусок, скрытый вручную в прежнем сообщении, в ответе сам не ищется — как и в новом сообщении.

## 8. Имена в списке Project-ов

Code: `src/main/ipc/project-pulse.ts:41-52` · key lines: 43, 48

```ts
  const masked = (state: ProjectPulseState): ProjectPulseState => {
    const paths = new Map(projects().map(({ id, path }) => [id, path]))
    return linkedAnswer(sessions(), (textsOf) => ({
      projects: state.projects.map((project) => ({
        ...project,
        live: project.live.map((session) => {
          const { name } = session
          return name === undefined ? session : { ...session, name: textsOf({ id: session.sessionId, cwd: paths.get(project.projectId) ?? null })((mask) => mask(name)) }
        }),
      })),
    }))
  }
```

- Что делает: маскирует имя каждой живой Session её таблицей, в ответе и в событиях.
- Почему здесь: review PR #3279: `projectPulse.get` и `projectPulse.changed` несут те же имена, что `claudeHome.live`.
- Без него: в боковой панели Linked machine имя Session стояло бы со значением, хотя список Session того же Project-а его скрывает.
- Требование: [Готово, когда](../issues/290-masking-остальные-тексты-к-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: Project, которого уже нет в списке, даёт строку NOT_SHOWN вместо имени.

## 9. Work track

Code: `src/main/ipc/work-track.ts:28-49` · key lines: 29, 43, 45

```ts
  const told = (event: { readonly sender?: unknown }, view: WorkTrackView): WorkTrackView => {
    if (!isRemoteCall(event)) return view
    const cwd = projects().find(({ id }) => id === view.projectId)?.path ?? null
    return linkedAnswer(sessions(), (textsOf) => {
      // Each turn of a Session is titled by its name: masked once.
      const known = new Map<string, string>()
      const text = (id: string | null, words: string): string => {
        const key = `${id ?? ''}\0${words}`
        let masked = known.get(key)
        if (masked === undefined) known.set(key, (masked = textsOf({ id, cwd })((mask) => maskedQuote(mask, words))))
        return masked
      }
      return {
        ...view,
        // A fact of no Session — a run, a pull request, a gate — is worfy's own words or GitHub's.
        facts: view.facts.map((fact) => (fact.session === null ? fact : { ...fact, title: text(fact.session, fact.title) })),
        sessions: view.sessions.map((session) => ({ ...session, name: text(session.id, session.name) })),
        gaps: view.gaps.map((gap) => ({ ...gap, why: text(null, gap.why) })),
        summary: { ...view.summary, gaps: view.summary.gaps.map((gap) => ({ ...gap, why: gap.why.map((why) => text(null, why)) })) },
      }
    })
  }
```

- Что делает: маскирует имена Session и Subagent-ов и причину, по которой нет данных; факты без Session не трогает.
- Почему здесь: review PR #3279: имена Subagent-ов в `runs.*` уже скрыты, а здесь те же имена уходили как есть.
- Без него: задание Subagent-а со значением читалось бы на Linked machine с экрана Work track.
- Требование: [Готово, когда](../issues/290-masking-остальные-тексты-к-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: на Month с сотнями Session таблица каждой читается на каждый ответ; время не измерялось.

## 10. Ответ на карточке вопроса

Code: `src/renderer/session/QuestionCard.tsx:126-129` · key lines: 127, 128

```ts
function typedValues(questions: readonly Question[], answers: Readonly<Record<string, string>>, values: MaskedValues): MaskedValues {
  const offered = placeholdersIn(questions.flatMap((each) => each.options.map((option) => option.label)))
  return new Map([...placeholdersIn(Object.values(answers))].flatMap((placeholder) => (values.has(placeholder) && !offered.has(placeholder) ? [[placeholder, values.get(placeholder)!] as const] : [])))
}
```

- Что делает: выбирает из ответа значения, которые набрал человек: их черновик Habit получает обратно в окне.
- Почему здесь: review PR #3279: карточка и черновик показывали имя вместо своих слов человека. Сама карточка рисует значения через `maskedText`, как prompt.
- Без него: черновик говорил бы «напиши на ‹EMAIL_1›» — в другой Session это имя ничего не значит.
- Требование: [Итог](../issues/290-masking-остальные-тексты-к-linked-machine.md#итог)
- Риски и пробелы test-ов: имя, которое написал агент (в вопросе или в выбранном варианте), в черновике остаётся: его значения человек не набирал.

## 11. Ошибка с папкой вне Project-ов

Code: `src/main/agent/client-events.ts:243-251` · key lines: 247, 249

```ts
export function errorTextForLinked(sessions: MaskedSessions, projects: readonly NamedProject[], input: unknown, error: string): string {
  const fields = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const id = typeof fields.sessionId === 'string' ? fields.sessionId : null
  const project = projects.find((each) => each.id !== undefined && (each.id === fields.projectId || each.id === fields.id))
  const folder = FOLDER_KEYS.map((key) => fields[key]).find((path): path is string => typeof path === 'string' && isAbsolute(path) && inProject(sessions, path))
  const cwd = project?.path ?? folder ?? null
  const owners: TextOwner[] = cwd !== null || (id !== null && sessions.find(id) !== undefined) ? [{ id, cwd }] : projects.map(({ path }) => ({ id: null, cwd: path }))
  return owners.reduce((text, owner) => textForLinked(sessions, owner, (mask) => maskedQuote(mask, text)), error)
}
```

- Что делает: берёт папку из вызова, только если она абсолютная и лежит в Project-е; иначе маскирует настройками всех Project-ов по очереди.
- Почему здесь: review PR #3279: вне Project-а настроек нет, и masker ничего не искал.
- Без него: ошибка с относительным `path` ушла бы со значением.
- Требование: [Что происходит](../issues/290-masking-остальные-тексты-к-linked-machine.md#что-происходит)
- Риски и пробелы test-ов: если в worfy нет ни одного Project-а, маскировать нечем, и ошибка уходит как есть.

## 12. Запрос сети от Codex в списке Asks

Code: `src/shared/asks/asks.ts:359-360` · key lines: 360

```ts
const requestWords = ({ text, tool, network }: AskSourceRequest): Exclude<Draft['text'], string> =>
  network === undefined ? (mask) => `${tool === undefined ? '' : `${mask(tool)}: `}${mask(text)}` : (mask) => `Network access to ${mask(network.host)} (${network.protocol})`
```

- Что делает: называет доступ словами карточки и маскирует host отдельно от них.
- Почему здесь: дополнение из review PR #3272: там host переехал из описания в поле `network`, и строка Ask его потеряла.
- Без него: строка Ask говорила бы, что Codex просит разрешение, но не куда.
- Требование: [Итог](../issues/290-masking-остальные-тексты-к-linked-machine.md#итог)
- Риски и пробелы test-ов: в этой ветке Codex ещё не присылает `network`: test даёт его сам.

## 13. Уведомление о Ticket-е

Code: `src/main/notify.ts:567-571` · key lines: 569, 570

```ts
        link.sendTicket?.(() => {
          // Masked whole, then clipped; the title is worfy's own words.
          const body = textForLinked(this.sessions, { id: null, cwd: project.path }, (mask) => mask(note.body))
          return { title: clip(note.title), body: clip(body, cutMasked), project: { id, name: name ?? id, match }, epic: note.ticket.epic, num: note.ticket.num, wait: sha256(note.wait) }
        }, to.linked),
```

- Что делает: маскирует причину целиком и потом обрезает; текст делается, только когда его есть кому послать.
- Почему здесь: `ticket-note` назван в Ticket-е: в Asks та же причина уже замаскирована.
- Без него: одна и та же `Blocked reason` была бы скрыта в списке и видна в уведомлении.
- Требование: [Что происходит](../issues/290-masking-остальные-тексты-к-linked-machine.md#что-происходит)
- Риски и пробелы test-ов: доставка проверена подставным link; два настоящих компьютера не проверялись.

## 14. Что сознательно не меняли

Файлы Project-а и то, что worfy читает из них, из git и GitHub, вывод терминала, имя Schedule, Canvas с заметками, настройки Project-а,
тексты одноразовых запросов worfy, ids, ссылки и имена самого worfy уходят как есть. Причины — в `docs/features/masking.md`, «What Masking does not cover».

## 15. Как проверено

- 315 test-файлов изменённых модулей и их прямых пользователей — exit 0.
- `--repeats 9`: семь test-файлов раунда 2 — exit 0; из раунда 1 `test/contract/link-access.test.ts` при повторе красный: пять его test-ов не рассчитаны на повтор, на базовом commit-е так же.
- `pnpm lint` и `pnpm typecheck` — exit 0.
- 46 mutant-ов раунда 1 и 43 раунда 2, по одному на правило: красные все, кроме одного — он не меняет ответа (папка с нечитаемыми настройками даёт NOT_SHOWN обоими путями). Под восемь выживших сначала дописаны проверки.
- Gate fast не запускался: полный запуск — CI.

## Проверить себя

### 1. Почему элемент Assistant-а хранит `whole`, если на экране нужна одна строка?
Ответ: Строка обрезается при записи. Маскировать надо целый текст: половину значения на границе обрезки ни один detector не узнает.
Строки: `src/main/assistant/window/view.ts:498`

### 2. Почему ответ с Linked machine маскируется раньше, чем имена в нём заменяются значениями вопроса?
Ответ: Иначе значение, которое агент сам написал в вопросе, замаскировалось бы снова, и агент получил бы имя вместо него.
Строки: `src/main/agent/client-events.ts:308-311`

### 3. Что получит Linked machine, если Project-а Run-а уже нет в списке?
Ответ: Строку «Not shown here: …» вместо каждого чужого текста: чем маскировать, неизвестно, а как есть он не уходит.
Строки: `src/main/agent/client-events.ts:183-191`
