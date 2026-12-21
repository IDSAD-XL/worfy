# Code story — mutation-2026-12-13-r4 13: Очередь, отложенная Start now, возвращается человеку один раз

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Start now останавливает Session человека и откладывает её очередь сообщений в `entry.kept`. Когда run отдаёт
Orchestrator человеку, `relaunch` переносит отложенные сообщения в очередь новой Session-и и очищает `entry.kept`.
Существующий test «…once only» (`:1009`) проверяет «один раз» только для возврата «как идёт» (`attendInPlace`), когда у
Session-и ещё живы background task-и. Поэтому mutant без `entry.kept = null` в `relaunch` выживал: после возврата через
`relaunch` сообщения оставались в `entry.kept`, и следующий возврат клал их в очередь снова — уже отправленные или
удалённые человеком. Код верен и сейчас: PR добавляет только test.

- Требование: [Что происходит](../issues/13-очередь-отложенная-start-now-возвращается-человеку-один-раз.md#что-происходит)

## 2. Очистка, которую test держит

Code: `src/main/agent/orchestrator.ts:1068-1073` · key lines: 1071

```ts
    // Back to a person: the messages Start now kept aside come first, held (worfy-autopilot-queue ticket 07).
    const kept = entry.kept
    if (!launch.unattended && kept !== null) {
      entry.kept = null
      queue = { items: [...kept.items, ...queue.items], paused: true }
    }
```

- Что делает: при запуске Session-и для человека отложенные сообщения уходят в её очередь, первыми и на паузе, а
  `entry.kept` очищается, чтобы следующий запуск их не повторил.
- Почему здесь: Ticket называет `relaunch` и снятие `kept` на `:1071`; код не менялся.
- Без него: каждый следующий возврат Orchestrator-а человеку снова кладёт те же сообщения в очередь, и по «Send queued»
  они уходят агенту второй раз.
- Требование: [Что делаем](../issues/13-очередь-отложенная-start-now-возвращается-человеку-один-раз.md#что-делаем)
- Риски и пробелы test-ов: та же очистка в `attendInPlace` (`orchestrator.ts:532`) проверяется test-ом `:1009`, не новым.

## 3. Новый test: второй возврат ничего не приносит

Code: `test/contract/autopilot-background.test.ts:1063-1070` · key lines: 1067, 1070

```ts
    expect(session.removeQueued(session.queued().items[0]!.id)).toBe(true)
    await until(() => !h.autopilot.anyRunning(), 'the first run to be done')
    await h.autopilot.start(PROJECT, EPIC)
    await until(() => h.requests.length === 5 && h.autopilot.state(PROJECT).status === 'stopped', 'the second run to stop and give the Session back')
    expect(h.requests.map((request) => request.unattended)).toEqual([false, true, false, true, false])
    const second = await h.session()
    expect(second.unattended).toBe(false)
    expect(second.queued().items).toEqual([])
```

- Что делает: Wave turn run-а не запускает task-ов и кончается ошибкой сервера, так что первый возврат идёт через
  `relaunch`; сообщение человека приходит в очередь на паузе. Человек его удаляет, второй run кончается так же, и после
  его возврата (пятый запрос, снова для человека) очередь пуста.
- Почему здесь: Ticket просит test в этом файле рядом с test-ом «…once only» (`:1009`) и по его образцу.
- Без него: mutant без `entry.kept = null` (`orchestrator.ts:1071`) проходит все test-ы файла.
- Требование: [Готово, когда, п. 1](../issues/13-очередь-отложенная-start-now-возвращается-человеку-один-раз.md#готово-когда)
- Риски и пробелы test-ов: второй возврат тоже идёт через `relaunch`; вариант «первый через `relaunch`, второй через
  `attendInPlace`» test не проверяет.

## 4. Как проверено

- Без mutant-ов `node scripts/vitest-electron.mjs test/contract/autopilot-background.test.ts` — exit 0, 46 из 46.
- Mutant M20 (убрано `entry.kept = null`, `orchestrator.ts:1071`) — exit 1, красный только новый test.
- Mutant `paused: true` → `paused: false` (`orchestrator.ts:1072`) — exit 1, красные новый test и test тикета
  `mutation-2026-12-13-r3/07`.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test `:1009` не видел mutant M20, хотя тоже проверяет «один раз»?
   Ответ: там у Session-и живы background task-и, и возврат идёт через `attendInPlace`, который очищает `entry.kept`
   сам; строку `:1071` в `relaunch` этот путь не проходит.
   Строки: `src/main/agent/orchestrator.ts:1070-1071`
2. По какому признаку test видит, что оба возврата прошли через новый процесс?
   Ответ: по списку запросов на запуск: после второго run-а их пять, `[false, true, false, true, false]`, последний —
   для человека.
   Строки: `test/contract/autopilot-background.test.ts:1066-1067`
