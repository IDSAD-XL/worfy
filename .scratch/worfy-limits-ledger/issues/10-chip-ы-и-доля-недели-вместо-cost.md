# 10: Chip-ы доли и доля недели вместо Cost

Type: task
Status: done 2026-11-30T17:58Z
PR: #2444
Branch: worfy-limits-ledger/10
Blocked by: 07
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Решение», «Где это видно», 3; «Экран» (карточка Ticket-а); «Решения по
реализации» («Chip», «Cost → доля недели», «Assistant»); «Риски» («Высота карточки Ticket-а», «Две оценки доли
Assistant-а»); «Вопросы владельцу», Q2, Q5, Q8; «Волны», Wave 4; [critic 2026-11-28](../../../docs/product/critic/worfy-limits-ledger-2026-11-28.md),
возражение 3 — замена Cost на долю недели входит в этот Ticket (решение владельца 2026-11-28)

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Поле Cost шапки Session view показывает доллары только у Orchestrator-а, у остальных — прочерк
  (`src/renderer/session/SessionView.tsx:416`, `docs/features/sessions.md:283-286`). Node Orchestrator-а — сумма с
  tooltip «Cost of this Session» (`src/renderer/canvas/nodes/OrchestratorNode.tsx:158-159`, `costNumber`,
  `src/renderer/session/format.ts:37`). Это цена по прайсу API, а не доля подписки.
- Карточка Ticket-а и Node Session доли не показывают. Высота карточки считается из данных: место под chip из
  snapshot-а main получает только карточка, которую snapshot называет (`REVIEW_LINE`, `reviewChips`,
  `src/renderer/canvas/ticket-card.ts:66-71`, `:374`; `src/renderer/canvas/nodes/TicketNode.tsx:43-45`).
- Раздел Assistant-а и Settings → Assistant показывают «≈N% · estimate» по своему методу `cost-share`
  (`src/renderer/assistant/AssistantPanel.tsx`, `src/renderer/settings/AssistantSection.tsx`;
  `src/shared/assistant/budget.ts:204-220`).

## Решения

- Решения владельца 2026-11-28: Q2 (а) — доллары в tooltip-е «API-equivalent»; Q5 (а) — chip всегда, когда есть
  данные; Q8 (а) — доля Assistant-а из учёта, `cost-share` запасной.

## Что строить

- `src/renderer/canvas/badges/LimitsShare.tsx` в slot-ах badges (`src/renderer/canvas/badges/index.ts:19-21`, subject
  ticket, session или epic): chip `≈3% · 91% cached`; tooltip — первый проход и доработка, роли, модели, потери cache.
  Без оценки — token-ы. Решение владельца 2026-11-28, Q5 (а): chip всегда, когда есть данные; карточка с данными
  выше на строку.
- `ticket-card.ts`: строка под chip только у карточки, которую называет snapshot учёта, как у chip-ов ревью.
- Cost → доля недели: поле Cost шапки Session view и сумма на Node Orchestrator-а показывают оценку доли недели этой
  Session с «≈»; без оценки — token-ы; у других Session — их доля, а не прочерк. Доллары — в tooltip-е с пометкой
  «API-equivalent» (решение владельца 2026-11-28, Q2 (а)). Подпись поля и tooltip Node называют долю, а не цену.
- `CostCounter` (`src/main/agent/orchestrator.ts:104-112`) и цена хода для журнала Assistant-а
  (`src/main/agent/turn-cost.ts`) не меняются.
- Решение владельца 2026-11-28, Q8 (а): раздел Assistant-а и Settings → Assistant берут долю строки Assistant из
  учёта, когда у него есть оценка, а `cost-share` остаётся запасным.
- Тексты UI — английские (ADR-0074).

## Где в коде

- `src/renderer/canvas/badges/LimitsShare.tsx` (новый), `src/renderer/canvas/badges/index.ts`
- `src/renderer/canvas/ticket-card.ts`, `src/renderer/canvas/nodes/TicketNode.tsx`
- `src/renderer/canvas/nodes/OrchestratorNode.tsx`, `src/renderer/canvas/nodes/SessionNode.tsx`
- `src/renderer/session/SessionView.tsx` — поле Cost; `src/renderer/session/format.ts`
- Q8 (а): `src/renderer/assistant/AssistantPanel.tsx`, `src/renderer/settings/AssistantSection.tsx`,
  `src/main/assistant/window/app.ts`, `src/main/assistant/settings/app.ts`
