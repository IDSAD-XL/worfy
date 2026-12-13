# 16 — code-map stale: корневая секция и секция без commit

Type: task
Status: claimed 2026-12-13T05:21Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/code-map.test.sh` — критерии 1 и 2 (extend: после раздела 4, `:102`)

## Где в коде

- `harness/bin/code-map` — `stale` (`:169`), секция без commit (`:172`), корневая секция (`:180`), папка `.` в `put` (`:195`).
- `harness/bin/tests/code-map.test.sh` — helpers `put_desc` (`:48`), `change` (`:52`), `stale_is` (`:54`), раздел 4 (`:102`).
