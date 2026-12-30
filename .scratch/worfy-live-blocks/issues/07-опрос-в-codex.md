# 07: Опрос в Session Codex

Type: task
Status: done 2026-12-30T19:33Z
PR: #3688
Blocked by: 06
Source: [spec.md](../spec.md), раздел 5

Кто: агент. Глубина review — `medium`. Номера строк — по main `26bbada51`.

## Что получает человек

`/grill-me`, `/grill-with-docs` и `/wayfinder` в Session Codex показывают раунд тем же опросом, и Session стоит в Needs you. Компонент, ответ, хранение и Needs you сделаны в Ticket-ах 02, 04 и 06.

## Что строить

### 1. Сначала проверка, до кода

- Модель Codex по умолчанию, skill `grilling`, три плана из `check/plans.mjs`, по три повтора: 9 раундов. Ещё 3 ответа с чужим раундом в файле. Читает та же функция, что у Claude.
- **Порог:** читаются 9 из 9, из чужих не нарисован ни один. Формат другой, но постоянный (например, без emoji) — он добавляется в чтение вместе с примерами, и 9 ответов собираются заново. Не вышло после двух правок — Ticket
  закрывается без кода, причина идёт в «Итог» и в `docs/features/sessions.md`: в Codex вопросы остаются текстом.

### 2. Включить

- Убрать условие «только Claude» в чате и в источниках Ask-ов.
- Вызов skill-а: набранный человеком виден (`command.kind === 'skill'`, `src/main/vendors/codex/session.ts:646`, `:305-307`). Имена: `grill-me`, `grill-with-docs`, `wayfinder`, `grilling`. Skill, который модель взяла сама, эта часть кода не
  видит: тогда ответ «неизвестно», и решают остальные условия.
- **Проверь первым,** показывает ли app-server событие о таком skill-е. Показывает — правило то же, что у Claude.
- Что Session прочитала: у Codex файлы часто читает shell. Его вывод тоже участвует в сверке.

## Проверка на настоящем Codex (30 декабря 2026, Orchestrator)

Как шла: `check/run-codex.mjs`, Codex 0.166.0 из `node_modules`, `codex app-server` с временными `HOME` и `CODEX_HOME`, Harness поставлен туда теми же двумя командами, что даёт worfy (`plugin marketplace add`, `plugin add`), модель и effort по умолчанию (`gpt-6.3-astra`, `low`), `approvalPolicy: never`, `sandbox: read-only`. Hook-и plugin-а не работали: Codex не выполняет их, пока человек их не одобрил.

| Что | Число |
|---|---|
| Раунды, которые читает `src/shared/polls/round.ts` | 9 из 9 |
| Вопросов в раунде | от 7 до 11, у каждого есть совет |
| Вопросов с вариантами | 0: модель ставит вопрос так, что ответ «да» принимает совет |
| Чужие раунды, нарисованные опросом | 0 из 3 (без сверки с прочитанным был бы 1) |

Порог выполнен, чтение менять не нужно.

**Видно ли, что модель взяла skill сама.** Отдельного события у app-server нет: ни один из 12 ответов не дал уведомления или item-а о skill-е. Но в 9 из 9 раундов после `$worfy:grill-me` модель прочитала `…/skills/grilling/SKILL.md` командой shell-а, и item `commandExecution` несёт `commandActions` с `type: "read"` и путём этого файла. Это и есть признак вызова: прочитан файл `SKILL.md` из папки `skills/grilling`. Skill, который набрал человек, виден по item-у `skill` во входе хода.

## Чего здесь нет

Нового компонента и других различий на экране. При форме A — ни одного нового знака в том, что получает Codex.

## Где в коде

