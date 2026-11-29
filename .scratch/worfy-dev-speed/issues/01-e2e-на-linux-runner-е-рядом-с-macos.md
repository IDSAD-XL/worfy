# 01: e2e на Linux runner-е рядом с macOS

Type: task
Status: open
Blocked by: —
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 1; «Откуда», CI; «Ticket-ы», 01; «Риски» («Linux не
ловит то, что ловит macOS», «xvfb даёт свои flaky»)

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: job CI). Платформенный PR (workflow CI): Windows
verdict — job `windows / full-suite` того же run-а (ADR-0083).

## Что сделать

`macos-e2e` — critical path в 81 % code run-ов PR, macOS runner-ов 5 на весь план, очередь до 45 % job-ов дольше 10 min.
Linux runner-ы очереди не имеют. Этот Ticket ставит весь набор e2e на Linux рядом с macOS, не трогая `ci-ok`, чтобы
02 включил его по числам.

1. Job `linux-e2e (<i>/<n>)` в `.github/workflows/ci.yml` на `ubuntu-26.04` (как остальные Linux job-ы): условие то же,
   что у `macos-e2e` (вывод `expect` job-а `changes`), spec-файлы — тот же вывод `e2e-files`, shard-ы —
   `scripts/e2e-shard.mjs` по `test/e2e/timings.json`; число shard-ов — новый вывод `linux-e2e-shards` (Linux runner-ов
   хватает: начать с 4, выбрать по длине shard-а ≤ 8 min).
2. Запуск под `xvfb-run -a pnpm test:e2e <files>`; системные пакеты Electron на Ubuntu (xvfb, libgtk-3, libnss3,
   libasound2 и что потребует первый run) — шагом установки; время шага — в «Итог».
3. Четыре шага кэша Electron — те же, что у остальных job-ов, которые запускают Electron (шапка `ci.yml`, «The Electron
   binary»); `test/contract/ci-workflow.test.ts` уже сверяет эти шаги между job-ами — добавить `linux-e2e` в его список.
4. `linux-e2e` не входит в `needs` и в решение `ci-ok` (`scripts/ci-ok.mjs`): красный Linux не держит merge.
5. Spec-и, которые проверяют только macOS (Dock, `setActivationPolicy`, меню приложения, уведомления, `.app`), —
   `test.skip(process.platform === 'linux', '<причина>')` по образцу уже существующих проверок платформы в
   `test/e2e/` (14 файлов с `darwin`), и одна таблица `test/e2e/platform-only.json` (`spec`, `test`, `platforms`,
   `reason`), которую читает contract test. Никакой spec не выпадает молча.
6. Первые run-ы на PR этого Ticket-а: каждый spec, красный на Linux и зелёный на macOS и Windows, — разобрать:
   починить различие (путь, шрифт, размер окна, модификатор клавиш) или занести в таблицу п. 5 с причиной. Timeout-ы
   не поднимать (правило проекта: единый множитель, `rules.md` Profile-а).
7. Шапка `ci.yml`: абзац о `linux-e2e` (что, где, почему не в `ci-ok`, кто включит).

## Где в коде

- `.github/workflows/ci.yml` (job `changes` — `:133`, `macos-e2e` — `:365`, `ci-ok` — `:607`; шапка `:1-100`)
- `scripts/ci-scope.mjs` (выводы `expect`, `e2e-files`, `macos-e2e-shards`), `scripts/e2e-shard.mjs`,
  `test/e2e/timings.json`
- `scripts/ci-ok.mjs`
- `test/contract/ci-workflow.test.ts`, `test/contract/ci-scope-e2e.test.ts`, `test/unit/e2e-shard.test.ts`
- `playwright.config.ts` (`E2E_WORKERS`, `:68`), `test/e2e/*.spec.ts` (только пометки п. 5 и исправления п. 6)
- новая таблица `test/e2e/platform-only.json`

## Готово, когда

- [ ] Job `linux-e2e` есть, идёт по тому же условию и тем же spec-ам, что `macos-e2e`, и не входит в `ci-ok`;
      `test/contract/ci-workflow.test.ts` это проверяет (и равенство четырёх шагов кэша Electron) — красный до правки,
      `pnpm test -- test/contract/ci-workflow.test.ts` exit 0 после.
- [ ] `test/contract/ci-scope-e2e.test.ts`: вывод `linux-e2e-shards` для «все spec-и», «два spec-а», «только документы»
      (0) — exit 0.
- [ ] Contract test: каждый spec-файл `test/e2e/` либо идёт на Linux целиком, либо его test-ы названы в
      `test/e2e/platform-only.json` с причиной; лишняя запись таблицы (нет такого test-а) — красный — exit 0.
- [ ] Run CI этого PR (последний head): все shard-ы `linux-e2e` зелёные; длина самого долгого shard-а вместе с
      установкой — число в «Итог», цель ≤ 8 min; ссылка на run.
- [ ] Таблица в «Итог»: spec-и, красные только на Linux, — причина и что сделано (починено / в `platform-only.json`).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.

## Итог
