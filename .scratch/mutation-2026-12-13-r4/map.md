# Карта выживших mutant-ов 2026-12-13, прогоны 6 и 7

| Находка | Адрес |
|---|---|
| H1 `src/main/mcp/app-server.ts:805` | Ticket 01 (предложение Schedule хранит prompt без секретов) |
| H2 `src/main/ipc/autopilot.ts:118` | Ticket 02 (Start без «Start anyway» не проходит мимо Run на другой Machine) |
| H3 `src/main/projects/settings.ts:224` | Ticket 03 (повторное добавление Project не затирает его settings.json) |
| H4 `src/main/work-track/transcripts.ts:696` | Ticket 04 (из двух копий transcript-а читается новая) |
| H5 `harness/bin/preflight:583` | Ticket 05 (preflight: устаревший main, дубликат ADR в Full mode, номер migration ветки) |
| H6 `harness/bin/preflight:668` | Ticket 05 (preflight: устаревший main, дубликат ADR в Full mode, номер migration ветки) |
| H7 `harness/bin/story-check:709` | Ticket 06 (story-check: имя хоста, exit code нескольких story, story вне work tree, длина блока) |
| M1 `src/main/ipc/integrations.ts:313` | Ticket 08 (stdio Integration: signed-in только со всеми секретами, без HTTP проверки token-а) |
| M2 `src/main/ipc/integrations.ts:517` | Ticket 08 (stdio Integration: signed-in только со всеми секретами, без HTTP проверки token-а) |
| M3 `src/main/mcp/app-server.ts:740` | Ticket 07 (action_run отказывает для item-а Project-а не этой Machine) |
| M4 `src/main/ipc/first-run.ts:404` | Ticket 09 (закрытый человеком fail не открывает first-run screen снова) |
| M5 `src/main/ipc/stories.ts:178` | Ticket 10 (story ветки читает код из worktree именно этой ветки) |
| M6 `src/shared/ipc/pr-inbox.ts:249` | Ticket 11 (drafts и Send отказывают repo из трёх частей) |
| M7 `src/shared/ipc/pr-inbox.ts:214` | отброшен: не воспроизводится, mutant убивает `test/unit/link-access.test.ts` (spec.md, «Отброшенные») |
| M8 `src/shared/vendors/claude/events.ts:397` | Ticket 12 (Stop во время tool-а — прерванный turn) |
| M9 `harness/bin/preflight:733` | Ticket 05 (preflight: устаревший main, дубликат ADR в Full mode, номер migration ветки) |
| M10 `harness/bin/profile:225` | Ticket 14 (profile: gate-only репозиторий в общей папке, перенос строки в ci_check, test-ы без настоящего registry) |
| M11 `harness/bin/story-check:724` | Ticket 06 (story-check: имя хоста, exit code нескольких story, story вне work tree, длина блока) |
| M12 `harness/bin/story-check:616` | Ticket 06 (story-check: имя хоста, exit code нескольких story, story вне work tree, длина блока) |
| M13 `harness/bin/story-check:506` | Ticket 06 (story-check: имя хоста, exit code нескольких story, story вне work tree, длина блока) |
| M14 `harness/bin/evidence-check:841` | Ticket 15 (evidence-check проверяет файл, который был symlink-ом) |
| M15 `harness/bin/code-map:180` | Ticket 16 (code-map stale: корневая секция и секция без commit) |
| M16 `harness/bin/code-map:172` | Ticket 16 (code-map stale: корневая секция и секция без commit) |
| M17 `harness/bin/epic-board:197` | Ticket 17 (первые test-ы логики epic-board) |
| M17 `harness/bin/epic-board:229` | Ticket 17 (первые test-ы логики epic-board) |
| M17 `harness/bin/epic-board:55` | Ticket 17 (первые test-ы логики epic-board) |
| M18 `harness/lib/profile-rules.cjs:56` | Ticket 14 (profile: gate-only репозиторий в общей папке, перенос строки в ci_check, test-ы без настоящего registry) |
| M19 `harness/bin/tests/profile.test.sh:12`–`:61` (не mutant) | Ticket 14 (profile: gate-only репозиторий в общей папке, перенос строки в ci_check, test-ы без настоящего registry) |
| M20 `src/main/agent/orchestrator.ts:960` (кандидат из review Epic-а r3) | Ticket 13 (очередь, отложенная Start now, возвращается человеку один раз) |
| кандидат `harness/hooks/guard.mjs:270` (`git clean -f`, `-fd`) | Epic mutation-2026-12-13-r3, Ticket 06 — здесь не повторяется |
| LOW `src/main/ipc/autopilot.ts:270` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/main/ipc/stories.ts:374` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `src/shared/vendors/claude/events.ts:377` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `harness/bin/preflight:789` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `harness/bin/story-check:646` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `harness/bin/evidence-check:710` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `harness/hooks/session-start.mjs:201` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `harness/bin/wave-brief:323` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| LOW `harness/bin/code-map:217` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/mcp/app-server.ts:479` | эквивалентный |
| `src/main/work-track/transcripts.ts:675` | эквивалентный |
| `harness/bin/profile:205` | эквивалентный |
| `harness/bin/profile` (`in_worktree` без `!workspace`, строка не названа) | эквивалентный |

Карта закрыта: у каждого из 36 выживших mutant-ов двух прогонов (15 в прогоне 6, 21 в прогоне 7; M17 — три
mutant-а), у четырёх эквивалентных, у находки M19 (не mutant) и у двух кандидатов из review Epic-а r3 есть адрес.
Отброшена одна находка, M7: её mutant убит test-ом, который прогон 6 не запускал.
