# 256 — "Always allow" для Monitor и других инструментов, которые запускают shell

Type: bug
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: worfy-polish/256
Blocked by: —
Source: max-review 2026-12-21 (Orchestrator) — вердикт REJECTED по PR #3182 (worfy-polish 253), находки обеих моделей.

Кто: агент. Глубина review — `high`: это permission-ы Session, security-relevant.

## Что происходит

- Monitor запускает shell-команду: у `MonitorInput` поле `command` — «Shell command or script»
  (`node_modules/@anthropic-ai/claude-agent-sdk/sdk-tools.d.ts:2976-2996`, SDK 0.3.332), альтернатива — `ws.url`.
- `SHELL_TOOLS` знает только Bash и PowerShell (`src/main/vendors/claude/session.ts:113`), поэтому
  `claudeAlwaysScope` (`src/main/vendors/claude/session.ts:133-150`) даёт Monitor ключ по имени инструмента
  (`:149`): одно "Always allow this tool" на `tail -f log` пропускает потом любой Monitor этой Session, `rm -rf ~` в том
  числе.
- Подпись WebFetch — "Always allow this host" без имени host-а (`src/main/vendors/claude/session.ts:147`). Ключ — host
  по `new URL(url).host` (`:146`), а человек читает URL глазами: `https://github.com@evil.example.org/x` выглядит как
  github.com, а запоминается `evil.example.org`.
- Ключ Bash — только строка команды (`src/main/vendors/claude/session.ts:134-136`): "Always allow" на `npm test` в
  sandbox-е пропускает и тот же `npm test` с `dangerouslyDisableSandbox: true` (`sdk-tools.d.ts:841`, `BashInput`), то
  есть без sandbox-а.
- Request, у которого Claude Code поставил `suppressAlwaysAllowRule`, идёт в gate без `remember`
  (`src/main/vendors/claude/session.ts:184-188`), и gate берёт ключом subject, то есть имя инструмента
  (`src/main/agent/permissions.ts:112`), и отвечает запомненным ответом без вопроса (`:113`). Так "Always allow this
  tool" на MCP-инструмент отвечает и на тот request этого инструмента, на котором Claude Code запретил предлагать
  "Always allow". Было до 253, но 253 не закрыл.
- cwd: в input Bash его нет (`BashInput`, `sdk-tools.d.ts:809-842`), в опциях `canUseTool` тоже нет; shell Claude Code
  хранит текущую папку между вызовами, и worfy не видит, в какой папке пойдёт команда.

## Что делаем

1. Monitor — shell-инструмент с двумя целями:
   - есть `command` — ключ: инструмент, флаг sandbox-а и точная строка команды, подпись "Always allow this command";
   - нет `command`, есть `ws.url` — ключ: инструмент и host из `ws.url` (невалидный URL — сама строка), подпись с
     именем host-а, как у WebFetch;
   - нет ни того, ни другого — "Always allow" не предлагается.
2. Подпись WebFetch (и Monitor по `ws`) называет host, который запоминается: "Always allow host evil.example.org". Невалидный
   URL — подпись с самой строкой, обрезанной для кнопки.
3. Ключ Bash и PowerShell включает `dangerouslyDisableSandbox` (true / отсутствует): "Always allow" команды в sandbox-е
   не покрывает ту же команду без sandbox-а, и наоборот. Подпись для запуска без sandbox-а говорит об этом:
   "Always allow this command without sandbox".
4. cwd в ключ не входит — решение ticket-а. Причина: worfy не знает папку, в которой пойдёт команда (её нет ни в input,
   ни в опциях `canUseTool`); ключ с папкой Session давал бы видимость точности, которой нет. Цена: "Always allow" на
   `rm -rf build` покрывает ту же строку после `cd` в другую папку; но `cd` сам по себе — другая команда и спрашивает
   отдельно, а `cd x && rm -rf build` — другая строка и тоже спрашивает. Это предложение записать в
   `docs/features/sessions.md`.
