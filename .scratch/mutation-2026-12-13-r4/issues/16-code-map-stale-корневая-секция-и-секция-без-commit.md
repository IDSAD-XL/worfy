# 16 — code-map stale: корневая секция и секция без commit

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r4/16
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M15 и M16

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` скрипт Harness `harness/bin/code-map` хранит карту кода проекта: по секции на папку
(`## <папка>`, строка `commit: <hash>`, описание). `code-map stale` (`:169`) печатает папки, описание которых устарело:

- `:172` — у секции нет строки `commit:`: она устаревшая (и stderr просит описать её заново).
- `:180` — папка устарела, если после её commit-а изменился файл в ней; корневая секция `.` (`put .`, `:195`) —
  если изменился любой файл: `files.some((f) => s.folder === "." || f === s.folder || f.startsWith(s.folder + "/"))`.

Два выживших mutant-а, test-ы остаются зелёными: test-ы `harness/bin/tests/code-map.test.sh` (раздел 4, `:102`) берут
только папки `src/a`, `src/ab`, `src/b`, и у каждой секции есть commit.

- M15 — убрано `s.folder === "."` (`:180`): описание корня проекта никогда не устаревает; Scout и агенты читают
  старое описание как верное.
- M16 — секция без commit не попадает в список (`:172`): секция, которую написали руками или испортили, остаётся
  «свежей» навсегда.

## Что делаем

Добавить test-ы в `harness/bin/tests/code-map.test.sh` (helpers `put_desc`, `change`, `stale_is`), после раздела 4
(`:102`):

1. `put_desc .` с описанием, потом `change` файла в любой папке → `stale` печатает `.` (вместе с прочими устаревшими
   папками, в порядке карты).
2. Карта, в которой у секции `## src` нет строки `commit:` → `stale` печатает `src`, stderr называет «has no commit
   line».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новые test-ы в `harness/bin/tests/code-map.test.sh` убивают каждый свой mutant: «убрать `s.folder === "."`»
      (`harness/bin/code-map:180`) и «не добавлять секцию без commit в список» (`:172`). Исполнитель ставит каждый
      mutant отдельно в своём worktree, запускает файл (`bash harness/bin/tests/code-map.test.sh`), снимает mutant
      (`git checkout -- harness/bin/code-map`) и записывает exit code каждого из двух прогонов с mutant-ом (не 0) и
      прогона без mutant-а (0) как evidence.
  - evidence: test-run pass · `bash harness/bin/tests/code-map.test.sh` exit 1 with mutant M15 (s.folder === "." removed, code-map:180), exit 1 with mutant M16 (no push of a section with no commit, code-map:173), exit 0 without a mutant · mac - · 124b7b76b47139d1fbe0d8e39945da4918a939e3
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/code-map.test.sh` exit 0, passed 48 failed 0; diff only adds section 4a and two header lines · mac - · 124b7b76b47139d1fbe0d8e39945da4918a939e3
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 124b7b76b47139d1fbe0d8e39945da4918a939e3

## Тесты

- `harness/bin/tests/code-map.test.sh` — критерии 1 и 2 (extend: после раздела 4, `:102`)

## Где в коде

- `harness/bin/code-map` — `stale` (`:169`), секция без commit (`:172`), корневая секция (`:180`), папка `.` в `put` (`:195`).
- `harness/bin/tests/code-map.test.sh` — helpers `put_desc` (`:48`), `change` (`:52`), `stale_is` (`:54`), раздел 4 (`:102`).

## Итог

В `harness/bin/tests/code-map.test.sh` добавлен раздел 4a, сразу после раздела 4. Он сохраняет карту, проверяет
два случая и возвращает карту как была, поэтому разделы 5–11 видят те же секции `src/a`, `src/ab`, `src/b`:

- `put .`, затем commit в `docs/` (у этой папки нет своей секции) → `stale` печатает `.`, `src/a`, `src/ab` в
  порядке карты. Сразу после `put .` корень не устаревший.
- секция `## src` без строки `commit:`, дописанная в карту руками → `stale` печатает её последней, stderr говорит
  `section src has no commit line`.

Код `harness/bin/code-map` верен и не менялся. Mutant-ы, каждый поставлен отдельно и снят `git checkout`:

- M15, убрано `s.folder === "."` (`code-map:180`) — файл красный (exit 1), падает «a commit in docs/ makes the
  root section . stale».
- M16, убрано `stale.push(s.folder)` у секции без commit (`code-map:173`) — exit 1, падает «a section with no
  commit line is stale».
- третий, корень всегда устаревший — exit 1, падает «right after put . the root is not stale».

Без mutant-а — exit 0, passed 48, failed 0.
