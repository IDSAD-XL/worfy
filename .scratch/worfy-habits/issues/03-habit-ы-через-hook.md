# 03: Включённые Habit-ы доходят до модели вне текста владельца: hook `UserPromptSubmit` у Claude, developer-контекст у Codex

Type: task
Status: done 2026-12-21T07:21Z
PR: #3200
Branch: worfy-habits/03
Blocked by: 01, 02
Source: [spec.md](../spec.md), «Что делаем», 2; «Решено после критика», 4; ADR-0126, Amendment 2026-12-21

Кто: агент. Глубина review — `high` (что получает модель у всех Session).

Переписан 2026-12-21 по решению владельца: Habit-ы идут как `additionalContext` hook-а `UserPromptSubmit`, а не хвостом
в тексте сообщения (ADR-0126, Amendment 2026-12-21; эксперимент — `evals-history/habits-2026-12/report.md`, «Round 2»).
У Codex hook-а без одобрения владельца нет, поэтому там тот же список идёт developer-контекстом (пункт 3).
Основа — spike на ветке `origin/spike/habits-03-hook`, файл `.scratch/worfy-habits/spikes/03-hook.md` (draft PR #3194,
не вливать): там Claude-часть уже сделана и проверена contract test-ом, Codex-часть только разобрана.

## Что происходит

`Session.send` (`src/main/agent/session.ts`) — единственная точка для поля ввода, Autopilot, Orchestrator, Card,
Product Session и Node-Session-ов. Хранилище Ticket-а 02 отдаёт включённые Habit-ы Project-а и «всех Project-ов»
(`HabitStore.enabledFor`, `src/main/habits/store.ts:85`). Claude Code принимает hook-и в options Agent SDK
(`src/main/vendors/claude/options.ts`, рядом с PreToolUse и cache hook-ами) и пишет каждый `additionalContext` в
transcript отдельным вложением `hook_additional_context` рядом с записью `user`; сама запись `user` — текст владельца.
Чат при повторном открытии показывает такое вложение строкой успешного hook-а (`src/shared/transcript/parse.ts:370`,
`HOOK_OUTPUTS`). У Codex поля для контекста на каждый turn нет: `turn/start` принимает только `input`
(`src/main/vendors/codex/protocol/ts/v2/TurnStartParams.ts:18`).

`HabitStore.read` (`src/main/habits/store.ts:167-171`) читает `habits.json` без проверки текста (`text: z.string()`,
`src/shared/habits.ts:25`). Файл лежит в данных worfy; агент в `bypassPermissions` или правка руками может записать туда
что угодно: строку в 5000 знаков, многострочный текст, Habit-ы Project-а, который уже убран из списка.

## Что делаем

1. **Claude — программный hook.** Как в spike-е: `SessionStart.habits: () => string[]` (функция, а не список: Habit-ы
   читаются на каждом prompt-е, включение и выключение доходит до следующего сообщения живой Session-а) →
   `QueryRequest.habits` → `sessionOptions`, где callback hook `UserPromptSubmit` отвечает
   `{hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext}}`, по одному Habit-у на строку. Нет
   Habit-ов, ошибка чтения или prompt Subagent-а (`agent_id` во входе hook-а) — ответ `{}`. Hook-и Harness
   (`stage-lines.mjs` и другие command hook-и) остаются: Claude Code запускает все hook-и события, модель получает
   каждый `additionalContext` отдельно.
2. **Общий шов для обоих Vendor-ов** (`sessionHabitsOf` в `src/main/agent/app-registry.ts`, как в spike-е):
   - Project Session-а — по `cwd` среди Project-ов, которые Machine знает сейчас (`projectForCwd`). Session без Project-а
     и Session в папке убранного Project-а Habit-ов не получают: файл Habit-ов убранного Project-а не читается.
   - Каждый текст проходит `habitTextProblem` (`src/shared/habits.ts:42`): до 120 знаков, одна строка. Отброшенный —
     строкой в log без текста Habit-а, только id и причина.
   - Не больше 10 строк (лимит Ticket-а 02) — и при файле, записанном в обход UI.
