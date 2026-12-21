# Spike 03: Habit-ы через hook `UserPromptSubmit` (не Ticket 03)

Дата: 2026-12-21. Ветка `spike/habits-03-hook`, draft PR, не вливать. Вопрос: во что обходится в коде место вставки
«`additionalContext` hook-а `UserPromptSubmit`» (ADR-0126, «Открытый вопрос владельцу») у Claude и у Codex.

## Итог

- **Claude — работает и дёшево.** Код занимает 9 файлов в `src/`: +129/−7 строк, почти всё из них — проброс одного
  поля. Плюс 1 contract test и учёт hook-а в fake agent. Текст владельца не меняется нигде: ни в событии `prompt`, ни в
  очереди, ни в сообщении, которое получает Claude Code. Поэтому `applied.ts`, `strip` и Ticket-ы 04–05 (вырез при
  чтении) не нужны. Ничего не пишется ни в проект, ни в `~/.claude`.
- **Codex — нет поля для контекста на каждый turn.** Самый дешёвый путь с тем же поведением — hook на уровне Session
  через `config` в `thread/start`. Для него нужно одно одобрение владельца в `/hooks` и скрипт worfy, который читает
  файл Habit-ов. Это не маленькая работа, поэтому в spike-е Codex не реализован. Альтернативы и их цена — ниже.

## Claude: что сделано (file:line)

| Что | Где |
|---|---|
| Hook: при каждом prompt-е читает Habit-ы и отвечает `{hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext}}`, по одному Habit-у на строку. Нет Habit-ов, ошибка чтения или prompt Subagent-а (`agent_id`) — ответ `{}` | `src/main/vendors/claude/options.ts:604` (`habitHooks`) |
| Hook ставится рядом с PreToolUse и cache hook-ами, не вместо них | `src/main/vendors/claude/options.ts:1004`, поле `habits` — `:397` |
| Проброс: `SessionStart.habits` → `QueryRequest.habits` → `sessionOptions` | `src/main/vendors/session.ts:205`, `src/main/agent/session/types.ts:223`, `src/main/vendors/claude/session.ts:786`, `src/main/vendors/claude/query.ts:534` |
| Session отдаёт функцию, а не список: Habit-ы читаются при каждом prompt-е, так что включение и выключение доходит до следующего сообщения живой Session | `src/main/agent/session.ts:363`, `:1233` |
| Registry и приложение: Project по `cwd` среди Project-ов, которые Machine знает сейчас (`projectForCwd`) → `enabledFor` → только тексты, которые принимает `habitTextProblem` (до 120 знаков, одна строка), отброшенные — строкой в log | `src/main/agent/session/registry.ts:61`, `src/main/agent/app-registry.ts:103` (`sessionHabitsOf`), `:116` (`appSessionHabits`) |
| Fake agent запускает UserPromptSubmit hook-и запроса на каждом сообщении и пишет `promptHook` | `src/main/agent/fake-query.ts:76`, `:369`; `src/main/vendors/claude/query.ts:385` (`fakeUserPromptSubmit`), `:576` (обвязка для e2e) |

Contract test `test/contract/habits-hook.test.ts` (6 test-ов, зелёные). Что он проверяет:

- Project с двумя включёнными Habit-ами и одним выключенным даёт `additionalContext` из двух строк. Событие `prompt` и
  сообщение для Claude Code — текст владельца без изменений.
- Habit, выключенный между сообщениями, пропадает из следующего.
- Project без Habit-ов и папка вне Project-ов не дают ничего.
- «Habit» в 5000 знаков и многострочный «Habit», записанные в `habits.json` в обход UI, в вывод hook-а не попадают. Habit-ы
  Project-а, убранного из списка, тоже.
- Prompt Subagent-а и ошибка чтения дают `{}`.
- `sessionOptions` кладёт `UserPromptSubmit` рядом с `PreToolUse`, `SessionStart` и `PostModelSwitch`.

Своих mutant-ов три, все test-ы ловят. Без `habits` в `begin()` падают 3 test-а. Без hook-а в `sessionOptions`
падает 1. Без фильтра `habitTextProblem` падает 1.

