# 17: PR run видит то, что видит push run `main`

Type: task
Status: open
Blocked by: —
Source: аудит flaky test-ов 2026-12-13 (Orchestrator; 25 красных push run-ов `main` 2026-11-18 … 2026-12-12, код
прочитан на `origin/main` d9356bf99): 10 из 25 — детерминированные поломки, которых PR run не видел; [Ticket
10](10-повторный-замер.md), «Итог», метрика «Часы красного `main` в неделю» — 14.52 h (база 7.7 h), до 15 merge-ей с
кодом поверх красного push run-а в одном эпизоде.

Кто: агент. Глубина review — `medium`. Платформенный PR (workflow CI): Windows verdict до merge (ADR-0056).

## Что сделать

Аудит разделил 25 красных push run-ов `main` так: 10 — детерминированные поломки, которые PR run пропустил; 9 — два
e2e test-а бюджета времени на macOS runner-е (отдельные Ticket-ы); 6 — разовые flaky test-ы. Этот Ticket — про
первую группу: PR run должен прогонять то, что потом прогонит push run. Три случая из аудита и что уже сделано:

1. **Точная версия Node в CI, меняется только через PR.** Сейчас не закреплена: `.nvmrc` — `24`, все шаги
   `actions/setup-node` в `.github/workflows/ci.yml` и `windows-tests.yml` — `node-version: 24`. Node 24.23.0 пришёл
   с образом runner-а, не через PR, и три code push-а `main` подряд 2026-12-12 упали на
   `test/contract/harness-hook-stdin.test.ts` (SIGABRT; починено в worfy-polish 237, `ci.yml` и `.nvmrc` там не
   менялись). Сделать: полная версия в `.nvmrc` (текущая версия runner-а, на которой зелёный весь набор после
   worfy-polish 237), все `setup-node` читают её (`node-version-file: .nvmrc`), новая версия приходит PR-ом
   (Dependabot, если он умеет обновлять `.nvmrc`; иначе расписанный job CI, который открывает PR, или ручной PR —
   выбор и причина в «Итог»). Проверить, что `setup-node` с точной версией не берёт Node из образа runner-а молча (лог шага
   «Setup Node» печатает версию).
2. **e2e spec с проверками ширины и раскладки идёт на macOS и в PR run, если PR его выбирает.** Сейчас `macos-e2e`
   на PR гоняет smoke list `scripts/e2e-specs.table.json`, изменённые spec-и, spec-и, у которых каждый test
   пропускается на Windows, и spec-и macOS путей (`macosE2e` в `scripts/ci-scope.mjs`); остальные выбранные spec-и
   идут только в `windows-e2e`. Так `test/e2e/product-session.spec.ts:565` («a narrow chat column keeps the heading
   on one line…») на PR #2615 (worfy-project-panel 03) прошёл только на Windows, где шрифт уже, и красил `main` на
   каждом macOS run-е до worfy-polish 211. Сделать: список spec-ов, чьи проверки зависят от ширины текста и
   раскладки (размеры окна, `boundingBox`, «на одной строке», видимость сжимаемых chip-ов), в таблице spec-ов (новое
   поле рядом со `smoke`); такой spec, выбранный PR-ом для `windows-e2e`, идёт и в `macos-e2e`. Как отобрать spec-и
   в список и сколько их — в «Итог».
3. **Изменённый или новый unit / contract test идёт в PR run на всех системах push run-а, и не один раз.** Linux и
   Windows уже есть: изменённый test-файл всегда в списке `scripts/affected-tests.mjs` (правило 2). Нет macOS:
   `macos-tests` на PR гоняет только macOS-only файлы (`darwinTestFiles`) и только при macOS пути. Случай аудита —
   `test/contract/harness-install.test.ts:1628` («during an install it waits for the install…», PR #2317,
   worfy-polish 167): на PR зелёный на Linux и Windows, в push run-е висел на macOS, Linux и Windows; revert #2324.
   Причина — гонка в самом test-е, которая под лёгкой нагрузкой PR run-а проходила: 21 повтор локально дал
   зависание (worfy-polish 167, «Итог»). Значит, одной системы мало. Сделать: (а) изменённые и новые test-файлы PR-а
   идут и в `macos-tests` (выход `macos-tests-files` в `ci-scope.mjs`); (б) они же идут несколько раз подряд в одном
   из job-ов PR (vitest `repeats` или повтор списка) — сколько раз и в каком job-е, решает implementer по цене в
   минутах. Проверка: старая версия test-а из #2317 (`git show 6e602a77f`) в таком прогоне красная.
4. **Цена.** На free plan 5 macOS job-ов одновременно (шапка `ci-scope.mjs`). По PR-ам окна Ticket-а 10: у скольких
   PR пп. 2 и 3 добавили бы macOS job или spec-и, сколько минут и как меняется медиана code run-а PR (цель epic-а
   ≤ 15 min). Числа — в «Итог». Если медиана выходит за 15 min — вопрос владельцу с ценой, до merge.
5. Шапки `ci.yml`, `ci-scope.mjs`, `e2e-specs.table.json` (`about`); ADR-0081 (выбор test-ов на PR) — датированный
   Amendment о пп. 2 и 3.

## Где в коде

- `.nvmrc`, `.github/workflows/ci.yml` и `.github/workflows/windows-tests.yml` (шаги `actions/setup-node`, job
  `macos-tests`), `.github/dependabot.yml`
- `scripts/ci-scope.mjs` (`macosE2e`, `e2eSpecs`, выход `macos-tests-files`, шапка)
- `scripts/e2e-specs.table.json` (`smoke` и новое поле spec-ов раскладки)
- `test/contract/ci-workflow.test.ts`, `test/contract/ci-scope-e2e.test.ts`
- `docs/adr/0081-per-pr-linux-ci-shards-and-affected-tests.md` (Amendment)

## Готово, когда

- [ ] Версия Node в CI — одна точная, из `.nvmrc`; ни один шаг `setup-node` не пишет `node-version: 24`;
      `test/contract/ci-workflow.test.ts` проверяет это — красный до правки, exit 0 после; как приходит новая
      версия — в «Итог».
- [ ] PR, который меняет код под `test/e2e/product-session.spec.ts` и не меняет сам spec, получает его в
      `macos-e2e-files` (`ci-scope.mjs`; test красный до правки, зелёный после); список spec-ов раскладки и правило
      отбора — в «Итог».
- [ ] PR с изменённым test-файлом получает его в `macos-tests-files` и в повторный прогон; старый test #2317 в этом
      прогоне красный (запуск и exit code — в «Итог»).
- [ ] Таблица цены п. 4 в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.

## Итог