3. **Codex — `developerInstructions` на старте процесса плюс `thread/inject_items` при изменении списка** (вывод
   spike-а, принят Orchestrator-ом 2026-12-21). Поля для контекста на каждый turn у Codex нет: `turn/start` принимает
   только `input` (`v2/TurnStartParams.ts:18`). Поэтому:
   - при старте и resume процесса — включённые Habit-ы из того же шва (пункт 2) в `developerInstructions`
     (`v2/ThreadStartParams.ts:16`, `v2/ThreadResumeParams.ts:33`), рядом с тем, что worfy уже передаёт туда
     (`src/main/vendors/codex/session.ts:1027`, `mcp.ts:530`);
   - перед `turn/start` (`session.ts:620`), если список Habit-ов изменился с прошлого turn-а, — один вызов
     `thread/inject_items` (`v2/ThreadInjectItemsParams.ts:8`) с developer-сообщением нового списка; не изменился —
     ничего. Элемент остаётся в истории и в rollout Codex: проверить, как его показывает
     `src/main/vendors/codex/history.ts`, и не показывать его владельцу строкой сообщения (как пункт 4).

   Одобрения ни один из двух шагов не требует. Hook Codex через `config` в `thread/start` или `hooks.json` отклонён: Codex
   запускает такой hook только после одобрения его hash владельцем в `/hooks` (codex-rs 0.166.0,
   `hooks/src/engine/discovery.rs`, `hook_trust_status`), команда должна быть постоянным скриптом worfy, а
   `hooks.json` лежит в `CODEX_HOME` пользователя (ADR-0005). Текст владельца в `turn/start` не меняется.
4. **Чат.** При повторном открытии истории вложение `hook_additional_context` с Habit-ами сейчас показывается строкой
   успешного hook-а (`src/shared/transcript/parse.ts:336`, `HOOK_OUTPUTS` `:370`; проверено на SessionStart test-ом
   `test/unit/transcript-hooks.test.tsx:41`). Решить в Ticket-е — показать или скрыть — и записать в «Итог» с
   причиной. Довод за «скрыть»: решение владельца 2026-12-20 (spec, «Решения владельца», 3) — Habit-ы незаметны в
   чате; тогда скрыть только вложение hook-а worfy, вложения hook-ов Harness — как сейчас (как отличить — по коду).
   Довод за «показать» (или свернуть в строку «Habits»): строка подписана как hook, а не как слова владельца. Живой
   чат: шлёт ли SDK `hook_started` / `hook_response` для callback hook-а при `includeHookEvents` — то же правило.
5. **Не получают Habit-ов**: побочный вопрос (`askAside`, `src/main/agent/session.ts:823`, control request
   `side_question` мимо очереди prompt-ов — hook на нём не срабатывает), one-shot вызовы (`one-shot.ts`, narrator,
   terminal-ai, `propose.ts` — свои options без `habits`), Subagent-ы (`agent_id`).
6. **Записи «что дописано» нет.** Прежний план хранил хвосты на Project (`applied.ts`) и вырезал их функцией `strip` при
   чтении. С hook-ом это не нужно: текст владельца не меняется ни в событии `prompt`, ни в очереди, ни в transcript-е,
   поэтому чату, истории, поиску, названию Session-а, Run history, turns и подсчёту повторов (Ticket 08) вырезать
   нечего. Какие Habit-ы получила модель на данном ходу, хранит сам transcript Claude — вложение
   `hook_additional_context`. Ticket 05 снят, Ticket 04 сужен до `MODEL_LINE`.

## Открытый вопрос (не решение) — guard на файлы Habit-ов вне Autopilot

Фильтр пункта 2 ограничивает вред от файла, записанного в обход UI: не больше 10 строк по 120 знаков в одну строку.
Но агент всё ещё может завести себе короткий «Habit» записью в `habits.json`. Session-ы Autopilot закрыты guard-ом
данных worfy (`src/main/agent/auto-approve/roots.ts:155`, `dataDir`); у Session-ов с человеком такого guard-а нет.
Решение — не в этом Ticket-е: Orchestrator приносит владельцу выбор (guard в этом Ticket-е, отдельный Ticket или
оставить как есть), Ticket идёт без guard-а, если ответа нет.

