# Code story — worfy-polish 585: `bin/verify`, приёмка и git Schedule-ов: мелочи

Kind: pr · Epic: worfy-polish · Ticket: 585 · PR: - · Language: ru

## 1. Что было не так

После красного `full` зелёный `fast` на том же commit-е давал `green` в `bin/verify`, а приложение и Stop hook показывали red. Решение владельца могло лечь на другой пункт, если список пунктов изменился между чтением и lock-ом. Продолженный run Autopilot-а мог потерять строку `done` о Ticket-е с пометкой, закрытом без worfy. Строку, которую guard сам предлагал для проверки перед pipe, он же и отклонял.

- Требование: [Что случилось](../issues/585-verify-и-приёмка-мелочи.md#что-случилось)

## 2. `verify` говорит red, пока не снят red от `full`

Code: `harness/bin/verify:118-126` · key lines: 121

```js
    const current = startedRun !== null && startedRun === verdict.run
    const marker = verdict.outcome === "red" ? null : readRedMarker(path.join(state, `red-${verdict.key}-${tag}`))
    // The tree matches, so the commit of the verdict is HEAD now.
    if (isRedFull(marker, verdict.head)) {
        return result("red", `the profile full failed on this commit at ${marker.at}, and ${was} does not clear that: only a green run of the profile full does, or a green run on another commit`, verdict, current)
    }
    const reason = current ? verdict.reason ?? null : `${was} has no start marker of its own run`
    return result(verdict.outcome, reason, verdict, current)
}
```

- Что делает: читает red marker worktree и, если его оставил `full` на этом commit-е, отвечает `red` с причиной вместо ответа последнего run-а.
- Почему здесь: ticket требует, чтобы `verify` читал тот же след, что и gate; правило взято из `gate-paths.mjs`, а не написано заново.
- Без него: агент получал бы `green` там, где человек видит red.
- Требование: [Что делаем](../issues/585-verify-и-приёмка-мелочи.md#что-делаем)
- Риски и пробелы test-ов: marker прежнего gate без профиля и commit-а не учитывается, как и в самом gate.

## 3. Пункт находится по тексту

Code: `harness/lib/evidence.cjs:246-251` · key lines: 249

```js
function itemByHash(items, hash, index, count = null) {
    const same = items.filter((it) => itemTextHash(it.text) === hash)
    if (same.length < 2) return same.length ? { item: same[0] } : { why: "none" }
    const item = count === null || count === items.length ? same.find((it) => it.index === index) : undefined
    return item ? { item } : { why: "several" }
}
```

- Что делает: берёт пункт с нужным текстом. Если таких несколько, выбирает по номеру, но только пока число пунктов прежнее; иначе отвечает, что выбрать нельзя.
- Почему здесь: ticket требует искать под lock-ом по тексту. Функция общая для `ticket evidence --hash` и для галочки в `record.cjs`.
- Без него: пункт, добавленный выше, сдвинул бы номера, и строка с галочкой легли бы на соседа.
- Требование: [Что делаем](../issues/585-verify-и-приёмка-мелочи.md#что-делаем)
- Риски и пробелы test-ов: если исправить в тексте пункта хоть одно слово, решение владельца не запишется и его надо дать снова. Если из двух одинаковых пунктов один удалён, берётся оставшийся; если их поменяли местами, число пунктов этого не покажет.

## 4. Галочка ставится только на свой пункт

Code: `harness/skills/owner-check/record.cjs:145-160` · key lines: 149

```js
    // Under the lock `ticket` writes under, given back before closeWhole runs `ticket done`.
    const lock = takeTicketLock(file)
    if (!lock) stop(`another writer has held ${e} ${n} for more than 30 s: item ${k} is not ticked; run the block again`)
    const text = fs.readFileSync(file, "utf8")
    const { item: now, why: lost } = itemByHash(parseDoneSection(text, opts), want, k, read.count)
    if (lost) {
        lock.release()
        stop(`the line of item ${k} of ${e} ${n} is written, but the item is not ticked: ${LOST[lost]}`)
    }
    if (!now.checked) {
        const lines = text.split("\n")
        lines[now.line - 1] = lines[now.line - 1].replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[ \]/, (m, lead) => `${lead}[x]`)
        fs.writeFileSync(file, lines.join("\n"))
        console.log(`[x] ${e} ${n} item ${now.index}`)
    }
    lock.release()
```

- Что делает: читает Ticket заново уже под lock-ом, ищет пункт по hash-у текста и отказывает, если его нет.
- Почему здесь: ticket называет `record.cjs`. Строку Evidence перед этим пишет `ticket`, и ему передан тот же hash.
- Без него: галочка ставилась бы по номеру, прочитанному до lock-а.
- Требование: [Что делаем](../issues/585-verify-и-приёмка-мелочи.md#что-делаем)
- Риски и пробелы test-ов: если пункт изменился между строкой Evidence и галочкой, строка уже записана, а галочки нет; команда говорит об этом, и skill описывает, что тогда делать. При Fail rework ticket называет нынешний номер пункта, а Pass на rework находит исходный пункт тоже по тексту; из нескольких берёт тот, чья последняя проверка — fail.

## 5. Продолженный run не теряет строку `done`

Code: `src/main/autopilot/run.ts:1262-1271` · key lines: 1265

```ts
function continuedStatuses(run: Run, events: readonly JournalEvent[], tickets: WorkflowModel['tickets']): JournalEventFields[] {
  const { marks } = run
  statusChanges(run, tickets)
  run.marks = marks
  for (const event of events) {
    if (event.kind !== 'ticket-status' || event.epic !== run.epic) continue
    run.statuses.set(Number(event.ticket), statusKey(event))
  }
  return statusChanges(run, tickets)
}
```

- Что делает: первое чтение статусов больше не убирает пометки закрытых Ticket-ов. Пометка уходит вместе со строкой об изменении или, если статуса в журнале не было, через `closeMarks` сразу после записи этих строк.
- Почему здесь: ticket требует одного порядка. Поставить `closeMarks` раньше нельзя: строка `done` писалась бы дважды.
- Без него: пометка исчезала бы с экрана, а в журнале оставалась, и следующий запуск показал бы её снова.
- Требование: [Что делаем](../issues/585-verify-и-приёмка-мелочи.md#что-делаем)
- Риски и пробелы test-ов: два файла с одним номером в Epic-е самого run-а не проверены.

## 6. Готовая строка проходит остальные правила guard-а

Code: `harness/hooks/guard.mjs:964-973` · key lines: 969

```js
        let line
        let piped = false
        try {
            piped = pipeLoss(cmd, 0, false) !== null
            line = heavyLine(cmd)
            if (line !== null && pipeLoss(line, 0, false)) line = pipefailIsSafe(cmd) ? `set -o pipefail; ${line}` : null
            if (line !== null && pipeLoss(line, 0, false)) line = null
        } catch {
            line = null
        }
```

- Что делает: проверяет свою строку правилом о pipe, при нужде ставит `set -o pipefail; ` и проверяет ещё раз. Делает это только в строке, где `pipefail` заведомо не меняет другого вывода (`pipefailIsSafe`: вывод проверки идёт в `tail`, `cat`, `tee` или `sort`, и от pipe-а ничего не зависит). Иначе готовой строки нет: предложена сама проверка с выводом в файл и `echo "EXIT=$?"`.
- Почему здесь: ticket требует, чтобы готовая строка проходила и другие правила guard-а.
- Без него: агент получал бы отказ на команду, которую ему только что дали. А с `pipefail` перед любой строкой `if pnpm lint | grep -q error; then …; else echo clean; fi` печатала бы «clean» при red lint.
- Требование: [Что делаем](../issues/585-verify-и-приёмка-мелочи.md#что-делаем)
- Риски и пробелы test-ов: незнакомая строка готовой не получает, даже безобидная (`cd "$(…)" && pnpm lint | tail -1`). Функцию из настроек shell-а, у которой внутри свой pipe, guard не видит. Нехватку памяти в test-е изображает переменная; настоящей не было.

## 7. Что сознательно не меняли

Login по имени server-а в `src/main/schedules/run.ts` уже хранился отдельно, поэтому код там прежний. `GATE_LONG_WAIT=1` добавлен в команду skill-а `epic-wave`, а не в `e2e-lock.cjs`. На Windows место в очереди может освободиться раньше, чем кончится проверка: это записано как известный предел, не исправлено и на Windows не проверено.

- Требование: [Что делаем](../issues/585-verify-и-приёмка-мелочи.md#что-делаем)

## 8. Как проверено

55 файлов shell test-ов Harness и 301 файл vitest, которые называют изменённые файлы или сканируют весь репозиторий; проверка типов и eslint — exit code 0. Три файла vitest (`masking-input-field`, `node-kind-header`, `poll-in-transcript`) упали по времени на занятом компьютере и прошли отдельным run-ом. После каждого из двух review ещё раз: 31 файл shell test-ов и 166 файлов vitest, которые называют изменённые в них файлы; после первого `pr-inbox-view` и `pipeline-board` упали так же и прошли отдельно, после второго всё прошло сразу. Готовую строку guard-а сравнили с исходной на 2400 случайных строках в bash и zsh. 21 mutant делает test-ы красными. Test-ы на Windows, e2e и `gate fast` не запускались.

- Требование: [Готово, когда](../issues/585-verify-и-приёмка-мелочи.md#готово-когда)

## Проверить себя

### 1. `full` упал, на том же commit-е прошёл зелёный `fast`. Что ответит `verify` и что изменит ответ?
Ответ: `red`: `fast` не запускает того, на чём упал `full`. Ответ изменит зелёный `full` или зелёный run на другом commit-е.
Строки: `harness/bin/verify:119-123`

### 2. Пока владелец принимал пункт 2, кто-то вставил новый пункт первым. Куда ляжет галочка?
Ответ: На тот же пункт, теперь третий: его находят по тексту, уже под lock-ом. Если изменился сам текст, галочки не будет, будет отказ.
Строки: `harness/skills/owner-check/record.cjs:148-153`

### 3. Почему `continuedStatuses` возвращает пометки на место после первого чтения?
Ответ: Это чтение только запоминает статусы, его строки в журнал не идут. Убери оно пометку, строки `done` о ней не было бы нигде.
Строки: `src/main/autopilot/run.ts:1263-1270`
