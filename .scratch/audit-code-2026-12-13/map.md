# Карта находок аудита кода 2026-12-13

| Находка | Адрес |
|---|---|
| correctness-integrations-1 | очередь исправлений: Ticket 01 («Send as is» отдаёт значение байт в байт, со знаками `$` тоже) |
| correctness-integrations-2 | очередь исправлений: Ticket 02 (ссылкой считается только целая форма ссылки) |
| correctness-services-1 | очередь исправлений: Ticket 03 (ответ Assistant, ждавший до выхода worfy, закрывается при загрузке) |
| documentation-1 | очередь исправлений: Ticket 04 (секция ADR в `projects.md` следует за Project switcher; документы) |
| low-1 `src/main/usage/transcript-index/store.ts:158` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-2 `src/main/assistant/proposals/book.ts:120` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-3 `src/main/assistant/window/app.ts:203`, `:174` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-4 `src/renderer/session/MessageInput.tsx:460` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-5 `src/main/agent/orchestrator.ts:933` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-6 `src/main/agent/permissions.ts:141` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-7 `src/main/agent/orchestrator-continue.ts:394` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-8 `src/main/ipc/claude-memory.ts:97` | уже в работе: worfy-accounts/09 |
| low-9 `src/main/vendors/account-folders.ts:85` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-10 `src/main/vendors/account-folders.ts:126` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-11 `src/main/integrations/auth/oauth.ts:275` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-12 `src/shared/integrations/types.ts:32` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-13 `docs/features/app-shell.md:534` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-14 `docs/features/app-shell.md:856` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-15 `docs/features/app-shell.md:619` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-16 `docs/features/cards.md:286` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-17 `docs/features/storage-and-diagnostics.md:169` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| low-18 `docs/features/transcripts-and-usage.md:254` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |

Старые находки, которые остались (audit-code-2026-11-07 correctness-2 и correctness-3), — LOW, адрес у них прежний: только
таблица `spec.md`, раздел «Старые находки». Отброшенных находок нет: Orchestrator перечитал все четыре MED, и все
подтвердились. Карта закрыта: у каждой находки есть адрес.
