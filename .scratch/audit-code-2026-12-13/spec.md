# Аудит кода 2026-12-13 — линзы correctness и documentation

Status: ready-for-agent
Коммит аудита: `47411d7e96900b0b03b0847f38309617d5b0c5d7`
Линзы: `correctness-sessions`, `correctness-services`, `correctness-integrations`, `correctness-harness`, `documentation`.
Каждую вёл один агент `worfy:scout` (только чтение), все в одном сообщении. Линзу `correctness-harness` владелец
остановил до того, как она ответила: Harness (скрипты, skills и hooks самого workflow) в этот раз не проверен.
`documentation` прошла дважды: сначала выборочно, потом глубоко, четырьмя агентами по группам страниц. Находки MED —
в Ticket-ы, LOW — только в таблицу: по правилу владельца находки LOW Ticket-ами не становятся.

## Что проверено

1. **correctness-sessions** — `src/main/agent/`, `src/main/vendors/`, renderer Session: жизненный цикл, resume, очередь,
   таймеры, утечки listener-ов и процессов.
2. **correctness-services** — Schedules, Assistant, results, usage и transcript-index, GitHub (PR inbox, ответы и
   черновики review).
3. **correctness-integrations** — Integration-ы и OAuth, MCP HTTP server, Link secrets, Masking, Project-ы и аккаунты,
   запись в Claude memory.
4. **correctness-harness** — остановлена владельцем до ответа; в таблицах её нет.
5. **documentation** — английские страницы `docs/features/*.md` против кода. Глубокий проход, четыре группы:
   - A: sessions, app-shell, gate-and-github, projects, workflow, assistant;
   - B: product-session, autopilot, storage-and-diagnostics, pr-inbox, link, flight-recorder, onboarding,
     transcripts-and-usage, changes;
   - C: code-stories, autopilot-faults, browser, terminal, canvas, results, evidence, cards, work-track, schedules,
     integrations;
   - D: updates, run-planning, vendors, acceptance, mcp-servers, project-panel, limits-ledger, epic-overview,
     claude-memory, focus-mode, human-review, epic-frames, orchestrator-modes, auto-approval, notifications, concepts,
     masking, autopilot-chat.

   `harness.md` и `skills-agents-and-hooks.md` не читались: это страницы Harness, а его линзу остановили.

Находок HIGH нет, поэтому перекрёстной проверки агентом `worfy:reviewer` (фаза 2) не было. Orchestrator сам перечитал
строки всех четырёх находок MED на коммите аудита (±10 строк), все четыре подтвердились. Находки LOW не перепроверялись:
они стоят на слове автора линзы.

## Что подтверждено как исправное

- Schedules: одна синхронная цепочка «прочитать — изменить — записать» (`src/main/schedules/store.ts:5-12`, `:110-140`);
  флаг busy снимается в `finally` (`run.ts:540-556`); у планировщика один таймер (`scheduler.ts:335-366`).
- GitHub: отметка «в пути» ставится до POST ответа (`pr-reply-send.ts:263-380`); черновик review пишется через временный
  файл и rename под lock, при выходе — `flushSync` (`pr-review-draft.ts:614-677`); тики PR inbox не накладываются, после
  ошибок — backoff (`inbox.ts:567-575`, `:889-910`).
- `results/hub.ts:105-165`, `assistant/session/runner.ts:215-262`, `assistant/budget/ledger.ts:130-160`.
- Session-ы: `session.ts:1207-1219`, `:1021-1052`; `orchestrator.ts:957-982`; `codex/app-server.ts:158-179`;
  `codex/session.ts:1005-1031`; `live-sessions.ts:130-145`, `:340-358`; `node-sessions.ts:668-680`, `:858-866`; таймеры
  renderer-а (`session/store.ts:366-401`, `window-clock.ts:15-24`, `agent-turn/turn-store.ts:60-85`).
