# 27 — `preflight` находит имя репозитория в пути Windows; `profile --rules` без `rules.md` описан

Type: task
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: audit-2026-12-21-27
Blocked by: 16
Source: [spec.md](../spec.md), раздел «Bin-ы Harness», находки harness-bin-5, harness-bin-4

Кто: агент. Глубина review — `low`. Важность: LOW (обе перечитаны, перекрёстной проверки не было). Во второй Волне:
тот же `harness/bin/tests/preflight.test.sh`, что ticket 16.

## Что происходит

- `harness/bin/preflight:439` — `repo.split("/").pop()`. `repo_root` на Windows приходит из registry с обратными
  слэшами (`harness/bin/profile:240`), поиск `layout.repos.<name>.default_branch` молча не находит имя, и базовая ветка
  берётся из `origin/HEAD`.
- `harness/bin/profile:530` — `--rules` при отсутствующем `rules.md`: сообщение в stderr, пустой stdout, exit 0.
  `rules.md` необязателен (сводка печатает «(no rules.md)», `:563`), но header (`:14`) это не называет, а `--field`
  для отсутствующего поля даёт exit 4.

## Что делаем

1. `preflight:439` — имя последней части пути через `split(/[\\/]/)`.
2. `profile --rules` при отсутствующем `rules.md` — exit 0 и пустой stdout, как сейчас; header (`:14`) называет это
   правило, рядом с exit 4 для `--field`.

## Готово, когда

- [ ] Test: `repo_root` вида `C:\work\worfy` и `layout.repos.worfy.default_branch: dev` — preflight берёт `dev`.
  - evidence: test-run pass · `bash harness/bin/tests/preflight.test.sh` exit 0 · mac - · 322e5a98a244b877c3aa3943d5df7dc86f95bd87
- [ ] Test: `profile --rules` без `rules.md` — exit 0, пустой stdout; header называет это.
  - evidence: test-run pass · `bash harness/bin/tests/profile.test.sh` exit 0 · mac - · 322e5a98a244b877c3aa3943d5df7dc86f95bd87
- [ ] gate fast зелёный.

## Тесты

- `harness/bin/tests/preflight.test.sh` — пункт 1 (extend, рядом с `:131-143`).
- `harness/bin/tests/profile.test.sh` — пункт 2 (extend).

## Где в коде

- `harness/bin/preflight` — имя репозитория из `repo_root`
- `harness/bin/profile` — header, `--rules`
- `harness/bin/tests/preflight.test.sh`, `harness/bin/tests/profile.test.sh` — test-ы

## Итог

- `preflight` берёт имя репозитория как последнюю часть `repo_root` и по `/`, и по `\`: `layout.repos.<name>.default_branch` находится
  и для пути Windows.
- `profile --rules` ведёт себя, как раньше: без `rules.md` — exit 0, пустой stdout, строка в stderr. Header называет это рядом с
  exit 4 для `--field`; поведение теперь держит `profile.test.sh`.
- `harness/profiles/README.md` описывает `--rules` прежней короткой строкой: файл вне «Где в коде».
- gate fast локально не запускался (решение Orchestrator-а): полный набор — `ci-ok`.