## Готово, когда

- [ ] Contract test `habits-hook.test.ts`: Project с двумя включёнными Habit-ами и одним выключенным даёт
      `additionalContext` из двух строк; событие `prompt` и сообщение для Claude Code — текст владельца без изменений.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-hook.test.ts` exit 0 · mac - · 8053763f5
- [ ] Test: Habit, выключенный между двумя сообщениями живой Session-а, во втором `additionalContext` отсутствует.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-hook.test.ts` exit 0 · mac - · 8053763f5
- [ ] Test: Project без Habit-ов и папка вне Project-ов — ответ `{}`; Habit-ы убранного Project-а не идут.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-hook.test.ts` exit 0 · mac - · 8053763f5
- [ ] Test: «Habit» в 5000 знаков и многострочный «Habit», записанные в `habits.json` в обход UI, в вывод hook-а не
      попадают; 11 включённых строк в файле дают не больше 10.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-hook.test.ts` exit 0 · mac - · 8053763f5
- [ ] Test: prompt Subagent-а и ошибка чтения дают `{}`; `askAside` и one-shot вызов hook-а Habit-ов не имеют.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-hook.test.ts` exit 0 · mac - · 8053763f5
- [ ] Test: `sessionOptions` кладёт `UserPromptSubmit` рядом с `PreToolUse`, `SessionStart` и `PostModelSwitch`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-hook.test.ts` exit 0 · mac - · 8053763f5
- [ ] Решение пункта 4 (показать или скрыть строку hook-а с Habit-ами при повторном открытии) записано в «Итог»;
      test разбора transcript-а закрепляет выбранное, вложение hook-а Harness показывается, как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-hooks.test.tsx` exit 0 · mac - · 8053763f5
- [ ] Test (fake Codex app-server): `thread/start` несёт Habit-ы в `developerInstructions`; изменение списка между
      двумя сообщениями даёт один `thread/inject_items` перед вторым `turn/start`, без изменения — ни одного; текст
      `turn/start` — текст владельца.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-codex.test.ts` exit 0 · mac - · 8053763f5
- [ ] Свои mutant-ы: без `habits` в начале Session-а; без hook-а в `sessionOptions`; без фильтра `habitTextProblem`;
      без пропуска убранного Project-а — test-ы красные.
  - evidence: test-run pass · 10 mutants applied in turn, `node scripts/vitest-electron.mjs` on habits-hook and habits-codex exit 1 for each · mac - · 8053763f5
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: ci-check pass · CI run 50744027014 on PR #3200: ci-ok pass (lint, typecheck, linux-tests 1-3, windows full-suite) · linux - · d4271f00d92733b9ea72417d279a16360544fa56
- [ ] (вручную) Orchestrator: одна живая проверка на настоящем Claude Code (платный запуск, не implementer): hook
      worfy доходит до модели вместе с `stage-lines.mjs`, как выглядит строка hook-а в живом чате, hook не
      срабатывает на `side_question`.
  - needs: mac stable
  - evidence: test-run pass · live run on Claude Sonnet 5.6 with the Harness plugin: the model quoted both Habits and the Stage line of stage-lines.mjs, a Habit switched off was absent from the next message, side_question made 0 hook calls; the live stream shows no line of the worfy hook · mac dev · 29f64f63a
- [ ] (вручную) Владелец на Stable: Habit «Если нужный порт занят — убей процесс на нём и продолжай, не спрашивая.» в
      Claude Session и в Codex Session; агент освобождает порт; сообщение владельца в чате — без фразы.
  - needs: mac stable

## Test-ы

- `test/contract/habits-hook.test.ts` (new; основа — spike), test разбора transcript-а рядом с
  `test/unit/transcript-hooks.test.tsx`, test Codex-пути на fake Codex app-server

## Где в коде

- `src/main/vendors/claude/options.ts`, `src/main/vendors/claude/query.ts`, `src/main/vendors/claude/session.ts`,
  `src/main/vendors/session.ts`
