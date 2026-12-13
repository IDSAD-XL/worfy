# Карта выживших mutant-ов 2026-12-13, прогоны 16, 20, 23 и review PR эпика r11

| Находка | Адрес |
|---|---|
| S20-M1 `src/main/agent/limits.ts:434` | Ticket 01 (Limits Codex идут по аккаунту Project-а) |
| S20-M2 `src/main/agent/limits.ts:52` | Ticket 01 (тот же Ticket: первый аккаунт Codex — Limits Machine) |
| S16-M2 `src/main/github/pr-search.ts:294` | Ticket 02 (поиск PR после смены аккаунта GitHub не отвечает из памяти) |
| S23-M3 `src/main/stories/by-button.ts:368` | Ticket 03 (verdict-ы story — аккаунта Project-а) |
| S23-M1 `src/main/stories/by-button.ts:114` | Ticket 03 (тот же Ticket: язык отчётов `ru`) |
| S23-M2 `src/main/stories/by-button.ts:179` | Ticket 03 (тот же Ticket: репозиторий без учёта регистра) |
| S20-M4 `src/main/harness/migrate/restore.ts:445` | Ticket 04 (restore не уносит собственный `.git` Harness home) |
| S23-M5 `src/main/results/sources.ts:297` | Ticket 05 (Card за ссылкой на другую машину не в Results) |
| S23-M6 `src/main/results/sources.ts:315` | Ticket 05 (тот же Ticket: Product folder за ссылкой на другой хост не читается) |
| S16-M3 `src/main/product/save-signal.ts:478` | Ticket 06 (то же изменение после чистого состояния снова уходит в Save) |
| S16-M6 `src/main/work-track/service.ts:709` | Ticket 07 (на полосе Run-ов только ожидания restart) |
| S20-M3 `src/main/agent/orchestrator-continue.ts:434` | Ticket 08 (continue не уходит, пока Session ждёт разрешения) |
| S23-M4 `src/main/asks/sources.ts:167` | Ticket 09 (Run, продолженный после restart, не висит в Asks остановленным) |
| S23-M7 `src/main/assistant/window/view.ts:223` | Ticket 10 (правило памяти одного Project-а не прячет items другого) |
| S23-M8 `src/renderer/flight-recorder/DetailPanel.tsx:127` | Ticket 11 (поздний Retry не заменяет другой Run на экране) |
| S23-M9 `src/renderer/flight-recorder/DetailPanel.tsx:222` | Ticket 11 (тот же Ticket: блоки только своего Ticket-а) |
| S23-M10 `src/renderer/results/Library.tsx:388` | Ticket 12 (повторное нажатие фильтра не роняет Library) |
| S23-M11 `src/renderer/results/Library.tsx:124` | Ticket 12 (тот же Ticket: пятая картинка ставится на следующем кадре) |
| SX-1 `src/renderer/settings/VendorsSection.tsx:93` | Ticket 13 (другой e-mail в той же организации виден как другой аккаунт) |
| S16-M1 `src/main/ipc/epic.ts:407` | отброшена: уже закрыта на origin/main — `test/contract/epic-edit.test.ts:396` (Ticket `mutation-2026-12-13/06`, PR #3027; spec.md, «Отброшено») |
| S16-M4 `src/renderer/session/store.ts:549` | отброшена: уже закрыта на origin/main — `test/unit/session-store.test.tsx:256` (Ticket `mutation-2026-12-13-r6/03`, PR #3027; spec.md, «Отброшено») |
| S16-M5 `src/renderer/canvas/sources/epics.ts:344` | отброшена: уже закрыта на origin/main — `test/unit/palette-commands.test.tsx:342` (Ticket `mutation-2026-12-13-r6/06`, PR #3027; spec.md, «Отброшено») |
| S20-M5 `src/main/workflow/main-ref.ts:190` | отброшена: по чтению убита существующим test-ом `test/contract/workflow-read-from-main.test.ts:242`–`:258` (spec.md, «Отброшено») |
| S16-L1 `src/main/ipc/epic.ts:292` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S16-L2 `src/main/github/pr-search.ts:484` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S16-L3 `src/main/work-track/service.ts:508` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S16-L4 `src/main/work-track/service.ts:621` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S16-L5 `src/renderer/canvas/history.ts:594` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S16-L6 `src/renderer/palette/commands.ts:694` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S16-L7 `src/main/workflow/watch.ts:602` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L1 `src/main/agent/app-orchestrators.ts:221` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L2 `src/main/flight-recorder/ticket-path-reader.ts:138` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L3 `src/main/flight-recorder/ticket-path-reader.ts:453` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L4 `src/main/harness/migrate/restore.ts:458` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L5 `src/main/update/build.ts:118` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L6 `src/main/update/build.ts:255` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L7 `src/main/workflow/main-ref.ts:144` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L8 `src/main/workflow/main-ref.ts:205` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L9 `src/main/link/pairing.ts:446` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L10 `src/main/link/pairing.ts:316` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S20-L11 `src/main/link/remote-calls.ts:373` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L1 `src/main/layout/store.ts:291` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L2 `src/main/stories/by-button.ts:167` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L3 `src/main/asks/sources.ts:95` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L4 `src/main/asks/sources.ts:98` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L5 `src/main/asks/sources.ts:169` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L6 `src/main/asks/sources.ts:278` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L7 `src/main/asks/sources.ts:268` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L8 `src/main/link-safe-watch.ts:422` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L9 `src/main/link-safe-watch.ts:498` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L10 `src/main/link-safe-watch.ts:490` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L11 `src/main/results/sources.ts:133` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L12 `src/main/results/sources.ts:330` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L13 `src/main/terminal/windows-pty.ts:242` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L14 `src/main/terminal/windows-pty.ts:415` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L15 `src/main/terminal/windows-pty.ts:312` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L16 `src/main/first-run/harness-claude.ts:277` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L17 `src/main/assistant/window/view.ts:198` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L18 `src/main/assistant/window/view.ts:415` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L19 `src/main/assistant/window/view.ts:510` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L20 `src/renderer/flight-recorder/DetailPanel.tsx:64` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L21 `src/renderer/flight-recorder/DetailPanel.tsx:219` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L22 `src/renderer/flight-recorder/DetailPanel.tsx:441` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L23 `src/renderer/flight-recorder/DetailPanel.tsx:351` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L24 `src/renderer/flight-recorder/DetailPanel.tsx:293` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L25 `src/renderer/epic-overview/MaterialsTab.tsx:89` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L26 `src/renderer/epic-overview/MaterialsTab.tsx:325` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L27 `src/renderer/epic-overview/MaterialsTab.tsx:62` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L28 `src/renderer/epic-overview/MaterialsTab.tsx:256` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L29 `src/renderer/projects/EditProfile.tsx:214` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| S23-L30 `src/renderer/results/Library.tsx:369` | LOW — только таблица (правило владельца: low не становятся Ticket-ами) |
| `src/main/product/save-signal.ts:127` | эквивалентный (`isProductTopicName` и так отказывает `critic`, `src/shared/product/paths.ts:57`) |

Карта закрыта: у каждого из 71 выжившего mutant-а — 13 прогона 16, 16 прогона 20, 41 прогона 23 (его итог говорит 40,
текст называет 41; см. spec.md, «Сверка с отчётами») и SX-1 из review PR #3031 — и у одного эквивалентного есть адрес.
Девятнадцать находок MED ушли в 13 Ticket-ов (S20-M1 с S20-M2, S23-M1 … S23-M3, S23-M5 с S23-M6, S23-M8 с S23-M9 и
S23-M10 с S23-M11 — в общих Ticket-ах). Четыре MED отброшены: три уже закрыты на origin/main PR-ом #3027, одна по
чтению убита существующим test-ом. 48 находок LOW — только таблица `spec.md`. Находок HIGH нет.
