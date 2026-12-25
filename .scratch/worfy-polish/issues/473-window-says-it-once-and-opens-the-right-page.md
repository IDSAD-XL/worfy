# 473 — Окно не повторяет слова, не ведёт на чужой PR и не теряет место

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/473
Blocked by: 469
Source: остатки review ticket-ов 452, 458, 465, 466, 469 и 471, перечитаны в коде 053d5a4f8 и в ветке worfy-polish/469; test-ов ещё нет

Кто: агент. Глубина review — `low`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **«Couldn't check: Couldn't check: …».** `src/main/first-run/checks.ts` и `vendor-checks.ts` кладут причину уже со словами «Couldn't check:», а `src/renderer/shell/FirstRunChecks.tsx:267` и `src/renderer/shell/Sidebar.tsx:161` добавляют их ещё раз. Слова говорит одно место. Строка, которая ещё проверяется («running the checks…»), не выдаётся за неудачу. Окно Linked machine другой версии может прислать причину и так, и так: повтора нет в обоих случаях.
2. **PR Ticket-а с несколькими `Repo:`.** `PR: #N` без имени репозитория у Ticket-а, у которого строк `Repo:` несколько или она называет не корень, ведёт на PR корня: вкладки Tickets и Work обзора Epic-а (`src/renderer/epic-overview/TicketsTab.tsx`, `WorkTab.tsx`) и Open PR в Acceptance. Правило то же, что у Evidence после 471 (`evidenceRepoOf`, `src/renderer/workflow/pr-url.ts`): не знаем репозиторий — текст, а не чужая ссылка.
3. **«Read again» сводки возвратов** (`src/renderer/canvas/actions/EpicReturns.tsx`) убирает прежнюю сводку на время чтения. Прежняя остаётся, рядом сказано, что читается новая.
4. **Retry в пути Ticket-а** (`src/renderer/pipeline/TicketPath.tsx`): когда он удался, кнопка исчезает вместе с focus-ом. Focus остаётся в popover-е.
5. **«Mac asleep» Assistant-у** (`src/main/mcp/app-server.ts`, `lastRunsOf`; `src/main/assistant/summary/install.ts`): окно с ticket-а 465 говорит «computer asleep» на всех системах, а Assistant получает старые слова и может повторить их человеку на Windows. Дать ему те же слова, что в окне; файл истории не менять. Ticket 465 ещё не в базе: `src/main/schedules/` не трогай, слово переводи на выходе.
6. **Esc в панели ADR** (`AdrSection.tsx`): Esc, который уже закрыл меню или список (`defaultPrevented`), закрывает и панель. Не закрывать.
7. **«Update worfy» в Command palette** (`src/renderer/palette/commands.ts`): у проверки, сборки и перезапуска один id, и действие под выбранной строкой может смениться между взглядом и Enter: вместо проверки worfy перезапустится. Разные действия — разные id.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/acceptance-view.test.tsx test/unit/adr-section.test.tsx test/unit/assistant-schedule-tools.test.ts test/unit/assistant-summary-digest.test.ts test/unit/epic-overview-tickets.test.tsx test/unit/epic-overview-work.test.tsx test/unit/epic-returns-action.test.tsx test/unit/harness-claude-health.test.ts test/unit/health-rail-button.test.tsx test/unit/palette-choice.test.tsx test/unit/settings-health.test.tsx test/unit/ticket-path-popover.test.tsx` exit 0 · mac - · 44af651454a4bbcaba842553f4b1b2f314ac38e9
- [x] Прежние test-ы этих окон зелёные, mutant-ы красные; изменённые тексты сверены с `test/e2e` и `docs/features`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance test/unit/adr-section test/unit/epic-overview test/unit/epic-returns test/unit/health test/unit/palette test/unit/settings-health test/unit/sidebar test/unit/ticket-path test/unit/assistant-summary test/unit/assistant-schedule test/contract/first-run-checks test/contract/health` exit 0 · mac - · 44af651454a4bbcaba842553f4b1b2f314ac38e9
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3477 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/renderer/shell/FirstRunChecks.tsx`, `src/renderer/shell/Sidebar.tsx`, `src/main/first-run/`
- `src/renderer/epic-overview/`, `src/renderer/workflow/pr-url.ts`, `src/renderer/acceptance/AcceptanceView.tsx`
- `src/renderer/canvas/actions/EpicReturns.tsx`, `src/renderer/pipeline/TicketPath.tsx`
- `src/main/mcp/app-server.ts`, `src/renderer/palette/commands.ts`

## Итог

Все семь пунктов подтвердились: на базе dd04c37c6 новые и поправленные test-ы красные (17 штук).

1. **«Couldn't check:»** говорит одна функция окна, `uncheckedText`: слова добавляются, только если main их не прислал.
   Тексты main не изменились: их читают ещё и скрипт проверки машины, и строка jq на Windows. Строка, проверка которой ещё идёт, помечена полем
   `running`: её chip — «Checking…», в tooltip-е значка Health — «checking: <строка>», точка — серое кольцо, если
   другого нет, а в сводке — «1 being checked».
2. **PR без имени репозитория** у Ticket-а с несколькими `Repo:` — текст на вкладках Tickets и Work; в Acceptance кнопки
   Open PR нет, как и раньше у PR другого репозитория. Правило одно, `ticketPrUrl`.
3. **Сводка возвратов** остаётся, пока читается новая: над ней «Reading the paths of N Tickets again…». Если чтение не
   удалось, над прежней сводкой стоит причина. То же и в popover-е Returns: у них один код.
4. **Focus** после удачного Retry переходит на сам popover, если человек не увёл его раньше.
5. **Assistant** получает «computer asleep» и в `schedules_list`, и в сводке. История хранит «Mac asleep».
6. **Esc**, который уже кто-то взял, панель ADR не закрывает.
7. **Update worfy**: id `update-check`, `update-install`, `update-restart`. Выбор исчезает, когда действие сменилось, и
   Enter ничего не запускает. Строка под списком называет, что ушло: «Update worfy: check for a new version».

Что стоит знать:

- Вкладка Tickets узнаёт корень тем же правилом, что Work: PR с именем репозитория корня стал ссылкой, раньше был текстом.
  Для этого она зовёт `checks.repos` (имена и папки, без GitHub), один раз на Project.
- Open PR в Acceptance у PR с именем репозитория появляется, когда main ответил, какие в Project-е репозитории.
- Строки «ready — restart» и «ready — restart when idle» — один id, `update-restart`: обе ведут к перезапуску.
- Строка «the checks could not run» у Harness on Claude Code по-прежнему начинается с «Couldn't check:».
- Окно ticket-а 465 переводит «Mac asleep» само, в `src/renderer/schedules/words.ts`; потом оно может взять
  `missedReasonWords`.
- В `palette-commands.test.tsx` при повторе в одном процессе красные два старых test-а (архив и «Remove machine…»), на базе
  тоже; этот ticket их не менял.
- 20 mutant-ов, все красные. e2e, Electron и gate fast локально не запускались; id в `test/e2e/update-settings.spec.ts`
  поправлены.
