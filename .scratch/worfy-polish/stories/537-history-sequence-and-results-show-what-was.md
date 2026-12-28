# Code story — worfy-polish 537: Run history, Sequence и Results показывают то, что было

Kind: pr · Epic: worfy-polish · Ticket: 537 · PR: - · Language: ru

## 1. Что было не так

Экраны прошлой работы говорили то, чего не было. Ticket, который открыли снова, стоял в Run history готовым. Вызов, чей процесс умер, и ожидание, на которое уже никто не ответит, росли по минутам. Таблица Waves с `\|` не читалась, `home.png` рядом с парой тем пропадал из Results, а экран с оборванным Run-ом не замечал его продолжения.

- Требование: [Что делаем](../issues/537-history-sequence-and-results-show-what-was.md#что-делаем)

## 2. С какого момента Ticket готов

Code: `src/shared/flight-recorder/spans.ts:502-510` · key lines: 507

```ts
function doneSince(statuses: readonly StageEventFact[], at: number): StageEventFact | null {
  let since: StageEventFact | null = null
  for (const event of statuses) {
    if (event.event !== 'status') continue
    if (ms(event.at) > at) break
    since = event.state === 'done' ? (since ?? event) : null
  }
  return since
}
```

- Что делает: находит начало последней непрерывной готовности к моменту `at`. Любой другой статус после `done` её сбрасывает, повторный `done` не сдвигает.
- Почему здесь: Ticket называет этот файл и просит последний `done`, после которого нет другого статуса. Функция спрашивается о конце каждой Wave и о конце Run-а, поэтому один и тот же Ticket может быть готов в первой Wave и не готов в конце.
- Без него: бралось первое `done`, и Ticket, открытый снова, оставался готовым, а вторая Wave работала будто без него.
- Требование: [Что делаем, п. 1](../issues/537-history-sequence-and-results-show-what-was.md#что-делаем)
- Риски и пробелы test-ов: смотрит только на статусы. Wave, где над готовым Ticket-ом работали, не меняя статуса, его не покажет.

## 3. Ячейки таблицы, как у GitHub

Code: `src/shared/workflow/wave-plan.ts:37-40` · key lines: 39

```ts
function cellsOf(line: string): string[] {
  const inner = line.trim().replace(/^\|/u, '').replace(/(?<!\\)\|$/u, '')
  return inner.split(/(?<!\\)\|/u).map((cell) => clean(cell.replaceAll('\\|', '|')))
}
```

- Что делает: делит строку только по `|` без косой черты перед ним, затем превращает `\|` в знак.
- Почему здесь: Ticket называет этот файл и просит правило GitHub.
- Без него: лишняя ячейка сдвигала номера Tickets, и Wave не читалась.
- Требование: [Что делаем, п. 2](../issues/537-history-sequence-and-results-show-what-was.md#что-делаем)
- Риски и пробелы test-ов: `|` внутри кода без косой черты кончает ячейку, как на GitHub. Harness не разбирает таблицу кодом: агент читает её как текст.

## 4. Одно правило для ожидания без конца

Code: `src/main/agent/session-states.ts:180-186` · key lines: 182

```ts
  const last = lines.at(-1)
  for (const wait of open.values()) {
    const end = overBy(lines, wait.index) ?? (live || last === undefined ? null : last.at)
    if (end !== null) close(wait, end)
  }
  return waits
}
```

- Что делает: ожидание, чьего конца нет в журнале, кончается там, где Session уже работала дальше, иначе на последней строке журнала. Открытым оно остаётся, только пока worfy ведёт эту Session (`live`).
- Почему здесь: Ticket просит закрывать ожидания старого хода по правилу Work track. Правило перенесено из `src/main/work-track/service.ts` к журналу, и его зовут оба экрана.
- Без него: ожидание, прерванное вместе с worfy, в Sequence шло до сегодняшнего дня.
- Требование: [Что делаем, п. 3](../issues/537-history-sequence-and-results-show-what-was.md#что-делаем)
- Риски и пробелы test-ов: старый ход читает worker, он не знает, какие Session-ы идут. Это говорит main аргументом `live`; кто его не передал, получает «не идёт».

## 5. Процесс умер — его вызовы кончились

Code: `src/shared/agent-turn/model.ts:379-385` · key lines: 380, 383

```ts
      case 'state':
        if (event.state === 'error' || event.state === 'closed') endOpen(at)
        // A new process with no word of the end of the one before: a Restart, or — first in the stream — a Session resumed
        // over the history of a process gone long ago, whose last sign of life is the event before.
        else if (event.state === 'starting') endOpen(stateSeen ? at : (previous?.at ?? null))
        stateSeen = true
        break
```

- Что делает: закрывает все незаконченные вызовы и Subagents, когда процесс ушёл или начался новый. Результата у такого вызова нет: `end` есть, `isError` остаётся `null`.
- Почему здесь: Ticket называет и `session.ts`, и модель. Состояния уже приходят в потоке, поэтому хватило модели, а `session.ts` не менялся.
- Без него: вызов умершего процесса считал минуты дальше, и строка «что агент делает сейчас» не уходила.
- Требование: [Что делаем, п. 4](../issues/537-history-sequence-and-results-show-what-was.md#что-делаем)
- Риски и пробелы test-ов: старый ход из файла состояний не несёт; там то же делает журнал (`processGaps`). Если worfy упал и Session больше не запускали, журнал молчит, и вызов остаётся идущим.

## 6. Пара тем — это `-light` и `-dark`

Code: `src/shared/results/rules.ts:169-179` · key lines: 173

```ts
  const results = new Set(byPath.values())
  for (const result of byPath.values()) {
    const themed = result.kind === 'screenshot' ? themeOf(result.image.path) : null
    if (themed?.theme !== 'dark') continue
    const light = byPath.get(themed.screen.replace(/(\.[^./]+)$/u, '-light$1')) ?? byPath.get(themed.screen)
    if (light === undefined) continue
    results.delete(light)
    results.delete(result)
    results.add(pairOf(light, result, place.get(light)! < place.get(result)! ? light : result))
  }
  return [...results]
```

- Что делает: сначала собирает все файлы, потом для каждого `-dark` ищет `-light`, а если его нет — имя без темы.
- Почему здесь: Ticket называет этот файл. Имя без темы остаётся светлым снимком, потому что Evidence в этом репозитории уже так названа.
- Без него: `home.png` занимал место в паре, и один из трёх файлов терялся.
- Требование: [Что делаем, п. 5](../issues/537-history-sequence-and-results-show-what-was.md#что-делаем)
- Риски и пробелы test-ов: `home.png` и `home-dark.png` двух разных экранов по-прежнему станут парой: имена этого не различают.

## 7. Оборванный Run, который продолжили

Code: `src/main/flight-recorder/service.ts:369-372` · key lines: 371

```ts
  private async continued({ projectId, run, cutOff }: OpenRun): Promise<boolean> {
    // The other Journals are looked at only while Autopilot works on an Epic of this Run.
    return cutOff !== null && this.isLive(projectId, cutOff, true) && this.isLive(projectId, cutOff, await this.isNewest(projectId, run))
  }
```

- Что делает: говорит, что Run, открытый на экране и не имеющий `run-stopped`, снова идёт: Autopilot работает над его Epic-ом, и это самый новый Run Project-а.
- Почему здесь: Ticket называет этот файл. Рост journal проверяется раньше, одним размером файла; эта проверка нужна, пока новых строк ещё нет.
- Без него: экран стоял на прерванной Wave, пока Run не откроют заново.
- Требование: [Что делаем, п. 6](../issues/537-history-sequence-and-results-show-what-was.md#что-делаем)
- Риски и пробелы test-ов: пока такой Run на экране, таймер раз в 5 секунд узнаёт размер его journal. В приложении это не измерялось.

## 8. Вызов стоит в одной рамке

Code: `src/renderer/agent-turn/sequence.ts:219-223` · key lines: 221

```ts
    const inFrame = new Map<string, { kind: 'parallel' | 'retry'; ids: string[] }>()
    const retried = new Set(section.retries.flat())
    const parallel = section.parallel.map((ids) => ids.filter((id) => !retried.has(id))).filter((ids) => ids.length > 1)
    for (const ids of parallel) for (const id of ids) inFrame.set(id, { kind: 'parallel', ids })
    for (const ids of section.retries) for (const id of ids) inFrame.set(id, { kind: 'retry', ids })
```

- Что делает: убирает повторённые вызовы из рамки `parallel` и саму рамку, если в ней остался один.
- Почему здесь: Ticket называет этот файл; `retry` говорит о вызове больше, чем `parallel`, и раньше тоже побеждал.
- Без него: один вызов рисовался дважды, а счёт шагов был больше настоящего.
- Требование: [Что делаем, п. 7](../issues/537-history-sequence-and-results-show-what-was.md#что-делаем)
- Риски и пробелы test-ов: то, что вызов шёл вместе с другими, видно теперь только по времени.

## 9. Команда Subagent-а, которого продолжили

Code: `src/renderer/agent-turn/sequence.ts:203-204` · key lines: 203

```ts
          const cut = ended !== null && call.end === null && call.isError === null && (call.start ?? ended) <= ended
          const step = stepOf(cut ? { ...call, end: ended } : call, subagentLane(taskId))
```

- Что делает: шаг Subagent-а без результата кончается вместе с ним, только если начат не позже его конца.
- Почему здесь: агент может продолжить Subagent-а сообщением после его отчёта или после перезапуска. Ход при этом хранит прежний конец, а команда, начатая позже, идёт сейчас. Это нашёл review.
- Без него: идущая команда читалась «no result: the agent stopped first».
- Требование: [После первого review, п. 1](../issues/537-history-sequence-and-results-show-what-was.md#после-первого-review)
- Риски и пробелы test-ов: если worfy упал, а Subagent начал вызов после последней записи агента, вызов читается идущим.

## 10. Что сознательно не меняли

Subagents живого хода Codex по-прежнему не имеют своей дорожки: `follow()` в драйвере Codex не даёт событий об их начале и конце. Исправление меняет поток, на который смотрят список задач и ожидания Autopilot-а, поэтому ему нужен свой Ticket.

- Требование: [Итог](../issues/537-history-sequence-and-results-show-what-was.md#итог)

## 11. Как проверено

Test-ы изменённых модулей на старом коде: 23 красных, на новом зелёные. Из 37 mutant-ов сначала выжили 6; после новых test-ов красны 36, оставшийся (`|` в самом конце строки) результата не меняет. Для правок после review ещё 19 mutant-ов, все красные. `eslint .` и проверка типов: exit code 0. Приложение, e2e и бюджет кадров локально не запускались.

- Требование: [Готово, когда](../issues/537-history-sequence-and-results-show-what-was.md#готово-когда)

## Проверить себя

### 1. Ticket готов в Wave 1, открыт снова и взят в Wave 2, но не закончен. Где его строка и чем она кончается?
Ответ: Она проходит через обе Wave. К концу Run-а готовности нет, потому что статус после `done` её сбросил, и Ticket не считается `done`.
Строки: `src/shared/flight-recorder/spans.ts:504-508`

### 2. Почему вызов умершего процесса не показан ошибкой?
Ответ: Никто не знает, чем он кончился. Модель ставит только время конца, а `isError` остаётся `null`, и экран пишет, что результата нет.
Строки: `src/shared/agent-turn/model.ts:379-385`

### 3. Session ждёт ответа прямо сейчас, а человек открыл её старый ход. Почему ожидание не оборвётся на последней строке журнала?
Ответ: main говорит worker-у, что worfy ведёт эту Session, и с `live` ожидание остаётся открытым.
Строки: `src/main/agent/session-states.ts:181-184`
