# 12: e2e на Linux runner-е — только если `windows-e2e` не уложился в 15 min

Type: task
Status: open
Blocked by: 10
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 1 и 9 (вердикт critic-а); «Ticket-ы», 12;
[critic 2026-11-29](../../../docs/product/critic/worfy-dev-speed-2026-11-29.md), возражение 2 и «Alternative»

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: job CI и `ci-ok`). Платформенный PR (workflow CI).

## Что сделать

**Начинать только по строке «Ticket 12: start» в «Итоге» Ticket-а 10**: медиана code run-а CI на PR после Ticket-а 01
выше 15 min, и critical path — `windows-e2e`. Строка «Ticket 12: not needed» — Orchestrator снимает этот Ticket после
приёмки (11). Почему не сразу: `windows-e2e` уже гоняет те же spec-и без очереди и входит в `ci-ok`, а Linux-сборки
приложения нет (`electron-builder.yml` — только `mac:` и `win:`); третий прогон того же набора стоит job-ов из общего
пула 20 Linux и Windows job-ов и новых flaky под xvfb (critic, возражение 2).

1. Job `linux-e2e (<i>/<n>)` в `.github/workflows/ci.yml` на `ubuntu-26.04`: условие и spec-файлы — как у
   `windows-e2e` (выводы `expect` и `e2e-files` job-а `changes`); shard-ы — `scripts/e2e-shard.mjs`; запуск под
   `xvfb-run -a pnpm test:e2e <files>`; системные пакеты Electron — шагом установки; четыре шага кэша Electron — те же,
   что у остальных job-ов, которые запускают Electron (шапка `ci.yml`, «The Electron binary»).
2. Сначала вне `ci-ok` (`scripts/ci-ok.mjs` его не ждёт), не меньше 20 run-ов; spec-и только для macOS или Windows —
   `test.skip(process.platform === 'linux', '<причина>')` и одна таблица `test/e2e/platform-only.json`, которую читает
   contract test.
3. После 20 run-ов с долей зелёных ≥ 95 % (там, где зелёный `windows-e2e`): `ci-ok` ждёт `linux-e2e`, а `windows-e2e` на
   PR — меньше (smoke и пути Windows, как macOS в Ticket-е 01); полный `windows-e2e` — на push в `main`. Это меняет
   решение владельца 2026-10-27/28 «Windows full на каждом PR»: перед п. 3 — вопрос владельцу с числами п. 2.
4. ADR-0083 — Amendment (бриф называет его); шапка `ci.yml`; feature page о job-ах CI.

## Где в коде

- `.github/workflows/ci.yml` (`changes` `:133`, `windows-e2e` `:530`, `ci-ok` `:607`; шапка)
- `scripts/ci-scope.mjs`, `scripts/e2e-shard.mjs`, `scripts/ci-ok.mjs`, `test/e2e/timings.json`
- `test/contract/ci-workflow.test.ts`, `test/contract/ci-scope-e2e.test.ts`
- `test/e2e/*.spec.ts` (только пометки платформы), новая `test/e2e/platform-only.json`
- `docs/adr/0083-ci-ok-on-every-pr-is-the-merge-condition.md`, `docs/features/gate-and-github.md`

## Готово, когда

- [ ] «Итог» Ticket-а 10 говорит «Ticket 12: start» — ссылка на строку.
- [ ] `test/contract/ci-workflow.test.ts`: `linux-e2e` есть, четыре шага кэша Electron те же, что у других job-ов, до
      п. 3 он не в `ci-ok` — красный до правки, exit 0 после.
- [ ] Contract test: каждый spec-файл либо идёт на Linux, либо его test-ы названы в `test/e2e/platform-only.json` с
      причиной; запись о несуществующем test-е — красный — exit 0.
- [ ] Замер 20 run-ов в «Итог»: доля зелёных Linux против Windows, медиана самого долгого shard-а обоих.
- [ ] Решение владельца по п. 3 записано в «Итог»; если «да» — `ci-workflow.test.ts` проверяет новое условие `ci-ok`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.

## Итог
