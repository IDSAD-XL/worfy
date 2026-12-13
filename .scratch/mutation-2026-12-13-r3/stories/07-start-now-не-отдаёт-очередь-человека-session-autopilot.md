# Code story — mutation-2026-12-13-r3 07: Start now не отдаёт сообщения человека из очереди в Session Autopilot-а

Kind: pr · Epic: mutation-2026-12-13-r3 · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Start now отдаёт Orchestrator Autopilot-у сразу, даже когда человек занят. `takeNow` останавливает Session человека,
откладывает её очередь сообщений (`keep`) и перезапускает Orchestrator без человека (`relaunch`). `relaunch` возвращает
отложенные сообщения в очередь только Session-у для человека (`!launch.unattended`). Существующий test Start now
смотрит только, что сообщение вернулось к человеку и не ушло агенту, но не смотрит очередь Session-а Autopilot-а. Поэтому
mutant без `!launch.unattended` выживал: сообщения человека лежали бы на паузе в очереди run-а и ушли бы агенту run-а
по «Send queued». Код верен и сейчас: PR добавляет только test.

- Требование: [Что происходит](../issues/07-start-now-не-отдаёт-очередь-человека-session-autopilot.md#что-происходит)

## 2. Условие, которое test держит

Code: `src/main/agent/orchestrator.ts:957-962` · key lines: 959

```ts
    // Back to a person: the messages Start now kept aside come first, held (worfy-autopilot-queue ticket 07).
    const kept = entry.kept
    if (!launch.unattended && kept !== null) {
      entry.kept = null
      queue = { items: [...kept.items, ...queue.items], paused: true }
    }
```

- Что делает: отложенная Start now очередь переходит в новую Session только при запуске для человека, первой и на
  паузе; при запуске без человека остаётся в `entry.kept`.
- Почему здесь: Ticket называет `relaunch` и это условие (`:959`); код не менялся.
- Без него: при Start now сообщения человека попадают в очередь Session-а без человека.
- Требование: [Что делаем](../issues/07-start-now-не-отдаёт-очередь-человека-session-autopilot.md#что-делаем)
- Риски и пробелы test-ов: возврат Orchestrator-а «как он идёт» (смена режима без нового процесса) отдаёт очередь в
  другом месте (`orchestrator.ts:454`); его проверяет test `:1009`, не новый.

## 3. Новый test: очередь run-а пуста, человек получает сообщение назад

Code: `test/contract/autopilot-background.test.ts:1050-1062` · key lines: 1056, 1062

```ts
    await expect(h.autopilot.startNow(PROJECT)).resolves.toMatchObject({ status: 'running' })
    await until(async () => (await taskIds(h)).length === 2 && (await h.session()).state === 'idle', 'the Wave turn to end with two tasks')
    expect(h.autopilot.state(PROJECT).status).toBe('running')
    // The run's Session holds nothing of the person's: "Send queued" there would hand the message to the run's agent.
    const run = await h.session()
    expect(run.unattended).toBe(true)
    expect(run.queued().items).toEqual([])

    await h.autopilot.forceStop(PROJECT)
    const attended = await h.session()
    expect(attended.unattended).toBe(false)
    expect(h.requests.map((request) => request.unattended)).toEqual([false, true, false])
    expect(attended.queued()).toMatchObject({ items: [{ text: 'look at the logs later' }], paused: true })
```

- Что делает: человек занят своим turn-ом и ставит в очередь сообщение; Start now; run ждёт двух background task-ов
  Wave 1. Очередь Session-а без человека пуста. Force stop перезапускает Session для человека: сообщение в её очереди, на
  паузе, и агенту не отправлено.
- Почему здесь: Ticket просит test в этом файле рядом с test-ом Start now (`:1009`). Force stop выбран, чтобы возврат
  шёл через `relaunch` с запуском для человека — причина выбора не записана в Ticket-е.
- Без него: три mutant-а проходят все test-ы файла — без `!launch.unattended`, `paused: false` в `relaunch` и без вызова
  `keep` в `takeNow`.
- Требование: [Готово, когда, п. 1](../issues/07-start-now-не-отдаёт-очередь-человека-session-autopilot.md#готово-когда)
- Риски и пробелы test-ов: порядок нескольких отложенных сообщений (отложенные — первыми) test не проверяет: в очереди
  одно сообщение.

## 4. Как проверено

- Без mutant-ов `node scripts/vitest-electron.mjs test/contract/autopilot-background.test.ts` — exit 0, 45 из 45.
- Mutant M9 (убрано `!launch.unattended`, `orchestrator.ts:959`) — exit 1, красный только новый test.
- Mutant `paused: true` → `paused: false` (`orchestrator.ts:961`) — exit 1, красный только новый test.
- Mutant без вызова `keep` в `takeNow` (`orchestrator.ts:560`) — exit 1, красный только новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test `:1009` не видел mutant M9, хотя тоже проверяет возврат сообщения?
   Ответ: он смотрит очередь только после возврата; на паузе сообщение не уходит агенту и переезжает назад с очередью
   старой Session-и, а очередь Session-а run-а во время run-а он не смотрит.
   Строки: `test/contract/autopilot-background.test.ts:1056`
2. Зачем test возвращает Orchestrator через Force stop, а не ждёт конца run-а?
   Ответ: Force stop перезапускает Session для человека через `relaunch`, где и стоит условие `!launch.unattended`;
   новый запрос с `unattended: false` это подтверждает.
   Строки: `test/contract/autopilot-background.test.ts:1058-1061`
