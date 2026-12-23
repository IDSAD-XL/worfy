# Code story — worfy-polish 333: Run, продолженный до первой Wave, берёт Ticket-ы, которые оставил ему прошлый Force stop

Kind: pr · Epic: worfy-polish · Ticket: 333 · PR: - · Language: ru

## 1. Что было не так

Force stop прервал Wave с 01 и 02, и их должен был взять новый Run. Но worfy перезапустился раньше его первой Wave.
Продолженный Run про них не знал и останавливался с `no-ready-wave`, а 01 и 02 оставались `claimed` без исполнителя.

- Требование: [Что происходит](../issues/333-продолженный-run-теряет-ticket-ы-прошлого-force-stop.md#что-происходит)

## 2. Checkpoint помнит, что Run-у оставили

Code: `src/shared/autopilot/checkpoint.ts:277-280` · key lines: 278, 280

```ts
  const left = before !== null && before.epic === first ? [...before.resumable] : []
  const given = wave === 0 && epic === first ? left : []
  const named = start?.tickets ?? null
  const carried = named === null ? [] : left.filter((ticket) => !named.includes(ticket))
```

- Что делает: `left` — что оставил прошлый Run того же Epic-а. `given` — то же, пока этот Run не отправил Wave и не ушёл к другому Epic-у. `carried` — те, которых не называет Run по названным Ticket-ам.
- Почему здесь: Ticket называет `checkpoint.ts`; всё, что Run знает после перезапуска, читается из journal-ов здесь.
- Без него: продолжение видело бы только Ticket-ы оборванной Wave, а её ещё не было.
- Требование: [Что делаем](../issues/333-продолженный-run-теряет-ticket-ы-прошлого-force-stop.md#что-делаем)
- Риски и пробелы test-ов: нужны journal-ы прошлых Run-ов; если их не прочитать, Run не продолжается сам, как и раньше.

## 3. Продолжение берёт их, как старт

Code: `src/main/autopilot/run.ts:2644-2647` · key lines: 2647

```ts
      const cutOffTickets = [...new Set([...inWork.filter((num) => !marked.has(num)), ...included])]
      // Cut off before its first Wave: what the Run before left to it still goes along with that Wave, as at its start (worfy-polish
      // ticket 333). A marked Ticket is not among it (checkpoint.ts, resumableAfter).
      const resume = [...new Set([...checkpoint.given.map(Number), ...cutOffTickets])]
```

- Что делает: к Ticket-ам оборванной Wave добавляет `given`. До первой Wave оборванной Wave нет, а после неё пуст `given`.
- Почему здесь: Ticket называет `continueRun` в «Где в коде».
- Без него: первая Wave ушла бы без 01 и 02 или не ушла бы вовсе.
- Требование: [Готово, когда](../issues/333-продолженный-run-теряет-ticket-ы-прошлого-force-stop.md#готово-когда)
- Риски и пробелы test-ов: test-ы идут на поддельном агенте; в собранном приложении не проверено.

## 4. Остановленный до Wave оставляет их дальше

Code: `src/main/autopilot/run.ts:928-928` · key lines: 928

```ts
  const given = run.firstWave > 0 ? cutOffWave(run, run.cycle.reason) : run.cycle.wave === run.firstWave ? run.given : []
```

- Что делает: Run без оборванной Wave оставляет то, что ему дали, как любой Run, который Wave не отправил. Правило оборванной Wave действует, только если она была.
- Почему здесь: `resumableOf` даёт состояние, которое видит человек; journal-ы отвечали так и раньше.
- Без него: Run, остановленный до Wave, приписывал бы себе в `run-stopped` Ticket-ы оборванной Wave, которой не было.
- Требование: [Готово, когда](../issues/333-продолженный-run-теряет-ticket-ы-прошлого-force-stop.md#готово-когда)
- Риски и пробелы test-ов: ожидание Limits и Start window отдельно не прогонялось: test-ы ждут занятый Orchestrator.

## 5. Что сознательно не меняли

- Формат journal-а прежний: новых строк нет, прежняя версия worfy читает его как раньше.
- Оборванный Run по-прежнему ничего не оставляет другим, пока его не продолжили или не отбросили.

## 6. Как проверено

- Test-ы на продолжение, второй перезапуск, Stop, Discard, помеченный Ticket и Run по названным Ticket-ам были красными до правки. Test другого Epic-а был зелёным и раньше: он держит исключение.
- С `--repeats 9` всё зелёное, exit 0. 8 mutant-ов красные.
- Полный gate локально не запускался: полный run — в CI.

## Проверить себя

### 1. Почему Ticket не отдаётся дважды, если worfy перезапустится ещё раз?
Ответ: после первой Wave `given` пуст, и продолжение берёт только Ticket-ы самой Wave, которые ещё в работе. Сделанный 01 второй раз не уйдёт.
Строки: `src/shared/autopilot/checkpoint.ts:277-280`, `src/main/autopilot/run.ts:2644-2647`

### 2. Что будет с Ticket-ами, которых Run по названным Ticket-ам не называет?
Ответ: он их не берёт, но и не теряет: они остаются следующему Run-у всего Epic-а.
Строки: `src/shared/autopilot/checkpoint.ts:277-280`
