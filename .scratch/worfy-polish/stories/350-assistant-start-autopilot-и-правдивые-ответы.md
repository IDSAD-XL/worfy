# Code story — worfy-polish 350: Assistant: «Start Autopilot again» открывает диалог; ответы про Schedules и PR называют настоящую причину

Kind: pr · Epic: worfy-polish · Ticket: 350 · PR: - · Language: ru

## 1. Что было не так

Assistant вызывал «Start Autopilot again», а диалог не открывался: starter искал Session в registry, где Session Assistant-а не бывает.
Ещё два чтения отвечали неправду: «расписаний нет» про чужой Project и «is not an open PR», когда PR inbox просто не прочитан.

- Требование: [Что происходит](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-происходит)

## 2. Assistant-а не ищут в registry

Code: `src/main/autopilot/chat-confirm.ts:331-335` · key lines: 333, 334, 335

```ts
  return async ({ projectId, epic, epics, tickets, session, assistant }) => {
    if (session === null) throw new Error(UNKNOWN_SESSION_MESSAGE)
    const unattended = assistant === true ? false : deps.unattended(session)
    if (unattended === null) throw new Error(UNKNOWN_SESSION_MESSAGE)
    if (unattended && !deps.awaitsGiveBack(session)) throw new Error(UNATTENDED_MESSAGE)
```

- Что делает: для вызова Assistant-а считает, что человек есть, и идёт к диалогу. Для остальных спрашивает registry, как раньше.
- Почему здесь: `src/main/autopilot/chat-confirm.ts` назван в «Где в коде».
- Без него: каждый вызов Assistant-а кончался бы отказом «worfy cannot tell which Session asked».
- Требование: [Что делаем](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-делаем)
- Риски и пробелы test-ов: starter верит полю `assistant`; ставит его только `worfy-app`, а модель через аргументы tool-а его не передаст. Настоящий Claude Code с этим действием не запускался.

## 3. Server говорит, кто спросил

Code: `src/main/mcp/app-server.ts:514-517` · key lines: 516

```ts
    const run = (): Promise<string> => {
      if (args.epic === undefined) throw new ToolError('autopilot-start needs epic: the Epic the dialog offers to run')
      return deps.autopilotStart({ projectId: item.projectId!, epic: args.epic, session: deps.sessionId(), assistant: true })
    }
```

- Что делает: передаёт starter-у id Session и то, что это Assistant.
- Почему здесь: `src/main/mcp/app-server.ts` назван в «Где в коде»; server `worfy-app` делается для Session Assistant-а.
- Без него: starter не отличил бы Assistant-а от Session, которой worfy не знает.
- Требование: [Что делаем](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-делаем)
- Риски и пробелы test-ов: в истории run-а запуск назван «a Session (autopilot_start)»: отдельного слова для Assistant-а в журнале run-а нет.

## 4. Один starter на приложение

Code: `src/main/autopilot/chat-confirm.ts:389-391` · key lines: 390

```ts
export function appAutopilotStarter(): AutopilotStarter {
  return (appStarter ??= makeAppStarter())
}
```

- Что делает: отдаёт canvas server-ам и `worfy-app` один и тот же starter с одним списком ждущих ask-ов.
- Почему здесь: в ticket-е этого нет: два диалога стали возможны только теперь, когда Assistant до диалога доходит.
- Без него: при двух окнах worfy Orchestrator и Assistant открыли бы по диалогу на один Project.
- Требование: [Что делаем](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-делаем)
- Риски и пробелы test-ов: пока диалог открыт, второй ask того же Project-а отказан, даже если спросившая Session уже закончилась; через 10 минут это проходит.

## 5. Почему PR-а нет в inbox

Code: `src/main/mcp/app-server.ts:446-455` · key lines: 449, 450, 451, 452, 453

```ts
  const missingPr = (snapshot: PrInboxSnapshot, repo: string, number: number): ToolError => {
    const inbox = `the PR inbox of ${snapshot.projectId}`
    const unknown = `so worfy cannot tell whether ${repo}#${number} is open`
    if (!snapshot.enabled) return new ToolError(`${inbox} is off, ${unknown}: the Project's settings turn it off, or none of its repositories is on GitHub`)
    if (snapshot.error !== null) return new ToolError(`${inbox} could not be read last time, ${unknown}`, outsideText(snapshot.error, 'github'))
    if (snapshot.readAt === null) return new ToolError(`${inbox} is not read yet, ${unknown}: try again in a few minutes`)
    if (snapshot.search?.found.includes(`${repo}#${number}`.toLowerCase()) === true) return new ToolError(`${repo}#${number} is an open PR of ${inbox}, but its threads and comments are not read: try again in a few minutes`)
    if (snapshot.search?.complete !== true) return new ToolError(`the last search of ${inbox} gave as many PRs as one page holds and ${repo}#${number} is not among them, ${unknown}`)
    return new ToolError(`${repo}#${number} is not an open PR of ${inbox}`)
  }
