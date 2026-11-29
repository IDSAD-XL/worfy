# 02: e2e на Linux решает `ci-ok`; macOS на PR — smoke и пути macOS

Type: task
Status: open
Blocked by: 01
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 1; «Цель и числа» (медиана ≤ 15 min, macOS — critical
path ≤ 20 %); «Ticket-ы», 02; «Риски» («Linux не ловит то, что ловит macOS»)

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: условие `ci-ok`). Платформенный PR (workflow CI).

## Что сделать

Начинать, когда у `linux-e2e` (Ticket 01) не меньше 20 run-ов на PR и push в `main` после merge 01.

1. **Замер до переключения.** По GitHub API (`gh api repos/IDSAD-XL/worfy/actions/runs/<id>/jobs`): для run-ов, где шли
   и `linux-e2e`, и `macos-e2e`, — доля зелёных у каждого, медиана самого долгого shard-а (с очередью), flaky-признак
   (тот же job на той же SHA прошёл в другой попытке). Порог: Linux зелёный в ≥ 95 % run-ов, где зелёный macOS; иначе —
   причины в «Итог», flaky — в Quarantine по общему правилу, и переключение ждёт.
2. **`ci-ok` ждёт `linux-e2e`.** Добавить в `needs` и в `scripts/ci-ok.mjs`.
3. **`macos-e2e` на PR — меньше.**
   - Smoke набор: один shard, список spec-ов в `scripts/e2e-specs.table.json` (или рядом, одно место): запуск
     приложения и первое окно, меню приложения, Dock, уведомления, упаковка-зависимые spec-и из
     `test/e2e/platform-only.json` (Ticket 01) — цель ≤ 7 min (медиана shard-а «e2e по путям» сейчас 6,8 min).
   - Плюс spec-и путей macOS: diff задел путь, который `scripts/ci-scope.mjs` уже считает путём macOS (правило
     worfy-throughput 61), — эти spec-и тоже на macOS.
   - PR без кода приложения — `macos-e2e` не идёт, как сейчас.
4. **Push в `main`** — полный `macos-e2e` в трёх shard-ах, как сейчас; красный — правило красного `main`
   (`rules-merge.md` Profile-а).
5. `windows-e2e` идёт, когда идёт `linux-e2e`, на тех же spec-ах (сейчас — «whenever macos-e2e runs»).
6. Шапка `ci.yml` и абзац о macOS-runner-ах («a pull request asks for at most 4 of them») — переписать по новому
   правилу.
7. ADR-0083: dated Amendment — `ci-ok` на PR ждёт `linux-e2e`; macOS e2e на PR — smoke и пути macOS, полный — на push в
   `main` (бриф называет этот Amendment, правило implementer-а 2026-11-12).
8. Feature page, которая описывает job-ы CI (`docs/features/gate-and-github.md`, найти при claim), — те же факты.

## Где в коде

- `.github/workflows/ci.yml` (`changes`, `macos-e2e`, `windows-e2e`, `ci-ok`; шапка)
- `scripts/ci-scope.mjs`, `scripts/e2e-specs.table.json`, `scripts/e2e-shard.mjs`, `scripts/ci-ok.mjs`
- `test/contract/ci-workflow.test.ts`, `test/contract/ci-scope-e2e.test.ts`; test `scripts/ci-ok.mjs` (найти при claim: `grep -rl ci-ok.mjs test/`)
- `docs/adr/0083-ci-ok-on-every-pr-is-the-merge-condition.md` (Amendment)
- `docs/features/gate-and-github.md`

## Готово, когда

- [ ] Замер п. 1 в «Итог»: число run-ов (≥ 20), доля зелёных Linux против macOS (≥ 95 %), медиана самого долгого
      shard-а `linux-e2e` и `macos-e2e` с очередью; команда, которая дала числа.
- [ ] `test/contract/ci-workflow.test.ts`: `linux-e2e` в `needs` `ci-ok`; `macos-e2e` на PR получает smoke набор и
      spec-и путей macOS, на push — все spec-и; `windows-e2e` — по условию `linux-e2e` — красный до правки, exit 0
      после.
- [ ] `test/contract/ci-scope-e2e.test.ts`: diff только в приложении → Linux все выбранные spec-и, macOS — smoke; diff в
      пути macOS → macOS ещё и spec-и этого пути; только документы → ни одного e2e job-а — exit 0.
- [ ] Test `scripts/ci-ok.mjs`: красный `linux-e2e` → `ci-ok` красный; `linux-e2e` skipped на PR без кода →
      `ci-ok` зелёный — exit 0.
- [ ] Run CI этого PR с кодом (последний head): wall time попытки ≤ 15 min, critical path — не macOS job; ссылка на run
      и числа в «Итог». Медиана по окну после merge — Ticket 09.
- [ ] ADR-0083 Amendment и feature page называют новое правило; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0;
      `ci-ok` зелёный на head PR, включая Windows verdict.

## Итог
