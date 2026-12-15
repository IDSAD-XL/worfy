# 02: Tool `profile_propose` на `worfy-canvas` и запись поля по Accept в main

Type: task
Status: done 2026-12-15T19:41Z
PR: #3112
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 2; «Решения без владельца», D2, D3, D4; «Решено при нарезке» (проверка до
карточки, два ответа, 10 минут); «Безопасность»; истории 1–3, 6

Кто: агент. Глубина review — `high` (путь агента к настройке условия merge).

## Что происходит

Номера строк — по main `12ac5c3c9`.

- У агента Project Session нет tool-а, которым он предложил бы изменение Profile. Server `worfy-canvas` описан один раз
  для обеих Vendor-ов (`canvasServer`, `src/main/mcp/canvas-server.ts:337-345`): форма tool-ов — `canvasToolShapes`
  (`src/shared/canvas/tools.ts:99-121`), описания — `canvasToolDescriptions` (`:134`), handler-ы — `handlers(context)`
  (`canvas-server.ts:173`).
- Контекст привязан к одной Session и её Project-у (`CanvasContext`, `:115-128`). Образец возможности, которую main
  даёт извне, и отказов без неё — `autopilot_start`: `autopilotStart?` и `product?` в контексте, отказы на `:302-303`,
  тексты на `:131-133`. Контекст собирает `sessionCanvas` (`:536-562`) из `CanvasRequest` (`:509-513`).
- Запись Profile одним кликом уже есть: Allow in Project для `mcp.allowed` (`src/main/ipc/profile-edit.ts:75-145`):
  `--read`, затем `--set --expect <fingerprint>`, с текстами конфликта и занятости. Проверка значения формы —
  `--check -` (`:309-316`).

## Что делаем

1. **Форма tool-а** в `src/shared/canvas/tools.ts`: `profile_propose {field: string, value: string | null, reason:
   string}`. `reason` — непустой, не длиннее 500 знаков. Описание tool-а говорит агенту: предложение ждёт клика
   владельца; можно только поля `PROFILE_PROPOSABLE_FIELDS` (Ticket 01); Project — тот, где идёт Session.
2. **Тип asker-а** в `canvas-server.ts`: `ProfileChangeAsker = (proposal: {field, current, proposed, reason}, signal:
   AbortSignal) => Promise<'accept' | 'decline' | 'cancelled' | 'unattended'>`. Поле `profileChange?` — в `CanvasContext`
   и в `CanvasRequest`. `sessionCanvas` кладёт его в контекст, кроме Product Session; контекст получает и корень
   Project-а. Строит asker Ticket 03 (Claude Code) и Ticket 04 (Codex); здесь test даёт свой.
3. **Handler `profile_propose`**, по шагам:
   1. Поле не из `PROFILE_PROPOSABLE_FIELDS` — отказ; текст называет список.
   2. Product Session или контекст без asker-а — отказ: «This Session cannot propose a Profile change: put the field,
      the value and the reason into your report.»
   3. `profile-set -C <корень Project-а> --field <field> --read` — текущее значение и fingerprint.
   4. Значение равно текущему — ответ «already set», карточки нет.
   5. `--field <field> --check -` с `{field: value}` — отказ schema сразу уходит агенту, карточки нет.
   6. Asker с сигналом на 10 минут (как `CONFIRM_WAIT_MS`, `src/main/autopilot/chat-confirm.ts:67`).
   7. `accept` — `--field <field> --expect <fingerprint из шага 3> --set -`. Ответы: записано (`Written: <field> =
      <value>`); конфликт — «the Profile changed since the card was shown; nothing written»; занят — «another change of
      the Profile is being written; nothing written»; отказ schema — его причина. Повтора записи нет: другое значение в
      Profile владелец не видел.
   8. `decline` — «Declined by the owner; nothing written». `cancelled` — «No answer (10 minutes, or the Session
      closed); nothing written: name the change in your report». `unattended` — текст шага 2.
4. **Цепочка `profile-set`** — функция в `src/main/ipc/profile-edit.ts` рядом с Allow in Project, тем же runner-ом и
   теми же кодами выхода (`PROFILE_SET_CONFLICT`, `PROFILE_SET_BUSY`, `PROFILE_SET_TOO_OLD`).
5. **Feature page** `docs/features/cards.md`: строка `profile_propose` в таблице canvas tool-ов (`:291-301`).

Границы: Ticket не трогает Vendor-драйверы и карточку. Без asker-а tool только отказывает — так до Ticket-ов 03 и 04.

## Готово, когда

