# 280 — Test-ы и eval-ы не зависят от того, запущены ли они из worfy

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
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
  - evidence: test-run pass · `WORFY_STATUS_BY_APP=1 node scripts/vitest-electron.mjs test/contract/status-by-app-env.test.ts` exit 0 · mac - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] Test: eval child не получает `WORFY_ASSIST_SOCKET`, `WORFY_ASSIST_TOKEN` и `GIT_CONFIG_PARAMETERS`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-outcome.test.ts` exit 0; a mutant for each of the three names red · mac - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] Поиск в `eval-session-variables.test.ts` видит и `??=`, `||=`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/eval-session-variables.test.ts` exit 0; mutant with "=" alone red · mac - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] `session-node-drop` ждёт картинку, а не только chip; `--repeats 9` зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-node-drop.test.tsx --repeats 9` exit 0 · mac - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] Два install test-а не копируют `evals`; время до и после — в «Итоге».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-install.test.ts test/contract/harness-codex-install.test.ts` exit 0 · mac - · db1e83a1ee4146991da4924c966c0af715cdc56b
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3276 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `test/contract/status-by-app-env.test.ts`, `test/unit/session-node-drop.test.tsx`
- `scripts/eval-harness.mjs`
- `test/contract/harness-install.test.ts`, `test/contract/harness-codex-install.test.ts`

## Итог

- **`status-by-app-env`** не менялся: с `WORFY_STATUS_BY_APP=1` он уже зелёный, исправлен в PR #3237.
- **Eval-ы.** `WORFY_ASSIST_SOCKET`, `WORFY_ASSIST_TOKEN` и `GIT_CONFIG_PARAMETERS` добавлены в `SESSION_VARIABLES` файла
  `scripts/eval-run-env.mjs`: из него берёт окружение и `eval-harness.mjs`, и остальные eval-ы. zsh с integration убирает обе
  переменные Terminal AI сам (`src/main/terminal/zsh/zshenv.zsh`); список закрывает остальные пути.
- **Поиск имён** видит любое присваивание, в том числе `??=` и `||=`.
- **`session-node-drop`** ждёт картинку. С картинкой, задержанной на 60 мс, прежний test красный, новый зелёный.
- **Install test-ы** копируют Harness как сборка (`HARNESS_NOT_BUNDLED`). Два прогона до и после, на загруженном Mac:
  `harness-install` 91 и 121 с → 45 и 62 с, `harness-codex-install` 37 и 37 с → 21 и 26 с.
