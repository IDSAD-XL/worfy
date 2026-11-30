# 11: Строки перед потерей cache

Type: task
Status: done 2026-11-30T17:24Z
PR: #2441
Branch: worfy-limits-ledger/11
Blocked by: 07
Source: [spec.md](../spec.md), «Ticket-ы», 11; «Решение», «Где это видно», 4; «Как пользователь этим пользуется», шаг 6;
«Экран» (Session view); «Решения по реализации» («Строки перед действием», «Hook-и SDK»); «Решения по test-ам», Seam 2
(SDK); «Риски» («Версия SDK»); «Вопросы владельцу», Q4; «Волны», Wave 4

Кто: агент. Глубина ревью — `high`: Ticket добавляет hook-и SDK в options каждой Session Claude Code; reviewer
проверяет, что `toolUseHooks` и guard остаются и что hook не меняет ход Session.

## Что происходит

- Picker модели (`src/renderer/session/composer/Pickers.tsx`) не говорит, что смена модели перечитает весь разговор.
  Поле ввода (`src/renderer/session/MessageInput.tsx`) не говорит, что cache остыл; context meter показывает только
  заполнение до порога autocompact (`docs/features/sessions.md:305-310`). Строка Auto-continue
  (`src/renderer/session/composer/ContinueCountdown.tsx`) не называет цену продолжения.
- `options.hooks` ставит только `toolUseHooks` (`src/main/vendors/claude/options.ts:474`, `:820`).
- SDK 0.3.322 (`package.json:29`): `SessionStart` с source `resume` даёт `seconds_since_last_response`,
  `context_tokens`, `prompt_cache_likely_expired` (`sdk.d.ts:6968-6990`); `PostModelSwitch` — `context_tokens`,
  `prompt_cache_warm`, `cache_ttl` (`sdk.d.ts:2687-2722`). `PreModelSwitch` с `ask` в Session без человека отменяет
  смену (`sdk.d.ts:2846-2852`).

## Что строить

- Picker модели: под выбором другой модели — «Switching to <model> re-reads ≈180K tokens of this conversation (≈0.7%
  of the week)»; без оценки — только token-ы. Контекст — из события `context` (`src/shared/agent/events.ts:140`).
- Над полем ввода Session, чей последний ответ старше жизни cache (5 min или 1 h — куда он писал): «Not cached any
  more: the next message re-reads ≈210K tokens (≈1.6% of the week)». У Orchestrator-а рядом — «New Orchestrator
  Session · starts with ≈30K» (оценка нового старта из Ticket-а 04).
- Строка Auto-continue перед продолжением — та же оценка.
- Строки ничего не блокируют (решение владельца 2026-11-28, Q4 (а)): ни подтверждения, ни диалога. Renderer считает их сам по коэффициенту из канала учёта.
- Hook-и SDK: `SessionStart` (source `resume`) и `PostModelSwitch` добавляются к `toolUseHooks`, а не вместо; они
  уточняют причину и контекст. `estimated_cache_write_usd` не показывается. `PreModelSwitch` не ставится.
- `test/contract/sdk-compat.test.ts` держит поля обоих hook-ов закреплённой версии.
- Тексты UI — английские (ADR-0074).

## Где в коде

- `src/renderer/session/composer/Pickers.tsx`, `src/renderer/session/MessageInput.tsx`,
  `src/renderer/session/composer/ContinueCountdown.tsx`
- `src/main/vendors/claude/options.ts` — `hooks` рядом с `toolUseHooks`
- `src/main/vendors/claude/session.ts` — куда приходит ответ hook-а, если нужно событие
- `test/unit/pickers-captions.test.tsx`; unit test строки над полем ввода рядом с существующими test-ами Session view
- `test/contract/sdk-compat.test.ts`
- e2e: строка в picker-е модели у fake Session

## Test-ы

- Unit test-ы: строка в picker-е при другой модели; строка над полем ввода после паузы дольше жизни cache и её нет до
  неё; «New Orchestrator Session» с оценкой нового старта у Orchestrator-а; строка Auto-continue; без оценки — token-ы.
