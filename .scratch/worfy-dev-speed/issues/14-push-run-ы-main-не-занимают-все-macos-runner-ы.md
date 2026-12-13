# 14: Push run-ы `main` не занимают все macOS runner-ы — PR не ждёт macOS в очереди, красный `main` виден за минуты

Type: task
Status: open
Blocked by: —
Source: [Ticket 10](10-повторный-замер.md), «Итог», метрики «Доля code run-ов PR, где macOS job — critical path» (39.5 %
при цели ≤ 20 %), «Merge-и с кодом поверх красного push-run-а, больше всего в одном эпизоде» (15 при цели ≤ 1) и «Часы
красного `main` в неделю» (14.52 h); [spec.md](../spec.md), «Цель и числа», «Риски» («macOS-регрессия видна только
после merge»)

Кто: агент. Глубина review — `medium`. Платформенный PR (workflow CI): Windows verdict до merge (ADR-0056). Общий файл
`.github/workflows/ci.yml` с Ticket-ом 13: Wave после него или вместе по правилу общих файлов.

## Что сделать

Бесплатный план GitHub даёт 5 macOS job-ов одновременно; push в `main` просит 8 macOS job-ов (3 `macos-tests`, 3
`macos-e2e`, `macos-package`, macOS-часть `harness-standalone` — шапка `ci.yml`). В окне Ticket-а 10 (2026-11-30 …
12-07) влито около 183 PR с кодом (364 merged PR, из них 49.7 % — documents PR), то есть около 1460 macOS job-ов только на
push. Очередь видна в run-ах:

- push run 47429696673 создан 2026-12-04 21:33Z, его `macos-e2e (1/3)` стартовал в 01:50Z — 4 h 17 min в очереди — и
  кончился красным в 02:14Z; шесть push run-ов подряд (до 47511646109) кончились красным `macos-e2e`, а с 22:10Z до
  14:42Z следующего дня влито 37 PR с кодом (`git log --first-parent`): `land` ждёт только стадию `lint-typecheck` и
  `linux-tests` (Ticket 05), а она проходит за минуты;
- PR run 47104083425 (2026-12-03): `macos-tests (1/1)` ждал runner 15 min, `macos-e2e (3/3)` — 18 min; run кончился на
  50-й минуте, Windows и Linux — к 16-й.

1. **Push в `main` просит macOS не на каждый commit.** Вариант (а): macOS job-ы push-а — в группе `concurrency` без
   `cancel-in-progress`, так что идёт один набор и ждёт только самый новый commit (GitHub заменяет ждущий run новым);
   вердикт нового commit-а покрывает пропущенные. Вариант (б): полный macOS e2e на `main` — по расписанию или раз на
   N commit-ов. В обоих — как `land` находит виновника (`harness/bin/land`, «the culprit»): диапазон commit-ов вместо
   одного, и что видит строка `main red since …`. Выбор, его цена (насколько позже приходит macOS-вердикт одного
   commit-а) — в «Итог».
2. Contract test на новое условие; шапка `ci.yml`; Amendment ADR-0083 (номер и форму называет бриф); feature page о
   job-ах CI.
3. **Замер через 7 дней после merge**: `node scripts/dev-speed.mjs` за неделю — доля macOS как critical path, медиана
   ожидания macOS job-а push-а до старта, merge-и с кодом поверх красного push-run-а (наибольшее в одном эпизоде), часы
   красного `main`. Если merge-ей поверх красного всё ещё больше 1 на эпизод — в «Итог» вопрос владельцу: добавить
   `macos-e2e` в `workflow.main_stage_jobs` (`land` уже читает любой список job-ов; цена — темп merge-ей с кодом не
   выше одного на полный macOS e2e push-а); это меняет решение владельца 2026-11-29, 11 (Q2 (б)).

## Где в коде

- `.github/workflows/ci.yml` (`concurrency`, `macos-tests`, `macos-e2e`, `macos-package`, `harness-standalone`, `ci-ok`;
  шапка)
- `scripts/ci-scope.mjs`, `scripts/ci-ok.mjs`
- `harness/bin/land` (чтение push run-ов и виновника), `harness/bin/tests/land-stage.test.sh`
- `test/contract/ci-workflow.test.ts`
- `docs/adr/0083-ci-ok-on-every-pr-is-the-merge-condition.md`, `docs/features/gate-and-github.md`

## Готово, когда

- [ ] `test/contract/ci-workflow.test.ts`: условие п. 1 (группа `concurrency` macOS-части push-а или расписание) — красный
      до правки, exit 0 после.
- [ ] Shell test `land` на новый вид push run-а (пропущенный или отменённый commit между двумя run-ами) — виновник и
      строка `main red since …` верные — exit 0, если правка трогает `land`.
- [ ] Замер п. 3 в «Итог»: доля macOS как critical path ≤ 20 %; медиана ожидания macOS job-а push-а — число; merge-и
      поверх красного push-run-а и часы красного `main` — числа.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.

## Итог
