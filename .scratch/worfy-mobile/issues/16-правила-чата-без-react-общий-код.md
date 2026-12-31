# 16: Правила чата без React — общий код

Type: task
Status: done 2026-12-31T03:58Z
PR: #3709
Blocked by: 24
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `high`. Размер — L. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Ничего; чат в окне такой же.

## Что строить

В `src/shared/chat/` переезжают `fold`, `history`, `line-ends`, `asking`, `agent-status` (в нём `stepText` для 17), `approved-calls`, `quote-comments` из `src/renderer/session/` и текст ответа на Ticket из `src/renderer/project-panel/needs-you.ts`.
`fold.ts` сегодня отдаёт дальше чужое, `row-window`: он остаётся в окне, и окно берёт его прямо. `work-rows` ждёт 25: он стоит на `steps`.

## Готово, когда

- [ ] старых файлов нет, повторных экспортов ради совместимости тоже;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/shared-chat-imports.test.ts --repeats 9` exit 0 · mac - · 76ff87f6c9cff910a1e2014c97c6c4d36c012728
  - evidence: review pass · PR #3704 · - - · a3c1b87d683c4991bbe12c98cdf2fb6df9122fd8
- [ ] логика не изменена: `git diff -M` показывает в перенесённых файлах только import-ы и строку про `row-window`; в test-ах чата изменён только путь import-а;
  - evidence: commit pass · worfy-mobile/16: the rules of the chat move into src/shared/chat · - - · dcf84a325e41a3efdd45da18c94d876ba760844b
  - evidence: review pass · PR #3704 · - - · a3c1b87d683c4991bbe12c98cdf2fb6df9122fd8
- [ ] `src/shared/chat/` не тянет React, DOM и Node: test по import-ам;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/shared-chat-imports.test.ts` exit 0 · mac - · 76ff87f6c9cff910a1e2014c97c6c4d36c012728
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/unit/shared-chat-imports.test.ts --repeats 9, exit 0, after the review · mac - · 9abe68702e3535f9c0569fbba9e77e0420fd5e63
  - evidence: review pass · PR #3704 · - - · a3c1b87d683c4991bbe12c98cdf2fb6df9122fd8
- [ ] `hermes-check.mjs` зелёный на `src/shared/chat/`, `test:perf` не хуже main.
  - evidence: test-run pass · `node scripts/hermes-check.mjs` exit 0; `pnpm test:perf` exit 0, the numbers stand in the result · mac - · 76ff87f6c9cff910a1e2014c97c6c4d36c012728
  - evidence: review pass · PR #3704 · - - · a3c1b87d683c4991bbe12c98cdf2fb6df9122fd8
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).
  - evidence: review pass · PR #3704 · - - · a3c1b87d683c4991bbe12c98cdf2fb6df9122fd8

## Итог

Семь файлов правил чата перенесены через `git mv` в `src/shared/chat/`. Восьмой файл там новый, `ticket-answer.ts`: в него дословно вырезан текст ответа на Ticket из `needs-you.ts`. В окне ничего не изменилось.

**Что даёт каждый файл** (для Ticket-ов 17, 25 и 05):

| Файл в `src/shared/chat/` | Что в нём | Кому нужен |
|---|---|---|
| `agent-status.ts` | `stepText`, `toolStatus`; `nextAgentStatus`, `agentStatusOf`, `statusTracker`, `agentStatusLines` — строка о том, что агент делает сейчас | 17, 25, 05 |
| `fold.ts` | `foldTranscript` — события в строки чата, `subagentSteps`, `copyText`, `rowOrder`, `rowFor`; типы `TranscriptItem`, `ToolCall`, `SubagentRun`, `SubagentStep` | 25, 05 |
| `approved-calls.ts` | `withApproval`, `joinedApprovals`, `NO_APPROVALS` — вызовы, которые пропустил Auto-approval All | 25 |
| `history.ts` | `promptHistory`, `stepHistory` — прежние сообщения человека | 05 |
| `line-ends.ts` | `lineFeeds` | 05 |
| `asking.ts` | `askingKey`, `trailingQuestion`, `beforeQuestion` — какое сообщение кончается вопросом | 17, 05 |
| `quote-comments.ts` | `parseQuoted`, `quoteAnchor`, `agentText`, `composeRound`, `clockOf` — сообщение с комментариями к цитатам | 05 |
| `ticket-answer.ts` | `ticketAnswerMessage`, `ticketActionDoneMessage`, тип `AnsweredTicket` | 05, 06 |

**Проверка переноса.** `git diff -M` против batch-а 70: `asking.ts` и `line-ends.ts` совпадают полностью. В остальных пяти изменены пути import-ов, а из `fold.ts` ушёл повторный экспорт `row-window` с комментарием к нему.
В test-ах изменены пути (в import-ах, в чтении файла и в комментариях) и место, откуда берутся имена: `row-window` вместо `fold`, `ticket-answer` вместо `needs-you`. Test `agent-status.test.tsx` сверяет сами import-ы файла, поэтому ждёт в нём новые пути.

