# 280 — Test-ы и eval-ы не зависят от того, запущены ли они из worfy

Type: task
Status: claimed 2026-12-22T13:35Z
Branch: worfy-polish/278
Blocked by: —
Source: review PR #3237, #3240 и #3241, 2026-12-22

Кто: агент. Глубина review — `low`. Начинать после merge PR #3240.

## Что происходит

- `test/contract/status-by-app-env.test.ts`, «a plain Session … start without it» красный, если его запустить из Session
  worfy: в окружении уже есть `WORFY_STATUS_BY_APP`, и test получает его.
- Eval, запущенный из Terminal-а worfy, наследует `WORFY_ASSIST_SOCKET` и `WORFY_ASSIST_TOKEN`
  (`src/main/terminal/shell-integration.ts`), а из Session под Autopilot-ом — `GIT_CONFIG_PARAMETERS` с
  `safe.bareRepository=explicit` (`run-approval.ts`). PR #3240 убрал другие переменные worfy, эти остались.
- `test/unit/session-node-drop.test.tsx`: test с двумя вложениями ждёт появления chip-ов и сразу читает картинку. Та же
  гонка была в `message-input-attach` и исправлена в PR #3237.
- `test/contract/harness-install.test.ts` и `harness-codex-install.test.ts` копируют и папку `evals`, которой в
  поставке нет: `HARNESS_NOT_BUNDLED` её исключает и делает test-ы быстрее.

## Готово, когда

- [ ] `status-by-app-env` зелёный с `WORFY_STATUS_BY_APP=1` в окружении.
- [ ] Test: eval child не получает `WORFY_ASSIST_SOCKET`, `WORFY_ASSIST_TOKEN` и `GIT_CONFIG_PARAMETERS`.
- [ ] Поиск в `eval-session-variables.test.ts` видит и `??=`, `||=`.
- [ ] `session-node-drop` ждёт картинку, а не только chip; `--repeats 9` зелёный.
- [ ] Два install test-а не копируют `evals`; время до и после — в «Итоге».
- [ ] CI PR-а зелёный.

## Где в коде

- `test/contract/status-by-app-env.test.ts`, `test/unit/session-node-drop.test.tsx`
- `scripts/eval-harness.mjs`
- `test/contract/harness-install.test.ts`, `test/contract/harness-codex-install.test.ts`
