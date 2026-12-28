# 522: Ticket во время rebase остаётся в работе, Resolve conflicts и Changes не отказывают зря

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «git», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Пока агент решает конфликт rebase, его Ticket не возвращается в open и не уходит второму агенту. «Resolve conflicts» работает сразу после того, как main сдвинулся. Changes
показывает файлы в репозитории с git-lfs, когда worfy открыт из Finder.

## Что делаем

1. **[med] Worktree посреди rebase теряет свою ветку** (`src/main/workflow/reader.ts:736`, `:850`). Брать ветку из `rebase-merge/head-name` или `rebase-apply/head-name`, как
   `src/main/changes/subjects.ts:92-121`: один общий помощник, не вторая копия. Проверить остальные места, которые читают `git worktree list`.
2. **[med] «Resolve conflicts» при `mergeStateStatus: UNKNOWN`** (`src/main/ipc/actions.ts:56-64`, `src/shared/actions/pr-follow.ts`): на том же head прежний `DIRTY` остаётся в силе; без него —
   слова «GitHub ещё считает», не «конфликта больше нет». Кнопка не пропадает.
3. **[med] git для Changes без PATH login shell** (`src/main/changes/git.ts:115`, `src/main/changes/scopes.ts:278`): запускать git с окружением login shell, как `src/main/schedules/app.ts:67`.
   Прочие вызовы git в main, которым нужен filter или hook, проверить на то же.
4. **[low] Имя главной ветки с кириллицей, `+` или `#`** (`src/main/workflow/fetch.ts:143`, `src/main/acceptance/stable-line.ts:42`): `validBranchName` из `src/main/terminal-ai/git-branch.ts`, перенесённый туда,
   где им могут пользоваться все. Имя, начинающееся с `-`, по-прежнему отвергается.
5. **Подозрения, проверить своим test:** `PrInbox.refresh` не сообщает о неудаче (`src/main/github/inbox.ts:666-695`); `mergeBase` не отличает timeout от «нет общего коммита»
   (`src/main/changes/base.ts:98`); PR из fork с тем же именем ветки привязывается к чужому Ticket (`src/shared/pr-inbox/rows.ts:56`).

## Готово, когда

- [ ] Пункты 1–4: test, красный без исправления; rebase и `git am` с конфликтом, на временном репозитории.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/workflow-reader.test.ts test/contract/workflow-read-from-main.test.ts test/contract/pr-inbox.test.ts test/contract/actions.test.ts test/contract/git-login-env.test.ts test/unit/pr-follow.test.ts test/unit/git-branch-name.test.ts test/unit/acceptance-stable-line.test.ts test/unit/auto-approve-run.test.ts test/unit/gate-state.test.ts` exit 0 · mac - · d806ee729ab1c311e2710c42ab62d63383bc8ab4
  - evidence: review pass · PR #3596 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/changes-base.test.ts test/contract/changes-read.test.ts test/contract/pr-review-submit.test.ts test/contract/pr-inbox.test.ts test/contract/actions.test.ts` and, alone, `test/unit/pr-inbox-view.test.tsx` exit 0 · mac - · d806ee729ab1c311e2710c42ab62d63383bc8ab4
  - evidence: review pass · PR #3596 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/workflow/`, `src/main/changes/`, `src/main/ipc/actions.ts`, `src/shared/actions/pr-follow.ts`, `src/main/github/inbox.ts`

## Итог

Пункты 1–4 подтвердились и исправлены. Из трёх подозрений два подтвердились целиком, одно наполовину.

1. **Rebase.** Пока агент решает конфликт, его Ticket остаётся в работе со своим статусом и не попадает в другую Wave. Ветку берёт один помощник, `src/main/git/rebase.ts`: он только читает файлы rebase, git не запускает. Копия в `src/main/changes/subjects.ts` удалена. Тем же помощником исправлены два соседних места: badge-и gate и PR у Ticket-а (`listWorktrees`) и корни Auto-approval (`readCheckouts`), где агент посреди rebase терял право писать в собственный worktree. До конца rebase статус читается с commit-а, на который указывает ветка, после конца ветка перечитывается. `git am` с конфликтом ветку не теряет: test есть, до исправления он тоже зелёный.
2. **Resolve conflicts.** Прочитанный раньше конфликт остаётся в силе, пока head PR тот же, а GitHub отвечает `UNKNOWN`. Кнопка на месте, PR перечитывается при каждом поиске, пока GitHub не ответит. На новом head прежний ответ ничего не значит: там отказ говорит, что GitHub ещё считает.
3. **git и git-lfs.** Changes запускает git с окружением login shell. То же исправлено у отпечатка зелёного gate (без фильтра badge показывал «gate: no data») и у сигнала о сохранении `docs/product` (сообщение говорило, что файлы не удалось сравнить с main).
4. **Имя ветки.** Одно правило, `src/main/git/branch-name.ts`, для fetch главной ветки, строки о Stable copy и Terminal AI. Fetch называет ветку полностью (`refs/heads/<имя>`), иначе git прочёл бы `+main` как «main с перезаписью».
5. **Подозрения.**
   - `PrInbox.refresh` теперь отвечает, для каких Project-ов чтение не удалось. Клик по последней прочитанной строке после неудачи остаётся: так решено в worfy-pr-follow/01 и записано в `docs/features/projects.md`, skill сам сверяет head. Исправлен случай без строки: такой PR назывался закрытым, теперь отказ говорит, что ответил GitHub.
   - `mergeBase` и поиск базы: git, который не запустился или остановлен по времени, больше не значит «нет ветки» или «нет общего commit-а». Репозиторий показывает слова git.
   - PR из fork-а привязывается к Ticket-у только строкой `PR:`, не именем ветки.

Осталось как есть:

- `worktreeOf` в `src/main/ipc/stories.ts`: посреди rebase в worktree лежит не head PR, и основная папка там вернее.
- `src/main/schedules/run.ts`: ветка удаляется только вместе со своим прежним commit-ом, посреди rebase это безопасно.
- `git bisect` тоже отсоединяет `HEAD`; его ветку никто из читателей не узнаёт.
- По имени ветки, не глядя на fork, ищут PR ещё `src/main/github/prs.ts`, `src/main/acceptance/stable-line.ts`, `src/main/flight-recorder/github.ts`, `src/main/work-track/github.ts`. Это отдельная работа: в их запросах к GitHub нет поля о fork-е.
- Не проверялось: настоящие git-lfs, GitHub с ответом `UNKNOWN` и worfy, открытый из Finder. В test-ах вместо них фильтр-скрипт в отдельной папке и подставленный `gh`.