- Integration-ы: атомарная запись с правами 0600 (`link/secrets.ts:121`); `integrations/store.ts:235`;
  `integrations/proxy.ts:478`; OAuth слушает только 127.0.0.1, сверяет `state` и закрывает сервер в `finally`
  (`auth/oauth.ts:208`, `:217`); `auth/tokens.ts:321`; MCP HTTP server отвечает 403 на чужой Origin, сравнивает
  SHA-256 token-а и ограничивает тело 8 MB (`mcp/http-server.ts:202`); `claude-home/memory-write.ts:146`, `:354`;
  `change()` в `projects/accounts.ts`; `projects/pause.ts:27`.
- Документация: около 1 100 конкретных утверждений (числа, пределы, тексты UI) на 45 английских страницах совпали с
  кодом; 4 186 путей в обратных кавычках существуют; все относительные ссылки открываются.

## Находки

### Masking (линза correctness-integrations)

| № | Severity | Адрес | Сценарий и неверный результат | Проверка (evidence_command) | Вердикт | Куда |
|---|---|---|---|---|---|---|
| correctness-integrations-1 | MED | `src/main/agent/session/masking.ts:120` (`revealIn`, с `:116`) | `opened.replaceAll(placeholder, value)`: строка замены в `String.prototype.replaceAll` читает `$$`, `$&`, `` $` ``, `$'` как шаблоны. «Send as is» значения `pa$$w` отдаёт агенту `pa$w`; `preview()` (`:513-516`) идёт через тот же `revealIn` и показывает тот же неверный текст, так что человек не видит расхождения | `sed -n 116,122p src/main/agent/session/masking.ts; sed -n 513,516p src/main/agent/session/masking.ts; sed -n 564,567p src/main/agent/session/masking.ts` | confirmed, MED; Orchestrator перечитал | Ticket 01 |
| correctness-integrations-2 | MED | `src/shared/masking/detectors.ts:53` (`isLiteral`), `:66` (`plausibleSecret`) | Значение, которое начинается с `$ < % { [ (` или обратной кавычки либо содержит `${` или `{{`, считается ссылкой; значение со скобками `( ) [ ]` — кодом. Не маскируются `password="Ab(1)x9Z"`, `PASSWORD=$ecr3t!x`, `mysql://root:%40dm1n@host`. `isLiteral` зовут `findAssignments` (через `plausibleSecret`, `:218`), `findUserPasswords` (`:261`), `findMysqlPasswords` (`:285`), `optionValues` (`:306`) и detector пароля в URL (`:371`) | `sed -n 52,67p src/shared/masking/detectors.ts; grep -n 'isLiteral\|plausibleSecret' src/shared/masking/detectors.ts` | confirmed, MED; Orchestrator перечитал. Spec `worfy-prompt-privacy` в целом принимает пропуски («Пропуск даёт ложное чувство защиты», `.scratch/worfy-prompt-privacy/spec.md:316`), а false positive-ы выключают Masking, поэтому исправление обязано сохранить все случаи «не маскировать» | Ticket 02 |

### Assistant (линза correctness-services)

| № | Severity | Адрес | Сценарий и неверный результат | Проверка (evidence_command) | Вердикт | Куда |
|---|---|---|---|---|---|---|
| correctness-services-1 | MED | `src/main/assistant/window/view.ts:738` (`send`) | Ответ Assistant сохраняется в `window.json` в состоянии `pending`, а закрывает его только promise в памяти. Если worfy выходит или падает раньше, сообщение остаётся `pending` навсегда: `pending` пишется только здесь и разрешён схемой (`src/shared/assistant/window.ts:141`), и `src/renderer/assistant/AssistantPanel.tsx:385` вечно показывает точки набора | `sed -n 732,749p src/main/assistant/window/view.ts; grep -rn "'pending'" src/main/assistant src/shared/assistant; sed -n 385,386p src/renderer/assistant/AssistantPanel.tsx` | confirmed, MED; Orchestrator перечитал | Ticket 03 |

### Документация (линза documentation)