5. Request без ключа, который можно запомнить (`suppressAlwaysAllowRule`, или shell, файл, Monitor без цели), никогда
   не получает запомненный ответ: driver Claude явно говорит gate-у «не отвечать из памяти» (поле в `PermissionAsk`),
   gate не ищет его в `remembered`. Codex не меняется: его subject уже узкий
   (`src/main/vendors/codex/approvals.ts`).
6. `docs/features/sessions.md`, раздел Permissions (`:318-323`): Monitor, host в подписи, флаг sandbox-а, cwd.

Вне ticket-а: guards Product Session и памяти не знают Monitor — `productToolDecision` пропускает любой инструмент вне
своих таблиц (`src/main/agent/product-guard.ts:144-147`), `memory-guard.ts:77-96` так же; значит, Monitor с `command`
обходит запрет git и записи в Product Session. Это отдельный ticket (решение оркестратора), не этот.

## Готово, когда

- [ ] Test: "Always allow" на Monitor `tail -f a.log` — второй такой же Monitor проходит без вопроса, Monitor
  `rm -rf build` спрашивает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 5086d48aec93215471b6b6a29cbc3b35ba70c057
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 49ca3308b76d7c7471fc2ce0edc88503cb7d584f
  - evidence: review pass · PR #3245 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: Monitor с `ws.url` помнится по host-у; Monitor без `command` и без `ws` не получает "Always allow".
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 5086d48aec93215471b6b6a29cbc3b35ba70c057
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 49ca3308b76d7c7471fc2ce0edc88503cb7d584f
  - evidence: review pass · PR #3245 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: подпись WebFetch для `https://github.com@evil.example.org/x` называет `evil.example.org`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 5086d48aec93215471b6b6a29cbc3b35ba70c057
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 49ca3308b76d7c7471fc2ce0edc88503cb7d584f
  - evidence: review pass · PR #3245 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: "Always allow" на Bash `npm test` не пропускает `npm test` с `dangerouslyDisableSandbox: true`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 5086d48aec93215471b6b6a29cbc3b35ba70c057
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 49ca3308b76d7c7471fc2ce0edc88503cb7d584f
  - evidence: review pass · PR #3245 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: после "Always allow this tool" на MCP-инструмент request того же инструмента с `suppressAlwaysAllowRule`
  спрашивает, а не получает запомненный ответ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 5086d48aec93215471b6b6a29cbc3b35ba70c057
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts --repeats 9` exit 0 · mac - · 49ca3308b76d7c7471fc2ce0edc88503cb7d584f
  - evidence: review pass · PR #3245 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Mutant: Monitor снова ключом по имени, флаг sandbox-а выкинут из ключа, gate отвечает из памяти на request с
  запретом — каждый красный в test-ах выше.
  - evidence: test-run pass · 15 mutants, these three among them: each red in `node scripts/vitest-electron.mjs test/unit/claude-permission-options.test.ts test/contract/permissions.test.ts` exit 1 · mac - · 5086d48aec93215471b6b6a29cbc3b35ba70c057
  - evidence: review pass · PR #3245 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] `docs/features/sessions.md` описывает Monitor, host в подписи, sandbox и выбор про cwd.
  - evidence: commit pass · worfy-polish/256: Always allow remembers the command of Monitor, names the host, and never answers what must be asked · - - · 5086d48aec93215471b6b6a29cbc3b35ba70c057
  - evidence: review pass · PR #3245 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0 через gate fast; `node scripts/check-personal.mjs` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/claude-permission-options.test.ts` — ключ и подпись Monitor, WebFetch с `@` в URL, флаг sandbox-а,
  request с `suppressAlwaysAllowRule` после "Always allow this tool".
- `test/contract/permissions.test.ts` — запрет на ответ из памяти через `agent.*` IPC на fake agent.
- `test/unit/permission-card.test.tsx` — если меняется подпись на карточке.

## Где в коде

