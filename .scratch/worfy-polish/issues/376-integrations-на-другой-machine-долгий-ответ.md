# 376 — Integrations на другой Machine: долгий вход и долгий ответ не показаны как отказ

Type: task
Status: claimed 2026-12-24T01:57Z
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

- [ ] Test на двух Machine: вход длится дольше срока связи — строка ждёт и становится «Signed in»; вход отменён или отклонён там — причина здесь.
- [ ] Test: то же из chip-а MCP.
- [ ] Test: долгие tools приходят; потерянный ответ не назван ответом сервиса; после возврата связи статус верный.
- [ ] `docs/features/integrations.md` говорит то же. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/integrations/IntegrationsSection.tsx`, `src/renderer/session/McpChip.tsx`, `src/main/ipc/integrations.ts`, `src/main/integrations/auth/oauth.ts`
