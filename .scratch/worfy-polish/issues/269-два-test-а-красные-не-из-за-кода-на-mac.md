# 269 — Два test-а краснеют на Mac не из-за кода: окружение Orchestrator-а и предел времени под нагрузкой

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: worfy-polish/269
Blocked by: —
Source: gate fast PR #3218, 2026-12-22.

Кто: агент. Глубина review — `low`.

## Что происходит

- `test/contract/status-by-app-env.test.ts:182` ждёт, что обычная Session стартует без `WORFY_STATUS_BY_APP`. Test
  наследует `process.env`, а worfy даёт эту переменную Orchestrator-у, и его shell передаёт её gate-у. Каждый gate fast,
  запущенный из Orchestrator-а, красный.
- `test/contract/masking-engine.test.ts:780` ждёт разбора миллиона знаков быстрее 500 мс, умноженных на коэффициент
  машины. Под нагрузкой двух gate сразу получилось 1667 мс при пределе 1500; отдельно test проходит.
- `test/unit/message-input-attach.test.tsx:246`, `:268` и `:299` (добавлено 2026-12-22): на origin/main 30244a222 при
  load average 70 файл красный в 2 прогонах из 3. Helper `attach` ждёт только chip-ы, а blob URL картинки поле создаёт
  позже, в эффекте.
- `test/contract/harness-dependency-cleanup.test.ts:393` (добавлено 2026-12-22, gate fast PR #3217): «Test timed out in
  45000ms».
- `test/contract/harness-evals.test.ts` (добавлено 2026-12-22, gate fast PR #3217): «Hook timed out in 30000ms».
- `test/unit/heavy-user-fixture.test.ts:66` (добавлено 2026-12-22, gate fast PR #3226): «Test timed out in 15000ms».

## Что делаем

1. Первый test убирает из своего окружения переменные, которыми worfy метит свои Session-ы, как это делает
   `test/contract/codex-parity.test.ts` (`MACHINE_VARIABLES`), лучше общим помощником.
2. Второй test проверяет то, что обещает его название, — линейный рост: время на N и на 2N знаков, а не предел в
   миллисекундах. Предел не поднимать.
3. Attachments: сначала проверить компонент. Если chip может остаться без картинки у пользователя, это дефект продукта,
   и правка там; если нет — test ждёт картинку.
4. Test-ы с истёкшим временем: найти, на что уходит время, и убрать лишнюю работу. Предел не поднимать. Если правка
   больше небольшой, факты — в «Итог».

## Готово, когда

- [ ] `WORFY_STATUS_BY_APP=1 WORFY_SESSION_KIND=product` в окружении — первый test зелёный; mutant, который даёт
      переменную обычной Session, по-прежнему красный.
  - evidence: test-run pass · `WORFY_STATUS_BY_APP=1 WORFY_SESSION_KIND=product node scripts/vitest-electron.mjs test/contract/status-by-app-env.test.ts` exit 0 · mac - · f38a826f0c3ec166474342659ce59d121df286a6
  - evidence: review pass · PR #3237 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Mutant с квадратичным разбором — второй test красный; 10 прогонов подряд под нагрузкой — зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts` exit 0, ten runs in a row · mac - · f38a826f0c3ec166474342659ce59d121df286a6
  - evidence: review pass · PR #3237 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] gate fast зелёный; CI PR-а зелёный.
- [ ] Attachments: 10 прогонов подряд под нагрузкой зелёные; mutant, в котором картинка не появляется, красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/message-input-attach.test.tsx` exit 0, ten runs in a row · mac - · f38a826f0c3ec166474342659ce59d121df286a6
  - evidence: review pass · PR #3237 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] `harness-dependency-cleanup` и `heavy-user-fixture`: лишняя работа убрана, время до и после записано, пределы те же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-dependency-cleanup.test.ts test/unit/heavy-user-fixture.test.ts` exit 0 · mac - · f38a826f0c3ec166474342659ce59d121df286a6
  - evidence: review pass · PR #3237 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3

## Где в коде

- `test/contract/status-by-app-env.test.ts`
- `test/contract/masking-engine.test.ts`
- `test/unit/message-input-attach.test.tsx`
- `test/contract/harness-dependency-cleanup.test.ts`
- `test/contract/harness-evals.test.ts`
- `test/unit/heavy-user-fixture.test.ts`, `test/contract/perf/heavy-user.ts`
- `test/session-variables.ts` (новый общий помощник), `test/contract/codex-parity.test.ts`, `tsconfig.test.node.json`

## Итог

Продукт не менялся, ни один предел времени не поднят.

- **Окружение Orchestrator-а.** `test/session-variables.ts` убирает из окружения test-а семь переменных, которыми worfy
  метит свои Session-ы. Им пользуются `status-by-app-env` и `codex-parity`.
- **Masking.** Test сравнивает не N и 2N, а один текст в миллион знаков и тот же объём шестнадцатью частями: у линейного
  разбора отношение около 1 (измерено 0.88–1.16), у квадратичного около 16, предел 4. При N и 2N это были бы 2 и 4,
  и запас меньше. Время — процессорное время thread-а: ожидание процессора под нагрузкой в него не входит. Тем же
  временем теперь меряются и два соседних test-а, их предел в 500 мс, умноженный на коэффициент, прежний.
- **Attachments.** Дефекта продукта нет: `useImageUrls` (`src/renderer/session/MessageInput.tsx`) делает URL в эффекте
  после каждой смены chip-ов, и до него chip показывает значок. Без картинки chip остаётся, только если байты не
  декодируются, так и задумано. Helper `attach` теперь ждёт картинку у каждого изображения. Первый test ещё платил за
  компиляцию модуля поля (8 с при load average 69 и пределе 15 с) — теперь модуль компилируется при загрузке файла.
- **`harness-dependency-cleanup`.** Test копировал Harness вместе с `evals/` (760 файлов из 1010), которых в настоящей
  сборке нет. Теперь копия та же, что у сборки (`HARNESS_NOT_BUNDLED`). Файл целиком: 435 с → 126 с, самый долгий
  test: 22.6 с → 6.8 с, load average 42–57.
- **`heavy-user-fixture`.** Транскрипты 1700 Subagent-ов писались вызовом на запись, около 70 000 вызовов. Теперь один
  вызов на файл; байты те же (sha256 всех файлов совпал). Test: 11.6 с → 5.5 с при load average около 40. Папки
  удаляются после каждого test-а, а не все в одном hook-е.
  Полной защиты это не даёт: процессора test берёт около 1 с, остальное — ожидание диска на 4307 файлах, и эти размеры
  test и проверяет. При `--repeats 9` рядом с тремя другими файлами одна попытка из десяти вышла за 15 с.
- **Прогоны под нагрузкой.** Четыре файла (первые три и `heavy-user-fixture`), переменные Orchestrator-а в окружении:
  10 подряд, exit 0 каждый, load average 55, 56, 53, 49, 48, 46, 46, 48, 47, 46. `harness-dependency-cleanup` с
  `--repeats 9` — exit 0.
- **`harness-evals` не менялся, причина не найдена.** Сборка fixture в `beforeAll` — настоящие bash, node и git; самая
  долгая заняла 2.7 с при load average 42–60 и пределе 30 с, 579 test-ов зелёные. Чтобы дойти до 30 с, нужна задержка
  в десять раз больше; повторить её не удалось.
