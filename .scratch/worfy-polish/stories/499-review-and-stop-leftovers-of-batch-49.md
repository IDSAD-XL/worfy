# Code story — worfy-polish 499: Остатки Agent review, Stop при красном main и режима All

Kind: pr · Epic: worfy-polish · Ticket: 499 · PR: - · Language: ru

## 1. Что было не так

Остатки review batch-а 49. Ход старого Session-а мог снять наблюдение только что начатого Agent review. Агент мог дописать комментарий в черновик, чей Submit GitHub не подтвердил, и следующий Submit отправил бы review второй раз. После Stop при красном main падение worfy перед концом Run оставляло Ticket `claimed`, и следующий Run его не брал. Остальное — недостающие test-ы и неточные фразы.

- Требование: [Что происходит и что делаем](../issues/499-review-and-stop-leftovers-of-batch-49.md#что-происходит-и-что-делаем)

## 2. Снимать только своё наблюдение

Code: `src/main/github/pr-review-agent.ts:598-600` · key lines: 600

```ts
    } catch (error) {
      // A new Agent review of the pull request may have begun meanwhile: its watch is not this one's to end.
      if (error === LEAVE) return this.watches.get(key) === entry ? this.end(key) : undefined
```

- Что делает: когда черновик уже не этого Session-а, снимает наблюдение, только если под этим PR-ом стоит всё ещё оно.
- Почему здесь: ticket называет `writeOn` и это условие.
- Без него: новый Agent review писал бы без наблюдения: комментарии не приходят в окно, конец хода не отмечен.
- Требование: [Что происходит и что делаем](../issues/499-review-and-stop-leftovers-of-batch-49.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test держит запись старого Session-а искусственно; настоящие миллисекунды не воспроизводились.

## 3. Черновик, чей Submit не подтверждён, закрыт и для агента

Code: `harness/bin/pr-review-draft:223-223` · key lines: 223

```js
    if (typeof draft.error === "string" && draft.error.includes(UNCONFIRMED)) die(1, `${UNCONFIRMED} yet, so it may be there already and its texts stay as they went: nothing written. Tell the person: Submit in worfy looks for it on GitHub`)
```

- Что делает: отвергает любую команду скрипта, если в черновике стоят слова неподтверждённого Submit, и объясняет агенту почему.
- Почему здесь: ticket называет `refuse()`; проверка последняя, поэтому у остановленного review причиной остаётся Stop.
- Без него: тексты разошлись бы с отправленными, следующий Submit не узнал бы review на GitHub и отправил бы его ещё раз.
- Требование: [Что происходит и что делаем](../issues/499-review-and-stop-leftovers-of-batch-49.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: слова записаны и в скрипте, и в приложении; test берёт их из приложения и красный, если они разойдутся.

## 4. Stop сразу называет, кого оставляет

Code: `src/main/autopilot/run.ts:4308-4319` · key lines: 4311, 4318

```ts
  private async noteStopping(run: Run, reason: AutopilotStopReason, wave?: { wave: number; tickets: number[]; inWork: number[] }): Promise<void> {
    if (run.stoppingNoted) return
    run.stoppingNoted = true
    const left = cutOffWave(run, reason)
    await this.write(run, {
      kind: 'run-stopping',
      reason,
      wave: wave?.wave ?? run.cycle.wave,
      tickets: (wave?.tickets ?? []).map(ticketNumber),
      inWork: (wave?.inWork ?? []).map(ticketNumber),
      ...(left.length === 0 ? {} : { left: left.map(ticketNumber) }),
    })
```

- Что делает: пишет в `run-stopping` поле `left` — Ticket-ы, над которыми никто не работает. Нет таких — нет и поля.
- Почему здесь: ticket просит писать их уже в `run-stopping`; правило то же, по которому их называет `run-stopped`.
- Без него: между двумя строками журнала идут последние чтения, и падение в эти секунды теряло Ticket.
- Требование: [Что происходит и что делаем](../issues/499-review-and-stop-leftovers-of-batch-49.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Stop посреди Wave поля не пишет, и посреди Wave с продолжением тоже: на оба случая есть test.

## 5. Следующий старт дописывает конец

Code: `src/main/autopilot/run.ts:2453-2455` · key lines: 2454

```ts
      const { epic, inWork, noWaveSince, stoppingLeft } = cut.checkpoint
      const left = stoppingLeft.length > 0 ? stoppingLeft : noWaveSince ? inWork : []
      await journal.append({ kind: 'run-stopped', reason, ...(left.length > 0 ? { tickets: [...left] } : {}), cutAt: cut.events.at(-1)?.at }, epic)
```

- Что делает: в `run-stopped` упавшего Run-а кладёт Ticket-ы из `left`; журнал без этого поля судит прежним правилом.
- Почему здесь: ticket называет `endStopped`; прежние журналы должны читаться, как раньше.
- Без него: поле `left` осталось бы в журнале, а следующий Run кончился бы с `no-ready-wave`.
- Требование: [Что происходит и что делаем](../issues/499-review-and-stop-leftovers-of-batch-49.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: падение изображено обрезанным журналом, а не убитым процессом.

## 6. Что сознательно не меняли

- Пометка `auto-approved` у вызова MCP tool-а Codex: другого устойчивого id вызова в запросе нет, это записано в странице.
- Комментарий, который человек попросил у Session-а бывшего scheduled run-а, окно само не показывает: исправлен только комментарий в коде.

## 7. Как проверено

- На базе новые test-ы пунктов 1, 2 и 4 красные, с исправлением зелёные. Новые test-ы прошли по десять раз.
- 105 файлов test-ов тронутых модулей и их соседей, typecheck, eslint изменённых файлов, `check-feature-docs`, `check-personal` — exit 0.
- 11 mutant-ов, все красные. gate fast, e2e и окно Electron не запускались.

## Проверить себя

### 1. Почему Stop посреди Wave не пишет `left`?
Ответ: `cutOffWave` называет Ticket-ы, только пока продолжение не ушло или Run после перезапуска ещё не послал Wave; посреди Wave над ними работают.
Строки: `src/main/autopilot/run.ts:4308-4319`

### 2. Что станет с журналом прежней версии, в котором Stop пришёл посреди ожидания продолжения?
Ответ: поля `left` в нём нет, и конец Run назовёт Ticket-ы последнего Wave, как раньше.
Строки: `src/main/autopilot/run.ts:2453-2455`

### 3. Что увидит агент, если его попросили дописать комментарий после неподтверждённого Submit?
Ответ: отказ с причиной: review, возможно, уже на GitHub, тексты не меняются, искать его будет Submit в worfy.
Строки: `harness/bin/pr-review-draft:223-223`