**Открытый вопрос — guard на файлы Habit-ов.** `HabitStore.read` (`src/main/habits/store.ts:167`) читает `habits.json`
без проверки текста: в `src/shared/habits.ts:25` стоит `text: z.string()`. Файл лежит в данных worfy, и агент в
`bypassPermissions` может его переписать. Фильтр в spike-е ограничивает вред: в контекст попадают не больше 10 строк,
каждая до 120 знаков и в одну строку. Но агент всё ещё может сам себе завести короткий «Habit». Autopilot-Session-ы
закрыты guard-ом данных worfy (`src/main/agent/auto-approve/roots.ts:155`, `dataDir`). Для Session-ов с человеком
такого guard-а нет. Решить в Ticket 03 или отдельным Ticket-ом; в spike-е не строился.

**Hook-и Harness и hook worfy живут вместе.** `stage-lines.mjs` — command hook плагина. Hook worfy — callback SDK в
`options.hooks`. Claude Code запускает все hook-и события и делает из каждого `additionalContext` отдельное вложение
`hook_additional_context`. Так устроен сам CLI: тип `hook_additional_context` с `content.*` есть в бинарнике
claude-agent-sdk 0.3.332. Модель получает оба. Fake agent склеивает ответы всех callback-ов по порядку.

**Исключения.**
- One-shot вызовы (`one-shot.ts`, narrator, terminal-ai, propose) строят свои options без `habits` — у них Habit-ов
  нет by construction.
- `askAside` идёт control request-ом `side_question`, мимо очереди prompt-ов. Своего hook-а вопрос не получает. Но
  fork истории несёт вложения прошлых сообщений, как и с вариантом «текст сообщения».
- Subagent-ы: UserPromptSubmit срабатывает только на prompt главного потока, а при `agent_id` hook молчит.

## Transcript Claude: где видны Habit-ы

Claude Code пишет `additionalContext` строкой `{"type":"attachment","attachment":{"type":"hook_additional_context",
"content":[…],"hookEvent":"UserPromptSubmit",…}}` рядом с записью `user`. Сама запись `user` — текст владельца.

- **Чат при повторном открытии** (`src/main/vendors/claude/history.ts` → `src/shared/transcript/parse.ts:336`,
  `HOOK_OUTPUTS` `:370`) показывает такое вложение как успешный hook с текстом: строка hook-а с галочкой и Habit-ами.
  Это проверено test-ом `test/unit/transcript-hooks.test.tsx:41` на SessionStart. Habit-ы видны там как «hook
  UserPromptSubmit», а не как слова владельца. Если владелец не хочет видеть их и там, нужна одна строка в `parse.ts`:
  скрыть `hook_additional_context` с `hookEvent: 'UserPromptSubmit'`. Либо показать их свёрнутой строкой «Habits».
- **Поиск, название Session, turns, Flight recorder** читают записи `user`. Habit-ов в них нет, и вырезать ничего не
  нужно.
- **Живой чат:** при `includeHookEvents` SDK шлёт `hook_started`/`hook_response` для command hook-ов. Шлёт ли он их для
  callback hook-а SDK — **не проверено** (настоящий `claude` в spike-е не запускался).

## Codex: что нашёл

- **Поля на каждый turn нет.** `turn/start` принимает только `input: Array<UserInput>`
  (`src/main/vendors/codex/protocol/ts/v2/TurnStartParams.ts:18`), а `UserInput` — это text, image, audio, skill или
  mention (`v2/UserInput.ts`). Тип `AdditionalContextEntry` (`v2/AdditionalContextEntry.ts`) в протоколе 0.166.0 не
  использует ни один запрос.
- **`developerInstructions` задаётся на весь thread** (`v2/ThreadStartParams.ts:16`, `v2/ThreadResumeParams.ts:33`).
  worfy уже передаёт его (`src/main/vendors/codex/session.ts:1027`, `mcp.ts:530`). Одобрения не нужно, но Habit-ы
  читаются только при старте или resume процесса, а не при каждом сообщении. По месту это ближе к system prompt
  (5/5 в эксперименте Ticket-а 01, но на Claude).
