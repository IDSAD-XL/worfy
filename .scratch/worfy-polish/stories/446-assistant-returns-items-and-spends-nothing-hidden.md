# Code story — worfy-polish 446: Assistant: ушедшая и вернувшаяся причина снова видна, скрытое не тратит Limits; Needs you сохраняет временную папку

Kind: pr · Epic: worfy-polish · Ticket: 446 · PR: - · Language: ru

## 1. Что было не так

Assistant терял пункт, причина которого ушла и вернулась, и тратил Limits на пункты, которые человек скрыл. Отказ Limits он принимал за поломку connector-а, а после перезапуска повторял уведомления. Scheduled run терял временные файлы, когда его Session переходила человеку или worfy выходил. Чистый worktree уходил из-под Session, которую человек открыл через «Fork from here».

- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)

## 2. Причина ушла — её ключи забыты

Code: `src/main/assistant/core/sources.ts:291-294` · key lines: 291, 293

```ts
      if (row.mergeStateStatus === 'UNKNOWN' && MAY_BE_IN_CONFLICT.has(group) && needsFix(core.items(snapshot.projectId), subject)) continue
      if (!PR_NEED_YOU.has(group)) {
        core.resolveGone(snapshot.projectId, subject, 'pr-inbox', `${subject.id}:`)
        continue
```

- Что делает: PR, который больше не ждёт человека, закрывает пункт и забывает его события. `UNKNOWN` ничего не меняет, пока открыт или отложен пункт «нужно исправить».
- Почему здесь: файл назван в ticket-е; `resolveGone` уже был нужен для PR, которого поиск не нашёл.
- Без него: повторно упавший CI при том же `updatedAt` считался бы уже виденным событием.
- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Limits, которые мигают между предупреждением и нормой, возвращают пункт каждый раз.

## 3. Скрытое не будит

Code: `src/main/assistant/duties/duties.ts:376-376` · key lines: 376

```ts
    return items.filter((item) => item.duty === null || (stands(item.duty, item.projectId) && !this.hides(item.duty, item)))
```

- Что делает: оставляет пункты, которые человек не убрал с глаз и чья Duty или правило Project-а ещё есть. Пункт без Duty остаётся. Решение о пробуждении и первое сообщение Assistant-а берут пункты отсюда.
- Почему здесь: решение Orchestrator-а в ticket-е: скрытое не будит. `look` и `visible` спрашивают одно и то же правило `hides`.
- Без него: выключенная Duty продолжала бы тратить Limits на пункты, которых человек не видит.
- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: порог времени Duty не считается скрытием: молодой пункт может разбудить, как раньше. Если настройки Project-а не читаются, пункты его правил ждут.

## 4. Отказ Limits — не провал connector-а

Code: `src/main/assistant/schedule/scheduler.ts:396-399` · key lines: 396, 399

```ts
      const refused = !succeeded && this.heldUntil(kind, 'on-demand') !== null
      // A run that covered only part of its time moves `since` that far, never past its own start.
      if (succeeded) this.mark(kind, { succeededAt: coveredUntil === undefined ? now : Math.min(now, coveredUntil), failures: undefined, reason: undefined })
      else if (BACKOFF_KINDS.includes(kind) && !refused) this.mark(kind, { failures: failures + 1, reason: reason?.slice(0, CHECK_REASON_MAX) })
```

- Что делает: не увеличивает счёт провалов, если check упал, пока Limits отказывают. До запуска удержанный check просто ждёт конца ожидания.
- Почему здесь: файл назван в ticket-е; ADR-0114 обещает проверку Limits перед платным вызовом.
- Без него: ожидание росло бы до суток, хотя окно давно сброшено.
- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если worfy не знает об исчерпанных Limits, провал посчитается.

## 5. Уведомление помнит рассказанное

Code: `src/main/assistant/window/view.ts:388-392` · key lines: 390, 391

```ts
  keepNoticed(ids: readonly string[]): void {
    const told = new Set([...this.noticed(), ...ids])
    const kept = this.allItems().flatMap((item) => (told.has(item.id) ? [item.id] : []))
    this.save((state) => void (state.notices = { told: kept }))
  }
```

- Что делает: пишет id рассказанных пунктов в `assistant/window.json` и выбрасывает те, чьих пунктов больше нет.
- Почему здесь: ticket просит хранить их рядом с `card.told` и не давать списку расти.
- Без него: каждый перезапуск повторял бы уведомление о том же срочном пункте.
- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если файл не записался, уведомление придёт один раз, а после перезапуска — снова.

## 6. Временная папка при Needs you

Code: `src/main/schedules/run.ts:1332-1335` · key lines: 1333, 1334

