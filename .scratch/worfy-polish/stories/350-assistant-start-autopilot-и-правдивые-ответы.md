# Code story — worfy-polish 350: Assistant: «Start Autopilot again» открывает диалог; ответы про Schedules и PR называют настоящую причину

Kind: pr · Epic: worfy-polish · Ticket: 350 · PR: - · Language: ru

## 1. Что было не так

Assistant вызывал «Start Autopilot again», а диалог не открывался: starter искал Session в registry, где Session Assistant-а не бывает.
Ещё два чтения отвечали неправду: «расписаний нет» про чужой Project и «is not an open PR», когда PR inbox просто не прочитан.

- Требование: [Что происходит](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-происходит)

## 2. Assistant-а не ищут в registry

Code: `src/main/autopilot/chat-confirm.ts:317-321` · key lines: 319, 320, 321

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

Code: `src/main/mcp/app-server.ts:504-507` · key lines: 506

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
- Риски и пробелы test-ов: диалог подписан «Asked by Session "<id>" in a chat», а не словом Assistant: текст окна ticket не меняет.

## 4. Один starter на приложение

Code: `src/main/autopilot/chat-confirm.ts:367-369` · key lines: 368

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

Code: `src/main/mcp/app-server.ts:437-445` · key lines: 440, 441, 442, 443

```ts
  const missingPr = (snapshot: PrInboxSnapshot, repo: string, number: number): string => {
    const inbox = `the PR inbox of ${snapshot.projectId}`
    const unknown = `so worfy cannot tell whether ${repo}#${number} is open`
    if (!snapshot.enabled) return `${inbox} is off, ${unknown}: the Project's settings turn it off, or none of its repositories is on GitHub`
    if (snapshot.error !== null) return `${inbox} could not be read last time, ${unknown}: ${snapshot.error}`
    if (snapshot.readAt === null) return `${inbox} is not read yet, ${unknown}: try again in a few minutes`
    if (snapshot.search?.found.includes(`${repo}#${number}`.toLowerCase()) === true) return `${repo}#${number} is an open PR of ${inbox}, but its threads and comments could not be read: try again in a few minutes`
    return `${repo}#${number} is not an open PR of ${inbox}`
  }
```

- Что делает: называет первую подходящую причину: выключен, не прочитался, ещё не читался, подробности PR-а не пришли. Иначе прежний ответ.
- Почему здесь: `src/main/mcp/app-server.ts` назван в «Где в коде». Случай с подробностями добавлен сверх ticket-а: ответ там был так же неверен.
- Без него: Assistant мог закрыть пункт об открытом PR, решив, что PR закрыт.
- Требование: [Что делаем](../issues/350-assistant-start-autopilot-и-правдивые-ответы.md#что-делаем)
- Риски и пробелы test-ов: ошибка важнее старого удачного чтения: PR, закрытый до сбоя, тоже получит «не прочитался». Если поиск нашёл больше PR-ов, чем помещается на страницу, ответ прежний.

## 6. Schedules чужого Project-а

Code: `src/main/mcp/app-server.ts:791-793` · key lines: 793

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

## 7. Что сознательно не меняли

- `startFromChat` и ожидание занятого Orchestrator-а: они не зависят от того, кто спросил.
- Notice о позднем отказе: Session Assistant-а к этому времени закончилась, а остановка run-а и так становится пунктом.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/autopilot-start-tool.test.ts test/contract/worfy-app-tools.test.ts test/contract/assistant-two-machines.test.ts test/unit/assistant-schedule-tools.test.ts --repeats 9` — exit 0. На коде до правки 14 из этих test-ов красные.
- 13 mutant-ов, каждый красный.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: полный прогон делает CI.

## Проверить себя

### 1. Может ли Assistant в режиме «On its own» запустить run без человека?
Ответ: нет. Поле `assistant` снимает только поиск в registry; run стартует лишь после ответа диалога.
Строки: `src/main/autopilot/chat-confirm.ts:317-321`

### 2. Последнее чтение inbox-а упало, но час назад оно удалось, и PR-а там не было. Почему ответ не «is not an open PR»?
Ответ: за час PR могли открыть, а worfy этого не видел. Поэтому он называет ошибку, а не состояние PR-а.
Строки: `src/main/mcp/app-server.ts:441-441`
