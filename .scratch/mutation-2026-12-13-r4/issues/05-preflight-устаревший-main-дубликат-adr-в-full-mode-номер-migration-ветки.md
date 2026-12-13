# 05 — preflight: устаревший main, дубликат ADR в Full mode, номер migration ветки

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r4/05
Blocked by: —
Source: [spec.md](../spec.md), разделы «Выжившие — HIGH» и «Выжившие — MED», находки H5, H6 и M9

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7e9837745` скрипт Harness `harness/bin/preflight` перед началом работы Session проверяет репозиторий и
печатает вердикт `GO` или `BLOCKED: <причина>` (exit 1). Три проверки не защищены test-ами
(`harness/bin/tests/preflight.test.sh`):

- `:583` (`checkMain`, с `:556`) — локальный main позади базы (`origin/main`), и Session работает прямо на ветке main:
  `block(working on a stale main (behind by N))`.
- `:668` (`checkAdr`, с `:661`) — в Full mode на базе два файла ADR с одним номером: `block(duplicate ADR … on
  origin/main)`. Test-ом проверен только Silent mode (`preflight.test.sh:146`, раздел 4d).
- `:733` (`checkMigrations`, с `:695`) — следующий номер migration по локальному journal уже взят в другой ветке:
  `brMax >= next` → предупреждение `! migration number NNNN taken in <ветка> — …`.

Три выживших mutant-а, test-ы остаются зелёными:

- H5 — убрано `block(working on a stale main …)` (`:583`): Session на устаревшем main получает GO и строит работу на
  старом коде; конфликты всплывают только при merge.
- H6 — убрано `block(duplicate ADR … on origin/main)` (`:668`): дубликат номера ADR на базе проходит с GO, и следующий
  ADR получает номер, который уже не однозначен.
- M9 — `brMax >= next` → `brMax > next` (`:733`): когда ветка взяла ровно следующий номер migration, предупреждения
  нет; после merge одна из двух migration с этим номером молча не применяется.

## Что делаем

Добавить test-ы в `harness/bin/tests/preflight.test.sh` (helpers `ok`/`bad`, запуск `node "$PF" --no-fetch`):

1. Рядом с проектом `reg` (`:56`) или в своей копии: локальный main позади `origin/main` (commit в origin из второго
   clone, `git fetch`), работа на ветке main → последняя строка `BLOCKED: working on a stale main (behind by 1)`,
   exit 1.
2. Рядом с разделом 4h (`:220`), проект Full mode с `numbering.adr`: на `origin/main` лежат `docs/adr/0005-a.md` и
   `docs/adr/0005-b.md` → последняя строка начинается с `BLOCKED: duplicate ADR 0005 on origin/main`, exit 1.
3. Рядом с проверкой migration раздела 4h (`:255`): локальный journal с последним idx 2, в другой ветке journal с idx 3
   → строка `! migration number 0003 taken in <ветка> — …`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новые test-ы в `harness/bin/tests/preflight.test.sh` убивают каждый свой mutant: «убрать
      `block(working on a stale main …)`» (`harness/bin/preflight:583`), «убрать `block(duplicate ADR … on …)`»
      (`:668`) и «`brMax >= next` → `brMax > next`» (`:733`). Исполнитель ставит каждый mutant отдельно в своём
      worktree, запускает файл (`bash harness/bin/tests/preflight.test.sh`), снимает mutant
      (`git checkout -- harness/bin/preflight`) и записывает exit code каждого из трёх прогонов с mutant-ом (не 0) и
      прогона без mutant-а (0) как evidence.
  - evidence: test-run pass · `bash harness/bin/tests/preflight.test.sh` exit 1 with mutant H5 (block of a stale main removed, preflight:583), exit 1 with H6 (block of a duplicate ADR on the base removed, :668), exit 1 with M9 (brMax >= next to brMax > next, :733), exit 0 without a mutant (58 passed) · mac - · d2235ad7a7a0718e02f42e9f65a39a970dce4779
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/preflight.test.sh` exit 0, 58 passed, 0 failed; the diff only adds section 4h2, no existing line changed · mac - · d2235ad7a7a0718e02f42e9f65a39a970dce4779
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/preflight.test.sh` — критерии 1 и 2 (extend: рядом с проектом `reg`, `:56`, и разделом 4h, `:220`)

## Где в коде

- `harness/bin/preflight` — `checkMain` (`:556`), устаревший main (`:583`), `checkAdr` (`:661`), дубликат ADR (`:668`), `checkMigrations` (`:695`), номер в ветке (`:733`).
- `harness/bin/tests/preflight.test.sh` — проект `reg` (`:56`), раздел 4d (`:146`), раздел 4h (`:220`), проверка migration (`:255`).

## Итог

- Новый раздел 4h2 в `harness/bin/tests/preflight.test.sh:268` — три проекта Full mode со своим origin в локальном
  bare-репозитории:
  - `:275` — устаревший main: второй clone пушит commit, первый делает `git fetch` и работает на самой ветке main →
    последняя строка `BLOCKED: working on a stale main (behind by 1)`, exit 1 (`:284`). Контрольный случай (`:287`):
    то же дерево на ветке `work` → только предупреждение `! main is behind origin/main by 1 — …` и GO.
  - `:291` — на `origin/main` лежат `docs/adr/0005-a.md` и `docs/adr/0005-b.md` → последняя строка начинается с
    `BLOCKED: duplicate ADR 0005 on origin/main`, exit 1 (`:307`).
  - тот же прогон: локальный journal кончается на idx 2, ветка `origin/feat/m` взяла idx 3 → строка
    `! migration number 0003 taken in origin/feat/m — a rebase will not free it: …` (`:311`).
- Код верен и сейчас: правки в `harness/bin/preflight` нет. Существующие test-ы файла не тронуты.
- Mutant-ы в своём worktree (каждый снят `git checkout -- harness/bin/preflight`): H5 — убран
  `block(working on a stale main …)` — exit 1; H6 — убран `block(duplicate ADR … on …)` — exit 1; M9 —
  `brMax >= next` → `brMax > next` — exit 1; дополнительный — `if (BRANCH === MAIN)` → `if (true)` — exit 1
  (красный контрольный случай на ветке `work`). Без mutant-а — exit 0, 58 test-ов.