```ts
    // A person goes on in the Session: its process has the run's folder for its TMPDIR until it exits (worfy-polish 446).
    const over = outcome.kind === 'needs-you' && !run.sessionClosed ? this.sessionOver(session) : undefined
    const closed = run.approval?.close(over).catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} did not close`, error))
    if (over === undefined) await closed
```

- Что делает: закрывает policy сразу, а папку удаляет, когда Session человека закрылась и её процесс вышел. Конец run-а этого не ждёт.
- Почему здесь: место названо в ticket-е: здесь run отдаёт Session человеку.
- Без него: живой агент работал бы с `TMPDIR`, которого нет.
- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после падения worfy папку убирает следующий старт.

## 7. Выход из worfy папку не трогает

Code: `src/main/schedules/run.ts:1407-1407` · key lines: 1407

```ts
    await run.approval?.close(outcome === null ? 'keep' : undefined).catch((error: unknown) => this.log(`[schedules] ${schedule.id}: the policy of run ${line.id} did not close`, error))
```

- Что делает: если run не закончен, закрывает policy и оставляет папку. Если run уже был закончен, папка уходит.
- Почему здесь: место названо в ticket-е: `cutOff` — это выход из worfy под run-ом.
- Без него: run продолжался бы после старта с пустой папкой, без своих черновиков.
- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверено с настоящими папками и git, но не с настоящим выходом Electron.

## 8. Остатки при старте

Code: `src/main/schedules/approval.ts:219-220` · key lines: 219, 220

```ts
    const cutOff = new Set(store.list().flatMap(({ id }) => store.history(id).flatMap((line) => (line.outcome === null && line.closing === undefined ? [line.id] : []))))
    left = readdirSync(temps).filter((name) => !cutOff.has(name) && isRunTemp(temps, name))
```

- Что делает: выбирает папки законченных run-ов. Папка run-а, который может продолжиться, остаётся.
- Почему здесь: файл назван в ticket-е; правило «только папки, которые создал worfy» держит `isRunTemp`: имя — id run-а, сама папка — не ссылка.
- Без него: папки после падений копились бы без конца.
- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если историю прочитать нельзя, не удаляется ничего до следующего старта.

## 9. Worktree под живой Session остаётся

Code: `src/main/schedules/run.ts:1420-1423` · key lines: 1420, 1422

```ts
    if (foldersOf(line).some((folder) => this.deps.sessionLiveIn(folder))) {
      this.log(`[schedules] the worktree of run ${line.id} stays: a Session works in it`)
      return line
    }
```

- Что делает: перед уборкой спрашивает живые Session-ы о каждой папке run-а. Есть живая — всё остаётся на строке истории.
- Почему здесь: ticket называет `cleanUp`; тот же вопрос worfy уже задаёт после перезапуска и у Remove worktree.
- Без него: «Fork from here» человека терял бы свою папку, как только run закончится.
- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Session в подпапке worktree не видна. Удаляет worktree позже сам человек.

## 10. Что сознательно не меняли

- Duty на паузе скрывает пункты, но её check Slack или Jira идёт дальше: ticket просит остановить его только при выключенной Duty.
- worfy не возвращается к worktree, который остался из-за живой Session: его удаляет человек.

- Требование: [Что происходит и что делаем](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#что-происходит-и-что-делаем)

## 11. Как проверено

- `node scripts/vitest-electron.mjs` на 35 файлах Schedules и 65 файлах Assistant, PR inbox и Settings — exit 0.
- Изменённые файлы test-ов с `--repeats 9` — exit 0; 24 mutant-а красные.
- После review: 13 изменённых файлов с `--repeats 9` и 93 соседних по одному разу — exit 0; ещё 16 mutant-ов красные.
- `pnpm typecheck` и eslint изменённых файлов — exit 0.

- Требование: [Готово, когда](../issues/446-assistant-returns-items-and-spends-nothing-hidden.md#готово-когда)

## Проверить себя

### 1. Почему `UNKNOWN` от GitHub не закрывает пункт «нужно исправить»?
Ответ: конфликт мог никуда не деться, GitHub просто пересчитывает его. Закрытый пункт вернулся бы при следующем чтении как новый.
Строки: `src/main/assistant/core/sources.ts:291-294`

### 2. Почему конец run-а не ждёт удаления временной папки при Needs you?
Ответ: папка уходит вместе с Session человека, а она может жить часами. Ожидание держало бы Schedule занятым.
Строки: `src/main/schedules/run.ts:1332-1335`

### 3. Что будет с папкой run-а, если worfy упал, а историю при старте прочитать не удалось?
Ответ: она останется. Без истории не видно, какой run продолжится, поэтому не удаляется ни одна папка.
Строки: `src/main/schedules/approval.ts:219-220`