| № | Severity | Адрес | Сценарий и неверный результат | Проверка (evidence_command) | Вердикт | Куда |
|---|---|---|---|---|---|---|
| documentation-1 | MED | `docs/features/projects.md:700-701` | «It shows the active Project's ADRs whatever the sidebar's Project switcher says». Код следует за Project switcher: под «All» сначала ADR открытого Project-а, потом ADR каждого другого Project-а под его именем (`src/renderer/shell/sidebar/AdrSection.tsx:15-23`); `docs/features/app-shell.md:105` говорит так же, как код. Две страницы противоречат друг другу | `sed -n 700,701p docs/features/projects.md; sed -n 15,23p src/renderer/shell/sidebar/AdrSection.tsx; sed -n 105,106p docs/features/app-shell.md` | confirmed, MED; Orchestrator перечитал | Ticket 04 |

### Находки LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся. Они не перепроверялись.

| № | Адрес | Что не так |
|---|---|---|
| low-1 | `src/main/usage/transcript-index/store.ts:158` | `flush()` очищает `unsaved` до записи; при ошибке записи остаток теряется, пока эти transcript-ы не изменятся (страдает только подсчёт стоимости) |
| low-2 | `src/main/assistant/proposals/book.ts:120` | listener, который бросает, валит `create()` уже после сохранения — возможен дубликат предложения |
| low-3 | `src/main/assistant/window/app.ts:203`, `:174` | `void …refresh()` без `catch` |
| low-4 | `src/renderer/session/MessageInput.tsx:460` | неудачная отправка возвращает текст только в пустое поле ввода |
| low-5 | `src/main/agent/orchestrator.ts:933` | `startOver` теряет сообщения, поставленные в очередь до отказа resume |
| low-6 | `src/main/agent/permissions.ts:141` | `emit`, который бросает, оставляет `canUseTool` без ответа (защитная мера) |
| low-7 | `src/main/agent/orchestrator-continue.ts:394` | `void stillRefused(...).then` без `catch` |
| low-8 | `src/main/ipc/claude-memory.ts:97` | раздел Claude memory Project-а на другом аккаунте показывает memory аккаунта по умолчанию — дубликат `worfy-accounts/09` |
| low-9 | `src/main/vendors/account-folders.ts:85` | перезапись `config.toml` теряет права 0600 и заменяет symlink файлом |
| low-10 | `src/main/vendors/account-folders.ts:126` | «Copy settings» копирует token-ы из env, которых нет в списке запрета |
| low-11 | `src/main/integrations/auth/oauth.ts:275` | `keepOnly` удаляет и пишет секреты по одному, не атомарно |
| low-12 | `src/shared/integrations/types.ts:32` | свой http URL с userinfo или `?key=` сохраняется в `integrations.json` как есть |
| low-13 | `docs/features/app-shell.md:534` | в таблице Shortcuts нет ⇧⌘M и ⌘↩ (`quoteComment`, `quoteSave`) |
| low-14 | `docs/features/app-shell.md:856` | «Until the first real Topics come … No Topics yet» устарело: Topic-ов уже 13 |
| low-15 | `docs/features/app-shell.md:619` | в таблице Settings нет Diagnostics и значения «Fold Epics without work after» |
| low-16 | `docs/features/cards.md:286` | `session.ask` вместо `worfy.ask` |
| low-17 | `docs/features/storage-and-diagnostics.md:169` | в таблице папки данных нет update, integrations, schedules, masking и других |
| low-18 | `docs/features/transcripts-and-usage.md:254` | «150 ms» — это debounce watcher-а; формулировка |

### Старые находки

| Аудит | Находка | Сейчас | Где видно |
|---|---|---|---|
| audit-code-2026-11-07 | correctness-1 (сообщение в Session в `error` стартовало второй процесс рядом с живым) | исправлена | `src/main/agent/session.ts:1300-1305`, `:1207-1219` |
| audit-code-2026-11-07 | correctness-2 (`finish()` обнуляет query без `close()`) | осталась, LOW | `src/main/vendors/claude/session.ts:682-686` |
| audit-code-2026-11-07 | correctness-3 (Stop Codex ждёт всю цепочку `sending`) | осталась, LOW | `src/main/vendors/codex/session.ts:429` |
| audit-code-2026-11-07 | test-gaps-1 (отказ unattended-старта без ответа о возможностях Vendor-а) | исправлена | `test/contract/codex-orchestrator.test.ts:584` |
| audit-code-2026-11-07 | test-gaps-2 (три отказа `setUnattended`) | исправлена | `test/contract/orchestrator-relaunch.test.ts:746`, `:759`, `:772` |
| audit-2026-10-31 | documentation-1 | исправлена | `src/main/ipc/eco-mode.ts:6-8` |
| audit-2026-10-31 | documentation-2 | исправлена | `docs/features/skills-agents-and-hooks.md:115`, `:216` |