- **`thread/inject_items`** (`v2/ThreadInjectItemsParams.ts:8`: «Raw Responses API items to append to the thread's
  model-visible history») можно звать перед `turn/start` (`session.ts:620`) с developer-сообщением Habit-ов. Это
  работает на каждый turn и без одобрения. Цена: элемент остаётся в истории и в rollout. Слать его стоит только когда
  список изменился. Как такой элемент покажет `src/main/vendors/codex/history.ts`, не проверено.
- **Hook через `config` в `thread/start`.** Источник `sessionFlags` (`v2/HookSource.ts`). По исходникам codex-rs
  rust-v0.166.0 (`hooks/src/engine/discovery.rs`, `hook_trust_status`) такой hook запускается только при
  `trusted_hash == current_hash`, как hook пользователя или проекта. Без одобрения работают только managed-источники.
  Hash считается от события, matcher-а и handler-а (команды), путь в него не входит. Значит, команда должна быть
  постоянной: `node <скрипт worfy> <файл Habit-ов в данных worfy>`, а Habit-ы — в файле, который worfy переписывает.
  Тогда владелец один раз одобряет hook в `/hooks`, и изменения Habit-ов hash не трогают.
  - Нужно: скрипт в ресурсах приложения, файл Habit-ов на каждую Session или Project в `WORFY_DATA_DIR` (запись при
    каждом изменении в store) и строка в `config`.
  - Не проверено: попадает ли `config` из `thread/start` в слой `SessionFlags` и где задаётся `bypass_hook_trust`.
- **Запись в `hooks.json` в `CODEX_HOME`** — это запись в домашнюю папку пользователя (против ADR-0005). Одобрение по
  hash всё равно нужно. Отклонено.
- **Чем Codex отдаёт `additionalContext` модели** (developer-сообщение или фрагмент сообщения пользователя) и пишет ли
  его в rollout — по `hooks/src/events/user_prompt_submit.rs` не определено, это в `codex-rs/core`.

**Самый дешёвый путь для Codex** зависит от того, нужен ли контекст на каждый turn. Если хватает обновления при
старте процесса, это `developerInstructions` (~10 строк, без одобрения). Если нужен на каждый turn без одобрения —
`thread/inject_items` при изменении списка. Hook через `config` даёт то же поведение, что у Claude, но ценой
одобрения и файла.

## Одобрение по Vendor-ам

- **Claude:** не нужно. Callback hook SDK живёт в процессе worfy, Claude Code его не показывает в `/hooks` и не
  спрашивает. `disableAllHooks` в settings пользователя, по документации SDK, может выключить и его — не проверено.
- **Codex:** hook через `config` или `hooks.json` требует одного одобрения в `/hooks`, повторно — при изменении команды.
  `developerInstructions` и `inject_items` одобрения не требуют.

## Что написать в Ticket 03, если владелец подтвердит hook

1. Поправить «Что делаем»: никакого `forDriver` и `applied.ts`, никакого `strip`. Вместо этого
   `SessionStart.habits: () => string[]` (читается на каждом prompt-е) и hook `UserPromptSubmit` в
   `src/main/vendors/claude/options.ts` — как в этом spike-е. Фильтр `habitTextProblem` и список Project-ов — в общем шве
   (`sessionHabitsOf`), так что Codex получит те же строки. Guard на `habits.json` для Session-ов с человеком —
   решение владельца (см. «Открытый вопрос»).
2. Codex: выбрать один из трёх путей выше. Рекомендация spike-а — `developerInstructions` на старте процесса плюс
   `thread/inject_items` при изменении списка. Нужен test на fake Codex app-server.
3. Ticket-ы 04–05 закрыть как ненужные. Пробел Masking `MODEL_LINE` — отдельный Ticket.
4. Решить, как чат показывает строку hook-а `UserPromptSubmit` с Habit-ами: оставить, свернуть в «Habits» или скрыть
   (`parse.ts`, одна строка).
5. Проверка на настоящем Claude Code (ручная или платный eval): hook доходит до модели вместе с `stage-lines.mjs`; как
   выглядят `hook_response` в живом чате; не срабатывает ли hook на `side_question`.
6. Amendment к ADR-0126 о месте вставки — Orchestrator.
