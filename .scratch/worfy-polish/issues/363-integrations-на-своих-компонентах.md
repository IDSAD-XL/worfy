# 363 — Integrations: свои компоненты вместо системных, отступы, и lint, который не пускает системные обратно

Type: task
Status: claimed 2026-12-24T01:07Z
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

- [ ] В `src/renderer/integrations/` и в Settings → Integrations нет системных `<select>`, checkbox и radio; test-ы и e2e проходят с прежними test id.
- [ ] Test: Accounts скрыты при одном аккаунте без ограничения, видны при двух и при ограничении.
- [ ] Test: `Checkbox` — мышь, Space, disabled, имя для screen reader.
- [ ] Test: lint-правило красное на системном поле в новом файле, зелёное в перечисленных.
- [ ] Снимки строки, Add integration и диалогов на обеих темах, широкое и узкое окно, приложены к PR. На них нет слипшихся подписей и данных владельца.
- [ ] `docs/features/integrations.md` обновлён. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/integrations/`, `src/renderer/settings/IntegrationsSection.tsx`, `src/renderer/theme/kit/`, `eslint.config.js`
