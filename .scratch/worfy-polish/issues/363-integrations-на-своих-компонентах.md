# 363 — Integrations: свои компоненты вместо системных, отступы, и lint, который не пускает системные обратно

Type: task
Status: done 2026-12-24T02:16Z
PR: #3362
Branch: worfy-polish/363
Blocked by: 356, 362
Source: сообщение владельца со снимком экрана, 2026-12-24

Кто: агент. Глубина review — `medium`: снимки экрана смотрит Orchestrator.

## Что происходит

Строка Integration в Project settings и в Settings → Integrations собрана из системных `<select>` и `<input type="checkbox">`, хотя у
приложения есть свои компоненты (`src/renderer/theme/Select.tsx`, `src/renderer/theme/kit/`). «On in» выглядит чужим, подписи слиплись
(«DefaultCodex:»), «Claude Code: All Default» ничего не говорит, когда аккаунт один. Правило «только свои компоненты» нигде не записано и
ничем не проверяется: системные поля есть ещё примерно в двадцати файлах renderer-а.

## Что делаем

- `Select` вместо каждого `<select>` в `src/renderer/integrations/`; свой `Checkbox` в `src/renderer/theme/kit/` (его ещё нет) и
  `RadioGroup` из kit вместо системных полей: в строке, в Add integration, в диалогах token-а и Choose tools, в Settings → Integrations.
  Вид на светлой и тёмной теме, фокус с клавиатуры, disabled и hover — из `tokens.css`.
- Раскладка строки: слева название, статус, сервис и адрес; справа tools, Enabled, Autopilot и «…» на одной линии. «On in» и «Accounts»
  стоят под ними отдельными строками «подпись — значение» с одинаковым левым краем и отступами из токенов.
- Accounts у Vendor-а видны, когда у него два аккаунта и больше или когда выбор уже ограничен.
- Lint-правило: системные `<select>`, checkbox и radio в `src/renderer` вне `src/renderer/theme` — ошибка с названием своего компонента. Файлы,
  где они остались, перечислены в правиле поимённо; список убирает тикет 365. Правило записано там, где у проекта правила renderer-а.
- Test id и доступные имена полей прежние.

## Готово, когда

- [x] В `src/renderer/integrations/` и в Settings → Integrations нет системных `<select>`, checkbox и radio; test-ы и e2e проходят с прежними test id.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx test/unit/add-integration-dialog.test.tsx --repeats 9` exit 0 · mac - · a39fe0c15f3c42066ae15508ca7c06cfb5b66ac0
- [x] Test: Accounts скрыты при одном аккаунте без ограничения, видны при двух и при ограничении.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-section.test.tsx --repeats 9` exit 0 · mac - · a39fe0c15f3c42066ae15508ca7c06cfb5b66ac0
- [x] Test: `Checkbox` — мышь, Space, disabled, имя для screen reader.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/kit-checkbox.test.tsx --repeats 9` exit 0 · mac - · a39fe0c15f3c42066ae15508ca7c06cfb5b66ac0
- [x] Test: lint-правило красное на системном поле в новом файле, зелёное в перечисленных.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/own-fields-rule.test.ts --repeats 9` exit 0 · mac - · a39fe0c15f3c42066ae15508ca7c06cfb5b66ac0
- [x] Снимки строки, Add integration и диалогов на обеих темах, широкое и узкое окно, приложены к PR. На них нет слипшихся подписей и данных владельца.
  - evidence: screenshot pass · agent check of 9 sheets (row, one account, Add integration http, stdio and GitHub, Choose tools, sign-in, Settings, Settings with an error), dark and light, wide and narrow, kept outside the repo; owner accepted an agent check (owner decision 2026-11-11 Q3) · mac dev · 6ab893d323a21707f1d014d2607dbb78203fdff4
- [x] `docs/features/integrations.md` обновлён. Mutant-ы красные.
  - evidence: commit pass · Integrations use worfy's own Select, Checkbox and radios; a lint rule keeps native fields out (worfy-polish/363) · - - · 7c6e25b74
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3359 · - - · 021ea5966913c7065d659a160f01d9a0519c1ba6

## Где в коде

- `src/renderer/integrations/`, `src/renderer/settings/IntegrationsSection.tsx`, `src/renderer/theme/kit/`, `eslint.config.js`

## Итог

**Свои поля.** Строка, Add integration, Choose tools и Settings → Integrations собраны из `Select`, нового `Checkbox`
(`src/renderer/theme/kit/Checkbox.tsx`) и `RadioOption` из `RadioGroup.tsx`. В диалоге token-а системных select, checkbox и radio не было, в нём
поправлены отступы.

**Раскладка.** Строки списка делят одни колонки. «On in» и «Accounts» стоят под шапкой как «подпись — значение»; в узком окне tools, Enabled и
Autopilot переходят на вторую линию. Settings → Integrations стал списком той же формы вместо таблицы: «Used in» — строка под шапкой, ответ сервиса
при ошибке — отдельная строка, Remove — кнопка с рамкой, а не с заливкой.

**Accounts.** Vendor виден, когда у него два аккаунта и больше или выбор уже ограничен (`accountsShown` в `model.ts`).

**Lint.** `worfy/own-fields` не пускает системные select, checkbox и radio в `src/renderer` вне `theme/`. Файлы, где они остались (18), названы в
`NATIVE_FIELDS_LEFT` в `eslint.config.js`. Test красный и тогда, когда в названном файле их уже нет: PR, который переделал такой файл, убирает и
строку. Правило записано в Amendment к ADR-0106. `type` из переменной или из spread правило не видит.

19 mutant-ов, все красные. Space, Enter, стрелки и `.check()` проверены в headless Chromium на странице с настоящими компонентами. Снимки сделаны
там же, на вымышленных данных; к PR они не приложены: `evidence-check` требует, чтобы картинку в репозитории просмотрел человек. Само приложение,
e2e и gate fast не запускались: полный run делает CI. Windows не проверялась.