- `src/main/agent/session.ts`, `src/main/agent/session/types.ts`, `src/main/agent/session/registry.ts`,
  `src/main/agent/app-registry.ts`, `src/main/agent/fake-query.ts`
- `src/main/vendors/codex/session.ts`, `src/main/vendors/codex/mcp.ts` (`developerInstructions`),
  `src/main/vendors/codex/history.ts` (элемент `inject_items` в истории)
- `src/shared/transcript/parse.ts` (строка hook-а worfy в чате)
- `test/contract/habits-hook.test.ts`, `test/unit/transcript-hooks.test.tsx`

## Итог

- **Claude** — как в spike-е (`origin/spike/habits-03-hook`, перенесён cherry-pick-ом): callback hook `UserPromptSubmit`
  (`habitHooks`, `src/main/vendors/claude/options.ts`) рядом с PreToolUse и cache hook-ами; `SessionStart.habits` —
  функция, Habit-ы читаются на каждом prompt-е. One-shot вызовы не получают hook даже при подсунутом `habits`:
  `draftSessionOptions` убирает его из типа и из options.
- **Общий шов** — `sessionHabitsOf` (`src/main/agent/app-registry.ts`): Project по `cwd` среди Project-ов, которые
  Machine знает сейчас; первые 10 включённых в порядке store (как `enabledFor` и chip: Habit «not sent: over 10» не
  уходит и после фильтра); затем `habitTextProblem` — отброшенный Habit даёт строку log с id и причиной, без текста;
  пробелы по краям текста обрезаются.