- Contract test: поля `SessionStart` и `PostModelSwitch` в `sdk.d.ts` закреплённой версии; options Session держат и
  `toolUseHooks`, и новые hook-и.
- e2e: fake Session — строка в picker-е модели видна.
- Сначала падающий test: красный на нынешнем коде, это пишется в «Итог».
- Без моделей и без сети.

## Готово, когда

- [ ] Picker модели и Session после простоя показывают оценку перечитывания; у Orchestrator-а рядом «New Orchestrator
      Session» с оценкой нового старта; строка Auto-continue — та же оценка.
  - evidence: test-run pass · `pnpm test test/unit/pickers-captions.test.tsx test/unit/message-input-cache-line.test.tsx test/unit/continue-countdown.test.tsx test/contract/usage-service.test.ts` exit 0 · mac - · 7137fd584507833c98e9a7b2892b1dcb9c5be810
  - evidence: test-run pass · `pnpm test test/unit/pickers-captions.test.tsx test/unit/message-input-cache-line.test.tsx test/unit/continue-countdown.test.tsx test/contract/usage-service.test.ts` exit 0 · mac - · d343e17fb
  - evidence: test-run pass · `pnpm test test/unit/pickers-captions.test.tsx test/unit/message-input-cache-line.test.tsx test/unit/continue-countdown.test.tsx test/contract/usage-service.test.ts` exit 0 · mac - · d60a93bde
  - evidence: review pass · PR #2441 · - - · ffee9081a0ea6ce37a816b3c26315f03855f0c95
- [ ] Строки ничего не блокируют.
  - evidence: test-run pass · `pnpm test test/unit/message-input-cache-line.test.tsx test/unit/pickers-captions.test.tsx` exit 0 · mac - · 7137fd584507833c98e9a7b2892b1dcb9c5be810
  - evidence: test-run pass · `pnpm test test/unit/message-input-cache-line.test.tsx test/unit/pickers-captions.test.tsx` exit 0 · mac - · d343e17fb
  - evidence: review pass · PR #2441 · - - · ffee9081a0ea6ce37a816b3c26315f03855f0c95
- [ ] Hook-и `SessionStart` и `PostModelSwitch` стоят рядом с `toolUseHooks`; `sdk-compat` держит их поля.
  - evidence: test-run pass · `pnpm test test/unit/claude-cache-hooks.test.ts test/contract/sdk-compat.test.ts` exit 0 · mac - · 7137fd584507833c98e9a7b2892b1dcb9c5be810
  - evidence: test-run pass · `pnpm test test/unit/claude-cache-hooks.test.ts test/contract/sdk-compat.test.ts` exit 0 · mac - · d343e17fb
  - evidence: test-run pass · `pnpm test test/unit/claude-cache-hooks.test.ts test/contract/sdk-compat.test.ts` exit 0 · mac - · d60a93bde
  - evidence: review pass · PR #2441 · - - · ffee9081a0ea6ce37a816b3c26315f03855f0c95
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 7137fd584507833c98e9a7b2892b1dcb9c5be810
  - evidence: gate pass · `gate fast` exit 0 · mac - · d343e17fb
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, unit and contract tests of the touched modules exit 0 · mac - · d60a93bde
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46454376589/job/141998730644 · ci - · ffee9081a0ea6ce37a816b3c26315f03855f0c95

## Итог

- **Hook-и SDK.** `cacheHooks` в `src/main/vendors/claude/options.ts` ставит `SessionStart` и `PostModelSwitch` рядом с
  `toolUseHooks` (объединение ключей, PreToolUse не заменяется); `PreModelSwitch` не ставится. Callback переводит вход
  в `SessionCacheFacts` (`cacheFactsOf`: resume — время с последнего ответа, контекст, `prompt_cache_likely_expired`;
  смена модели — контекст, `prompt_cache_warm`, `cache_ttl`, новая модель), отдаёт наблюдателю и всегда отвечает `{}`:
  ни решения, ни вывода, ход Session не меняется; брошенная наблюдателем ошибка ловится. `estimated_cache_write_usd`
  дальше не идёт. Каждая Session Claude Code получает наблюдателя из драйвера (`session.ts` → новое событие `cache`).
