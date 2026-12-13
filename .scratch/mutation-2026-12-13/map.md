# Карта выживших mutant-ов 2026-12-13

| Находка | Адрес |
|---|---|
| H1 `src/main/agent/app-orchestrators.ts:314` | Ticket 01 (Claude Code из terminal не считается брошенным процессом worfy) |
| H2 `src/main/vendors/account-folders.ts:135` | Ticket 02 («Copy settings»: проверено каждое имя `ENV_LEFT_BEHIND`) |
| H3 `src/main/workflow/main-ref.ts:190` | отброшена: по чтению убита существующим test-ом `test/contract/workflow-read-from-main.test.ts:242-258` (spec.md, «Отброшено») |
| H4 `src/main/usage/transcript-index/protocol.ts:126` | Ticket 04 (transcript index видит Run-ы второй папки Claude) |
| H5 `src/main/usage/transcript-index/protocol.ts:89` | Ticket 04 (transcript index видит Run-ы второй папки Claude) |
| M1 `src/shared/ipc/epic-edit.ts:60` | Ticket 05 (схема `epic.edit` отклоняет чужое имя Epic-а и не-SHA blob) |
| M2 `src/shared/ipc/epic-edit.ts:17` | Ticket 05 (схема `epic.edit` отклоняет чужое имя Epic-а и не-SHA blob) |
| M3 `src/main/ipc/epic.ts:407` | Ticket 06 (Silent mode: репозиторий внутри Workflow folder только для чтения) |
| M4 `src/main/integrations/auth/tokens.ts:260` | Ticket 07 (500 при повторной проверке token-а сохраняет вход) |
| M5 `src/shared/agent-turn/time.ts:49` | Ticket 08 (agent-turn: чужое ожидание и тишина живого turn-а) |
| M6 `src/shared/agent-turn/model.ts:431` | Ticket 08 (agent-turn: чужое ожидание и тишина живого turn-а) |
| M7 `src/main/vendors/codex/limits.ts:216` | Ticket 09 (опрос limits Codex без папки аккаунта не запускает app-server) |
| `src/main/integrations/auth/tokens.ts:252` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/integrations/auth/tokens.ts:55` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/integrations/store.ts:140` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/work-track/service.ts:621` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/shared/agent-turn/model.ts:273` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/vendors/codex/history.ts:348` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/vendors/account-folders.ts:179` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/shared/integrations/plugin-catalogue.ts:66` | эквивалентный |
| `src/main/ipc/epic.ts:292` | эквивалентный |
| `src/shared/ipc/epic-edit.ts:75` | эквивалентный |
| `src/shared/agent-turn/time.ts:88` | эквивалентный |
| `src/main/usage/transcript-index/protocol.ts:99` | эквивалентный |

19 выживших (5 HIGH, 7 MED, 7 LOW) и 5 эквивалентных. У каждого есть адрес. Одна находка (H3) отброшена, поэтому
номера Ticket-ов идут 01, 02, 04–09: номер 03 оставлен пустым. Карта закрыта.
