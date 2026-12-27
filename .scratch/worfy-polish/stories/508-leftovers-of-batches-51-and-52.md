# Code story — worfy-polish 508: Остатки batch-ей 51 и 52: удержанные Ticket-ы Autopilot-а, слова отката переноса, форма Profile после отказа

Kind: pr · Epic: worfy-polish · Ticket: 508 · PR: - · Language: ru

## 1. Что было не так

Остатки review двух batch-ей. Autopilot не даёт Wave взять Ticket, над которым может работать живая фоновая задача, но смотрел на задачи только в начале Run-а: задачу, начатую во время ожидания, он не замечал. Если такую задачу обрывал выход из worfy посреди `git push`, Ticket шёл в работу без отметки. Откат переноса workflow-файлов советовал удалить файл так, что напечатанная команда потом могла упасть, и говорил, что файлы вернулись, когда ничего не пропадало. Форма «Edit profile» принимала ввод, пока Profile читался заново, и теряла его, а неудачное чтение заменяло форму целиком.

- Требование: [Что происходит и что делаем](../issues/508-leftovers-of-batches-51-and-52.md#что-происходит-и-что-делаем)

## 2. Посмотреть на задачи перед отправкой Wave

Code: `src/main/autopilot/run.ts:3462-3469` · key lines: 3465

```ts
  private holdForTasks(run: Run): boolean {
    if (this.liveTasks(run).length === 0) return false
    const along = [...run.resume, ...(run.cycle.included ?? [])].filter((num) => run.cycle.named?.includes(num) !== false && !run.checkedIn.has(num))
    const holds = [...claimedOf(run, along).keys(), ...along.filter((num) => run.unread.has(num))]
    for (const num of holds) run.held.add(num)
    run.resume = run.resume.filter((num) => !run.held.has(num))
    return holds.length > 0
  }
```

- Что делает: удерживает Ticket-ы в работе (`claimed` или с непрочитанной веткой), которые Wave взяла бы с собой, пока в Session-е жива фоновая задача, и отвечает, удержан ли хоть один. `sendWave` зовёт её последней: если да, цикл решает заново, уже без них, на свежем чтении статусов.
- Почему здесь: ticket требует решать по состоянию на момент отправки Wave; прежняя проверка стояла только в начале Run-а.
- Без него: человек запускает Subagent на Ticket, пока Run ждёт Start window, и Wave отправляет тот же Ticket: два агента над одной работой.
- Требование: [Что происходит и что делаем](../issues/508-leftovers-of-batches-51-and-52.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: чья это задача, worfy не знает, поэтому посторонняя тоже удержит Ticket. Ticket из «Checked, include» не удерживается (`checkedIn`): это слово человека, и оно переживает перезапуск и конец Run-а, но не новый claim: Wave по-прежнему берёт такой Ticket, а живая задача его удерживает. Задача, начатая уже после отправки, не видна.

## 3. Удержанный Ticket переживает конец Run-а

Code: `src/shared/autopilot/checkpoint.ts:309-312` · key lines: 312

```ts
      case 'run-stopped':
        stopped = { reason: event.reason, tickets: [...(event.tickets ?? [])], at: event.at }
        // A line without it, of a build before worfy-polish ticket 508 say, leaves what the line before said.
        if (event.held !== undefined) held = [...event.held]
```

- Что делает: берёт удержанные Ticket-ы из `run-stopped`, если строка их называет; без поля остаётся то, что сказала последняя `wave-started`.
- Почему здесь: Ticket мог быть удержан уже после последней `wave-started`, и другого места для него в журнале нет; задача ticket-а требует, чтобы журнал прежних Run-ов читался как раньше.
- Без него: Run кончился бы, удержав Ticket продолжения, и следующий Run его не взял бы.
- Требование: [Что происходит и что делаем](../issues/508-leftovers-of-batches-51-and-52.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: поле новое и необязательное; журнал прежней сборки закреплён unit test-ом. То же поле есть у `run-stopping`: падение worfy между двумя строками Ticket не теряет.

## 4. Внешний вызов удержанного Ticket-а

Code: `src/main/autopilot/held-tickets.ts:164-164` · key lines: 164

```ts
    if (older.has(subagent.agentId) && (ticket?.epic !== cut.epic || !leftOut.has(ticket.num))) continue
```

- Что делает: Subagent, который писал последний раз до начала Wave, считается, только если он привязан к Ticket-у, удержанному этой Wave.
- Почему здесь: ticket требует передавать удержанные Ticket-ы в `heldTickets`; правило времени там отсекает Subagent-ов, оборванных до Wave, а долгий вызов в transcript ничего не пишет.
- Без него: `git push`, начатый до Wave и оборванный выходом из worfy, не дал бы отметки, и Ticket пошёл бы в работу.
- Требование: [Что происходит и что делаем](../issues/508-leftovers-of-batches-51-and-52.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: старый Subagent без привязки к Ticket-у не считается. Run, удержавший Ticket до своей первой Wave, не имеет в журнале Session-а, и вызов искать негде. На Codex transcript-ы не читаются, как и раньше.

## 5. Сказать о задаче, только если Run кончается из-за неё

Code: `src/main/autopilot/run.ts:3475-3480` · key lines: 3477

```ts
  private sayHeld(run: Run): void {
    const live = this.liveTasks(run)
    if (run.held.size === 0 || live.length === 0) return
    const text = heldText([...run.held], live)
    run.message = run.message === null ? text : `${run.message}. ${text}`
  }
```

- Что делает: дописывает в сообщение Run-а удержанные Ticket-ы и задачу. Теперь это делает `end` после последнего чтения статусов и только при живой задаче.
- Почему здесь: ticket требует проверить, что это говорится только при настоящей остановке; test показал обратное.
- Без него: Run с уже законченным Ticket-ом говорил бы, что Ticket удержан, а задача ещё идёт, и нёс бы это сообщение в следующий Epic.
- Требование: [Что происходит и что делаем](../issues/508-leftovers-of-batches-51-and-52.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: задача, которая кончилась за время последнего чтения, не названа: сообщения не будет, хотя Wave не ушла из-за неё.

## 6. Что вернул откат переноса

Code: `harness/lib/workflow-move.cjs:1144-1148` · key lines: 1146

```js
        marker.removing === false
            ? `the move had deleted nothing in ${marker.source} yet`
            : back.lost === 0
              ? `none of its files is missing in ${marker.source}`
              : `its files are back in ${marker.source}`
```

- Что делает: выбирает одно из трёх: перенос ещё ничего не удалял, ничего не пропало, файлы вернулись. Рядом совет удалить файл стал `with a plain rm`, а для всех файлов сразу или единственного названа команда `git rm -f`.
- Почему здесь: ticket называет обе фразы в этом файле и просит менять только слова.
- Без него: человек искал бы изменения, которых не было, а напечатанный commit падал бы после `git rm` и когда удалены все его файлы.
- Требование: [Что происходит и что делаем](../issues/508-leftovers-of-batches-51-and-52.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: алгоритм отката не менялся: добавлено только число пропавших файлов в ответе. После отката, который сам был оборван, следующий говорит «ничего не пропало»: файлы вернул первый.

## 7. Форма закрыта, пока Profile читается

Code: `src/renderer/projects/EditProfile.tsx:203-204` · key lines: 203

```ts
  const rereading = load.kind === 'form' && load.answered !== reads
  const locked = saving || moving || rereading || viewOnly !== null
```

- Что делает: сравнивает номер последнего запрошенного чтения с номером отвеченного; пока они разные, закрыты поля, «Change account…», перенос и Save.
- Почему здесь: ticket требует держать поля закрытыми до конца чтения; `locked` уже закрывал их на время Save и переноса.
- Без него: набранное между отказом и ответом заменилось бы прочитанными значениями.
- Требование: [Что происходит и что делаем](../issues/508-leftovers-of-batches-51-and-52.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: чтение, которое не отвечает, держит форму закрытой; Cancel работает. Настоящее окно не открывали.

## 8. Неудачное чтение не заменяет форму

Code: `src/renderer/projects/EditProfile.tsx:176-179` · key lines: 177

```ts
    const failed = (reason: string, instead = reason): void => {
      setLoad((current) => (current.kind === 'form' ? { ...current, answered: reads, stale: reason } : { kind: 'failed', reason: instead }))
      setMessage((current) => (current?.text === PROFILE_CHANGED ? { ...current, text: CHANGED_UNREAD } : current))
    }
```

- Что делает: если форма уже есть, оставляет её и правки и показывает причину над ней; сообщение «The form shows it as it is now» при этом сокращается, потому что стало бы неправдой.
- Почему здесь: ticket требует именно этого для неудачного повторного чтения.
- Без него: вместо формы осталась бы одна строка с причиной, а правки пропали бы.
- Требование: [Что происходит и что делаем](../issues/508-leftovers-of-batches-51-and-52.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: форма хранит прежний fingerprint, поэтому следующий Save получает отказ и читает Profile снова; это закреплено test-ом.

## 9. Что сознательно не меняли

- Пункт 4 (падение между `run-stopping` и `run-stopped` при красном main) не подтвердился. При Stop `left` пишется с ticket-а 499. Без Stop строки `run-stopping` нет: Run продолжается после перезапуска и берёт Ticket, а Discard оставляет его следующему. Добавлен test, код прежний.
- Алгоритм переноса и отката: только слова и число для них.
- ADR и `docs/features/ru/`.

## 10. Как проверено

- Test-ы пунктов 1, 2, 5, 6 и сообщения об удержании красные без исправления, с ним зелёные.
- Test-ы тронутых модулей: 46 файлов unit и 42 файла contract, exit 0; shell test-ы `profile-set`, `profile-set-move`, `profile-set-move-recover`, `plugin-neutral`, exit 0; `pnpm typecheck`, `pnpm lint`, exit 0.
- 51 mutant, все красные; сначала выжили восемь: на пять добавлены test-ы, три лишние строки убраны. Новые test-ы прошли по десять раз.
- gate fast, e2e и окно Electron не запускались.

## Проверить себя

### 1. Почему `holdForTasks` смотрит и на `included` цикла, а не только на `resume`?
Ответ: там лежат удержанные Ticket-ы, которые прежняя проверка отпустила, и Ticket, занятый заново после «Checked, include». Задача могла начаться уже потом, и Wave взяла бы их рядом с ней.
Строки: `src/main/autopilot/run.ts:3462-3469`

### 2. Почему Subagent, молчавший с начала Wave, считается только у удержанного Ticket-а?
Ответ: он работал ещё до Wave, а долгий вызов ничего не пишет. Остальные молчавшие Subagent-ы оборваны до Wave и над её Ticket-ами не работали.
Строки: `src/main/autopilot/held-tickets.ts:164-164`

### 3. Когда откат говорит, что ничего не пропало, а когда — что перенос ещё ничего не удалял?
Ответ: второе — когда перенос не дошёл до удаления; первое — когда дошёл, но на месте все файлы.
Строки: `harness/lib/workflow-move.cjs:1144-1148`