- `src/shared/polls/round.ts`, `src/renderer/session/Transcript.tsx`, `src/main/asks/sources.ts`, `src/main/vendors/codex/session.ts`
- `docs/features/sessions.md` и русская страница

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Числа проверки из пункта 1 — в «Итог».
  - evidence: commit pass · docs: tickets 600 to 606 of worfy-polish, and the check of polls on the real Codex · - - · 82e746107
  - evidence: review pass · PR #3679 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Contract test `test/contract/polls-codex.test.ts` на fake app-server, образец — `habits-codex.test.ts`: после `/grill-me` раунд прочитан; раунд из файла, который показал shell, — текст; сообщения к Codex не изменились ни на знак.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/polls-codex.test.ts --repeats 9` exit 0 · mac - · 29f75e0715b1b3b17d3a81514a637ba6d6b8ae54
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/polls-codex.test.ts --repeats 9` exit 0 · mac - · 7d6320c77
  - evidence: review pass · PR #3679 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Contract test источников: Session Codex с раундом даёт Ask, после ответа он ушёл.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts -t "ticket 07" --repeats 9` exit 0 · mac - · 29f75e0715b1b3b17d3a81514a637ba6d6b8ae54
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts -t "ticket 07" --repeats 9` exit 0 · mac - · 7d6320c77
  - evidence: review pass · PR #3679 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] E2E `test/e2e/codex-session.spec.ts`: раунд Codex нарисован опросом, ответ ушёл одним сообщением.
  - evidence: review pass · PR #3679 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3679 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3

## Итог

`/grill-me`, `/grill-with-docs` и `/wayfinder` в Session Codex показывают раунд тем же опросом, что в Session Claude Code: те же кнопки, ответ одним сообщением, тот же вид после ответа. Такая Session стоит в Needs you: «Answer · 2 questions: Storage, Retries». Codex не получает ничего, кроме сообщений человека.

**Проверка из пункта 1** (30 декабря 2026, Codex 0.166.0, `gpt-6.3-astra`, effort `low`; подробно — раздел «Проверка на настоящем Codex»)

- Прочитано 9 раундов из 9, в каждом от 7 до 11 вопросов, совет есть у каждого, вопросов с вариантами 0.
- Чужих раундов нарисовано 0 из 3; без сверки с прочитанным был бы 1.
- Порог выполнен, чтение раунда (`src/shared/polls/round.ts`) не менялось.

**Что сделано**

- «Вызван ли skill» и «не скопирован ли раунд» решает один код для обоих Vendor-ов, `src/shared/polls/read-polls.ts`. Второго нет.
- Skill, который модель взяла сама: команда, у которой `commandActions` содержит `read` файла `SKILL.md` из папки `skills/grilling`, с `/` или `\` в пути. Путь только в тексте команды признаком не считается. Признак едет в новом необязательном поле `skills` события `tool_use`.
- Skill, который набрал человек: в живом чате — по `/имени`; в истории Codex — по item-у `skill` в сообщении человека, поле `skills` (отдаёт ли его настоящий Codex, не доказано, см. «Не проверено»). В истории такое сообщение начинается с `$имени`, и ответом на прежний опрос оно не считается, как и `/имя`.
- Вывод shell-а участвует в сверке: раунд из файла, который показал `cat`, остаётся текстом.
- Условие «только Claude» снято в чате (`SessionView.tsx`), в чате закрытой Session (`ExternalSessionPanel.tsx`) и в источнике Ask-ов (`src/main/asks/app.ts`).
- Needs you читает историю Codex через `thread/read`. Это отдельный короткоживущий процесс, поэтому чтений мало (`src/main/asks/history-reads.ts`): одну историю читает один процесс, а кто спросил во время чтения, делит следующее; всех сразу — не больше двух, и когда снова открыли первое окно; до первого turn-а — ни разу.
- Codex не отдал историю — минута отдыха (`CODEX_REST_MS`), иначе каждая сборка списка запускала бы его снова. Потом worfy один раз смотрит сам, а дальше — при следующем событии. О новом раунде спрашивает сразу, и отказ на нём даёт свой взгляд через минуту. Session закрыта — таймер снят.
- Строка человека после Resume одна: `typed` в `src/renderer/session/store.ts` считает `$worfy:grill-me x` из истории и живое `/worfy:grill-me x` одним сообщением.

**Решения и отличия от текста Ticket-а**

- Набранные `/grill-me`, `/grill-with-docs` и `/wayfinder` теперь считаются вызовом и у Claude Code: правило одно на двоих. Раньше из набранного считался только `/grilling`, а остальные — по вызову tool-а Skill, который модель делает следом. На экране это меняет одно: раунд сразу после такой команды — опрос, даже если модель tool не вызвала.
- «Неизвестно», о котором говорит пункт 2, не понадобилось: признак вызова есть.
- `src/main/vendors/codex/session.ts` не менялся.

**Известные ограничения**

- Session Codex, которая прочитала файл `skills/grilling/SKILL.md` по другой причине, считается вызвавшей skill. Так бывает в repository самого worfy. Раунд из прочитанного файла и тогда остаётся текстом.
- Если Codex назвал команду чтения не `read`, а `unknown`, виден только набранный skill. На Windows с PowerShell это не проверено.
- Codex не отдал историю — строки в Needs you у раунда нет, пока чтение не удастся; опрос в чате есть.
- Раунд, который агент повторил за Subagent-ом, в живом чате текст, а в истории и в Needs you был бы опросом, если `wait` несёт текст в `agentsStates`. В записи 0.166.0 это поле пусто, поэтому сейчас так не бывает.

**Mutant-ы** (каждый ломает одно правило, test после этого красный)

| Mutant | Красный test |
|---|---|
| команда не называет прочитанный skill | `codex-items.test.ts`, `polls-codex.test.ts` |
| признаком считается не только `read` | `codex-items.test.ts` |
| путь только с `/` | `codex-items.test.ts` |
| сообщение из истории не называет skill | `codex-history.test.ts`, unit и contract |
| из набранного считается только `/grilling` | `poll-read.test.ts` |
| прочитанный `SKILL.md` не считается вызовом | `poll-read.test.ts`, `polls-codex.test.ts`, `asks-hub.test.ts` |
| `$имя` в истории считается ответом | `poll-read.test.ts` |
| вывод команды не участвует в сверке | `polls-codex.test.ts`, `asks-hub.test.ts` |
| у Codex нет истории для Ask-ов | `polls-codex.test.ts` |
| история читается до первого turn-а | `polls-codex.test.ts` |
| нет отдыха после неудачи, на новом раунде и на взгляде после Resume | `polls-codex.test.ts`, `session-polls.test.ts` |
| отдых или таймер переживает Session; переживает последнее окно | `session-polls.test.ts` |
| worfy не смотрит сам; смотрит каждую минуту; новый раунд не даёт своего взгляда; отдых потерян при смене id | `session-polls.test.ts` |
| одну историю читают два процесса сразу; чтения не делятся; делится уже начатое | `polls-codex.test.ts` |
| нет предела в два чтения; неудачное чтение не отдаёт место; читается история закрытой Session; общее чтение остаётся за закрытой Session, хотя её уже продолжили | `polls-codex.test.ts` |
| `$имя` из истории и живое `/имя` — два сообщения | `session-prompt-after-restart.test.tsx` |
| время конца turn-а из истории событий потеряно | `session-polls.test.ts` |
| условие «только Claude» вернулось в чат; в чат закрытой Session | `poll-in-transcript.test.tsx` |

**Test-ы, которые называют изменённые файлы** (250 с лишним файлов unit и contract, семью частями)

- `masking-unreadable.test.ts` был красным по делу: он требует образец каждого поля события, а `skills` — новое. Образец добавлен. Test показал, что имя skill-а доходит до Linked machine под той же маской, что и остальной текст.
- `app-orchestrators-pause.test.ts` и `eval-pilot.test.ts` покраснели под нагрузкой и зелёные отдельно; первый — с `WORFY_TEST_TIMEOUT_SCALE=6`.
- Пять test-ов `masking-unreadable.test.ts` с девятью повторами: из пяти запусков один красный, при load average около 125, четыре зелёные. Причина красного не выяснена: журнал того запуска не сохранился.

- После правок по review те же файлы запущены ещё раз. Красным был один, `eval-pilot.test.ts`: тот же test не уложился в 45 с, отдельно зелёный. Эта правка его кода не касается.

**Не проверено**

- Отдаёт ли настоящий Codex набранный skill item-ом `skill` в истории. Тип в протоколе 0.166.0 это допускает (`protocol/ts/v2/UserInput.ts`), но ни в одной записи `test/fixtures/codex-messages` его нет: там skill назван только текстом (`turn.jsonl:85`), а проверка из пункта 1 историю не читала. Если не отдаёт: опрос открыт, человек, не ответив, набрал другой `/skill`, worfy перезапустили — опрос сложен с «Answered in the chat» и «Open again», строки в Needs you нет. Сам раунд опросом остаётся: его признак — прочитанный `SKILL.md`.
- Весь набор test-ов и gate fast здесь не запускались.
- E2E `test/e2e/codex-session.spec.ts` написан и сверен с fake app-server по строкам, но здесь не запускался: его первый запуск — в CI.
- Строка в Needs you в этом e2e не проверяется: сценарий fake-а на `thread/read` отвечает отказом. Её держат contract test-ы.

Поиск `qmd` по теме нашёл ADR-0131, Ticket 02 и решение владельца от 29 декабря; решений против этого нет. Последняя строка ADR-0131 («Опрос рисуется в Session Claude Code. Codex — Ticket 07…») устарела; ADR правит Orchestrator.
