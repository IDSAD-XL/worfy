# 526: Silent mode: агент пишет в Workflow folder без вопросов, а проверка следов смотрит в тот репозиторий

Type: task
Status: done 2026-12-28T08:55Z
PR: #3590
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «harness», head `17d054100`

Кто: агент. Глубина review — `high`: hooks Harness, которые отказывают в командах. Номера строк — по этому head.

## Что получает человек

В проекте Silent mode с папкой по умолчанию Autopilot доводит Ticket до конца: Tickets и spec пишутся без отказа. Номер Ticket не попадает в commit проекта ни через `cd "$HOME/…"`, ни
через короткие формы команд, а commit в соседний проект не отклоняется зря.

## Что делаем

1. **[high] Workflow folder по умолчанию закрыта** (`harness/lib/protected-areas.cjs:179-184`, `harness/hooks/guard.mjs:2018-2024`, `src/main/agent/auto-approve/roots.ts`): открыть ровно `projects/<name>/workflow/`. Остальное
   в `projects/<name>/` (Profile, правила, registry) остаётся закрытым; symlink и `..` из этой папки наружу не открывают ничего.
2. **[med] Проверка следов смотрит не в тот репозиторий** (`guard.mjs:930-931`, `:1268`, `:968`): `~`, `$HOME`, переменные той же команды, `pushd`, `/c/…` в Git Bash. Папка, которую нельзя узнать, не означает
   «проверять нечего»: в Silent-проекте — как строгий случай.
3. **[low] Записи команд, которые проверка не видит** (`guard.mjs:1306-1343`): `gh -R o/r pr create`, `gh pr -R o/r create`, `-t'…'`, `git checkout -qb`, `git switch -qc`.
4. **[low] Файл текста, который пишет та же команда** (`guard.mjs:1283-1294`, `:1340-1342`): отказ, как у `gh api`.
5. **[low] Кириллица в имени файла** (`harness/bin/silent-check:215`): `git diff -z`.
6. **[low] `wave-gate ci` и имя workflow с пробелом** (`harness/bin/wave-gate:760`).
7. **[low] Шаблон `case … security)` принят за программу** (`guard.mjs:1251`, `:2168-2170`).
8. **Подозрения, проверить:** `land` и husky в worktree без `node_modules`; `ticket mark` и SSH alias в origin; `project-connect` без `user.name`; `guard.mjs:2356-2365` и главная ветка `release/2.0`; `gh pr merge 5 -R other/repo`.

## Готово, когда