### Доля ложных находок

Перекрёстной проверки reviewer-ом не было: находок HIGH нет. Orchestrator перечитал все четыре MED; LOW не
перепроверялись, поэтому в «проверено» их нет.

| Линза | проверено | подтверждено | отброшено | доля ложных |
|---|---|---|---|---|
| correctness-sessions | 0 | 0 | 0 | — (только LOW) |
| correctness-services | 1 | 1 | 0 | 0 |
| correctness-integrations | 2 | 2 | 0 | 0 |
| correctness-harness | — | — | — | не запускалась до конца: остановлена владельцем |
| documentation | 1 | 1 | 0 | 0 |

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на main искали по путям и словам находок
MED (`session/masking.ts`, `revealIn`, `masking/detectors`, `isLiteral`, detector, «Send as is», `assistant/window/view.ts`,
`AdrSection`, раздел ADR в `projects.md`).

| Находка | Вердикт | Где |
|---|---|---|
| correctness-integrations-1 | new | открытых Ticket-ов по `src/main/agent/session/masking.ts` нет |
| correctness-integrations-2 | new | открытых Ticket-ов по `src/shared/masking/detectors.ts` нет |
| correctness-services-1 | new | открытых Ticket-ов по `src/main/assistant/window/view.ts` нет |
| documentation-1 | new | открытых Ticket-ов по разделу ADR страницы `docs/features/projects.md` нет |
| low-8 (`src/main/ipc/claude-memory.ts:97`) | already in work: `worfy-accounts/09` | Ticket переводит раздел Claude memory и запись в memory на папку аккаунта Project-а (`.scratch/worfy-accounts/issues/09-служебные-процессы-terminal-личные-настройки.md:27-28`) |

## Что не проверено

- Harness: линзу `correctness-harness` владелец остановил. Не читались `harness/`, `scripts/eval-pilot`,
  `docs/features/harness.md`, `docs/features/skills-agents-and-hooks.md`.
- Страницы документации не сверены строка за строкой: на каждой проверено около 10–25 % конкретных утверждений.
  Интерактивное поведение (фокус, клавиши, анимация), поведение только для Windows и сетевое поведение прочитаны только
  в коде. Таблицы test-ов сверены только на существование файлов.
- Прочитаны не целиком: `src/main/agent/continuity.ts`, `narrator.ts`, `src/main/vendors/codex/items.ts`,
  `src/shared/transcript/subagents.ts`, `src/shared/agent/continue-plan.ts`; `claude-home/{registry,pulse,tail,search,subagents}.ts`,
  `mcp/{browser,canvas}-server.ts`, `projects/{connect,review-offer}.ts`.
- Освобождаются ли Session-ы Canvas, Browser и Mind map, когда `sdkQueryFactory` бросает
  (`src/main/vendors/claude/query.ts:438-496`), не проверено.
- Прохода по dev stack нет (`--live` не просили). Test-ы не запускались: в дереве аудита зависимости не установлены.

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/agent/session/masking.ts`, `test/unit/masking-input.test.ts` | no | 1 |
| 02 | `src/shared/masking/detectors.ts`, `test/unit/masking-engine.test.ts`, `test/contract/masking-engine.test.ts` | no | 1 |
| 03 | `src/main/assistant/window/view.ts`, `src/main/assistant/window/store.ts`, `test/unit/assistant-window.test.ts`, `docs/features/assistant.md` | no | 1 |
| 04 | `docs/features/projects.md`, `docs/features/ru/projects.md`, `src/renderer/shell/sidebar/AdrSection.tsx`, `docs/features/app-shell.md` | no | 1 |

Общих путей у Ticket-ов нет, `Blocked by` нет ни у одного, миграций в проекте нет: все четыре идут в одной Волне.
