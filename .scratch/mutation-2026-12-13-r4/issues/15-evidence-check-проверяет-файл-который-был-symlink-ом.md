# 15 — evidence-check проверяет файл, который был symlink-ом

Type: task
Status: claimed 2026-12-13T05:21Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M14

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` скрипт Harness `harness/bin/evidence-check --changed` ищет личные данные (домашние пути,
имена хостов, token-ы) в файлах корня tickets (`.scratch`), изменённых относительно базы. Список файлов —
`git diff --name-status` (`:832`) и неотслеживаемые файлы; `:841` пропускает всё, кроме добавленных (`A`),
изменённых (`M`) и сменивших тип (`T`, например symlink стал обычным файлом):
`if (st !== "A" && st !== "M" && st !== "T") continue`.

Выживший mutant: убрано `st !== "T"`. Test-ы остаются зелёными: в разделе 6 `harness/bin/tests/evidence-check.test.sh`
(`:251`) нет файла, который сменил тип. С таким кодом symlink в корне tickets, заменённый обычным файлом с домашним
путём или token-ом, проходит проверку, и личные данные уходят в PR.

## Что делаем

Добавить test в `harness/bin/tests/evidence-check.test.sh`, после раздела 6 (`:251`), в своём временном репозитории
(как `$C`, `:312`, чтобы не менять число findings раздела 6): в базовом commit в `.scratch/ep/issues/` лежит symlink
(запись режима `120000`; на Windows без symlink-ов её можно создать через `git update-index --add --cacheinfo
120000,<blob>,<path>`), в ветке на его месте обычный файл со stand-in домашним путём test-а (`$MAC_PATH`) → `evidence-check
--changed` exit 1, finding с правилом `home-path` и путём этого файла.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новый test в `harness/bin/tests/evidence-check.test.sh`: с mutant-ом «убрать `st !== "T"`»
      (`harness/bin/evidence-check:841`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает файл (`bash harness/bin/tests/evidence-check.test.sh`), снимает mutant
      (`git checkout -- harness/bin/evidence-check`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/evidence-check.test.sh` — критерии 1 и 2 (extend: после раздела 6, `:251`)

## Где в коде

- `harness/bin/evidence-check` — список изменённых файлов (`:832`), фильтр статусов (`:841`).
- `harness/bin/tests/evidence-check.test.sh` — раздел 6 (`:251`), чистая ветка `$C` (`:312`), stand-in домашний путь `$MAC_PATH` (`:42`).
