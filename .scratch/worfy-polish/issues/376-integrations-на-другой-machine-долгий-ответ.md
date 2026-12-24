# 376 — Integrations на другой Machine: долгий вход и долгий ответ не показаны как отказ

Type: task
Status: done 2026-12-24T04:45Z
PR: #3371
Branch: worfy-polish/364
Blocked by: 363, 364 (одна ветка с 364, после него)
Source: проверка кода на дефекты, 2026-12-24 (scan link, находки 1 и 2)

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Вызов по связи ждёт 30 с, а на вход человеку дано 10 минут. Через 30 с строка пишет «integrations.signIn: … did not answer in time» и снова даёт Sign in; второе нажатие
   отвечает «A sign-in … is already open.». Вход на той Machine закончен, а здесь строка остаётся «Sign-in needed», пока раздел не открыть заново.
2. Список tools дольше 30 с показан как ответ сервиса: «<host> answered: integrations.tools: … did not answer in time», хотя сервис ничего не отвечал.

## Что делаем

- Как у вопроса к Code story дольше 30 с (worfy-polish 201): на `LINK_NO_ANSWER` окно спрашивает о том же входе снова, и main отдаёт итог идущего входа, не начиная
  второго. То же у Sign in в chip-е «MCP n/m» (`src/renderer/session/McpChip.tsx`). Срок ответа связи не меняется.
- Потерянный ответ: строка говорит, что не ответила другая Machine, с её именем; чтение tools повторяется, пока срок самой проверки не вышел.
- После обрыва и возврата связи раздел перечитывает статус сам.

## Готово, когда

- [x] Test на двух Machine: вход длится дольше срока связи — строка ждёт и становится «Signed in»; вход отменён или отклонён там — причина здесь.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-browser-sign-in.test.ts test/unit/integrations-oauth-redirect.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx test/unit/add-integration-dialog.test.tsx test/contract/integrations-over-link.test.tsx test/contract/integrations-oauth.test.ts test/unit/settings-health.test.tsx --repeats 9` exit 0 · mac - · af025130fc8fa89480c59575b27084b974d4ef15
- [x] Test: то же из chip-а MCP.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-over-link.test.tsx --repeats 9` exit 0 · mac - · af025130fc8fa89480c59575b27084b974d4ef15
- [x] Test: долгие tools приходят; потерянный ответ не назван ответом сервиса; после возврата связи статус верный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-browser-sign-in.test.ts test/unit/integrations-oauth-redirect.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx test/unit/add-integration-dialog.test.tsx test/contract/integrations-over-link.test.tsx test/contract/integrations-oauth.test.ts test/unit/settings-health.test.tsx --repeats 9` exit 0 · mac - · af025130fc8fa89480c59575b27084b974d4ef15
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-browser-sign-in.test.ts test/contract/integrations-over-link.test.tsx test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx --repeats 9` exit 0 · mac - · 3e48108b53246b44c79e45b4b8d9786cc985af6c
- [x] `docs/features/integrations.md` говорит то же. Mutant-ы красные.
  - evidence: commit pass · A long sign-in and a long answer over a link are not shown as a refusal (worfy-polish/376) · - - · d0366cd4f9e45d258eef210c52018aa283b12919
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3364 · - - · 20658757d87bf1f9458a2f7ed81ac7bd934f5ffb

## Где в коде

- `src/renderer/integrations/IntegrationsSection.tsx`, `src/renderer/session/McpChip.tsx`, `src/main/ipc/integrations.ts`, `src/main/integrations/auth/oauth.ts`

## Итог

**Вход.** Когда связь не дождалась ответа, экран спрашивает `integrations.signInFollow`: main отдаёт итог идущего или последнего входа и нового не
начинает. Так работают раздел Project-а и chip «MCP n/m». Вход, начатый на той Machine, раздел показывает и ведёт до конца. Если на другой Machine
старая сборка без этого канала, строка говорит, что Machine не ответила вовремя и вход там может идти.

**Tools.** Вопрос повторяется, пока не вышел срок самой проверки (`TOOLS_CHECK_MS`, 2 минуты); повтор присоединяется к списку, который уже читается
(`serviceToolsOf` в `src/main/integrations/proxy.ts`). Потерянный ответ назван именем Machine, а не ответом сервиса.

**Закрытый экран** (review, раунд 1). Экран, которого уже нет, больше не спрашивает ни о входе, ни о tools и не показывает потерянный ответ
отказом. Настоящий отказ сервиса он по-прежнему называет в toast-е.

**Возврат связи.** Раздел перечитывает статусы сам, когда Machine снова online или связь поднята заново. Причина отказа сервиса при этом остаётся в строке,
а отказ, который пришёл, пока связи не было, показан после её возврата (review, раунд 2).
Срок ответа связи не менялся.

Проверено на двух концах настоящей связи в одном процессе с коротким сроком, не на двух компьютерах. Mutant-ы — вместе с ticket-ом 364.