- [ ] Пункт 1: test на `Write`, `mkdir`, `cat >` в этой папке и на отказ для соседних файлов, symlink и `..`; то же для Auto-approval.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-areas.test.sh` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `npx vitest run test/unit/auto-approve-roots.test.ts` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `npx vitest run test/contract/guard-policy-parity.test.ts` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `bash harness/hooks/tests/guard-areas.test.sh` exit 0 · mac - · f6a1e2ccd23e8b7f40f87652117045f5dca86243
  - evidence: review pass · PR #3577 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] Пункты 2–7: test на каждую форму, красный без исправления, и на обычную команду, которая проходит как прежде.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `bash harness/bin/tests/silent-mode.test.sh` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `bash harness/bin/tests/wave-gate-merge.test.sh` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0 · mac - · f6a1e2ccd23e8b7f40f87652117045f5dca86243
  - evidence: test-run pass · `bash harness/bin/tests/skill-blocks-gate.test.sh` exit 0 · mac - · f6a1e2ccd23e8b7f40f87652117045f5dca86243
  - evidence: review pass · PR #3577 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `bash harness/bin/tests/project-connect.test.sh` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · f6a1e2ccd23e8b7f40f87652117045f5dca86243
  - evidence: review pass · PR #3577 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] Пункты 9 и 10: test, красный без исправления, на каждую форму.
  - evidence: test-run pass · `bash harness/bin/tests/ticket-mark.test.sh` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `bash harness/bin/tests/review-history.test.sh` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `bash harness/bin/tests/land-check.test.sh` exit 0 · mac - · d9a92ca4b68a200c38edc11eba9b14bf3edaea05
  - evidence: test-run pass · `npx vitest run test/unit/tickets-place.test.ts` exit 0 · mac - · f6a1e2ccd23e8b7f40f87652117045f5dca86243
  - evidence: review pass · PR #3577 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] CI PR-а зелёный на трёх системах.

## Где в коде

- `harness/hooks/guard.mjs`, `harness/lib/protected-areas.cjs`, `harness/bin/silent-check`, `harness/bin/wave-gate`, `src/main/agent/auto-approve/roots.ts`

## Добавлено из области «seams»

9. **[med] Отметка review и ssh alias** (`harness/bin/ticket:1334`, `harness/bin/review-history:240`; образец `src/main/github/ssh-host.ts:62`): `git@github.com-work:o/r.git`, за которым стоит github.com, принимается, спросив `ssh -G -- <имя>`; имя, начинающееся с `-`, и чужой хост отвергаются.
10. **[med] Guard и `land` понимают `worktree.base` иначе, чем worfy** (`guard.mjs:2356-2365`, `:2461`; `harness/lib/tickets-place.cjs:42-48`; `harness/bin/land:2365-2373`): одна функция по правилу `mainRefs` (`harness/lib/workflow-move.cjs:234`) для `feature/main`, `refs/heads/develop`, `origin/HEAD`. Push агента
    в эту ветку отклоняется.

## Итог

Агент пишет Tickets и spec в Workflow folder по умолчанию без отказа. Проверка следов смотрит в тот репозиторий, куда команда пишет.

1. **Workflow folder.** Открыто ровно `<Harness home>/projects/<name>/workflow/`: и в guard, и в Auto-approval. Каждое имя пути судится отдельно: как написано, по ссылкам и с `..`. Поэтому ссылка, `..`, `{a,../b}` и `*` наружу ничего не
   открывают, как и ссылка на файл, которого ещё нет. Удалить или перенести саму папку нельзя, `.git/hooks` и `.git/config` в ней закрыты. В Auto-approval запись туда идёт к человеку, как в любую другую Workflow folder: политика не знает,
   чей это Project.
2. **Папка команды.** `cd`, `pushd`, `popd`, `cd -` и `git -C` читаются с `~`, `$HOME`, `$PWD` и переменными команды; `cd` внутри `( … )` кончается вместе со скобками. Если папку узнать нельзя или её ещё нет, проверяется и Project самой Session.
3. **Короткие формы.** `-R` до и после подкоманды, слитные опции `gh pr` и `git checkout`/`switch`, `gh pr new`, `close` и `reopen` с комментарием. Репозиторий из `-R` или адреса PR решает, чьи правила действуют.
4. **Файл текста.** Файл, который могла записать та же команда, отклоняется. Here-document через `cat` или `tee` проходит: его текст guard читает сам.
5. **Имена файлов** читаются как есть, без экранирования git.
6. **`wave-gate ci`** берёт имя workflow вместе с кавычками или `\`.
7. **`case`.** Шаблоны не программы, команды после них судятся как прежде.
8. **Подозрения.**
   - `gh pr merge 5 -R other/repo`: подтвердилось, `land` спрашивали о PR 5 своего проекта. Теперь отказ.
   - `project-connect` без `user.name`: подтвердилось на git, который знает только email. Имя подставляется; то же в `profile-set` и в переносе между режимами.
   - `land` и husky: подтвердилось. Commit с документами в новом worktree идёт с hooks репозитория, и `commit-msg` от husky 8 падает: файла `.husky/_/husky.sh` там нет. Не исправлено: обходить ли hooks чужого репозитория, решает владелец.
     Место — `harness/bin/land`, `git commit -q -m` в commit-е документов; остальные скрипты Harness берут `--no-verify`.
   - ssh alias и `release/2.0`: пункты 9 и 10.
9. **ssh alias.** Новый `harness/lib/github-remote.cjs` спрашивает `ssh -G -- <имя>`; им пользуются `ticket mark` и `review-history`. Имя с `-` в начале и чужой хост отвергаются.
10. **`worktree.base`.** `baseBranch` в `harness/lib/tickets-place.cjs` читает все формы, которые читает worfy; её зовут и guard, и `land`. Голое `main` теперь `main` из `origin`: раньше `land` отвечал, что ветку узнать нельзя.

**Push в `worktree.base` и Auto-approval Run-а Autopilot.** Доходит до человека: в режиме On push без правила уходит в park. Твёрдого отказа, как у `main`, там нет: Run не передаёт политике `baseBranch`, его передаёт только Schedule. В режиме All
worfy отвечает «да» сам, и ветку держит guard. Строкой это не чинится: `readBaseBranch` отклоняется, когда Profile не читается, и ветку надо искать по remotes. Поэтому не тронуто.

**После review (два reviewer-а, REJECTED, 5 med и 7 low; исправлено всё).**

- **`case`:** `esac` кончает `case` и тогда, когда за ним в той же команде стоит `done`, `fi`, `}` или `else`; всё после него судится.
- **Workflow folder и `cd`:** папка после `( … )`, `popd`, `cd -`, `cd … | cat` и `cd … &` читается как в shell. `cd` может и не сработать, поэтому относительный путь открыт, только если он остаётся в папке из каждого места, где команда побывала.
  `cd ..` в цикле или функции, неизвестная переменная в `cd`, `.*` и `.?` ничего не открывают.
- **PR:** текст из here-document виден и в `gh pr comment`, `edit` и `review` без заголовка.
- **Много репозиториев:** текст проверяется один раз на Project, изменения только там, где они есть, проверки одной папки идут одним запуском. На 22 репозиториях цепочка из пяти команд запускала `silent-check` 92 раза, теперь 2. Отказ советует назвать папку буквально.
- **Skills:** в `step-8-pr-and-ci.md` описание PR пишет одна команда, отправляет следующая. В других skills такого блока нет; test прогоняет через guard каждый блок, который отправляет файл.
- **Ложные отказы:** команда, которая только читает файл (`sed -n`, `awk`, `sort`, `cp файл копия`, `chmod`, `< файл`, `silent-check --file`), больше не мешает; новый worktree и clone не отвечают за файлы папки Session.
- **Остальное:** `cd <silent>/$r` из Full-проекта проверяет `<silent>`; `worktree.base` спрашивается из ближайшей существующей папки, а без ответа `git remote` к именам добавляется имя без первой части; 40 000 скобок и тысячи `pushd` guard не роняют.

**Чего проверка следов не видит:** `--git-dir` и `--work-tree`, `gh issue`, текст tag и merge, `git commit --trailer`, имя в `git push HEAD:<ветка>`, текст из pipe (`git commit -F -`, `echo … | gh pr comment -F -`), из подстановки (`--body "$(cat файл)"`)
и из переменной (`B="…"; gh pr edit 3 --body "$B"`, `git switch -c "$B"`).

**Замечено, не тронуто:** отказ длиннее 64 КБ (путь в сотни тысяч знаков) hook на macOS обрезает, и ответ не читается; так было и до этого ticket-а.

**Не проверено:** настоящий Claude Code (у него может быть свой вопрос о записи в `~/.claude`), Windows и Linux запуском, bash 5.2.
