# 15 — evidence-check проверяет файл, который был symlink-ом

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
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
  - evidence: test-run pass · `bash harness/bin/tests/evidence-check.test.sh` exit 0 without the mutant, exit 1 with the mutant without st !== "T" (evidence-check:841) · mac - · 07a5cb6a99e80bd365d20ae114ebb2d5e5f1c481
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/evidence-check.test.sh` exit 0, passed 241, failed 0 · mac - · 07a5cb6a99e80bd365d20ae114ebb2d5e5f1c481
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/evidence-check.test.sh` — критерии 1 и 2 (extend: после раздела 6, `:251`)

## Где в коде

- `harness/bin/evidence-check` — список изменённых файлов (`:832`), фильтр статусов (`:841`).
- `harness/bin/tests/evidence-check.test.sh` — раздел 6 (`:251`), чистая ветка `$C` (`:312`), stand-in домашний путь `$MAC_PATH` (`:42`).

## Итог

- Код верен: правки в `harness/bin/evidence-check` нет, PR добавляет только test.
- Новый test `harness/bin/tests/evidence-check.test.sh:342-360` — после раздела 6, в своём временном репозитории
  `$T/typechange`: в базе запись режима `120000` (symlink) в `.scratch/ep/issues/01-link.md`, на ветке на её месте
  обычный файл с `$MAC_PATH`. Test требует статус `T` в `git diff --name-status`, exit 1, finding
  `.scratch/ep/issues/01-link.md:1: home-path: jd…(4)` и что значение не напечатано целиком.
- Обе записи индекса пишет `git update-index --cacheinfo`, без `ln -s`: случай идёт и в Git Bash на Windows без
  symlink-ов, пропуск не нужен (пропуск раздела 7 не понадобился).
- Mutant-ы: «убрать `st !== "T"`» (`evidence-check:841`) — exit 1, красный один новый test (`ok (0 files)`);
  «`st !== "T"` → `st !== "D"`» — exit 1, красный; «файл `T` читается целиком, как новый» (`:855`) — exit 0,
  выжил: у файла, который был symlink-ом, все строки новые, чтение целиком находит то же. Без mutant-ов — exit 0,
  passed 241, failed 0.
