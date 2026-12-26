# 441 — Страницы docs/features говорят то же, что код

Type: task
Status: done 2026-12-26T02:57Z
PR: #3490
Branch: worfy-polish/441
Blocked by: 435
Source: проверка 46 страниц против кода, 2026-12-25; отчёты part1-part4 у Orchestrator-а

Кто: агент. Глубина review — `low`.

## Что происходит и что делаем

1. Исправить все места из разделов «The page is wrong» четырёх отчётов. Каждое сначала проверь по коду сам: за время работы код мог измениться. Русские копии в `docs/features/ru/` исправь там, где есть та же фраза.
2. Settings → General: описание Reset layout называет «Pipeline and Runs in the footer», а кнопка возвращает и Schedules (`src/renderer/settings/GeneralSection.tsx:245`, `src/shared/layout/view-buttons.ts:28`).
3. MCP chip: в группе, где есть и сервер Profile, и Integration, Integration стоит под чужой причиной (`src/renderer/session/McpChip.tsx:131-134`, `:620`). У каждой строки своя причина, как решено в worfy-integrations/09.
4. Комментарий `src/main/workflow/stages.ts:373` («worfy never fetches») и номер Claude Code в `src/main/ipc/integrations.ts:46`, `:187` устарели. Номер версии, который меняется с каждым обновлением SDK, в страницах не писать.

## Готово, когда

- [x] Каждый пункт отчётов исправлен или назван неподтверждённым с причиной.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0, `node scripts/check-cyrillic.mjs` exit 0; every place of the four reports is listed in the result section · mac - · dbc2b7780a18d71eefc521997f7a5f0f10d3cbd7
- [x] Test-ы на 2 и 3, красные без исправления. Проверки docs и ссылок зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/mcp-chip.test.tsx test/unit/settings-reset-layout.test.tsx` exit 0, 2 of 60 red without the fix, 6 mutants red; 493 heading links checked, none broken · mac - · dbc2b7780a18d71eefc521997f7a5f0f10d3cbd7
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3484 · - - · 77778cc946d03b8228c8b8f40ebdcbf2e57f9ae3

## Где в коде

- `docs/features/`, `src/renderer/settings/GeneralSection.tsx`, `src/renderer/session/McpChip.tsx`

## Итог

Каждое место отчётов сначала проверено по коду базы (6ae359c36): страницы проверялись на более старом main.

**Код**

1. **Settings → General, Reset layout** (`src/renderer/settings/GeneralSection.tsx`): описание говорит «Pipeline, Runs and Schedules in the footer». Test строит фразу из `DEFAULT_VIEW_BUTTONS`: новая кнопка в раскладке по умолчанию без слова в описании даст красный test.
2. **MCP chip** (`src/renderer/session/McpChip.tsx`): когда в группе «не запустились» стоят и сервер списка Project-а, и Integration, включённая позже, заголовок — «Not started in this Session.», а причина стоит под каждой строкой. Restart Session остаётся один, в заголовке. Группа из одних серверов или из одних Integration-ов выглядит как раньше.
3. **Комментарии:** `src/main/workflow/stages.ts` (worfy делает fetch только основной ветки), `src/main/ipc/integrations.ts` (Remove закрывает и открывающееся соединение и завершает stdio-сервер со всеми его процессами; номеров версии Claude Code у `--web` больше нет).
4. **Правила Harness** (`harness/hooks/rules/orchestrator.md`): названо и сообщение «was not updated», которое worfy шлёт, когда Update не встал. Сказано коротко: текст правил ограничен 10 000 знаков, сейчас в нём 9 998 при длинном пути plugin-а.

**Страницы, исправлено** (та же фраза в `ru/`, где она есть)

- `notifications`, `sessions`: уведомление run-а по расписанию и то, что Session такого run-а сама не уведомляет.
- `claude-memory`: Session run-а по расписанию тоже без человека. `focus-mode`: из режима выводит любой вид, кроме Canvas.
- `harness`: 15 процедур, 32 программы, строки `verify` и `machine-check`. `skills-agents-and-hooks`: язык отчётов — `user.json`, иначе английский.
- `gate-and-github`: список `layout` и 2 shard-а macOS, меню Open PR, строка chip-ов на репозиторий, условие кнопки «Use <login>», Ticket path и Submit review среди фич, причины `gh unavailable`, `concurrency` на job.
- `pr-inbox`: Submit review. `changes`: нет фразы о «Show whole file», у которого нет кнопки; fetch не делает именно вид Changes. `workflow`: fetch основной ветки. `projects`: откуда читаются HANDOFF и ADR.
- `storage-and-diagnostics`: удаление Project-а, Windows с расписаниями, пять видов файлов со свободной схемой, 12 строк о папке данных и 7 о подпапке Project-а.
- `onboarding`: строка Codex sign-in, «Use <login>» без диалога, у каких строк есть Fix. `app-shell`: строки палитры, два shortcut-а, Live summary, снята фраза о «No Topics yet.». `updates`: четыре строки блока, в русской копии — «every Canvas is saved».
- `cards`: `worfy.ask`. `run-planning`, `autopilot`, `autopilot-faults`, `flight-recorder`: что стартует в режиме по умолчанию, Code story в «⋯», пять видов строк journal, откуда открывается Run history. `autopilot-chat`: якорь ссылки.
- `integrations`, `mcp-servers`: без номера версии, откуда берётся статус «From Claude Code», общая группа из пункта 2.

**Было верно уже на базе:** `product-session` (строка `product_save`, строки 278 и 478); `gate-and-github` («its row expanded»); `app-shell` (exports у group и icon); `projects` (отступ списка); `ru/harness` (ссылка на блок guard); `acceptance` (fetch с оговоркой); `harness` («2.1.332 or newer» — это нижняя граница, она с SDK не меняется). Дефект кода 1 из отчёта 2 (нет `gh`, а показан вход) уже исправлен.

**Не сделано:**

- В русские таблицы `storage-and-diagnostics` и `autopilot` новые строки не добавлены: их догоняет ticket о русских страницах.
- Дефект кода 2 из отчёта 2 (`PR: #N` без репозитория в Project-е из нескольких репозиториев) не проверен: это поведение, а не страница.
- `--web` на настоящем Claude Code не запускался: текст опирается на проверку 2026-12-12.

Проверено:

- Новые test-ы (`mcp-chip.test.tsx`, `settings-reset-layout.test.tsx`) без исправления красные (2 из 60), с ним зелёные, с `--repeats 9` тоже. 6 mutant-ов красные.
- Test «a Session no `mcp` event came for asks main once» с `--repeats` красный и на базе: ответ запоминается на Session, повтор в том же процессе уже не спрашивает.
- 14 соседних test-файлов в `test/unit` и 8 в `test/contract`, `rules-hooks.test.sh`, `agents-text.test.sh`, `plugin-neutral.test.sh`, eslint изменённых файлов, typecheck: exit 0.
- `check-feature-docs`, `check-cyrillic`, `check-personal`: exit 0. 493 ссылки с якорем на заголовки в `docs/features` ведут на существующие заголовки (разовый script, не в репозитории).

Не проверено: e2e, окно Electron, Windows.
