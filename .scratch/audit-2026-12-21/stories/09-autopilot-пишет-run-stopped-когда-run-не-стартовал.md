# Code story — audit-2026-12-21 09: Autopilot пишет `run-stopped`, когда Run не стартовал или его остановку не удалось записать

Kind: pr · Epic: audit-2026-12-21 · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Старт Autopilot сначала пишет в Journal `run-started`, потом открывает наблюдение за workflow. Если этот шаг бросал,
человек видел ошибку, а Journal оставался без `run-stopped`. По правилу checkpoint-а такой Journal — Run, оборванный
падением приложения, и следующий запуск worfy в пределах часа сам продолжал Run, который не начинался. Так же читался
Journal, в который не удалось записать саму остановку: ошибка записи уходила только в log.

- Требование: [Что происходит](../issues/09-autopilot-пишет-run-stopped-когда-run-не-стартовал.md#что-происходит)

## 2. Отказ старта идёт в очередь шагов Run-а

Code: `src/main/autopilot/run.ts:1440-1444` · key lines: 1442, 1443

```ts
      } catch (error) {
        // In the run's order: an end of its Session that came meanwhile is journaled first.
        await run.enqueue(() => this.startFailed(run, error))
        throw run.stopUnwritten ? new Error(stopUnwrittenText(messageOf(error)), { cause: error }) : error
      }
```

- Что делает: ставит запись отказа за шагами, которые уже ждут в очереди Run-а, и только потом отдаёт ошибку тому, кто стартовал. Если остановку записать не удалось, это дописано к ошибке.
- Почему здесь: п. 1 «Что делаем» называет этот `catch`; `run.ts` есть в «Где в коде». Состояния у такого Run-а нет, старт бросает, поэтому сказать человеку о незаписанной остановке можно только в самой ошибке.
- Без него: закрытие Session, пришедшее во время старта, и отказ старта писали бы конец Run-а одновременно.
- Требование: [Что делаем, п. 1](../issues/09-autopilot-пишет-run-stopped-когда-run-не-стартовал.md#что-делаем)
- Риски и пробелы test-ов: отказ вызван только через наблюдение за workflow; другие шаги `take()` попадают в тот же `catch`, но отдельных test-ов нет.

## 3. Один `run-stopped` с причиной

Code: `src/main/autopilot/run.ts:1461-1467` · key lines: 1462, 1464, 1465

```ts
  private async startFailed(run: Run, error: unknown): Promise<void> {
    if (run.cycle.phase === 'stopped') return
    // An event of its Session that still waits in the run's order writes no second end.
    run.cycle = step(run.cycle, { type: 'stop', reason: 'start-refused' }).state
    await this.write(run, { kind: 'run-stopped', reason: 'start-refused', message: clipLastText(messageOf(error)) })
    await this.release(run, true)
  }
```

- Что делает: пишет `run-stopped` с `start-refused` и текстом ошибки, затем отпускает Orchestrator и остальное. Если Run уже закончился из-за своей Session, не делает ничего: конец записан и всё отпущено.
- Почему здесь: Ticket даёт образец — `refuse()` с той же причиной. Сам `refuse()` здесь не вызван: он оставляет остановленное состояние Run-а, а этот старт бросает ошибку.
- Без него: следующий запуск приложения продолжает Run, который не начинался; Ticket-ы, оставленные прошлым Run-ом, следующий Run не берёт.
- Требование: [Готово, когда, п. 1](../issues/09-autopilot-пишет-run-stopped-когда-run-не-стартовал.md#готово-когда)
- Риски и пробелы test-ов: слова причины в истории Run-ов («refused once the Orchestrator was free») написаны для Run-а, который ждал Orchestrator; точную причину несёт `message`.

## 4. Остановка пишется второй раз

Code: `src/main/autopilot/run.ts:4418-4428` · key lines: 4419, 4422, 4426

```ts
      console.error(`[autopilot] ${run.projectId}: could not write ${fields.kind} to the journal`, error)
      if (fields.kind !== 'run-stopped' && fields.kind !== 'run-suspended') return
      try {
        // Opened anew: a first write that left half a line (a full disk) is ended there, so this one is a line of its own.
        const journal = this.deps.reopenJournal === undefined ? run.journal : await this.reopen(run.journal.run)
        await journal.append(fields, epic)
      } catch (again) {
        console.error(`[autopilot] ${run.projectId}: could not write ${fields.kind} to the journal the second time`, again)
        run.stopUnwritten = true
      }
    }
```

- Что делает: для `run-stopped` и `run-suspended` повторяет запись один раз через заново открытый Journal. Открытие заканчивает оборванную строку переводом строки. После второй неудачи Run помнит, что остановка не записана, и его сообщение говорит об этом.
- Почему здесь: п. 2 «Что делаем» просит один повтор для этих двух строк; `reopenJournal` уже есть у Autopilot для продолжения после restart-а.
- Без него: одна неудачная запись превращает остановленный Run в оборванный, и человек об этом не знает.
- Требование: [Что делаем, п. 2](../issues/09-autopilot-пишет-run-stopped-когда-run-не-стартовал.md#что-делаем)
- Риски и пробелы test-ов: повтор идёт сразу, без паузы; если диск полон дольше, поможет только сообщение. Остальные строки Journal не повторяются.

## 5. Test оставляет половину строки

Code: `test/contract/autopilot-journal.test.ts:272-280` · key lines: 277, 278

```ts
  function failWrites(kind: string, times: number): void {
    let left = times
    vi.mocked(fsp.appendFile).mockImplementation(async (file, data, options) => {
      if (left === 0 || typeof data !== 'string' || !data.includes(`"kind":"${kind}"`)) return appendFile(file, data, options)
      left -= 1
      await appendFile(file, data.slice(0, data.length / 2), options)
      throw full()
    })
  }
```

- Что делает: первые записи строки нужного вида оставляют в файле половину строки и бросают `ENOSPC`, остальные идут как обычно.
- Почему здесь: п. 2 «Готово, когда» требует, чтобы Journal остался цел; файл test-а назван в «Тесты».
- Без него: повтор обычным `append` прошёл бы test, а на диске склеился бы с оборванной строкой и не читался.
- Требование: [Готово, когда, п. 2](../issues/09-autopilot-пишет-run-stopped-когда-run-не-стартовал.md#готово-когда)
- Риски и пробелы test-ов: полный диск изображён подменой `appendFile`, а не настоящей файловой системой.

## 6. Что сознательно не меняли

- `refuse()` и пути через него (ожидание Orchestrator-а, Start now, продолжение после restart-а): они уже пишут `start-refused`.
- Discard: его неудачная запись уже оставляет Run оборванным с сообщением.
- Stop, пришедший, пока `start()` ещё идёт: Run в этот момент не найден, старт продолжается. В Ticket-е этого нет.

## 7. Как проверено

- До правки test «the next start of the app does not continue the Run» — exit 1: после restart-а `status` был `running`.
- `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts test/contract/autopilot-journal.test.ts --repeats 9` — exit 0.
- Девять mutant-ов в `run.ts` (без записи, без проверки конца, без остановки цикла, без повтора каждой из двух строк, повтор всех строк, повтор без открытия заново, без сообщения, ошибка без дописки) — каждый exit 1.
- Ответ `gate fast` — в описании PR: к моменту коммита gate ещё не прошёл.

## Проверить себя

### 1. Почему отказ старта ставится в очередь Run-а, а не пишется сразу в `catch`?
Ответ: Session Orchestrator-а могла закрыться во время старта, и её конец уже ждёт в очереди. Он пишется первым, и второй `run-stopped` не нужен.
Строки: `src/main/autopilot/run.ts:1440-1444`

### 2. Чем опасен повтор через тот же открытый Journal?
Ответ: первая запись могла оставить половину строки. Повтор приклеился бы к ней, строка не читалась бы, и Run снова выглядел бы оборванным.
Строки: `src/main/autopilot/run.ts:4418-4428`

### 3. Что произойдёт при следующем запуске worfy, если обе записи остановки не удались?
Ответ: Journal читается как оборванный, и Run может продолжиться сам. Код это не предотвращает, а говорит человеку в сообщении Run-а или в ошибке старта.
Строки: `src/main/autopilot/run.ts:4418-4428`
