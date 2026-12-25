# 434 — Codex: после `/review` Session живёт дальше, `max` сохраняется, Limits и effort показаны верно

Type: task
Status: done 2026-12-25T06:19Z
PR: #3458
Blocked by: —
Source: scan codex, 2026-12-25; пункты показаны красными test-ами на ee1f15a52

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. После `/review` следующее сообщение теряется, Session навсегда «busy». В живой записи `test/fixtures/codex-messages/review.jsonl:1,9,35` ответ `review/start` и `turn/completed` называют один ход, `turn/started` другой. `src/main/vendors/codex/session.ts:810` запоминает id из `turn/started`, `:823` снимает только совпавший. Конец хода снимает его, следующее сообщение начинает новый ход, Interrupt во время review называет ход из ответа `review/start`, текст review показан один раз (`items.ts:431-437`). Поздний `turn/completed` прежнего хода не снимает новый. Script фейка для `/review` получает два id и порядок событий, как в живой записи.
2. Effort `max` выбран в picker-е, а после перезапуска worfy или Resume стоит «default», и сохранённый выбор стёрт: в `EFFORT_ORDER` (`capabilities.ts:74`) нет `max`. Решение Orchestrator-а: правило ticket-а 25 «effort, имени которого у Codex нет, становится default» остаётся, но Codex теперь сам называет `max` (в `account.jsonl` он есть у всех восьми моделей), поэтому `max` сохраняется, после `xhigh`. Поправь test, комментарий и `vendors.md`. Смена Vendor-а Session с Claude Code `max` на Codex тоже сохраняет `max`.
3. Обновление отдельного лимита модели заменяет окна Codex в панели Limits (и бюджет Autopilot): `codexLimitsEvent` (`limits.ts:82`) не смотрит на `limitId`, `session.ts:462-467` заменяет все окна. Обновление сливается с последним чтением, как велит протокол (`AccountRateLimitsUpdatedNotification.ts`): чужой `limitId` не меняет окна Codex, отсутствующее окно не стирается.
4. В `config.toml` стоит `model_reasoning_effort = "xhigh"`, в worfy «Default»: Codex идёт на `xhigh`, а заголовок пишет effort модели по умолчанию. `attach` (`session.ts:401-405`) не читает `reasoningEffort` из ответа thread-а. Пока effort не выбран, показывать его, если он не null.

Живой Codex не запускать, только записи и фейк.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; для 1 также: два `/review` подряд, сообщение в очереди во время review, Interrupt во время review.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-items.test.ts test/unit/codex-capabilities.test.ts test/unit/codex-limits.test.ts test/contract/codex-session-limits.test.ts test/contract/codex-session.test.ts --repeats 9` exit 0 · mac - · 1891af36422131fff0b5ef0972b104c1eae6794c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-items.test.ts test/unit/codex-capabilities.test.ts test/contract/codex-session-limits.test.ts test/contract/codex-session.test.ts --repeats 9` exit 0 · mac - · 028dc684fd1462d332c8a5e29bec19abe7892d2d
- [x] Прежние test-ы Codex зелёные, mutant-ы красные. `docs/features/vendors.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex- test/contract/codex- test/unit/limits test/contract/limits test/unit/session-view.test.tsx` exit 0 · mac - · 1891af36422131fff0b5ef0972b104c1eae6794c
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3436 · - - · 186ab59eb4d59faee39fc112d55330658c4d4e1f

## Где в коде

- `src/main/vendors/codex/session.ts`, `items.ts`, `capabilities.ts`, `limits.ts`, `header-facts.ts`
- test-ы scan-а: `scans/codex/`

## Итог

- **Подтверждено красными test-ами.** Все четыре дефекта есть на базе: на исходниках базы красны 21 test из изменённых файлов.
- **1. `/review`.** `CodexItems` знает ход review с `enteredReviewMode`. Ход, который `turn/started` называет внутри него (`rootTurnId` — ход review), worfy считает самим review: Interrupt называет ход из ответа `review/start`, конец review освобождает Session, следующее сообщение начинает новый ход. Что приходит поздно для внутреннего хода, не завершает следующий ход. Текст review показан один раз: сообщение агента с тем же текстом не повторяется, с другим текстом показывается.
- **2. `max`.** Стоит после `xhigh` в `EFFORT_ORDER`, поэтому сохраняется после перезапуска worfy и Resume. Имя, которого у Codex нет, по-прежнему становится default.
- **3. Limits.** Обновление сливается с окнами последнего чтения (`appLimits`, а без него — с последними окнами самой Session). Отсутствующее окно, длина и время сброса остаются прежними. Обновление с чужим `limitId` не даёт события, поэтому не меняет ни панель, ни бюджет Autopilot.
- **4. Effort из `config.toml`.** `attach` читает `reasoningEffort`. Пока effort не выбран, заголовок показывает его, а «Default» после выбора уровня возвращает к нему, если этот уровень есть у модели, иначе к уровню модели.

После ревью PR-а исправлено:

- **Interrupt сразу после `/review`.** Внутренний ход, который начался после конца review, Session пропускает, если сама не начинала ход. Ход, начавшийся раньше `enteredReviewMode`, тоже относится к review.
- **Уровень, которого у модели нет** (`ultra` в `config.toml`), не показывается и не уходит в `turn/start`.
- **Подсказка заголовка и `vendors.md`** говорят только известное: уровень назвал Codex при старте или Resume. При Resume это может быть уровень прошлого хода.
- **После выхода из Codex** обновление не сливается с окнами прежнего аккаунта.
- **Связь с `appLimits`** в `appServerOptions` покрыта test-ом.

Что стоит знать:

- Смена Vendor-а у Orchestrator-а по-прежнему сбрасывает model и любой effort, не только `max`: так написано в `sessions.md`, так делает `takeVendor` (`src/main/agent/orchestrator.ts`), и это держит test. Обычный Node Vendor не меняет. Поэтому слова пункта 2 «смена Vendor-а сохраняет `max`» верны для перевода настроек (`codexSettings`), но не для Orchestrator-а. Рекомендация: оставить как есть, model другого Vendor-а всё равно не подходит.
- После Resume с выбранным effort ответ thread-а может назвать уровень прошлого хода, а не `config.toml`. В этом случае «Default» — уровень модели по умолчанию, как раньше.
- Вложенный ход узнаётся по `rootTurnId`, порядок событий взят из одной живой записи (Codex 0.166.0). Interrupt во время review вживую не записан, test идёт на фейке.
