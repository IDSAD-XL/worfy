# Code story — worfy-polish 231: Убрать пути проверки (Verification paths) из Harness: land, guard, профиль, отметка `owner`

Kind: pr · Epic: worfy-polish · Ticket: 231 · PR: - · Language: ru

## 1. Что было не так

Пути проверки держали три места. `land` не вливал PR, который менял путь проверки вне trail-а своего Ticket-а, и ждал
commit status `owner` для PR без Ticket-а и для PR, который расширяет trail. Guard (раздел 4) отказывал Subagent-у в
записи пути проверки, которого trail не называет. Профиль нёс поле `verification.paths`. Владелец 2026-12-07 решил
убрать функцию целиком: кнопка «Allow verification change» пользы не несёт, контроль над файлами проверок остаётся за
пользователем. Половина приложения — Ticket 232.

- Требование: [Что происходит](../issues/231-убрать-пути-проверки-из-harness.md#что-происходит)

## 2. Условие merge в `land` без путей проверки

Code: `harness/bin/land:1105-1114` · key lines: 1108, 1111, 1112

```js
function ready(st, pr, head, carry) {
    ciGreen(st, head)
    sameChange(st, pr, head)
    const marks = statuses(st, head)
    reviewed(st, pr, head, marks, carry)
    checked(pr, head, marks)
    storyGreen(st, pr, head)
    mainAllows(st, pr, head)
    elsewhereAllows(st, pr, head)
}
```

- Что делает: условие merge одного PR — CI, тот же diff, отметка `review`, Check-и, Code story, красный main и машина
  `red_elsewhere`. Вызова `verified()` между Code story и main больше нет, и функция ничего не возвращает: примечания
  `verification paths: …` для строки PR нет. Вместе с `verified()` удалены `verificationOf`, `trailExtensions`,
  `predating`, `OWNER_MARK`, режим `land --verification` и поле `prs[].result.verification`.
- Почему здесь: Ticket называет `harness/bin/land` в разделе файлов и требует убрать ожидание `owner`, `trailAdded`,
  `predates`, PR без Ticket-а и режим `--verification`. Остальные условия merge Ticket велит не менять.
- Без него: PR, который меняет `.github/workflows/**` или файл из старого `verification.paths`, ждал бы отметки, которую
  после Ticket-а 232 уже никто не пишет.
- Требование: [Что строить, пункт 1](../issues/231-убрать-пути-проверки-из-harness.md#что-строить)
- Риски и пробелы test-ов: `land-check.test.sh` проверяет, что PR без Ticket-а с файлом CI вливается и что `land --check`
  отвечает ready. Мутант «ждать `owner`» в `ready()` даёт там красный. Профиль, который не читается, раньше останавливал
  каждый PR в `verified()`; теперь его читают `stageJobs` и `storyExempt`, и PR без Ticket-а по-прежнему ждёт
  (случай оставлен в `land-check.test.sh`).

## 3. Раздел 4 guard-а: только `ticket mark` и `profile-set`

Code: `harness/hooks/guard.mjs:1897-1899` · key lines: 1898

```js
try {
    if (bash) marksAndFields()
} catch {}
```

- Что делает: раздел 4 теперь только читает команду shell и отказывает в `ticket mark` от Subagent-а и в `profile-set`
  полей условия merge. Файловый tool (Edit, Write, apply_patch) до раздела 4 не доходит и проходит только раздел 5
  (защищённые области). Удалены `verificationSection`, `trailEdit`, `checksPaths`, `globLands`, `trailOf`, `treeOf`,
  `rebasedBranch` и бюджет `CLAUDE_GUARD_READ_MS`; `callTargets` больше не строит текст файла после правки.
- Почему здесь: Ticket называет `harness/hooks/guard.mjs` и требует оставить `ticket-mark-subagent`,
  `profile-set-merge-fields` и раздел 5.
- Без него: Subagent по-прежнему получал бы отказ на правку `.github/workflows/ci.yml`, которую trail не называет.
- Требование: [Что строить, пункт 2](../issues/231-убрать-пути-проверки-из-harness.md#что-строить)
- Риски и пробелы test-ов: `guard-marks.test.sh` проверяет запись CI-файла в ветке Ticket-а, в ветке без Ticket-а и в
  review tree (allow) и все прежние отказы `ticket mark` и `profile-set`. На guard-е из `origin/main` этот файл даёт
  15 красных. `cachedTree` в `harness/hooks/hook-cache.mjs` больше никто не вызывает: файл — путь проверки вне trail-а,
  он не тронут.

## 4. Поля `verification.*` больше не защищены, `owner` — не отметка

Code: `harness/hooks/guard.mjs:2367-2368` · key lines: 2368

```js
// The commit statuses the merge condition reads: the marks of bin/ticket mark and the deploy.
const MARK_CONTEXT = /^(review|deploy|check\/.+)$/i
```

- Что делает: `profile-set` поля `verification` или `verification.paths` больше не отказывается: `guardedField`
  (`harness/hooks/guard.mjs:1566`) его не называет, поле ничего не значит. Commit status `owner` больше не отметка условия merge, и `gh api …/statuses` с ним проходит; ветка
  `ticket mark … owner` удалена (сам `bin/ticket` такой вид отметки не принимает).
- Почему здесь: Ticket требует убрать `owner` из `MARK_CONTEXT` и ветку `ticket mark … owner` и оставить
  `profile-set-merge-fields` без `verification.*`.
- Без него: агенту отказывали бы в записи поля и отметки, которые никто не читает.
- Требование: [Что строить, пункт 2](../issues/231-убрать-пути-проверки-из-harness.md#что-строить)
- Риски и пробелы test-ов: `guard-merge.test.sh` проверяет, что `context=owner` проходит, а `review`, `check/*`,
  `deploy` по-прежнему отказываются, в том числе из `--input` и из heredoc.

## 5. Старый профиль читается, поле выбрасывается

Code: `harness/bin/profile:457-459` · key lines: 459

```js
// verification (the verification paths) was removed on 2026-12-07: a profile that still has the field is read, and the
// field is dropped unread, whatever its value.
delete profile.verification
```

- Что делает: `bin/profile` удаляет поле `verification` с любым значением до того, как отдаёт профиль. Проверка поля в
  `profile-rules.cjs` удалена, поэтому профиль с `["!CLAUDE.md"]`, строкой или `null` в этом поле читается с exit 0,
  а `--field verification.paths` отвечает exit 4.
- Почему здесь: Ticket требует, чтобы профиль со старым полем читался без ошибки, а поле молча пропускалось.
- Без него: профиль, где поле записано с ошибкой, после удаления правил стал бы виден целиком, и читатели могли бы
  принять старый список за действующий.
- Требование: [Что строить, пункт 3](../issues/231-убрать-пути-проверки-из-harness.md#что-строить)
- Риски и пробелы test-ов: `profile.test.sh` проверяет шесть значений старого поля. Файл целиком даёт exit 1 из-за двух
  случаев `live`, которые читают настоящий реестр этой машины; на `origin/main` они красные так же.

## 6. `ticketOfBranch` переехал в `tickets-place.cjs`

Code: `harness/lib/tickets-place.cjs:53-61` · key lines: 57, 59

```js
function ticketOfBranch(branch, template) {
    if (typeof branch !== "string" || branch === "" || typeof template !== "string" || !template.includes("<epic>") || !template.includes("<NN>")) return null
    const re = template
        .split(/(<epic>|<NN>|<slug>)/)
        .map((part) => (part === "<epic>" ? "(?<epic>[^/]+)" : part === "<NN>" ? "(?<nn>[0-9]+)" : part === "<slug>" ? "[^/]+" : literal(part)))
        .join("")
    const m = new RegExp(`^${re}$`).exec(branch)
    return m ? { epic: m.groups.epic, nn: m.groups.nn } : null
}
```

- Что делает: тот же код, что был в `ticket-trail.cjs`: Ticket, который называет ветка, по шаблону `tickets.branch`.
  Его читает только `land --check`; остальной `ticket-trail.cjs` (чтение trail-а) удалён вместе с
  `verification-paths.cjs`.
- Почему здесь: Ticket предлагает перенести `ticketOfBranch` в `harness/lib/tickets-place.cjs`.
- Без него: `land --check` не знал бы Ticket ветки и не проверял бы её Code story.
- Требование: [Что строить, пункт 1](../issues/231-убрать-пути-проверки-из-harness.md#что-строить)
- Риски и пробелы test-ов: `test/unit/tickets-place.test.ts` и таблица в `land-check.test.sh` проверяют шаблоны со
  slug, ветки не по шаблону и буквальные `.` и `+` в шаблоне.

## 7. Что сознательно не меняли

- Раздел 5 guard-а, отказ в `review`, `check/*`, `deploy`, merge только через `land`: Ticket велит их оставить.
- Файлы Ticket-а 232 (кнопка, IPC, Edit profile). В `docs/features/pr-inbox.md` и `projects.md` убраны только ссылки на
  удалённые здесь файлы: без этого `check-feature-docs` красный.
- `harness/hooks/hook-cache.mjs` (`cachedTree` без вызовов): путь проверки вне trail-а.

## 8. Как проверено

- `land.test.sh`, `land-check.test.sh`, `land-docs-hold.test.sh`, `land-docs-queue.test.sh`, `land-epic-story.test.sh`,
  `land-stage.test.sh`, `land-story.test.sh`, `preflight.test.sh` — exit 0.
- `guard-areas`, `guard-cache`, `guard-marks`, `guard-merge`, `guard-pipe`, `guard-silent` (`.test.sh`) — exit 0;
  `profile-set`, `project-connect`, `plugin-neutral`, `agents-text` — exit 0.
- `node scripts/vitest-electron.mjs test/contract/harness-guarantees.test.ts test/contract/harness-codex-hooks.test.ts`
  — exit 0; `test/unit/tickets-place.test.ts` — exit 0.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему PR без Ticket-а, когда профиль не читается, всё ещё ждёт, хотя `verified()` удалена?
   - Ответ: условие merge читает профиль и в других местах: `mainAllows` через `stageJobs` берёт
     `workflow.main_stage_jobs`, а `profileOf` бросает `unread`, если профиль не прочитан.
   - Строки: `harness/bin/land:1112`
2. Почему правка `.github/workflows/ci.yml` Subagent-ом теперь доходит только до раздела 5?
   - Ответ: раздел 4 вызывается только для команды shell (`if (bash)`), а `marksAndFields` смотрит лишь на
     `ticket mark` и `profile-set`.
   - Строки: `harness/hooks/guard.mjs:1898`
3. Что `bin/profile` отвечает на `--field verification.paths` для профиля, где поле ещё записано, и почему не ошибку?
   - Ответ: exit 4 (поля нет): поле удаляется до того, как профиль отдаётся, а правило, которое проверяло его значение,
     удалено.
   - Строки: `harness/bin/profile:459`
