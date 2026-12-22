# Code story — audit-2026-12-21 22: Schedules: Resume обнуляет серию ошибок; дата запуска не теряется при выходе и ошибке

Kind: pr · Epic: audit-2026-12-21 · Ticket: 22 · PR: - · Language: ru

## 1. Что было не так

Три неудачных run-а подряд ставят Schedule на паузу. Счёт шёл по всей истории, и после Resume первая же новая ошибка
складывалась с тремя старыми: Schedule снова вставал на паузу. Кроме того, дата могла пропасть без следа: её отмечали
обработанной до чтения истории и записи строки, поэтому ошибка чтения или записи не оставляла ни run-а, ни «Missed»; то
же случалось с датой, чей run ждал очереди, когда worfy закрывали.

- Требование: [Что происходит](../issues/22-schedules-resume-обнуляет-серию-ошибок-дата-не-теряется.md#что-происходит)

## 2. После Resume счёт ошибок начинается заново

Code: `src/main/schedules/scheduler.ts:181-189` · key lines: 181, 184

```ts
export function failuresInRow(history: readonly ScheduledRun[], resumedAt = -Infinity): number {
  let count = 0
  for (const line of history) {
    if (!ran(line) || (line.endedAt !== null && line.endedAt <= resumedAt)) continue
    if (!failed(line)) return count
    count += 1
  }
  return count
}
```

- Что делает: считает неудачные run-ы от самого нового и пропускает те, что закончились не позже последнего Resume. Момент Resume приходит из нового поля `resumedAt` записи Schedule-а; его нет — граница `-Infinity`, счёт прежний.
- Почему здесь: `failuresInRow` названа в «Где в коде», правило — п. 1 «Что делаем».
- Без него: одна ошибка после Resume возвращает паузу «after 3 failed runs».
- Требование: [Что делаем, п. 1](../issues/22-schedules-resume-обнуляет-серию-ошибок-дата-не-теряется.md#что-делаем)
- Риски и пробелы test-ов: сравнивается конец run-а, а не начало: run, который шёл во время паузы и упал после Resume, считается. Если часы Machine переведут назад, новые ошибки не считаются, пока часы не дойдут до момента Resume.

## 3. При выходе дата без строки получает «Missed»

Code: `src/main/schedules/scheduler.ts:286-297` · key lines: 291, 292

```ts
    const schedules = this.launching.size === 0 ? [] : this.list()
    for (const { scheduleId, plannedAt } of this.launching) {
      const schedule = schedules.find(({ id }) => id === scheduleId)
      if (schedule === undefined || schedule.paused !== null) continue
      try {
        if (this.deps.store.history(scheduleId).some((line) => line.kind !== 'run now' && line.plannedAt === plannedAt)) continue
        this.missed(schedule, plannedAt, 1, 'worfy closed', this.deps.now())
      } catch (error) {
        this.log(`[schedules] ${scheduleId}: the date missed at the quit could not be written`, error)
      }
    }
    this.launching.clear()
```

- Что делает: проходит по датам, чей запуск ещё не закончен, и пишет «Missed (1)», worfy closed, тем, у кого в истории нет строки. Удалённый и поставленный на паузу Schedule пропускает; Run now в этот список не попадает.
- Почему здесь: п. 2 «Что делаем» требует строку при выходе. Она пишется в `stop()`, который зовёт `will-quit`, а не в очереди: до своей очереди дата может не дойти, процесс уже закончится.
- Без него: дата отмечена обработанной, после запуска worfy её не догоняет catch-up, и в истории о ней ничего нет.
- Требование: [Готово, когда, п. 2](../issues/22-schedules-resume-обнуляет-серию-ошибок-дата-не-теряется.md#готово-когда)
- Риски и пробелы test-ов: test зовёт `stop()`, настоящего выхода Electron в нём нет. Если проверки run-а успеют закончиться между `stop()` и концом процесса, у даты будет и «Missed», и строка run-а.

## 4. Дата отмечается, когда терять уже нечего

Code: `src/main/schedules/scheduler.ts:464-473` · key lines: 466, 467, 468, 471

```ts
    const reason: MissedReason = from === 'start' ? 'worfy closed' : 'Mac asleep'
    if (now - latest <= CATCH_UP_MS) {
      if (count > 1) this.missed(schedule, first, count - 1, reason, now)
      handled()
      this.enqueue(schedule, 'catch-up', latest)
      return true
    }
    const line = this.missed(schedule, first, count, reason, now)
    handled()
    this.deps.runs.tell(schedule.id, { kind: 'missed-long', count }, line.id)
```

- Что делает: сначала пишет «Missed» (запись может упасть), потом отмечает дату и сразу ставит run в очередь. Ошибка до отметки оставляет дату к исполнению, и её повторяют через минуту.
- Почему здесь: `dealWith` названа в «Где в коде». П. 3 просит отметку после постановки в очередь; здесь она непосредственно перед ней: постановка упасть не может, а неудачная отметка после неё дала бы дате второй run при повторе.
- Без него: ошибка чтения истории или записи строки теряет дату.
- Требование: [Что делаем, п. 3](../issues/22-schedules-resume-обнуляет-серию-ошибок-дата-не-теряется.md#что-делаем)
- Риски и пробелы test-ов: если упала сама отметка, строка «Missed» уже есть; повтор находит её по дате и не добавляет вторую (test есть). Повтор после неудачи на старте идёт от таймера, и его строка называет причину «Mac asleep».

## 5. Что сознательно не меняли

- Run now при выходе: он отклоняется с причиной и строки не пишет, как раньше.
- Accept не обнуляет счёт: Ticket называет только Resume.
- `src/main/schedules/run.ts`: файла нет в «Где в коде».

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts` — exit 1 до правки (6 новых и изменённых test-ов красные), exit 0 после.
- Восемь mutant-ов (без фильтра по `resumedAt`, `<` вместо `<=`, Resume без `resumedAt`, `stop()` без записи, без проверки готовой строки, без проверки паузы, отметка первой, новый id строки при каждом повторе) — каждый exit 1.
- Ответ `gate fast` — в описании PR.

## Проверить себя

### 1. Schedule стоял на паузе после трёх ошибок, его возобновили, и он упал ещё раз. Почему он остаётся Active?
Ответ: три старых run-а закончились не позже `resumedAt` и не считаются; в счёте одна ошибка.
Строки: `src/main/schedules/scheduler.ts:181-189`

### 2. Почему «Missed» при выходе пишет не сам запуск, когда до него дойдёт очередь?
Ответ: после `will-quit` процесс может закончиться раньше, чем дойдёт очередь. `stop()` пишет строку сразу, если у даты её ещё нет.
Строки: `src/main/schedules/scheduler.ts:286-297`

### 3. Что было бы, если отмечать дату после постановки run-а в очередь, а отметка упала?
Ответ: run уже в очереди, а дата не отмечена: повтор через минуту дал бы ей второй run. Поэтому отметка стоит перед постановкой.
Строки: `src/main/schedules/scheduler.ts:464-473`