- `src/main/vendors/claude/session.ts` — `SHELL_TOOLS`, `claudeAlwaysScope`, `claudeCanUseTool`
- `src/main/vendors/session.ts` — `PermissionAsk`: поле «не отвечать из памяти»
- `src/main/agent/permissions.ts` — `ask`: поиск в `remembered`
- `docs/features/sessions.md` — раздел Permissions
- `test/unit/claude-permission-options.test.ts`, `test/contract/permissions.test.ts`, `test/unit/permission-card.test.tsx`

## Итог

Ветка `worfy-polish/256`. "Always allow" Monitor помнит точную команду или host WebSocket-а, а request, который помнить
нельзя, gate больше не закрывает запомненным ответом.

**Что помнит "Always allow" по виду инструмента** (`claudeAlwaysScope` в `src/main/vendors/claude/session.ts`):

| Инструмент | Что запоминается | Что всё равно спрашивает |
| --- | --- | --- |
| Bash, PowerShell | инструмент, точная строка команды, флаг `dangerouslyDisableSandbox`, список `allowed_domains` | после `npm test` — тот же `npm test` с `dangerouslyDisableSandbox: true` |
| Monitor с `command` | то же | после `tail -f a.log` — `rm -rf build` |
| Monitor с `ws` | host с портом из `ws.url` | после `wss://events.example.com/stream` — `wss://events.example.com@evil.example.org/stream` |
| WebFetch | host с портом из `url` | другой host или порт |
| Skill | имя skill-а и точные аргументы | после `deploy` — `deploy` с аргументом `production` |
| SendMessage | адресат, только текстовые сообщения | другой адресат, ответ на план |
| Файловые | инструмент и путь, как раньше | другой файл |
| MCP и известные инструменты, которые сами код не запускают | имя инструмента, как раньше | request с `suppressAlwaysAllowRule` |
| Остальные | ничего | каждый вызов |

**Решено здесь, уже текста ticket-а** (по указанию оркестратора: неизвестное спрашивает снова):

- Инструмент, которого worfy не знает, и те, что запускают или планируют код (REPL, Workflow, CronCreate,
  RemoteTrigger), "Always allow" больше не предлагают. Раньше помнились по имени.
- ExitPlanMode (одобренный план не говорит ничего о следующем), Agent и Task с `isolation: "remote"` (их вызовы здесь не
  спрашиваются) и SendMessage со структурным сообщением (одобрение плана, shutdown) спрашивают каждый раз.
- Shell-вызов с полем или формой input-а, которых worfy не знает (в том числе `command` вместе с `ws`), — без "Always
  allow".
- `allowed_domains` входит в ключ: команда с другим списком host-ов спрашивает.
- URL без host-а или невалидный помнится только сам по себе, отдельно от host-а с тем же текстом: "Always allow URL …".
- Host и URL на кнопке — не длиннее 32 знаков; у host-а остаётся конец, у URL — начало. Невидимые и bidi-знаки
  заменяются на U+FFFD.

**cwd.** В ключ не входит, как решено в «Что делаем», пункт 4. Но причина там неточна: папку shell-а сообщает hook
PreToolUse (`ToolUseFolders`), сейчас его слушает только unattended Session. Учесть папку можно, если решение изменится.

**Не меняли:** MCP-инструмент помнится целиком, даже если он сам запускает shell; карточка Bash не показывает
`allowed_domains`. Gate fast локально не запускался: полный набор test-ов — CI.

**Review, круг 1** (PR #3245, REJECTED: три находки med, остальные low). Код: ExitPlanMode убран из запоминаемых по имени;
Skill снова предлагает "Always allow", но на один skill с его аргументами; SendMessage помнится по адресату; remote
Subagent не помнится; имя инструмента не ищется в прототипе объекта. Test-ы: порт в ключе host-а, другой инструмент того
же MCP-сервера, `data:`-URL, команда с другим регистром или пробелами, список host-ов той же длины, подпись ровно в 32
знака, U+200B и U+2028 в подписи. Добавлены безобидные CronList, ReadNotifications, ReportFindings, RefreshMcpTools.
