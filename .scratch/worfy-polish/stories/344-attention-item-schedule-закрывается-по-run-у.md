# Code story — worfy-polish 344: Attention item Schedule-а закрывается по run-у, а не по всему Schedule-у

Kind: pr · Epic: worfy-polish · Ticket: 344 · PR: - · Language: ru

## 1. Что было не так

Ядро внимания закрывало item-ы всего Schedule-а. Ответ на сегодняшний запрос закрывал и вчерашний item, который ждёт человека. А чтобы не
закрыть чужое, конец run-а не закрывал ничего, если за 14 дней был исход Needs you. Item run-а, оборванного перезапуском, оставался открытым.

- Требование: [Что происходит](../issues/344-attention-item-schedule-закрывается-по-run-у.md#что-происходит)

## 2. Run — часть subject-а

Code: `src/main/assistant/core/attention-core.ts:59-59` · key lines: 59

```ts
const sameSubject = (a: AttentionSubject, b: AttentionSubject): boolean => a.kind === b.kind && a.id === b.id && a.run === b.run
```

- Что делает: два item-а Schedule-а об одном, только если они об одном run-е или оба о самом Schedule-е.
- Почему здесь: по этому сравнению ядро и склеивает события дня, и закрывает; файл назван в «Где в коде».
- Без него: item-ы двух run-ов одного дня склеились бы в один, и закрыть половину нельзя.
- Требование: [Что делаем](../issues/344-attention-item-schedule-закрывается-по-run-у.md#что-делаем)
- Риски и пробелы test-ов: два run-а одного дня теперь дают два item-а. Item-ы прежней сборки run не называют, и run их не закроет.

## 3. Запрос и ответ идут от имени run-а

Code: `src/main/schedules/run.ts:968-974` · key lines: 970, 971

```ts
  private follow(run: Running, sessionId: string, signals: readonly RunSignal[]): void {
    for (const signal of signals) {
      if (signal.kind === 'needs-you') this.alert(run.schedule, run.project, { kind: 'needs-you', reason: signal.reason }, sessionId, `${run.line.id}:${this.deps.now()}:${++run.raised}`, run.line.id)
      else if (signal.kind === 'answered') this.closeItem(run.schedule, run.line.id)
      else void this.finish(run, signal.outcome)
    }
  }
```

- Что делает: запрос поднимает item с id run-а, ответ закрывает item этого run-а. В revision есть время.
- Почему здесь: `run.ts` и сигнал `answered` названы в ticket-е.
- Без него: ответ закрывал бы чужой item, а без времени в revision первый запрос run-а после перезапуска ядро отбросило бы как повтор.
- Требование: [Что делаем](../issues/344-attention-item-schedule-закрывается-по-run-у.md#что-делаем)
- Риски и пробелы test-ов: если ждут два запроса одного run-а, ответ на один закрывает их общий item; так было и раньше.

## 4. Конец run-а закрывает своё без оглядки на другие

Code: `src/main/schedules/run.ts:1004-1007` · key lines: 1006

```ts
    this.put(schedule, line)
    // Ended Needs you, it waits for a person still: its item stays, and says so.
    if (run.raised > 0 && outcome.kind !== 'needs-you') this.closeItem(schedule, line.id)
    this.alert(schedule, run.project, outcome, session.sessionId(), line.id, line.id)
```

- Что делает: после Error и Timed out закрывает item run-а, после Needs you оставляет его и пишет новую причину.
- Почему здесь: здесь стоял вызов с условием про 14 дней; ticket велит условие убрать.
- Без него: item запроса, которого никто не ждёт, висел бы до 14 дней.
- Требование: [Что делаем](../issues/344-attention-item-schedule-закрывается-по-run-у.md#что-делаем)
- Риски и пробелы test-ов: item run-а с исходом Needs you закрывает только человек.

## 5. Перезапуск, после которого run не продолжен

Code: `src/main/schedules/run.ts:825-831` · key lines: 828

```ts
  private interrupted(schedule: Schedule, project: RunProject | null, line: ScheduledRun): ScheduledRun {
    const ended: ScheduledRun = { ...line, endedAt: this.deps.now(), outcome: { kind: 'interrupted' } }
    this.put(schedule, ended)
    this.closeItem(schedule, line.id)
    this.alert(schedule, project, { kind: 'interrupted' }, line.sessionId, ended.id)
    return ended
  }
```

- Что делает: записывает Interrupted и закрывает item run-а.
- Почему здесь: `interrupted` назван в ticket-е третьим случаем; test подтвердил его до правки.
- Без него: запрос пропал вместе с процессом, а item о нём ждал бы ответа.
- Требование: [Что происходит](../issues/344-attention-item-schedule-закрывается-по-run-у.md#что-происходит)
- Риски и пробелы test-ов: продолженный run закрывает прежний item в `afterRestart`; это проверяет отдельный test.

## 6. Что сознательно не меняли

- Item-ы о самом Schedule-е (Missed, Needs Accept, пауза) run не закрывает.
- Срок хранения в ядре, 14 дней, прежний.

## 7. Как проверено

- `test/unit/schedule-run-attention.test.ts`: настоящие `ScheduledRuns`, `AttentionCore` и его файл. До правки красные, после — с `--repeats 9` exit 0.
- 8 mutant-ов, все красные.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему run стал частью subject-а, а не фильтром при закрытии?
Ответ: события одного subject-а за день склеиваются в один item. У двух run-ов дня был бы общий item, и закрыть его для одного нельзя.
Строки: `src/main/assistant/core/attention-core.ts:59-59`

### 2. Зачем в revision время, если есть счётчик?
Ответ: после перезапуска счётчик начинается заново, и ключ первого запроса совпал бы с уже принятым.
Строки: `src/main/schedules/run.ts:968-974`

### 3. Run поднял запрос и кончился Needs you. Почему item остаётся?
Ответ: человек ещё нужен, поэтому закрытие пропускается, а item получает новую причину.
Строки: `src/main/schedules/run.ts:1004-1007`