- `test/unit/ticket-card.test.tsx`; unit test-ы Node и шапки Session рядом с существующими; e2e — chip и доля на Node
  Orchestrator-а (`test/e2e/flight-recorder.spec.ts` или новый spec со строкой в `scripts/e2e-specs.table.json`)

## Test-ы

- Unit test-ы: chip на карточке Ticket-а с данными и без; высота карточки с chip-ом и без
  (`test/unit/ticket-card.test.tsx`); поле Cost и Node Orchestrator-а показывают долю, доллары — в tooltip-е «API-equivalent»; без оценки —
  token-ы; раздел Assistant-а берёт долю учёта, без оценки — `cost-share`.
- e2e: fake Session с fixture-транскриптом и `limits.json` — chip на карточке и доля на Node Orchestrator-а.
- Сначала падающий test: красный на нынешнем коде, это пишется в «Итог».
- Без моделей и без сети.

## Готово, когда

- [ ] Chip `≈ · cached` есть на карточке Ticket-а и на Node Session и Orchestrator-а; высота карточки верна (unit test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/limits-share.test.tsx test/unit/ticket-card.test.tsx test/unit/orchestrator-node.test.tsx` exit 0 · mac - · 25e7f846542435c0015c2de3a8c8767d2ac73637
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/limits-share.test.tsx test/unit/ticket-card.test.tsx test/unit/orchestrator-node.test.tsx` exit 0 · mac - · 75bff4a05
  - evidence: review pass · PR #2444 · - - · 360921678567c176b6a79b59c4cef142180ccc4b
- [ ] Cost в шапке Session view и на Node Orchestrator-а показывает долю недели; доллары — в tooltip-е «API-equivalent» (Q2 (а)).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/orchestrator-node.test.tsx test/unit/session-view.test.tsx` exit 0 · mac - · 25e7f846542435c0015c2de3a8c8767d2ac73637
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/orchestrator-node.test.tsx test/unit/session-view.test.tsx` exit 0 · mac - · 75bff4a05
  - evidence: review pass · PR #2444 · - - · 360921678567c176b6a79b59c4cef142180ccc4b
- [ ] Раздел Assistant-а и Settings → Assistant показывают долю учёта, без оценки — `cost-share` (Q8 (а)).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-usage-ledger.test.ts test/unit/assistant-panel.test.tsx test/unit/settings-assistant.test.tsx test/unit/assistant-window.test.ts test/unit/assistant-settings-panel.test.ts test/unit/ledger-last-calibration.test.ts` exit 0 · mac - · 25e7f846542435c0015c2de3a8c8767d2ac73637
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-usage-ledger.test.ts test/unit/assistant-window-app.test.ts test/unit/assistant-panel.test.tsx test/unit/settings-assistant.test.tsx` exit 0 · mac - · 75bff4a05
  - evidence: review pass · PR #2444 · - - · 360921678567c176b6a79b59c4cef142180ccc4b
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 25e7f846542435c0015c2de3a8c8767d2ac73637
  - evidence: gate pass · `gate fast` exit 0 · mac - · 75bff4a05
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46475795952/job/142056268229 · ci - · 360921678567c176b6a79b59c4cef142180ccc4b

## Итог

- **Chip доли** (`src/renderer/canvas/badges/LimitsShare.tsx`, слова и store — `limits-share.ts`, вид —
  `limits-share.css`). Последний badge (order 50) карточки Ticket-а и Node Session: `≈3.0% · 91% cached`; без оценки —
  `12K tokens · 90% cached`. Tooltip — доля с пояснением калибровки, token-ы и доля чтения из cache, доллары
  «API-equivalent» (только Claude), период; при наведении — первый проход и доработка, роли, модели, потери cache из
  учёта этого Ticket-а или Session. У Epic-а chip-а нет. Данные — один snapshot `ledger.read` на Project за 28 дней,
  раз в 120 с, пока окно в фокусе.
- **Ловушка Codex.** Session Codex и строка без веса — только token-ы: ни доли, ни «≈0%», ни долларов; у каждого
  изменённого места есть unit test на Codex.
- **Высота карточки** (`ticket-card.ts`, `LIMITS_LINE` = 18 px): строку получает только карточка, которую называет
  snapshot (`limitsLinesOf`), через `sources/epics.ts` и `epic-layout.ts` — как chip-ы ревью.
- **Cost → доля недели.** Node Orchestrator-а и поле шапки Session view (подпись теперь «Week») показывают долю недели
  Session с «≈», без оценки — token-ы, у любой Session, а не только у Orchestrator-а. Доллары CostCounter-а — в
  tooltip-е «API-equivalent» (Q2 (а)). `CostCounter` и `turn-cost.ts` не менялись.
- **Assistant (Q8 (а)).** Обработчик `ledger.read` запоминает последнюю калибровку (`src/main/usage/last-calibration.ts`);
  `withLedgerShare` (`src/shared/assistant/budget.ts`) берёт долю 7-дневного окна из учёта, когда у калибровки есть
  оценка того же окна, иначе остаётся `cost-share`. Метод виден в разделе Assistant-а и в Settings → Assistant.
- **Сначала падающий test.** Новые и изменённые test-ы на исходниках origin/main: 18 failed, 2 файла не импортируются
  (`limits-share.test.tsx`, `ledger-last-calibration.test.ts`), exit 1. После кода — 66 файлов unit и contract test-ов
  затронутых модулей, 1478 passed, exit 0; `pnpm lint`, `pnpm typecheck` — exit 0; gate fast с временным HOME —
  exit 0, `[gate] green`.
- **e2e** (`test/e2e/limits-share.spec.ts`, новый): Project с Epic-ом из двух Ticket-ов, fixture-транскрипты
  Orchestrator-а и worker-а, привязка worker-а к Ticket-у 01, `limits.json` с неделей на 30 % — chip
  `≈15% · 90% cached` на карточке 01, нет chip-а у 02, `≈15%` на Node Orchestrator-а. В `orchestrator.spec.ts` и
  `session-view.spec.ts` доллары теперь проверяются в `title`. Локально не запускались (правило владельца): вердикт —
  CI. Строка в `scripts/e2e-specs.table.json` не добавлена: это файл проверки вне списка Ticket-а, spec без строки
  запускается всё равно.
- **Вне списка файлов Ticket-а** (нужны для того же поведения): `epic-layout.ts` и `sources/epics.ts` (высота карточки
  из snapshot-а), `LimitsBlock.tsx` (`approxShare` и `tokensShort` переехали в `session/format.ts`, общие с chip-ом),
  `src/main/ipc/ledger.ts` и `last-calibration.ts` (калибровка для Assistant-а), `src/main/assistant/window/view.ts`,
  `settings/panel.ts`, `src/shared/assistant/{budget,window,settings-view}.ts` (метод доли), страницы
  `docs/features/transcripts-and-usage.md`, `sessions.md`, `assistant.md`; перевод на русский не делался.
- **Раунд 1 review (REJECTED, PR #2444).** Доля Assistant-а больше не застывает на последней калибровке: `k` калибровки
  умножается на вызовы Assistant-а до сейчас, не выше доли окна; обе панели берут её из `assistantShares()`
  (`src/main/assistant/window/app.ts`). Node Orchestrator-а показывает chip `≈15% · 95% cached` и при наведении —
  детали Session, как `LimitsShare.tsx`. У Codex-Session tooltip Node и шапки начинается с «This Session’s tokens», без
  «of the week» и «$». Новые test-ы: проводка в `appAssistantWindow().view()` и `appAssistantSettings().view()`, Codex
  без строки учёта с ценой, строка `limits` у карточек через источник Epic-ов. 12 мутантов — все убиты. `costNumber`
  убран из `format.ts`. e2e `limits-share.spec.ts` упал на windows-e2e: рамки Epic-а не было — у spec-а не было
  stand-in-а `bin/epic-status`, которым Epic получают остальные spec-и Epic-ов (`binding.spec.ts`); добавлен.
