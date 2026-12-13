# Mutation testing 2026-12-13, шестой Epic — test-ы, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `b6e5df1a4`
Источник: mutation testing Orchestrator-а 2026-12-13, прогон 9 (12 файлов src/shared и src/renderer, 55 mutant-ов); прошлые — Epic-и mutation-2026-12-13, -r2 … -r5.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, граница сдвинута).
Каждый mutant ставился отдельно, после него запускались test-ы того же модуля, потом изменение снималось. Если test-ы
остаются зелёными, mutant «выжил»: код можно сломать так, и никакой test этого не заметит. Эквивалентный mutant — тот,
с которым код ведёт себя так же, как без него.

Итог прогона по его отчёту: 55 mutant-ов, 36 убиты, 14 выжили, 5 эквивалентных. Находки выживших названы H1, H2
(HIGH), M1–M7 (MED) и пять строк LOW.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Находки HIGH и MED стали Ticket-ами, кроме H2 (см. «Отброшенные»). Находки LOW —
только таблица: по правилу владельца находки LOW Ticket-ами не становятся.

Прогон шёл на origin/main около 05:20 UTC 2026-12-13. Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на
`b6e5df1a4` (origin/main на момент записи): номера строк из отчёта прогона совпали с текущими, расхождений нет.
H1, M1–M7 по чтению подтвердились. H2 по чтению не воспроизводится и отброшена.

## Файлы

### src/shared и src/renderer (прогон 9): 55 создано, 36 убито, 14 выжили, 5 эквивалентных

| Файл | создано / убито / выжило (эквивалентных) |
|---|---|
| `src/shared/ipc/agent.ts` | 5 / 2 / 2 (1) |
| `src/shared/ipc/autopilot.ts` | 5 / 4 / 0 (1) |
| `src/shared/actions/render-template.ts` | 5 / 5 / 0 |
| `src/shared/projects/action-templates.ts` | 5 / 3 / 2 |
| `src/renderer/session/fold.ts` | 5 / 2 / 2 (1) |
| `src/renderer/canvas/sources/epics.ts` | 5 / 2 / 2 (1) |
| `src/renderer/session/store.ts` | 5 / 4 / 1 |
| `src/renderer/canvas/history.ts` | 5 / 4 / 1 |
| `src/shared/transcript/subagents.ts` | 5 / 2 / 3 |
| `src/shared/agent/events.ts` | 4 / 3 / 1 |
| `src/shared/flight-recorder/facts.ts` | 2 / 2 / 0 (только константы) |
| `src/renderer/palette/commands.ts` | 4 / 3 / 0 (1) |

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| H1 | `src/renderer/session/fold.ts:181` (`foldTranscript`, `:97`; ветка `text`, `:173`) | убран сброс `streamingText = null` после того, как целый блок заменил потоковый. В одном ходе delta A → text A → tool_use → delta B → text B: delta B дописывается в строку A, text B её перезаписывает, и сообщение A пропадает из Session view | `foldTranscript` над этой последовательностью → две строки `text`, A и B | Ticket 01 |
| H2 | `src/shared/ipc/agent.ts:326` (`agentMaskPiece`) | убран `.trim()` у `value` | — | отброшена: см. «Отброшенные» |

## Выжившие — MED

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| M1 | `src/shared/projects/action-templates.ts:406` (`savedProjectSettingsSchema.vendorAccounts`, с `:403`) | убрано `accounts[vendor] !== ''`: пустой id из файла проходит, `projectVendorAccount` (`:463`) не падает на `?? firstVendorAccountId`, и Limits/Integrations считают на account, которого нет | файл настроек с `vendorAccounts: { claude: '' }` → `readProjectSettings(...).vendorAccounts` без `claude`, `projectVendorAccount` даёт `firstVendorAccountId('claude')` | Ticket 02 |
| M2 | `src/renderer/session/store.ts:549` | убрано `event.text === log.echo`: после своего prompt-а первая user notice проглатывается, даже если это другое сообщение (второе окно, Linked machine, очередь) | prompt `a`, notice `b`, notice `a` → видны `a` и `b`, `a` один раз | Ticket 03 |
| M3 | `src/renderer/session/fold.ts:175` | `event.synthetic ? null : streamingText` → `streamingText`: служебный текст SDK посреди потока перезаписывает недописанный ответ модели | delta `part`, потом text с `synthetic: true` → две строки | Ticket 01 |
| M4 | `src/renderer/canvas/history.ts:370` (`Mark.catchUp`, `:369`) | убран ранний выход `revision === undefined`: канал ответил без revision, и свежий шаг сразу устаревает от старых чужих правок того же Node-а; ⌘Z отвечает `'skipped'`, удалённый Node не возвращается | чужая правка N, потом `applyRecorded` через канал без revision, потом `undo()` → `true` | Ticket 04 |
| M5 | `src/shared/transcript/subagents.ts:317` (`subagentSignalsOfLines`, `:308`) | убран фильтр `!entry.sidechain`: строки, которые старый Claude Code писал за Subagent в файл Session-а, делают вложенные вызовы Agent Subagent-ами верхнего уровня | строка с `isSidechain: true` и tool_use Agent → нет сигнала `call` | Ticket 05 |
| M6 | `src/shared/transcript/subagents.ts:735` (`parentOf` в `buildSubagentTree`, `:730`) | убран поиск родителя по `callThread`: вложенный Subagent без `meta.parentAgentId` встаёт в корень дерева | файл агента A с вызовом Agent, у ребёнка нет `parentAgentId` в meta → ребёнок под A | Ticket 05 |
| M7 | `src/renderer/canvas/sources/epics.ts:344` (`useRepackRequests`, `:340`) | `request.seq <= handled.current` → `<`: каждый новый mount Canvas заново выполняет старый Re-pack и двигает рамки Epic-ов | `requestRepack`, потом новый mount `useRepackRequests` → `run` не вызван | Ticket 06 |