- **Masking (round 2, вердикт REJECTED #3200 r1)** — каждая строка Habit-а проходит `Session.agentText`
  (`src/main/agent/session.ts`, там же, где `SessionStart.habits`), как сообщения Session-а: по Masking Project-а и в
  таблице Session-а. Так и hook Claude, и `developerInstructions` / `thread/inject_items` Codex получают placeholder-ы
  вместо значений найденных категорий и слов собственного списка Project-а; `docs/features/masking.md` («every text
  worfy gives an agent goes through one point») остаётся верным. Строку для модели о placeholder-ах (`MODEL_LINE`)
  Habit не добавляет: её несёт первое замаскированное сообщение владельца.
- **Текст Habit-а** (round 2): `habitTextProblem` отказывает и невидимым format-символам (`\p{Cf}`: bidi override,
  zero-width space, BOM, tag characters) — что владелец видит в поле, то читает модель.
- **Codex** (`src/main/vendors/codex/session.ts`): `codexHabitsText` — строка-заголовок («a later list replaces this
  one») и по одному Habit-у на строку; пустой список — «none apply now». Старт треда — текст в `developerInstructions`
  рядом с инструкциями MCP-серверов worfy (без Habit-ов — ничего); resume — текст всегда, даже пустой, и первый turn
  после resume сообщает список ещё раз: в истории треда может лежать вставленный список позже инструкций. Ошибка
  чтения Habit-ов на старте или resume — без текста, список сообщает первый turn, который его прочёл. Перед `turn/start`, если текст отличается от последнего сказанного, — один
  `thread/inject_items` с developer-сообщением; не изменился — ничего; отказ inject — строка log, turn идёт, следующий
  пробует снова (fake app-server отвечает ошибкой — test). `/compact` и `/review` — не сообщения владельца, список не
  сообщают. Сообщение, направленное в идущий turn (`turn/steer`), ничего не сообщает. После компакции
  (`contextCompaction`) тред считается знающим список старта: компакция оставляет `developerInstructions` и выкидывает
  вставленные сообщения, поэтому изменённый список сообщается снова.
- **История Codex** — `history.ts` не тронут: `thread/read` в codex-rs rust-v0.166.0
  (`app-server-protocol/src/protocol/thread_history.rs`, `handle_response_item`) пропускает сообщения с ролью не `user`,
  так что developer-сообщение inject не становится ни `userMessage`, ни другим элементом истории.
- **Решение пункта 4 — показать** (строкой hook-а, как сейчас, свёрнутой). Причина: вложение `hook_additional_context`
  Claude Code 0.3.332 не отличает callback hook worfy от command hook-а Harness — у обоих `hookName: "UserPromptSubmit"`,
  поля `command` нет (код CLI: `content, hookName: ze, toolUseID, hookEvent: ze`). Скрыть только Habit-ы можно лишь
  меткой в самом `additionalContext` (меняет текст, который проверял эксперимент ADR-0126) или скрыв все вложения
  `UserPromptSubmit` (прячет строки Harness, что пункт 4 запрещает). Строка подписана «UserPromptSubmit hook», текст
  Habit-ов виден только после раскрытия, сообщение владельца — без фразы. Закреплено
  `test/unit/transcript-hooks.test.tsx` (Habit-ы — свёрнутая строка hook-а, строка Harness — рядом, как раньше).
  Если владелец захочет скрыть: нужна метка в `additionalContext` — отдельное решение.
- Test-ы: `test/contract/habits-hook.test.ts` (Claude, 12 test-ов), `test/contract/habits-codex.test.ts` (Codex на fake
  app-server, 10 test-ов; сценарии `habits.jsonl`, `habits-compact.jsonl`, `habits-compact-same.jsonl`,
  `habits-inject-refused.jsonl`, `habits-resume.jsonl`), `test/unit/transcript-hooks.test.tsx` (+3),
  `test/unit/agent-query-factory.test.ts` (+2: проводка `sdkQueryFactory` и fake-агента),
  `test/contract/app-registry-habits.test.ts` (новый: `sharedRegistry` отдаёт Habit-ы Project-а приложения),
  `test/contract/habits-store.test.ts` (+4 строки: format-символы). Mutant-ы — каждый даёт красный test: без `habits` в начале Session-а (8 красных), без hook-а в `sessionOptions`
  (1), без фильтра `habitTextProblem` (1), без пропуска убранного Project-а (список прочитан один раз; 1), без лимита
  10 (1), без проверки `agent_id` (1), Codex без inject (3), без Habit-ов в `developerInstructions` (2), inject на
  каждом turn-е (3), без сброса после компакции (1). Round 2 — ещё 11, все красные: Habit-ы без Masking (2), без
  `habits` в `sdkQueryFactory` (1) и в проводке fake-агента (1), `sharedRegistry` без Habit-ов (1),
  `appSessionHabits` без Project-ов (1), отказ inject бросает ошибку (1), resume считается сказанным (1), без `\p{Cf}`
  (4), фильтр до среза (1), без trim (1), компакция всегда сбрасывает в null (1).
- Страница `docs/features/habits.md` — раздел «Habits in a message».
- Вне «Где в коде»: исключения `result thread/inject_items` и `error thread/inject_items` в
  `test/contract/codex-compat.test.ts` — записи живого Codex этого вызова не содержат, fake отвечает по schema 0.166.0
  (пустой объект) или ошибкой JSON-RPC; без них test сверки fake-а красный. По вердикту r1 тронуты ещё
  `src/shared/habits.ts` (`\p{Cf}`) и `test/contract/habits-store.test.ts`.
- Не проверено здесь: живой Claude Code (hook вместе с `stage-lines.mjs`, строка hook-а в живом чате, `side_question`)
  и живой Codex (принимает ли 0.166.0 developer-элемент `inject_items` в этой форме) — ручные пункты.

**Живая проверка, 2026-12-22 (Orchestrator, Claude Sonnet 5.6, main 29f64f63a, настоящий plugin Harness).** Модель
процитировала оба Habit-а и Stage line от `stage-lines.mjs`, ответ следовал Habit-ам. Habit, выключенный перед вторым
сообщением, в нём отсутствовал. В живом потоке события `hook_started` и `hook_response` даёт только command hook
Harness: hook worfy строки в чате не показывает. В transcript-е два вложения `hook_additional_context`, текст сообщения
без изменений. На `side_question` hook не сработал ни разу. Пункт 11 остаётся неотмеченным: это ручной пункт, его
закрывает слово владельца, screenshot или видео.
