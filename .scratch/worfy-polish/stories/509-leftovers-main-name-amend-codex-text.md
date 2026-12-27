# Code story — worfy-polish 509: Остатки: main с другим именем, commit подключения Project-а, вопрос Codex на Linked machine, продолжение Autopilot-а

Kind: pr · Epic: worfy-polish · Ticket: 509 · PR: - · Language: ru

## 1. Что было не так

Остатки review. Без `worktree.base` worfy знал только ветку `main`, и в репозитории на `master` чтение workflow не находило main-ветку, а Work track читал `origin/main`, иначе `HEAD`. Подключение Project-а дописывало поле qmd через `--amend` без lock-а и могло дописать его в commit другого подключения. Вопрос MCP server-а Codex разворачивал скрытые знаки до Masking, и слово сразу после такого знака уходило на Linked machine открытым. Autopilot после падения предлагал продолжить уже сделанный Ticket, а удержанный Ticket, который освободился прямо перед отправкой Wave, ждал следующую.

- Требование: [Что происходит и что делаем](../issues/509-leftovers-main-name-amend-codex-text.md#что-происходит-и-что-делаем)

## 2. Имя main-ветки в одном месте

Code: `src/main/workflow/main-ref.ts:181-192` · key lines: 184

```ts
  if (where === 'local') {
    if (named !== '') return first(places) ?? missing
    const main = found(UNNAMED[0]!)
    if (main !== null) return main
    if (head?.branch) {
      const place = { remote: head.remote, branch: head.branch }
      await list([refOf(place)])
      const local = found(place)
      if (local !== null) return local
    }
    return found(UNNAMED[1]!) ?? missing
  }
```

- Что делает: выбирает локальную main-ветку. Названная в Profile — только она. Иначе `main`, ветка, на которую указывает HEAD remote, и `master`. Для веток `origin` та же функция ставит `origin/HEAD` первым.
- Почему здесь: ticket требует одного места для имени main. Локальная `main` стоит перед HEAD, чтобы Project без `worktree.base` в репозитории с `main` читался как раньше; порядок записан в Amendment ADR-0107.
- Без него: в репозитории на `master` без `worktree.base` список Ticket-ов читался бы из папки, а не из main-ветки.
- Требование: [Что происходит и что делаем](../issues/509-leftovers-main-name-amend-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: HEAD у клона мог устареть после переименования ветки на сервере, тогда worfy прочитает старую; её `worktree.base` исправляет. Work track и путь Ticket-а берут локальную ветку первой только с `local-green`.

## 3. Поле qmd: свой commit или отдельный

Code: `harness/bin/project-connect:777-784` · key lines: 781

```js
        lock = takeLock()
        if (lock === null) throw new Error(`another project-connect holds the lock ${LOCK}`)
        const changed = spawnSync("git", ["-C", HARNESS_HOME, "status", "--porcelain", "--", profileRel], { encoding: "utf8" })
        if (changed.status !== 0 || changed.stdout.trim() === "") return null
        const last = connected !== null && gitRead(HARNESS_HOME, ["rev-parse", "HEAD"]) === connected
        const as = last ? ["--amend", "--no-edit"] : ["-m", `Set the qmd collections of the project ${name}`]
        run("git", ["add", "--", profileRel], HARNESS_HOME)
        run("git", [...commitArgs(HARNESS_HOME), "commit", "-q", "--no-verify", ...as, "--", profileRel], HARNESS_HOME)
```

- Что делает: берёт lock подключений и дополняет последний commit, только если это commit этого же подключения; иначе пишет отдельный commit с одним файлом.
- Почему здесь: ticket требует lock на время amend и amend только своего commit-а; сам qmd остаётся вне lock-а.
- Без него: поле qmd одного Project-а попадало в commit другого, который успел подключиться за это время.
- Требование: [Что происходит и что делаем](../issues/509-leftovers-main-name-amend-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: lock не держит `profile-set`, который commit-ит в тот же репозиторий; промежуток между чтением HEAD и amend — доли секунды.

## 4. Вопрос Codex идёт в event как есть

Code: `src/main/vendors/codex/approvals.ts:359-361` · key lines: 360

```ts
    // As Codex gave them, like the reason of a command: the card spells out their hidden characters.
    title: mcpCallTitle(server, tool),
    description: named === undefined ? text(message) : null,
```

- Что делает: кладёт в event имена server-а и tool-а и вопрос Codex такими, какими они пришли. Видимыми скрытые знаки делают карточка, Ask и status block, уже после Masking.
- Почему здесь: ticket требует того же, что сделано в 507: в event идёт исходный текст, видимым его делает карточка.
- Без него: `\u200B`, развёрнутый в буквы до Masking, приклеивается к слову, и Masking его не узнаёт.
- Требование: [Что происходит и что делаем](../issues/509-leftovers-main-name-amend-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: имя `mcp__<server>__<tool>` в event не изменилось: слово, к которому примыкает `_`, Masking там и раньше не узнавал. Notice об отклонённой форме по-прежнему разворачивает знаки до Masking.

## 5. Удержанный Ticket взвешивается ещё раз перед отправкой

Code: `src/main/autopilot/run.ts:3819-3822` · key lines: 3819

```ts
    if (this.heldFree(run)) {
      await this.decideAgain(run)
      return
    }
```

- Что делает: если живых задач больше нет, а решённая Wave оставляет удержанный Ticket, цикл решает заново. Перед этим статусы читаются с диска и пишутся в журнал. Та же проверка стоит и после старта Session-а: задача могла кончиться за это время.
- Почему здесь: ticket требует взвесить такой Ticket перед отправкой. Проверка идёт до старта нового Session-а, чтобы повторное решение не оставило пустой Session.
- Без него: Ticket ждал бы следующую Wave, а если больше ничего не готово, следующий Run.
- Требование: [Что происходит и что делаем](../issues/509-leftovers-main-name-amend-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: задача, которая кончилась, пока новый Session стартует, всё ещё даёт второй Session, а первый остаётся пустым. Test-ы берут первую Wave и вторую с задачей, кончившейся до старта Session-а.

## 6. «Checked, include» без известного статуса

Code: `src/main/autopilot/run.ts:905-910` · key lines: 908

```ts
function checkIn(run: Run, unheld: readonly UnheldTicket[]): void {
  for (const { ticket, status } of unheld) {
    const num = Number(ticket)
    if (status !== null && run.statuses.get(num) === statusKey(status)) run.checkedIn.add(num)
  }
}
```

- Что делает: переносит слово человека в новый Run, только если статус Ticket-а известен и не изменился.
- Почему здесь: ticket требует удерживать Ticket без статуса, пока жива задача прошлого Run-а.
- Без него: новый claim, сделанный до старта, не отличить от того, который видел человек, и Wave взяла бы чужой Ticket.
- Требование: [Что происходит и что делаем](../issues/509-leftovers-main-name-amend-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Ticket, который никто не занимал заново, тоже подождёт конца задачи: журнал его Run-а не знает статуса.

## 7. После Stop сделанный Ticket не продолжают

Code: `src/shared/autopilot/checkpoint.ts:261-262` · key lines: 262

```ts
        // Since the line of the Stop: it is done, or somebody's (worfy-polish ticket 509).
        stoppingLeft = stoppingLeft?.filter((ticket) => ticket !== event.ticket) ?? null
```

- Что делает: убирает из списка строки Stop Ticket, чей статус изменился после неё. Пустой список и строка без списка (`null`) — разное: при пустом следующий Run не получает ничего. Так же строка Stop не называет Ticket, занятый заново, пока продолжение ждало (`stillLeft` в `run.ts`). Ticket, чью ветку worktree не удалось прочитать, там остаётся: его `open` ничего не говорит о claim-е.
- Почему здесь: ticket называет `checkpoint.ts`; падение приходится между строкой Stop и `run-stopped`, и другого источника, кроме журнала, у следующего старта нет.
- Без него: после падения следующий Run взял бы Ticket, который уже сделан или с которым работает кто-то другой.
- Требование: [Что происходит и что делаем](../issues/509-leftovers-main-name-amend-codex-text.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если ветку не удалось прочитать уже после строки Stop и worfy тут же упал, журнал говорит `open`, и Ticket из списка выпадет. Изменение, которого журнал не увидел (worfy был закрыт), остаётся в списке, но Wave читает статус заново и сделанный Ticket не берёт.

## 8. Что сознательно не меняли

- Force stop по-прежнему называет все Ticket-ы своей Wave, и сделанные тоже: так закреплено test-ом 493, а следующий Run берёт только те, что в работе.
- `src/main/changes/base.ts` и base ветка Schedules: у них свой порядок, как у preflight Harness-а.
- `docs/features/ru/` и другие ADR.

## 9. Как проверено

- Test-ы всех четырёх пунктов красные без исправления или на mutant-е, с исправлением зелёные; 61 mutant, все красные.
- Test-ы Autopilot-а: 52 файла, exit 0. Test-ы остальных тронутых модулей, shell test-ы `project-connect`, `profile-set*` и `plugin-neutral`, `pnpm typecheck`, `pnpm lint`: exit 0. Новые test-ы прошли по десять раз.
- gate fast, e2e и окно Electron не запускались.

## Проверить себя

### 1. Почему среди локальных веток `main` стоит перед веткой из HEAD remote?
Ответ: чтобы Project без `worktree.base` в репозитории с `main` читался ровно как раньше. HEAD решает только там, где `main` нет.
Строки: `src/main/workflow/main-ref.ts:181-192`

### 2. Когда подключение дополняет commit, а когда пишет отдельный?
Ответ: дополняет, только если HEAD — commit этого же подключения. Если за время qmd прошёл другой commit, поле получает свой.
Строки: `harness/bin/project-connect:777-784`

### 3. Почему Ticket без известного статуса удерживается, хотя человек нажал «Checked, include»?
Ответ: слово человека относилось к тому claim-у, который он видел. Без статуса новый claim от него не отличить, а взять чужой Ticket хуже, чем подождать конца задачи.
Строки: `src/main/autopilot/run.ts:905-910`
