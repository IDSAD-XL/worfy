# 11: Правила по окружению — раздел про команды shell с подтверждением только для Claude Code

Type: task
Status: done 2026-12-18T14:35Z
PR: #3154
Branch: worfy-adaptive-rules/11
Blocked by: 10
Source: [spec.md](../spec.md), «Таблица решений», B1 («особенности shell, unattended и провайдера подключать по
окружению»); «Claude Code и Codex»

Кто: агент. Глубина review — `medium`.

## Что происходит

Номера строк — по main `7d0ffa795`.

- Раздел `## Shell commands without a confirmation` (`harness/hooks/rules/common.md:78` — до конца, 1 804 знака)
  описывает, какие команды Claude Code показывает человеку даже в `bypassPermissions`, и что делать в Session без
  человека (`AskUserQuestion`). Это механизм Claude Code. Codex получает тот же текст через тот же `hooks.json` и
  платит за него на каждом вызове.
- `inject-rules.mjs` уже отличает ввод Codex (`isCodexInput`, `harness/hooks/codex-input.mjs`; так часть
  `compaction` молчит на Codex, `inject-rules.mjs:11-13`).
- После Ticket-а 10 части выбираются по получателю; этот Ticket добавляет выбор по Vendor-у.

## Что делаем

1. **Новая часть `harness/hooks/rules/shell-claude.md`** — раздел `:78` до конца слово в слово.
2. **`inject-rules.mjs common`** добавляет `shell-claude` после `common`, если ввод не от Codex. Ввод Codex — без
   неё. Получатели Ticket-а 10 не меняются: Implementer и Scout на Claude Code её получают (они и запускают shell).
3. `common.md` — одна строка на месте раздела не нужна: Codex-у раздел не о чём, Claude Code получает его целиком.
4. **Contract test** в `rules-hooks.test.sh`: раздел в новой части; ввод Claude Code — есть, ввод Codex — нет;
   прежние темы раздела в `COMMON_TOPICS` (`:747-749`) проверяются в новой части.

## Готово, когда

- [ ] Shell test `rules-hooks.test.sh`: ввод Claude Code (`SessionStart`, `SubagentStart` Implementer-а) — текст
      `shell-claude.md` в выводе.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 4a196e2c835626a53a4591279767ad1f1cf073ee
- [ ] Shell test: ввод Codex — вывода `shell-claude.md` нет, `common` и `writing` по правилам Ticket-а 10 есть.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 4a196e2c835626a53a4591279767ad1f1cf073ee
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, round 2: Codex gets the unattended-run sentences · mac - · 489e608c3b81e6e3087674013971ac72e7e974cb
- [ ] Shell test: каждое предложение раздела с main `7d0ffa795` есть в `shell-claude.md`; в `common.md` его нет;
      проверка «ровно эти разделы» (`:906-912`) обновлена.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 4a196e2c835626a53a4591279767ad1f1cf073ee
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, round 2: every old sentence in exactly one file · mac - · 489e608c3b81e6e3087674013971ac72e7e974cb
- [ ] Mutant: `isCodexInput` всегда `false` — test красный.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 1 on the mutant isCodexInput always false, 10 checks red · mac - · 4a196e2c835626a53a4591279767ad1f1cf073ee
- [ ] Contract test `test/contract/codex-parity.test.ts` зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-parity.test.ts` exit 0 · mac - · 4a196e2c835626a53a4591279767ad1f1cf073ee
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-parity.test.ts` exit 0, round 2 · mac - · 489e608c3b81e6e3087674013971ac72e7e974cb
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · ci-ok and lint-typecheck success on head 5231bcd of #3154 · linux - · 5231bcdbcef6d461b5b21346c1465f61adf027a7

## Тесты

- `harness/hooks/tests/rules-hooks.test.sh` — критерии 1–4.
- Брифу — `harness/hooks/tests/rules-hooks.test.sh`, `harness/hooks/tests/session-hooks.test.sh`,
  `harness/hooks/tests/hook-cost.test.sh`, `test/contract/codex-parity.test.ts`, `test/contract/harness-hook-stdin.test.ts`.

## Где в коде

- `harness/hooks/rules/common.md` — раздел `## Shell commands without a confirmation` (`:78`)
- `harness/hooks/rules/shell-claude.md` (новый)
- `harness/hooks/inject-rules.mjs` — выбор части по Vendor-у
- `harness/hooks/tests/rules-hooks.test.sh`

## Итог

- Новая часть `harness/hooks/rules/shell-claude.md` — механизмы Claude Code из раздела «Shell commands without a
  confirmation» с main `7d0ffa795`, слово в слово: подтверждение команд, отказ в вопросе (`AskUserQuestion`), git в
  isolation worktree.
- В `common.md`, слово в слово, осталось то, что верно для любого Vendor-а (круг 2, review REJECTED): «Quote a glob
  argument» — пункт Context hygiene; «Decide by the project's rules…» и «A choice only the user can make…» — новый
  раздел «Unattended runs». Codex их получает (test раздела 5c).
- `inject-rules.mjs common` дописывает `shell-claude` сразу после `common` для ввода Claude Code, до `writing`
  (`inject-rules.mjs:130`); Implementer и Scout на Claude Code её получают. Ввод Codex (`isCodexInput`) — без неё, файл
  не читается. Нет `shell-claude.md` — `common` идёт без неё, одна строка в stderr.
- На Claude Code текст больше не тот же байт в байт: два оставленных абзаца идут до раздела shell, а не в его конце.
  Каждое предложение прежнего раздела приходит ровно один раз; новый порядок держит test раздела 5b целиком.
- Своей метки `# worfy Harness — … rules` у части нет, первая строка — заголовок раздела: ссылки агентов на раздел
  «common rules» верны, а экономия Implementer-а из Ticket-а 10 — 1 002 знака при пороге 1 000 (порог не менялся; метка
  стоила бы 38). Проверка метки в разделе 1 `rules-hooks.test.sh` ждёт для неё заголовок раздела.
- `harness/agents/implementer.md` и `reviewer.md`: правило про новую папку `mktemp -d` — без условий, ссылка на раздел —
  «On Claude Code»: из этих текстов worfy пишет агентов Codex. `harness/README.md`: на Codex основная Session получает
  три части.
- Codex на `SessionStart` и `SubagentStart` получает на 1 436 знаков меньше. Отдельного предела правил пользователя для
  Codex в `inject-rules.mjs` на main нет (бриф говорил о нём): общий предел 10 000 знаков не менялся.
- Файлы вне «Где в коде»: `harness/evals/lib/coverage.json` (новый файл правил без case-а — в `uncovered` с причиной,
  иначе `harness-evals-run.test.ts` красный); `harness/bin/tests/agents-text.test.sh` (раздел, на который ссылаются
  агенты, ищется в `shell-claude.md`, иначе красный; круг 2 — ссылка «On Claude Code»); `harness/agents/implementer.md`,
  `harness/agents/reviewer.md` (круг 2, review); `harness/bin/start-context` и `start-context.test.sh` (без
  правки `shell-claude` и `writing` уходили в несчитаемую долю правил пользователя); `src/main/projects/instructions.ts`
  и `test/unit/project-instructions.test.ts` (вкладка Context показывает `shell-claude.md` после `common.md`);
  `harness/README.md`, `docs/features/skills-agents-and-hooks.md`, `project-panel.md`, `sessions.md` — описание частей.
- Tokens: не знаю.