- [ ] Contract test: fake asker отвечает `accept` — в sandbox Profile записан `workflow.ci_check` = `ci-ok`, ответ tool-а
      `Written: workflow.ci_check = ci-ok`; fake asker получил `current` из `--read`, а не из аргументов.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` exit 1 before the change (15 red), exit 0 after (15 green) · mac - · 8dfb25ed13115465c7a73987489cd3b980fc98e9
- [ ] Contract test: `decline`, `cancelled` и `unattended` ничего не пишут, у каждого свой ответ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` exit 1 before the change (15 red), exit 0 after (15 green) · mac - · 8dfb25ed13115465c7a73987489cd3b980fc98e9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` round 2: exit 1 with the race-without-timer mutant (asker that never answers: red), exit 0 after (19 green) · mac - · 9f6860758e589d16efb3a7c4bd3d078bfffd612f
- [ ] Contract test: Profile изменён между показом и `accept` — ничего не записано, ответ называет конфликт.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` exit 1 before the change (15 red), exit 0 after (15 green) · mac - · 8dfb25ed13115465c7a73987489cd3b980fc98e9
- [ ] Contract test: значение, которое schema не пропускает (`workflow.ci` = `nightly`), и значение, равное текущему,
      asker не зовут.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` exit 1 before the change (15 red), exit 0 after (15 green) · mac - · 8dfb25ed13115465c7a73987489cd3b980fc98e9
- [ ] Contract test: поле `workflow.pipeline`, `mode`, `tickets.path` — отказ со списком полей; Product Session и
      контекст без asker-а — отказ со словами «put … into your report».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` exit 1 before the change (15 red), exit 0 after (15 green) · mac - · 8dfb25ed13115465c7a73987489cd3b980fc98e9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` round 2: exit 1 with the Product check removed from the handler, exit 0 after (19 green) · mac - · 9f6860758e589d16efb3a7c4bd3d078bfffd612f
- [ ] Contract test: Project берётся из контекста; аргумента Project-а у tool-а нет, лишний аргумент отвергается разбором.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-propose.test.ts` exit 1 before the change (15 red), exit 0 after (15 green) · mac - · 8dfb25ed13115465c7a73987489cd3b980fc98e9
- [ ] `docs/features/cards.md` называет `profile_propose`.
  - evidence: commit pass · worfy-profile-proposal/02: canvas tool profile_propose writes a merge-condition field on the owner's Accept · - - · 8dfb25ed13115465c7a73987489cd3b980fc98e9
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) На Mac владельца, в sandbox Project-е: вызов handler-а через contract test с настоящим `profile-set`
      пишет поле; `profile --field workflow.ci_check` в этом Project-е печатает предложенное значение. Карточки ещё нет:
      её ручную проверку несёт Ticket 05.

## Тесты

- `test/contract/profile-propose.test.ts` (новый) — критерии 1–6; sandbox Profile — как в
  `test/contract/profile-edit.test.ts`.
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает: `test/unit/canvas-tools.test.ts`,
  `test/contract/canvas-tools.test.ts`, `test/contract/profile-edit.test.ts`, `test/contract/profile-propose.test.ts`.

## Где в коде

- `src/shared/canvas/tools.ts` — форма и описание `profile_propose` (`:99-121`, `:134`)
- `src/main/mcp/canvas-server.ts` — `ProfileChangeAsker`, контекст, handler, `CanvasRequest` и `sessionCanvas`
- `src/main/ipc/profile-edit.ts` — цепочка `--read` → `--check` → `--set --expect` для одного поля
- `test/contract/profile-propose.test.ts` (новый)
- `docs/features/cards.md` — таблица canvas tool-ов

## Итог

- Сначала падающий: `test/contract/profile-propose.test.ts` (15 test-ов, настоящий `bin/profile-set` в sandbox Harness
  home). До правки — exit 1, все 15 красные. После правки — exit 0.
- Tool `profile_propose {field, value, reason}`. `reason` — от 1 до 500 знаков после trim. Аргумента Project-а нет.
  Лишний ключ разбор отвергает (`STRICT_TOOLS` в `parseToolArgs`), у остальных tool-ов лишние ключи отбрасываются, как
  раньше. Предел: отказ доходит только до Codex (вызов по HTTP) и прямых вызовов. Agent SDK Claude Code разбирает
  аргументы через `z.object(shape)` до нашего разбора и лишний ключ отбрасывает молча; Project всё равно берётся из
  контекста.