M1: строку `:406` читает только файл настроек Project-а (`readProjectSettings`, `src/main/projects/settings.ts:43`).
Схема канала (`:337`) требует `.min(1)`, так что пустой id приходит только из файла на диске (руками, старой или
испорченной записью).

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся.

| Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|
| `src/shared/ipc/agent.ts:71` | убраны якоря `^…$` у `placeholderSchema` (канал локальный, поиск по точному ключу) |
| `src/shared/projects/action-templates.ts:337` | убрано `.min(1)` у `vendorAccounts` (`settings.set` это поле не пишет) |
| `src/shared/transcript/subagents.ts:476` | слияние записей перезаписывает поля (обе записи описывают один Subagent) |
| `src/shared/agent/events.ts:139` | убрано `.min(1)` у `options` (driver-ы всегда дают варианты) |
| `src/renderer/canvas/sources/epics.ts:408` | `&&` → `\|\|`: стрелка к удалённому Ticket-у остаётся, пока не ответит ELK |

## Эквивалентные

| Адрес | Что известно |
|---|---|
| `src/shared/ipc/agent.ts:287` (`agentMcpAllowAll`, `names: []`) | `src/main/agent/session.ts:897` сам отказывает на пустом списке |
| `src/shared/ipc/autopilot.ts:233` (`epics: []` в `autopilot.start`) | `startQueue` (`src/main/autopilot/run.ts:742`) отказывает на пустой очереди |
| `src/renderer/session/fold.ts:366` (`rowFor`, `<=`) | `rowFor` вызывается только для ключа, которого нет среди строк |
| `src/renderer/canvas/sources/epics.ts:458` (кэш рамок без `collapsed`) | `collapsed` выводится из `saved` и `tickets` (по отчёту прогона) |
| `src/renderer/palette/commands.ts:694` (Reconnect без `certificateChanged`) | флаг бывает только у Machine, которая не `online` |

## Отброшенные

| Находка | Почему |
|---|---|
| H2 `src/shared/ipc/agent.ts:326` | Посылка отчёта верна наполовину. Main сам не обрезает: `maskPiece` (`src/main/agent/session/masking.ts:501`) кладёт `value` в таблицу как есть. Но единственный вызывающий канала `agent.maskPiece` — поле ввода этого окна (канал `'local'`, `src/renderer/session/composer/masking-input.ts:202`). Его значение даёт `selectedPiece` (`masking-input.ts:74`, вызов `src/renderer/session/composer/Masking.tsx:169`): он уже делает `.trim()`, а на пустом выделении отвечает `null`, и кнопка Mask не показывается. Выделение «␣secret␣» уходит в main как `secret`, а `'   '` не уходит вовсе. С mutant-ом человек ничего не теряет, поэтому Ticket-а нет |

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked`, `in-progress` в `.scratch/*/issues/`) на `b6e5df1a4` искали
по путям выживших mutant-ов и их test-файлов. Включены все Ticket-ы Epic-ов mutation-2026-12-13 … -r5.

| Находка | Вердикт | Где |
|---|---|---|
| H1, M1 … M7 | new | открытых Ticket-ов, которые меняют эти строки или дописывают эти test-ы, нет. Те же файлы называют: `worfy-neutral/08` (blocked; меняет `LEGACY_RUN_WAVE_TEMPLATE`, `src/shared/projects/action-templates.ts:73`, а Ticket 02 этот файл только читает), приёмки `worfy-auth-check/10` и `worfy-stuck-agents/11` (ссылаются на строки `test/unit/session-view.test.tsx`, `test/unit/palette-commands.test.tsx`, `test/unit/subagents.test.ts` как на evidence и их не меняют) |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/renderer/session/fold.ts`, `test/unit/session-view.test.tsx` | no | 1 |
| 02 | `src/shared/projects/action-templates.ts`, `src/main/projects/settings.ts`, `src/shared/vendors/account.ts`, `test/contract/project-accounts.test.ts` | no | 1 |
| 03 | `src/renderer/session/store.ts`, `test/unit/session-store.test.tsx` | no | 1 |
| 04 | `src/renderer/canvas/history.ts`, `test/unit/history.test.ts` | no | 1 |
| 05 | `src/shared/transcript/subagents.ts`, `src/shared/transcript/parse.ts`, `test/unit/subagents.test.ts` | no | 1 |
| 06 | `src/renderer/canvas/sources/epics.ts`, `src/renderer/canvas/overlays/CanvasMenu.tsx`, `test/unit/palette-commands.test.tsx` | no | 1 |

Общих файлов (ни кода, ни test-ов) у Ticket-ов нет, поэтому все шесть идут в Волне 1. Ticket 03 не трогает
`test/unit/session-view.test.tsx`, где лежит старый test эха (`:331`). Его test идёт в `test/unit/session-store.test.tsx`,
чтобы не делить файл с Ticket-ом 01. `src/main/projects/settings.ts`, `src/shared/vendors/account.ts`,
`src/shared/transcript/parse.ts` и `src/renderer/canvas/overlays/CanvasMenu.tsx` Ticket-ы 02, 05 и 06 только читают.
`Blocked by` нет ни у одного Ticket-а, миграций в проекте нет.