- **Канал.** `ledger.cache` (`src/shared/ipc/ledger.ts`, `src/main/ipc/ledger.ts`, `LedgerService.cache`): `k` текущего
  окна, последний ответ Session (время, модель, контекст, жизнь cache последней записи) и оценка нового старта — первый
  ответ последней Session Orchestrator-а, иначе последней Session Project-а. Калибровка вынесена из `read` в общий
  `calibrate`, правила Ticket-а 07 не менялись; `ledger.read` и `LedgerView` те же.
- **Строки.** `src/renderer/session/cache-lines.ts` считает всё в renderer-е по `rereadEstimate` Ticket-а 04 и `k`:
  в picker-е модели — справа у каждой другой модели token-ы и доля, в tooltip-е «Switching to Sonnet re-reads ≈180K
  tokens of this conversation (≈0.7% of the week)» (у «Default model» строки нет: окно не знает, какая это модель);
  над полем ввода (`CacheLine.tsx`) — «Not cached any more: …» после паузы дольше жизни cache, «New model, nothing cached
  yet: …» после смены модели до следующего ответа, у Orchestrator-а кнопка «New Orchestrator Session · starts with ≈30K»
  (`orchestrator.newConversation`); на строке Auto-continue — «the continuation re-reads …», когда cache к продолжению
  уже остынет. Без оценки — только token-ы. Ничего не блокирует: отправка идёт как была, без вопроса.
- **Вне «Где в коде»** (нужно для события hook-а и канала): `src/shared/agent/events.ts` (событие `cache`),
  `src/main/agent/session/types.ts` и `src/main/vendors/claude/query.ts` (наблюдатель в `QueryRequest` и в options),
  `src/renderer/session/store.ts` (событие держится вне транскрипта до следующего `result`), `src/shared/ipc/ledger.ts`,
  `src/main/ipc/ledger.ts`, `src/main/usage/service.ts` (канал), `session.css`, `test/unit/link-access.test.ts` (новый
  канал `read`), `docs/features/sessions.md`.
- **Красный test сначала.** Новые и дополненные test-ы (`test/unit/claude-cache-hooks.test.ts`,
  `test/unit/message-input-cache-line.test.tsx`, `test/unit/pickers-captions.test.tsx`,
  `test/unit/continue-countdown.test.tsx`, `test/contract/sdk-compat.test.ts`, `test/contract/usage-service.test.ts`) на
  нынешнем коде — 19 красных, exit 1; после — exit 0. e2e — `test/e2e/context-meter.spec.ts`: строка в picker-е модели у
  fake Session; локально не запускался (правило владельца), вердикт — CI.
- **Второй круг (REJECTED первого круга).** Session на Codex не получает ни одной строки: вес, жизнь cache и `k` здесь
  Claude (`claude` в `CacheState`, Vendor из вида Orchestrator-а или Session Node). Picker не ставит строку под моделью,
  на которой Session работает, и при настройке по умолчанию (`runsOn`). Жизнь cache, названная `PostModelSwitch`,
  держится в store после `result` (`cacheLifetime`); каждый живой `result` отмечает `resultAt`, и `ledger.cache`
  спрашивается снова; пока жизнь не известна, строка по часам не появляется, а доля недели не показывается. Contract
  test канала держит ответ Subagent-а после последнего ответа Session. На каждую правку — mutant, все красные.
- **Третий круг.** `runsOn` сравнивает имена моделей, а не модели прайса: alias семейства (`opus`, `sonnet`, `haiku`)
  — текущая модель семейства в таблице цен, полное имя остаётся собой. Session на claude-sonnet-4-5 при смене на
  `sonnet` или claude-sonnet-5-5 снова видит строку; при настройке по умолчанию и init claude-opus-5-5 строки под `opus`
  нет. Для Session на Codex `ledger.cache` не спрашивается вовсе.
