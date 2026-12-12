# 237 — Красный `main`: `harness-hook-stdin` на Node 24.23.0 — `session-start.mjs` без stdin завершается по сигналу

Type: bug
Status: claimed 2026-12-12T15:38Z
Blocked by: None — can start immediately
Source: Orchestrator 2026-12-12. Push run-ы на `main` 48983486392 (d00e3d704), 48984574694 (6de872387) и 48985641278
(fba887ba7), job `macos-tests (2/3)`: падают одни и те же два test-а. Последний зелёный push run с этим job-ом —
48970305434 (068730eae).

Кто: агент. Глубина review — `medium`.

## Что происходит

- `test/contract/harness-hook-stdin.test.ts:231` («session-start.mjs takes an ignored stdin for no input, at once») и
  `:246` («… takes a stdin it cannot read for no input, at once») падают на `expect(await closeOf(child)).toBe(0)` с
  `expected null to be +0`: процесс hook-а закрылся без exit code, то есть по сигналу. Файл test-а целиком идёт ~8.5 s,
  то есть процесс умирает быстро, а не по timeout-у.
- Остальные 16 test-ов файла зелёные, в том числе те, где stdin — открытый pipe.
- Код hook-ов и test не менялись с 2026-12-09 (#2834). Изменился runner: в зелёном run-е образ macos-26-arm64
  `20261130.0538.1` и `node: v24.22.3`, в красных — `20261207.0551.1` и `node: v24.23.0`.
  `.github/workflows/ci.yml` ставит `node-version: 24` (плавающая версия), `.nvmrc` — `24`.
- Гипотеза, не вывод: в Node 24.23.0 изменилось поведение дескриптора 0, когда он `ignore` (`/dev/null`) или открыт
  только на запись, и `harness/hooks/hook-stdin.mjs` (или `session-start.mjs`) теперь падает по сигналу.

## Что строить

1. Воспроизвести на Node 24.23.0 (официальный tarball с nodejs.org в `test-results/`, без установки в систему): запуск
   `session-start.mjs` с `stdio: ['ignore', …]` и с дескриптором только на запись. Назвать сигнал и причину в «Итог».
2. Исправить hook так, чтобы на Node 24.22.x и 24.23.0 он без stdin и с нечитаемым stdin сразу шёл дальше без ввода и
   выходил с кодом 0. Test не ослаблять.
3. Если причину в коде за разумное время найти нельзя (это баг Node): закрепить `node-version` в `ci.yml` на
   последней рабочей версии с комментарием, почему, и сказать об этом в «Итог» — это решение Orchestrator-а для
   красного `main`; настоящая правка тогда — отдельный ticket.

## Где в коде

- `harness/hooks/hook-stdin.mjs`, `harness/hooks/session-start.mjs`
- `test/contract/harness-hook-stdin.test.ts` (`:215-260`)
- `.github/workflows/ci.yml` (`setup-node`, `node-version`), `.nvmrc` — только для шага 3

## Готово, когда

- [ ] Причина названа в «Итог» с доказательством (запуск на Node 24.23.0 до и после правки).
- [ ] `test/contract/harness-hook-stdin.test.ts` зелёный на Node 24.23.0 и на Node 24.22.x локально; если правка в
      коде — test, красный до неё на 24.23.0.
- [ ] `ci-ok` PR-а зелёный, и `macos-tests` в нём прогнал `harness-hook-stdin.test.ts`.

## Итог