```

- Что делает: называет первую подходящую причину: выключен, не прочитался, ещё не читался, подробности PR-а не пришли, поиск дал полную страницу. Иначе прежний ответ. Текст ошибки идёт отдельно, как данные.
- Почему здесь: `src/main/mcp/app-server.ts` назван в «Где в коде». Случаи с подробностями и с полной страницей добавлены сверх ticket-а, второй — по review: ответ там был так же неверен.
- Без него: Assistant мог закрыть пункт об открытом PR, решив, что PR закрыт.
- Требование: [Что делаем](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-делаем)
- Риски и пробелы test-ов: ошибка важнее старого удачного чтения: PR, закрытый до сбоя, тоже получит «не прочитался».

## 6. Schedules чужого Project-а

Code: `src/main/mcp/app-server.ts:801-803` · key lines: 803

```ts
    schedules_list: async ({ projectId }) => {
      const store = schedulesHere()
      if (projectId !== undefined) await readableProject(projectId)
```

- Что делает: с `projectId` сначала проверяет, что Project есть на этой Machine.
- Почему здесь: `src/main/mcp/app-server.ts` назван в «Где в коде»; ticket: «та же проверка Project-а, что соседние чтения».
- Без него: про Project Linked machine и про удалённый ответ был бы пустым списком.
- Требование: [Что делаем](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-делаем)
- Риски и пробелы test-ов: Schedule удалённого Project-а виден только без `projectId`.

## 7. Окно слышит, чем кончилось нажатие

Code: `src/main/autopilot/chat-confirm.ts:214-220` · key lines: 216, 219

```ts
  answer(id: string, answer: AutopilotConfirmAnswer, sender: number, epics?: readonly string[]): Promise<string | null> {
    const pending = this.pending.get(id)
    if (pending === undefined) return Promise.resolve(isRunMode(answer) ? ASK_OVER_MESSAGE : null)
    if (pending.sender !== sender) throw new Error('This window was not asked to confirm this start of Autopilot')
    pending.done(epics !== undefined && isRunMode(answer) ? { mode: answer, epics: [...epics] } : answer)
    return isRunMode(answer) ? pending.refused : Promise.resolve(null)
  }
```

- Что делает: после выбора Run mode отвечает окну, когда run стартовал или отказан: `null` или причина. На Cancel отвечает сразу.
- Почему здесь: замечание review: `src/main/autopilot/chat-confirm.ts` назван в «Где в коде».
- Без него: если Session Assistant-а закончилась до нажатия, отказ не увидел бы никто: окно закрылось бы молча.
- Требование: [Что делаем](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-делаем)
- Риски и пробелы test-ов: отказ, который приходит позже, уже после «run ждёт Orchestrator», сюда не попадает: он виден как остановка run-а.

## 8. Отказ виден там, где нажали

Code: `src/renderer/autopilot/start-modal.ts:138-143` · key lines: 139, 141

```ts
    start: async (mode, chosen) => {
      const reason = await answerAsk(ask.id, mode, ask.epics === undefined ? undefined : chosen)
      // No projectId: such a toast shows only while its Project is the active one, and an ask comes from any Project.
      if (reason !== undefined) showToast({ kind: 'error', key: `${START_REFUSED_TOAST}:${ask.projectId}`, testId: START_REFUSED_TOAST, text: `Autopilot did not start in ${ask.project}: ${reason}` })
      return reason
    },
```

- Что делает: ждёт ответа main и показывает причину error toast-ом с именем Project-а.
- Почему здесь: замечание review: как у кнопки Autopilot. Файла нет в «Где в коде», но окно живёт здесь.
- Без него: человек не узнал бы, что run не начался. С `projectId` toast был бы скрыт, пока активен другой Project.
- Требование: [Что делаем](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-делаем)
- Риски и пробелы test-ов: в собранном приложении не открывали.

## 9. Выключенный inbox забывает прочитанное

Code: `src/main/github/inbox.ts:822-830` · key lines: 824, 826, 827

```ts
  private turnOff(state: ProjectState): void {
    state.enabled = false
    state.members.clear()
    state.searchComplete = false
    state.readAt = null
    state.error = null
    state.signIn = false
    state.offline = false
  }
```

- Что делает: при выключении стирает список, время чтения и ошибку.
- Почему здесь: замечание review. Файла нет в «Где в коде»: старое время чтения хранится только в нём.
- Без него: после включения пустой список со старым временем выглядел бы прочитанным, и открытый PR получил бы «is not an open PR».
- Требование: [Что делаем](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-делаем)
- Риски и пробелы test-ов: утренняя сводка после включения ждёт первого чтения, как после запуска worfy.

## 10. Что сознательно не меняли

- `startFromChat` и ожидание занятого Orchestrator-а: они не зависят от того, кто спросил.
- Notice о позднем отказе: Session Assistant-а к этому времени закончилась, а остановка run-а и так становится пунктом.
- `disableAutoBackground` для `worfy-app` не ставится: типы SDK этого поля не описывают.

## 11. Как проверено

- Восемь тронутых test-файлов с `--repeats 9` — exit 0. До правок в них красные 14 test-ов первого раунда и 13 второго.
- 13 mutant-ов первого раунда, 20 второго и 3 последней правки («Starting…», ждущий run без отказа), каждый красный.
- 59 test-файлов, которые используют изменённые модули, — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: полный прогон делает CI.

## Проверить себя

### 1. Может ли Assistant в режиме «On its own» запустить run без человека?
Ответ: нет. Поле `assistant` снимает только поиск в registry; run стартует лишь после ответа диалога.
Строки: `src/main/autopilot/chat-confirm.ts:331-335`

### 2. Последнее чтение inbox-а упало, но час назад оно удалось, и PR-а там не было. Почему ответ не «is not an open PR»?
Ответ: за час PR могли открыть, а worfy этого не видел. Поэтому он называет ошибку, а не состояние PR-а.
Строки: `src/main/mcp/app-server.ts:450-450`
