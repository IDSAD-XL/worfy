# Code story — worfy-polish 477: Места, где разошлись изменения одного дня

Kind: pr · Epic: worfy-polish · Ticket: 477 · PR: - · Language: ru

## 1. Что было не так

Шесть мест, где одна часть worfy уже изменилась, а соседняя осталась прежней. Orchestrator получал «2 failed» о зелёном PR. ⌘Z не возвращал Browser. Health check говорил «gh works» при непрочитанном Profile. Перезапуск терял отчёт фоновой задачи. Interrupt до старта агента прятал строку о cache. Ошибки Integrations называли внутренний канал.

- Требование: [Что происходит и что делаем](../issues/477-where-tickets-of-one-day-meet.md#что-происходит-и-что-делаем)

## 2. Заменённый CI run не считается и в «continue <epic>»

Code: `harness/bin/wave-brief:331-337` · key lines: 332, 336

```js
    const replaced = all.filter((r) => {
        if (!cancelledOnly(r.checks)) return false
        // NaN when one of them has no end, and then no run is late enough.
        const end = Math.max(...r.checks.filter((c) => conc(c) === "CANCELLED").map((c) => timeOf(c.completedAt)))
        // GitHub gives whole seconds: of two runs begun in one, the one made later has the larger id.
        return all.some((o) => o.workflow === r.workflow && o.start >= end && (o.start > r.start || (o.start === r.start && o.id > r.id)))
    })
```

- Что делает: находит отменённые run-ы, после которых начался новый run того же workflow. Их check-и дальше не считаются.
- Почему здесь: ticket просит одно правило на обе стороны и допускает копию в `wave-brief`, если app не берёт файлы Harness из `harness/lib`. App их не берёт, поэтому здесь копия `withoutReplacedRuns` из `src/main/github/prs.ts`.
- Без него: Orchestrator чинил бы CI, который в окне зелёный.
- Требование: [Что происходит и что делаем](../issues/477-where-tickets-of-one-day-meet.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: копий две. Их держит `test/contract/replaced-ci-runs-agree.test.ts`: одни и те же 18 ответов gh идут в `ciOf` и в настоящий script. Настоящий ответ GitHub не запрашивался.

## 3. Browser возвращается к Node-у, а не к старому разговору

Code: `src/renderer/canvas/history.ts:493-507` · key lines: 494, 500

```ts
function broughtBack({ removed, kept }: BrowsersBack, layout: Layout): BrowsersBack {
  const here = (from: readonly string[]): LayoutNode[] => layout.nodes.filter((node) => from.includes(node.id) && !isArchived(node))
  const now = (from: readonly string[]): string | undefined => here(from).map(conversationOf).find((session) => session !== undefined)
  return {
    removed: removed.flatMap(({ node, from }) => {
      if (here(from).length === 0) return []
      const session = now(from)
      return [{ node: session === undefined ? node : { ...node, data: { ...node.data, openedBy: session } }, from }]
    }),
    kept: kept.flatMap((browser) => {
      const session = now(browser.from)
      return session === undefined ? [] : [{ ...browser, session }]
    }),
  }
}
```

- Что делает: после undo смотрит, на Canvas ли Node, с которым ушёл Browser, и отдаёт Browser разговору, который этот Node показывает сейчас.
- Почему здесь: ticket называет `broughtBack` и просит хранить id Node-а: `/clear` меняет разговор, а Node остаётся.
- Без него: после `/clear` в спрятанной Session ⌘Z возвращал бы её без Browser-а.
- Требование: [Что происходит и что делаем](../issues/477-where-tickets-of-one-day-meet.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Node без разговора получает Browser как был, и main делает его Browser-ом человека. Окно на экране не проверялось.

## 4. Непрочитанный Profile — ошибка, а не «gh works»

Code: `src/main/first-run/checks.ts:687-690` · key lines: 690

```ts
  const profile = await deps.account(project.root)
  // It may name an account, so nothing goes to GitHub as another one (accountForGh), and gh is not asked here either.
  const failedRead = accountUnreadReason(profile)
  if (failedRead !== null) return result(row('fail', failedRead, "Repair the Project's Profile, then check again: until then worfy reads nothing from GitHub for this Project"))
```

- Что делает: если Profile не прочитан, строка сразу `fail` с причиной и советом. gh не запускается.
- Почему здесь: ticket называет `githubAccess`. Причину даёт `accountUnreadReason`, по ней же остальной worfy отказывается работать с GitHub.
- Без него: Health check обещал бы доступ, которого у Project-а нет.
- Требование: [Что происходит и что делаем](../issues/477-where-tickets-of-one-day-meet.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `github.account`, значение которого не login, идёт прежним путём: gh как без account-а, строка warn.

## 5. Сообщение, которое уйдёт само, держит перезапуск

Code: `src/main/ipc/update.ts:330-345` · key lines: 339

```ts
export function sessionsOf(registry: SessionRegistryView): IdleSession[] {
  return registry.list().map((info) => {
    let backgroundTasks = 0
    let openRequests = 0
    let messageGoes = false
    try {
      const session = registry.get(info.sessionId)
      backgroundTasks = session.backgroundTasks().length
      openRequests = session.openRequests().length
      messageGoes = session.queuedMarks().some((message) => !message.held)
    } catch {
      // Closed since the list was taken.
    }
    return { state: info.state, backgroundTasks, openRequests, messageGoes }
  })
}
```

- Что делает: говорит правилу покоя, есть ли в очереди Session незадержанное сообщение. `idle` в `src/main/update/idle.ts` считает его работой.
- Почему здесь: ticket называет `sessionsOf`. Признак берётся у каждого сообщения, а не у очереди целиком: одно сообщение может идти мимо удержанных.
- Без него: worfy перезапускался бы, пока сообщение человека до 30 секунд ждёт отчёт фоновой задачи.
- Требование: [Что происходит и что делаем](../issues/477-where-tickets-of-one-day-meet.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: удержанная очередь перезапуск не держит. Test идёт через настоящую Session и настоящее правило, без самого перезапуска.

## 6. Interrupt до старта агента — не ответ модели

Code: `src/renderer/session/cache-lines.ts:237-241` · key lines: 239

```ts
  for (let index = events.length - 1; index >= 0 && (resultAt === null || initModel === null); index--) {
    const event = events[index]
    if (event?.type === 'result' && event.beforeAgent !== true && resultAt === null) resultAt = event.at ?? null
    if (event?.type === 'init' && initModel === null) initModel = event.model
  }
```

- Что делает: ищет время последнего ответа и пропускает `result` с меткой `beforeAgent`.
- Почему здесь: ticket называет `cache-lines.ts` и `store.ts`. Метку ставит `interruptStart` в `src/main/agent/session.ts`: только он знает, что агента не было.
- Без него: время Interrupt-а считалось бы временем ответа, и строка «Not cached any more» пропадала бы, хотя cache остыл.
- Требование: [Что происходит и что делаем](../issues/477-where-tickets-of-one-day-meet.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в старых записях метки нет, там всё по-прежнему. Test берёт события настоящей Session.

## 7. Integrations показывают причину без имени канала

Code: `src/renderer/integrations/IntegrationsSection.tsx:376-385` · key lines: 379

```ts
  const change = async (id: string, channel: string, apply: () => Promise<IpcResult<{ project: ProjectIntegration }>>): Promise<void> => {
    const result = await apply()
    if (!result.ok) {
      setProblem(integrationReason(channel, result.error))
      return
    }
    setProblem(undefined)
    setItems((was) => was?.map((item) => (item.integration.id === id ? { ...item, project: result.value.project } : item)))
    if (result.value.project.enabled && tools[id] === undefined && statuses[id]?.state !== 'needs-sign-in') void test(id)
  }
```

- Что делает: отказ main проходит через `integrationReason`: имя канала снимается, недоступная Machine названа по имени.
- Почему здесь: ticket называет три файла и просит те же слова, что у соседних действий.
- Без него: человек читал бы «integrations.setEnabled failed: …».
- Требование: [Что происходит и что делаем](../issues/477-where-tickets-of-one-day-meet.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: имя канала передаётся отдельно от вызова; test есть на каждое действие. Токен, который не удалось записать, исправляет PR ticket-а 476.

## 8. Что сознательно не меняли

Settings → Integrations, другой экран, ещё показывает имя канала: его нет в списке ticket-а. ADR не тронуты.

- Требование: [Что происходит и что делаем](../issues/477-where-tickets-of-one-day-meet.md#что-происходит-и-что-делаем)

## 9. Как проверено

- До исправлений 27 test-ов красные, по всем шести пунктам.
- `node scripts/vitest-electron.mjs` над 320 test-файлами затронутых модулей: два ожидания не знали новых полей. Они исправлены, эти файлы после этого — exit 0.
- Десять изменённых test-файлов с `--repeats 9` — exit 0.
- `sh harness/bin/tests/wave-brief.test.sh`, `pnpm typecheck`, eslint изменённых файлов, `node scripts/check-feature-docs.mjs` — exit 0.
- 40 mutant-ов красные. Два в копии правила сначала выжили, на них добавлены случаи.
- Не проверено: окно на экране, e2e, Windows, настоящий агент.

- Требование: [Готово, когда](../issues/477-where-tickets-of-one-day-meet.md#готово-когда)

## Проверить себя

### 1. Почему отменённый run с красным lint остаётся в счёте, даже если новый run зелёный?
Ответ: `cancelledOnly` пропускает только run, который упал из-за самой отмены. Собственный отказ внутри него — настоящий, и новый run его не отменяет.
Строки: `harness/bin/wave-brief:331-337`

### 2. Что получит ⌘Z, если Node вернулся, но разговора в нём больше нет?
Ответ: удалённый Browser уходит в main без нового владельца, и main делает его Browser-ом человека. Оставшийся на Canvas Browser остаётся у человека.
Строки: `src/renderer/canvas/history.ts:493-507`

### 3. Почему перезапуск спрашивает каждое сообщение, а не то, удержана ли очередь?
Ответ: в удержанной очереди может стоять одно сообщение, которое уйдёт само. По признаку всей очереди worfy счёл бы такую Session свободной.
Строки: `src/main/ipc/update.ts:330-345`