**Что осталось намеренно.**

- `history.ts` отдаёт дальше `INTERRUPT_NOTICE`, а `quote-comments.ts` — имена из `src/shared/agent/quoted-message.ts`. Так было и до переноса; старых путей эти строки не держат.
- `advisor-status.ts` остался в окне и по-прежнему отдаёт дальше `toolStatus`, теперь из нового места. Имя берёт оттуда только его test.
- Комментарии в перенесённых файлах прежние. Имена `store.ts`, `session.css`, `product-session.ts` в них означают файлы окна.
- `ROW_ESTIMATE`, высота строки окна в точках, осталась в `fold.ts`. Телефону она не нужна.

**Test по import-ам** — `test/unit/shared-chat-imports.test.ts`. Он идёт от каждого файла `src/shared/chat/` по всем import-ам, в том числе типов и через другие модули. Разрешены файлы `.ts`, `.mjs` и `.json` из `src/shared/` и пакет `zod`; строка `/// <reference …>` не разрешена никакая.
Глобальные имена: `document` и `window` не пропускает проверка типов `tsconfig.node.json`, в ней нет библиотеки DOM. Но типы Node сами объявляют часть имён окна и свои. Поэтому test отказывает в самих правилах чата ещё десяти: `localStorage`, `sessionStorage`, `navigator`, `WebSocket`, `process`, `Buffer`, `global`, `globalThis`, `__dirname`, `__filename`.
Предел: в модулях, которые правила import-ируют, эти имена не проверяются, а остальные имена из типов Node, например `URL`, не запрещает никто.

**Hermes.** `node scripts/hermes-check.mjs` — exit code 0 на каждом из восьми файлов и на всём `src/shared/` (1054 выражения, 624 модуля).
Два места проверить на телефоне: `agent-status.ts` берёт `new URL(url).host` внутри `try`, и если React Native не знает `host`, строка покажет адрес короче или целиком; `asking.ts` создаёт выражение при вызове, а такие script не видит.

**`test:perf`** (p99 / самая долгая задержка, ms), один раз до и один после, оба раза exit code 0:

| Сценарий | До | После |
|---|---|---|
| subagents | 2,1 / 2,9 | 2,4 / 3,6 |
| tickets-and-stages | 3,0 / 8,0 | 2,4 / 9,5 |
| asks-hub | 2,6 / 2,7 | 2,5 / 2,7 |
| all-at-once | 2,5 / 11,3 | 2,8 / 15,5 |

Бюджет — 50 и 200 ms, разница похожа на шум одного запуска. Этот test меряет main, а main перенесённых файлов не загружает. Скорость чата в окне он не проверяет; там работает тот же код.

**До кода.** Один запрос qmd: решений и уроков против переноса нет.

**Вне списка Ticket-а.** `tsconfig.test.node.json` — ушла строка со старым путём `quote-comments.ts`. Комментарии с прежними путями исправлены в `src/main/assistant/session/chat-steps.ts`, `src/main/assistant/window/steps.ts`, `src/shared/agent/quoted-message.ts`, `src/shared/transcript/find.ts`. Пять страниц docs/features на двух языках называют новые пути.

**Запущено.** 375 файлов test-ов: те, что называют изменённые файлы или обходят папки репозитория. Все зелёные, кроме одного test-а в `results-list.test.ts`: под нагрузкой он не уложился в 45 s, а сам файл отдельно прошёл с exit code 0 за 19 s. Ещё 9 файлов, которые проверяют репозиторий целиком, и test-ы `ci-scope` — exit code 0. Проверка типов и `pnpm lint` — exit code 0.
Все изменённые test-ы с `--repeats 9`: зелёные, кроме четырёх, которые не выдерживают повтора и без этой правки (один в `chat-attachments.test.tsx`, три в `subagent-nodes.test.tsx`): им мешает состояние, оставшееся от прошлого повтора. На batch-е 70 те же четыре красные. По одному разу они зелёные, и CI их не повторяет: в этих файлах изменены только import-ы и комментарий. Здесь они не тронуты.

**После review (раунд 1).** Дефектов уровня high и med нет, пять замечаний low исправлены:

- test по import-ам читает файлы разбором TypeScript: прежний способ пропускал `export * as x from`, `/// <reference …>` и import после обратной кавычки в регулярном выражении; добавлена проверка глобальных имён;
- `scripts/affected-tests.table.json`: на pull request этот test идёт при любой правке `src/shared/`, а не только `src/shared/chat/`;
- `insights-server/scripts/source-index.mjs`: слова текстов из `src/shared/chat/` не попадают в индекс, как не попадали, пока файлы лежали в окне. По имени функции файл находится;
- комментарий в `masking-link.test.ts` называет новое место `fold.ts`.

**Не проверено:** весь `pnpm test`, `gate fast`, e2e, настоящий Hermes на телефоне.
