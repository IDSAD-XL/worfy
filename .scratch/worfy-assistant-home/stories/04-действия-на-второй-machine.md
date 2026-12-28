# Code story — worfy-assistant-home 04: Assistant действует в Project-ах второй Machine

Kind: pr · Epic: worfy-assistant-home · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Assistant видел пункты второй Machine пары, но сделать с ними ничего не мог: чужие Project-ы были для него только для чтения. Session там, вставшая из-за
лимита, ждала человека. Теперь при Full access действие выполняет main самой второй Machine, своим закрытым списком и со своими проверками. Создать пару в
приложении пока нельзя, для человека ничего не меняется.

- Требование: [Что получает человек](../issues/04-действия-на-второй-machine.md#что-получает-человек)

## 2. Что можно попросить

Code: `src/shared/ipc/assistant-home-acts.ts:37-43` · key lines: 39, 42

```ts
export const assistantHomeAct = invokeChannel(
  'assistantHome.act',
  z.strictObject({ version, action: closedActionSchema, itemId: z.string().min(1).max(100) }),
  partnerActionSchema,
  'project',
  'write',
)
```

- Что делает: описывает единственный вызов действия: одно из двух действий закрытого списка и digest пункта. Лишнее поле — ошибка схемы. `write` пропускает адаптер связи только при Full access.
- Почему здесь: форма канала — первая граница: текста для Session в ней нет, его пишет main второй Machine.
- Без него: другая Machine могла бы прислать Session-у свой текст.
- Требование: [3. Закрытый список на второй Machine](../issues/04-действия-на-второй-machine.md#3-закрытый-список-на-второй-machine)
- Риски и пробелы test-ов: новое действие закрытого списка само попадёт в этот канал: они берут одну схему.

## 3. Кто звонит и можно ли ему сейчас

Code: `src/main/ipc/assistant-home-acts.ts:63-73` · key lines: 65, 66, 71

```ts
  const servedHome = (event: { readonly sender?: unknown }, version: number): string => {
    const record = deps.home.record()
    const { machineId } = pairCaller(event, record)
    if (record!.version !== version) {
      // An older one gets the record in force; for a newer one the caller answers with its own.
      deps.home.tell(machineId)
      throw new Error(OTHER_VERSION)
    }
    if (isHomeHere(record!) || !deps.home.servesPair()) throw new Error(NOT_SERVED)
    return machineId
  }
```

- Что делает: пропускает только Machine пары с той же версией записи и только пока Assistant включён, работает у неё и имеет здесь Full access.
- Почему здесь: проверка идёт в main той Machine, которая действует, на каждом вызове и до закрытого списка. На адаптер связи она не полагается.
- Без него: звонила бы и третья Machine с Full access, а после переезда — прежняя `home`.
- Требование: [3. Закрытый список на второй Machine](../issues/04-действия-на-второй-machine.md#3-закрытый-список-на-второй-machine)
- Риски и пробелы test-ов: после смены `version` первый вызов отклоняется, пока записи не сойдутся.

## 4. Приём настроек и само действие

Code: `src/main/ipc/assistant-home-acts.ts:82-98` · key lines: 86, 93, 97

```ts
    defineHandler(assistantHomeServe, ({ version, duties, assistantSchedule }, { event }) => {
      const home = servedHome(event, version)
      const self = localMachineOf(event)
      if (self === undefined) throw new Error(NOT_READY)
      deps.duties.replace(turn({ from: home, to: self.id, items: items() }).memory(duties))
      deps.setSchedule(assistantSchedule)
      deps.taken({ home, version })
      return { version }
    }),
    defineHandler(assistantHomeAct, ({ version, action, itemId }, { event }) => {
      servedHome(event, version)
      const item = items().find((each) => digestOf(each.id) === itemId)
      if (item === undefined) throw new Error(ITEM_GONE)
      const list = deps.closedList()
      if (list === null) throw new Error(NOT_READY)
      return answerOf(list.act({ action, itemId: item.id, by: 'assistant' }))
    }),
```

- Что делает: `serve` переводит Duties на точку зрения этой Machine, заменяет ими свои и отмечает, чьи они и с какой `version` записи пришли. `act` находит пункт по digest-у и отдаёт его своему закрытому списку.
- Почему здесь: режим, Limits, пауза, живая Session и шесть пробуждений за сутки проверяет `ClosedList.act`, тот же, что у своего Assistant-а: копии проверок нет.
- Без него: Session второй Machine ждала бы человека за тем компьютером.
- Требование: [1. Кто выполняет](../issues/04-действия-на-второй-machine.md#1-кто-выполняет)
- Риски и пробелы test-ов: пункты Project-ов `localOnly` не ищутся вовсе; запись Schedule в `app-settings.json` идёт после Duties, при ошибке `home` повторит вызов.

## 5. Duties заменяются в памяти и в файле

Code: `src/main/assistant/duties/duties.ts:222-227` · key lines: 224, 225, 226

```ts
  replace(memory: DutyMemory): void {
    const next = assistantMemorySchema.parse(withoutSessionPart(memory))
    this.options.store.write(next)
    this.memory = next
    this.tell()
  }
```

- Что делает: пишет новые Duties в файл, затем в память процесса и зовёт слушателей. Proposals, commitments и answers хранит store, они остаются.
- Почему здесь: `Duties` держит память в процессе, поэтому запись файла мимо этого метода ничего бы не изменила до перезапуска.
- Без него: снижение режима на `home` не подействовало бы на второй Machine сразу.
- Требование: [2. Настройки Duties для второй Machine](../issues/04-действия-на-второй-machine.md#2-настройки-duties-для-второй-machine)
- Риски и пробелы test-ов: прежние Duties второй Machine пропадают; вернуть их после конца пары — Ticket 05.

## 6. Отправка настроек с `home`

Code: `src/main/assistant/home/serve.ts:103-124` · key lines: 108, 112, 117, 118

```ts
  private go(refused: string | null): void {
    if (this.stopped) return
    try {
      const record = this.deps.record()
      if (record === null || !isHomeHere(record)) {
        this.taken = null
        this.pair = {}
        return
      }
      if (this.calling || !record.on || !this.deps.agreed()) return
      const { access, epoch } = this.deps.link(record.partner)
      if (access !== 'full' || this.unknown?.epoch === epoch) return
      const { duties, assistantSchedule } = this.deps.settings()
      const input: ServeInput = { version: record.version, duties: dutiesFor(record.partner, duties), assistantSchedule }
      const key = JSON.stringify([record.partner, epoch, input])
      if (key === this.taken || key === refused || key === this.unknown?.key) return
      this.calling = true
      void this.send(record.partner, input, key, epoch)
    } catch (error) {
      this.failed(messageOf(error))
    }
  }
```

- Что делает: зовётся на любое изменение пары, связи, Duties и настроек и отправляет их, если вторая Machine держит ту же запись о паре и этого ещё не взяла по этой связи.
- Почему здесь: одно сравнение вместо списка событий: новое соединение, Full access и правка Duties сходятся в один ключ. `agreed()` добавлен после review: слушатели узнают о новой записи раньше, чем она уходит второй Machine.
- Без него: после выключения и включения Assistant-а `serve` приходил бы раньше записи, получал отказ и ждал 60 с.
- Требование: [2. Настройки Duties для второй Machine](../issues/04-действия-на-второй-machine.md#2-настройки-duties-для-второй-machine)
- Риски и пробелы test-ов: другой неудачный вызов повторяется через 60 с. worfy без этого канала спрашивается только по новой связи.

## 7. Когда вторая Machine работает сама

Code: `src/main/assistant/home/serve.ts:216-229` · key lines: 218, 220, 228

```ts
  private shouldRun(): boolean {
    const { home, works, store } = this.deps
    if (home.unread()) return false
    const record = home.record()
    if (record === null || isHomeHere(record)) {
      // The next home gives its own settings first.
      if (this.kept() !== null) {
        store.write(null)
        this.served = null
      }
      return false
    }
    return home.servesPair() && !works() && this.has(record.home, record.version)
  }
```

- Что делает: решает, идёт ли закрытый список для пары: Full access стоит, Assistant не здесь, настройки этой `home` приняты с той же `version`, что у записи о паре. Последнее хранит `assistant/served.json`.
- Почему здесь: `home` не спрашивается, поэтому проход идёт, пока она спит, и после перезапуска worfy.
- Без него: снижение доступа не останавливало бы проход. А включённый снова Assistant до прихода новых Duties действовал бы по прежним, где режим ещё не снижен.
- Требование: [3. Закрытый список на второй Machine](../issues/04-действия-на-второй-machine.md#3-закрытый-список-на-второй-machine)
- Риски и пробелы test-ов: выключенный на `home` Assistant дойдёт сюда только после соединения.

## 8. Закрытый список один

Code: `src/main/assistant/actions/app.ts:62-66` · key lines: 64, 65

```ts
  const forPair = options.forPair === true
  if (running !== null) {
    if (forPair || !running.forPair) return null
    running.stop()
  }
```

- Что делает: второй запуск не начинается, но свой Assistant занимает место списка для пары.
- Почему здесь: сюда приходят оба запуска. В приложении список для пары при переезде останавливается раньше; это условие держит и другой порядок событий.
- Без него: переехавший сюда Assistant мог бы начать без закрытого списка и без escalation.
- Требование: [6. Ловушки](../issues/04-действия-на-второй-machine.md#6-ловушки)
- Риски и пробелы test-ов: ожидания лимита, известные остановленному списку, теряются, как при перезапуске worfy.

## 9. Escalation будит модель один раз

Code: `src/main/assistant/home/partner-items.ts:121-133` · key lines: 125, 128, 131

```ts
  escalations(escalate: (itemId: string) => void): void {
    const file = this.known()
    if (file === null) return
    const lines = escalationsOf(file.snapshot)
    const done = new Set(file.escalated ?? lines.keys())
    const due = new Set([...lines].flatMap(([key, item]) => (done.has(key) ? [] : [item])))
    if (due.size === 0) return
    for (const item of due) escalate(idOn(file.partner, item))
    // A line that is not in this snapshot may be in a later one: those of a Project local to that Machine for a while.
    const oldest = file.snapshot.readAt - JOURNAL_KEEP_MS
    this.file = { ...file, escalated: [...new Set([...done, ...lines.keys()])].filter((key) => lines.has(key) || Number.parseInt(key, 10) >= oldest) }
    this.write(this.file)
  }
```

- Что делает: на `home` берёт из снимка строки Journal с `escalated`, которых ещё не учли, зовёт планировщик и добавляет их ключи к прежним. Ключ старше 14 дней удаляется: такой строки у второй Machine уже нет.
- Почему здесь: планировщик после пробуждения свою отметку убирает, поэтому учёт строк лежит рядом со снимком. Ticket называл время последней строки; ключи не зависят от часов второй Machine.
- Без него: та же строка будила бы модель при каждом чтении снимка или не будила бы никогда.
- Требование: [4. Escalation](../issues/04-действия-на-второй-machine.md#4-escalation)
- Риски и пробелы test-ов: строки первого снимка пары считаются учтёнными; если worfy закроется между вызовом и записью, модель проснётся второй раз.

## 10. Модель просит действие

Code: `src/main/mcp/app-server.ts:842-857` · key lines: 844, 845, 849, 856

```ts
      const there = partnerOf(shown.item.projectId)
      if (there !== null) {
        if (args.action === 'autopilot-start') ownProject(shown.item.projectId!, 'Autopilot starts only in a Project of this Machine')
        fullAccess(there, 'Nothing was done.')
      }
      const proposal = shown.proposals.find((each) => each.action === args.action)
      if (proposal === undefined) throw new ToolError(`The duty ${shown.duty} has no action ${args.action} for item ${args.item}. Nothing was done.`)
      if (proposal.mode === 'ask') throw new ToolError(`The mode of ${args.action} in the duty ${shown.duty} is ask: propose it with proposal_create and let the user decide. Nothing was done.`)
      if (proposal.mode === 'hand-over') throw new ToolError(`The mode of ${args.action} in the duty ${shown.duty} is hand-over: the user does it; tell them. Nothing was done.`)
      const item = shown.item
      if (item.projectId === null && args.action !== 'wake-orchestrator' && args.action !== 'continue-session') throw new ToolError(`${args.action} needs an item of a Project. Nothing was done.`)
      if (item.projectId !== null && there === null) ownProject(item.projectId, `${args.action} is done only in a Project of this Machine`)
      if (args.action === 'wake-orchestrator' || args.action === 'continue-session') {
        // main checks again, sends its own text and writes the journal line itself: that of the Project's Machine.
        const result = there === null ? await deps.closedList.act({ action: args.action, itemId: item.id, by: 'assistant' }) : await there.act(args.action, item.id)
        if (!result.ok) throw new ToolError(`main${there === null ? '' : ` of ${there.name}`} refused ${args.action} (${result.reason}). Nothing was sent.`)
```

- Что делает: для пункта второй Machine отказывает Autopilot-у со словами, где его начать, требует Full access и режим не `ask`, затем зовёт `assistantHome.act`.
- Почему здесь: `action_run` — единственный tool, которым модель выполняет действие. Отказ здесь называет причину словами; решает всё равно main второй Machine.
- Без него: действие над чужим пунктом ушло бы в свой закрытый список, который этого пункта не знает.
- Требование: [5. `worfy-app`: чем пользуется модель](../issues/04-действия-на-второй-machine.md#5-worfy-app-чем-пользуется-модель)
- Риски и пробелы test-ов: потерянный ответ модель получает как ошибку с текстом «могло быть сделано»; повторит ли она действие, решает она, повторное пробуждение ограничивает закрытый список.

## 11. Пункт, который уже сделан

Code: `src/main/ipc/assistant-home.ts:206-219` · key lines: 209, 215, 216

```ts
    defineHandler(assistantHomeMark, ({ itemId, from, to, why }, { event }) => {
      pairCaller(event, deps.record())
      // The person marks an item whether the Assistant is on or not; to close one is the Assistant's own act.
      if (why !== undefined && !deps.servesPair()) throw new Error(NOT_SERVED)
      const core = running()
      const find = (): AttentionItem | undefined => shared().flatMap((project) => core.items(project.id)).find((item) => digestOf(item.id) === itemId)
      const item = find()
      if (item === undefined) throw new Error(ITEM_GONE)
      if (why !== undefined) {
        if (!ASSISTANT_RECHECKED_SOURCES.includes(item.source)) throw new Error(`worfy closes an item of ${item.source} itself, when its cause goes`)
        if (item.state === from) core.close(item.projectId, item.id, { by: 'assistant', why })
      } else if (item.state === from) core.mark(item.projectId, item.id, to)
      return { state: find()?.state ?? to }
    }),
```

- Что делает: отметка `closed` с причиной закрывает пункт второй Machine так же, как `item_close` закрывает свой. Отказ — для источника, который worfy проверяет само, и пока Assistant не работает на `home` с Full access.
- Почему здесь: это тот же вызов, что Snooze и Dismiss: с прежним состоянием `from` повтор ничего не портит. Добавлено после review.
- Без него: пункт получал бы `dismissed`: новое событие его не открыло бы, а отказ засчитался бы человеку.
- Требование: [5. `worfy-app`: чем пользуется модель](../issues/04-действия-на-второй-machine.md#5-worfy-app-чем-пользуется-модель)
- Риски и пробелы test-ов: пункт, который за это время закрылся сам, тоже отвечает `closed`; причина Assistant-а тогда не сохранится.

## 12. Что сознательно не меняли

- Третья Machine и пара с Read only остаются только для чтения; workflow, PR и Run-ы второй Machine не читаются: Ticket 06.
- Autopilot и Schedule на второй Machine не начинаются: их подтверждение открылось бы на чужом экране.
- Окно Assistant-а и `src/renderer/` — Ticket 03; прежние Duties второй Machine после конца пары — Ticket 05.

## 13. Как проверено

- Изменённые test-ы с `--repeats 9` и 71 файл с test-ами Assistant-а, связи и `worfy-app` — exit 0.
- Порядок записи и `serve` проверен на двух настоящих службах связи в одном процессе: `test/contract/assistant-home-serve-link.test.ts`.
- `pnpm lint` и проверка типов — exit 0. Полный `pnpm test`, e2e и Windows — за CI.
- 42 mutant-а в первом раунде, красные все. После первого review 26, один выжил; после второго 10 и после третьего 6, красные все, и он тоже: test-ы создают две пары подряд.

## Проверить себя

1. Доступ снизили до Read only, пока вызов `act` уже был в пути. Что остановит действие?
   - Ответ: Адаптер связи не пропускает `write` без Full access, а handler второй Machine ещё раз спрашивает `servesPair()` до закрытого списка.
   - Строки: `src/main/ipc/assistant-home-acts.ts:63-73`
2. worfy на второй Machine перезапустился, а `home` спит. Почему закрытый список всё равно начнёт и по каким Duties?
   - Ответ: Файл `served.json` говорит, что настройки этой `home` приняты с `version` той записи, что в силе, а сами Duties лежат в `memory.json` второй Machine. `home` не спрашивается.
   - Строки: `src/main/assistant/home/serve.ts:216-229`
3. Почему строка `escalated` не разбудит модель второй раз после нового соединения?
   - Ответ: Её ключ записан в `partner-items.json`, и новый снимок с той же строкой даёт пустой список неучтённых.
   - Строки: `src/main/assistant/home/partner-items.ts:121-133`
