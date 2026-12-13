# Карта выживших mutant-ов 2026-12-13, прогон 8

| Находка | Адрес |
|---|---|
| H1 `src/main/autopilot/journal.ts:203` | Ticket 01 (Run после перезапуска не склеивает свою строку с оборванной) |
| M1 `src/main/ipc/profile-edit.ts:337` | Ticket 02 (перенос файлов отказывает, пока Session работает в Workflow folder) |
| M2 `src/main/ipc/projects.ts:269` | Ticket 03 (Project с Vendor accounts от Linked machine не меняет активный Project) |
| M3 `src/main/ipc/pr-inbox.ts:70` | Ticket 04 (PR inbox: Project одного repo и обновление после ошибки входа) |
| M4 `src/main/ipc/pr-inbox.ts:128` | Ticket 04 (PR inbox: Project одного repo и обновление после ошибки входа) |
| M5 `src/main/harness/codex-install.ts:151` | Ticket 05 (CODEX_HOME на Windows и отказ зависимости чужого marketplace) |
| M6 `src/main/harness/codex-install.ts:438` | Ticket 05 (CODEX_HOME на Windows и отказ зависимости чужого marketplace) |
| M7 `src/main/vendors/codex/mcp.ts:219` | Ticket 06 (unattended Codex Session без Sign in у OAuth Integration) |
| L1 `src/main/flight-recorder/transcripts.ts:488` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/ipc/agent.ts:364` | эквивалентный |

Карта закрыта: у каждого из 9 выживших mutant-ов прогона 8 и у одного эквивалентного есть адрес. Отброшенных находок
нет, дубликатов открытых Ticket-ов нет.
