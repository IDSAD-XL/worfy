# 477 — Места, где разошлись изменения одного дня

Type: task
Status: done 2026-12-26T02:57Z
PR: #3490
Branch: worfy-polish/477
Blocked by: 431, 439, 442, 443, 447, 460, 461
Source: совместное чтение всего, что влито в worfy-polish 425–473, 2026-12-26; каждый пункт 1–5 показан красным test-ом

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Зелёный PR назван красным.** В окне CI `passing`, а в «continue <epic>» worfy пишет Orchestrator-у «2 failed»: `harness/bin/wave-brief` считает check-и CI run-а, который заменён новым, а `src/main/github/prs.ts` (`withoutReplacedRuns`) их убирает. Правило одно на обе стороны: общий файл в `harness/lib`, который читает и app, если app уже так берёт файлы Harness; иначе копия в `wave-brief` и test, который сверяет обе на одних данных.
2. **⌘Z после Hide не возвращает Browser**, если в спрятанной Session был `/clear`. `src/renderer/canvas/history.ts`, `broughtBack` узнаёт Session по id разговора. Хранить id Node-а, с которым ушёл Browser, спрашивать, на Canvas ли этот Node, и отдавать Browser нынешнему разговору Node-а.
3. **Health check: «gh works», хотя Profile не прочитан** и worfy с GitHub не работает. `githubAccess` в `src/main/first-run/checks.ts` при `unread` не запускает gh и отвечает `fail` с причиной и советом починить Profile. Поле, значение которого не login, — как было. Исправить фразу в `docs/features/gate-and-github.md` и прежний test строки.
4. **«Restart when idle» во время ожидания отчёта.** Сообщение человека ждёт отчёт фоновой задачи до 30 секунд, Session в это время `idle`, и worfy может перезапуститься. `sessionsOf` в `src/main/ipc/update.ts` говорит и об очереди, `idle` в `src/main/update/idle.ts` считает незадержанное сообщение работой. Удержанная очередь перезапуск не держит, как и раньше.
5. **Interrupt до старта агента прячет строку «Not cached any more».** `result`, который worfy пишет само (`interruptStart` в `src/main/agent/session.ts`), не ответ модели: `src/renderer/session/cache-lines.ts` и `store.ts` его временем ответа не считают.
6. **Имя внутреннего канала в ошибках Integrations.** `src/renderer/integrations/ClaudeServers.tsx`, `dialogs.tsx`, `IntegrationsSection.tsx`: те же слова, что даёт `integrationReason` соседним действиям.

## Готово, когда

- [x] Test на каждый пункт, красный без исправления, на настоящем коде обеих сторон стыка.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 10 changed test files exit 0; 27 of their tests red before the fix; 40 mutants red · mac - · 50c17ab01c58b6a08c215741a2f19f9b0d4266bb
- [x] Прежние test-ы тронутых модулей и shell test-ы Harness, которые читают `wave-brief`, зелёные; страницы docs говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 320 test files of the touched modules: 2 expectations of a new field corrected, those files again exit 0; `sh harness/bin/tests/wave-brief.test.sh` exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · 50c17ab01c58b6a08c215741a2f19f9b0d4266bb
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3487 · - - · 77778cc946d03b8228c8b8f40ebdcbf2e57f9ae3

## Где в коде

- `harness/bin/wave-brief`, `src/main/github/prs.ts`
- `src/renderer/canvas/history.ts`, `src/main/browser/carry.ts`
- `src/main/first-run/checks.ts`, `docs/features/gate-and-github.md`
- `src/main/ipc/update.ts`, `src/main/update/idle.ts`
- `src/renderer/session/cache-lines.ts`, `src/renderer/session/store.ts`, `src/main/agent/session.ts`
- `src/renderer/integrations/`

## Итог

- **Все шесть пунктов подтверждены**: до исправлений 27 test-ов красные, по каждому пункту есть свои.
- **1. CI в «continue <epic>»** считается по тому же правилу, что и CI chip: check-и отменённого run-а, который заменён новым, не в счёт. App не берёт код из `harness/lib`, поэтому в `harness/bin/wave-brief` стоит копия правила. `test/contract/replaced-ci-runs-agree.test.ts` даёт обеим сторонам одни 18 ответов gh и сравнивает результат.
- **2. ⌘Z после Hide** узнаёт Session по её Node-у. Browser, спрятанный с нею, возвращается к разговору, который этот Node показывает сейчас. Тот же порядок у Remove, Delete и архива по кнопке.
- **3. Строка GitHub в Health check** при непрочитанном Profile — `fail` с причиной (те же слова, что в PR inbox) и советом починить Profile; gh при этом не запускается. `github.account`, значение которого не login, оставляет строку как была.
- **4. «Restart when idle» и граница Wave** ждут сообщения, которое само уйдёт после отчёта фоновой задачи. Удержанная очередь перезапуск не держит.
- **5. «Not cached any more»** после Interrupt до старта агента остаётся. `result`, который пишет само worfy, несёт метку `beforeAgent`, и время ответа по нему не считается.
- **6. Ошибки Integrations** в Project settings показывают причину без имени канала, а недоступную Machine называют по имени.

Что стоит знать:

- Причину `integrations.setSecret` (токен не записан) показывает `keepSecrets` в `src/renderer/integrations/model.ts`. Её исправляет PR ticket-а 476, здесь она не тронута.
- Settings → Integrations, другой экран (`src/renderer/settings/IntegrationsSection.tsx`), ещё показывает ошибку с именем канала. В списке этого ticket-а его нет.
- Правило отменённого run-а теперь живёт в двух файлах. Меняете одно — contract test покраснеет, пока не изменено другое.
- Окно на экране, e2e, Windows и настоящий агент не проверялись.