- Handler идёт по шагам п. 3. Карточка получает `current` из `--read`. Запись — одна попытка с `--expect`
  fingerprint-а этого `--read`. Ожидание — `PROFILE_PROPOSE_WAIT_MS` (= `CONFIRM_WAIT_MS`). По истечении handler
  отвечает «No answer…», даже если asker не слушает сигнал.
- Цепочка `readProfileField` / `checkProfileField` / `writeProfileField` — в `src/main/ipc/profile-edit.ts`. Модуль
  грузится handler-ом при первом вызове, а не вместе с canvas-server: при загрузке он создаёт handler-ы IPC.
- Отказ schema называет поле: `Not proposed: workflow.ci must be one of "pr", "batch", null; nothing written.`
- Вне «Где в коде»:
  - `src/shared/agent/continue-plan.ts` — одна строка `profile_propose: true`: `WORFY_CANVAS_TOOLS` — `Record` по
    всем tool-ам, без неё typecheck красный.
  - `test/contract/canvas-tools.test.ts` — узкая правка существующего test-а: в точный список имён tool-ов добавлен
    `profile_propose`.
  - Описание tool-а укорочено, чтобы список tool-ов остался в пределе 6000 знаков этого test-а.
- Mutant-ы (правка в дереве, возврат из commit-а), все красные:
  - `current` из аргументов — 1 test;
  - без `--check` до карточки — 2;
  - без `.strict()` — 1;
  - свежий `--read` при Accept вместо fingerprint-а карточки — 2.
- Не проверено:
  - пункт 9 (вручную, на Mac владельца);
  - `ci-ok` на head PR не ждали;
  - gate по брифу не запускался;
  - `test/contract/profile-move.test.ts`: test watcher-а файлов «follow the files to the Workflow folder and back»
    упал по timeout-у ожидания нового Ticket-а. Код move не тронут, test повторно не гонялся.
- Токены: не известны.

### Раунд 2

Ревью раунда 1 — REJECTED: ни один test не держал предел ожидания в 10 минут. Test-овый asker сам отвечал `cancelled`
по сигналу, и мутант «гонка без таймера» оставался зелёным.

- Ожидание кончается по таймеру или по отмене вызова агентом, что бы ни делал asker. Ответ, пришедший вместе с концом
  ожидания, считается «нет ответа», и записи нет (проверка `controller.signal.aborted` после гонки).
- Новые test-ы в `test/contract/profile-propose.test.ts`:
  - asker не слушает сигнал и не отвечает никогда — через `PROFILE_PROPOSE_WAIT_MS` ответ «No answer…», `--set` не
    вызывался;
  - asker отвечает `accept` по сигналу — тот же ответ, записи нет;
  - отмена вызова (`extra.signal`) обрывает сигнал карточки. Accept и отмена в один момент ничего не пишут. Вызов,
    отменённый до карточки, никого не спрашивает;
  - Product Session через сам handler: `context({ product: true, profileChange })` — отказ;
  - `value` длиннее 1000 знаков — отказ разбора.
- Красный до правки: на коде раунда 1 exit 1 (2 из 19 красные: отмена вызова и предел `value`), после правки exit 0
  (19 зелёных).
- Mutant-ы раунда 2 (правка в дереве, возврат из копии), все красные:
  - гонка без таймера (`await asked`, `canvas-server.ts:192`) — 2 test-а, среди них asker, который не отвечает
    никогда;
  - без проверки `aborted` — 1;
  - `canvasServer` не передаёт `extra.signal` — 1;
  - handler без проверки Product — 1.
- `canvasServer` передаёт `extra.signal` вызова MCP в handler. Его даёт server по HTTP (Codex). Обёртка `tool()` Agent
  SDK у Claude Code (`src/main/vendors/claude/mcp.ts:298`) signal пока не передаёт: файл вне «Где в коде».
- `value` — не длиннее 1000 знаков (`PROFILE_PROPOSE_VALUE_MAX`).
- `src/main/mcp/agent-instructions.md`: список tool-ов в разделе Canvas называет `autopilot_start` и
  `profile_propose`; новый раздел Profile говорит агенту, когда звать `profile_propose`.
- `docs/features/cards.md`: строка `profile_propose` больше не говорит «for now, every Session». Она называет отказ
  Session-у, чей driver не даёт tool-у спросить владельца. После Ticket-а 03 строка остаётся верной.
- Все 37 файлов test-ов тронутых модулей — exit 0, `test/contract/profile-move.test.ts` в этот раз тоже зелёный.
  `pnpm typecheck` и `pnpm lint` — exit 0.
- Ветка перенесена на свежий `origin/main` (rebase без конфликтов).
