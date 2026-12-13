# Карта выживших mutant-ов 2026-12-13, прогон 10 (скрипты Harness)

| Находка | Адрес |
|---|---|
| H1 `harness/bin/wave-gate:518`–`:519` | Ticket 01 (wave-gate не сливает набор PR, если повтор gate не проверен) |
| H2 `harness/hooks/gate.mjs:1133` | Ticket 02 (gate в репозитории без commit-ов не берёт green из cache) |
| H3 `harness/hooks/gate-resolve.mjs:211` | Ticket 03 (scope gate: зависимый пакет, его fingerprint и корневые скрипты при `GATE_SCOPE=all`) |
| H4 `harness/hooks/gate-resolve.mjs:235` | Ticket 03 (scope gate: зависимый пакет, его fingerprint и корневые скрипты при `GATE_SCOPE=all`) |
| H5 `harness/lib/protected-areas.cjs:78` | Ticket 04 (guard на macOS не пропускает защищённую папку, написанную в другом регистре) |
| H6 `harness/bin/worktree-lock:341` | Ticket 05 (worktree-lock предупреждает о второй Session и забывает упавшую) |
| M1 `harness/hooks/gate-resolve.mjs:112` | Ticket 03 (scope gate: зависимый пакет, его fingerprint и корневые скрипты при `GATE_SCOPE=all`) |
| M2 `harness/bin/worktree-lock:431` | Ticket 05 (worktree-lock предупреждает о второй Session и забывает упавшую) |
| M3 `harness/bin/silent-check:215` | Ticket 06 (silent-check видит переименование и большой untracked-файл) |
| M4 `harness/bin/silent-check:195` | Ticket 06 (silent-check видит переименование и большой untracked-файл) |
| M5 `harness/hooks/gate-failures.mjs:391` | Ticket 07 (login не проходит в имя компьютера и маскируется в тексте ошибки) |
| M6 `harness/hooks/gate-failures.mjs:261` | Ticket 07 (login не проходит в имя компьютера и маскируется в тексте ошибки) |
| M7 `harness/bin/worktree-lock:245` | Ticket 05 (worktree-lock предупреждает о второй Session и забывает упавшую) |
| `harness/hooks/gate-failures.mjs:251` (флаг `gi` → `g`) | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |

Карта закрыта: у каждого из 14 выживших mutant-ов прогона 10 есть адрес. Тринадцать находок (H1–H6, M1–M7) ушли в
семь Ticket-ов, одна — LOW. Эквивалентных mutant-ов прогон не нашёл, отброшенных находок нет. Дубликатов открытых
Ticket-ов нет.
