# 06: Опрос виден в Needs you

Type: task
Status: open
Blocked by: 04
Source: [spec.md](../spec.md), раздел 4, строка «Needs you»

Кто: агент. Глубина review — `medium`. Номера строк — по main `26bbada51`.

## Что получает человек

Session, которая прислала раунд вопросов и ждёт, стоит в Needs you: «Answer · 5 questions: Storage, Retries, …». Нажатие открывает её на опросе. Сегодня обычная Session, которая спросила текстом, там не видна.

## Что строить

### 1. Ask

- **Нового вида Ask-а нет:** старый worfy на Linked machine отвергнет весь список с незнакомым `kind` (`src/shared/asks/asks.ts:56`). Вид — `session-question`, `answerHere: false`, `target` — Session без `requestId`. Так же решено в
  `worfy-variants` 06.
- Id — `session:<id>:poll`. Текст — из `src/shared/polls/text.ts`, через `mask` списка, как у остальных чужих слов (`asks.ts:361-365`).
- Условия: последнее сообщение агента читается как раунд, turn закончился без ошибки и не прерван, после него нет сообщения человека, Node не в архиве, Subagent-ы и задачи в фоне не работают. Последнее — то же правило, что у Product
  Session (`productWaits`, `asks.ts:301`).
- Раунд узнаёт та же функция, что в чате, с теми же данными: что Session прочитала и вызван ли skill. Строка в Needs you без опроса в чате или наоборот — ошибка.
- `src/main/asks/sources.ts:81-107` складывает turn только у Product Session. Для остальных хранить не весь текст, а заголовки вопросов и время.
- Product Session, которая и так ждёт владельца, второго Ask-а не даёт: её строка получает слова опроса (сделано в Ticket-е 02).
- Ask уходит после любого сообщения человека, ответа с другой Machine, архива и закрытия Session.

### 2. Переход

Нажатие открывает Session и прокручивает к опросу: есть тот же механизм, что у цитат (`Transcript.tsx:1414`, prop `jump`). Опрос сложен или ушёл — Session открыта без прокрутки.

### 3. Остальные места, где виден текст агента

Найди в `src/` каждое место, которое показывает начало ответа агента одной строкой: toast, системное уведомление, tooltip вкладки, подпись Node-а, список истории. Там, где в строку попали бы `❓ **Q1**`, берётся `text.ts`. Список мест и решение
по каждому — в «Итог».

## Чего здесь нет

Ответа прямо в Needs you: опросу из двенадцати вопросов в узкой панели тесно, а вторая копия того же выбора — лишнее место для ошибки. Понадобится — отдельный Ticket. Нового звука и нового уведомления. Session Codex (07).

## Где в коде

- `src/main/asks/sources.ts`, `src/shared/asks/asks.ts`, `src/main/asks/linked.ts`
- `src/renderer/project-panel/NeedsYou.tsx:68-71` — переход к Session
- `docs/features/project-panel.md` и русская страница

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Unit test `asksOf`: раунд даёт один Ask; прерванный turn, раунд не в последнем сообщении, раунд из прочитанного файла, работающий Subagent и архив — ни одного; у Product Session Ask один.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/asks.test.ts --repeats 9` exit 0 · mac - · 41f1ec056
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-polls.test.ts --repeats 9` exit 0 · mac - · 41f1ec056
- [ ] Contract test источников: Ask появился после конца turn-а, ушёл после ответа кнопками, после ответа текстом и после ответа с другой Machine.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/asks-hub.test.ts --repeats 9` exit 0 · mac - · 41f1ec056
- [ ] Contract test: список с этим Ask-ом проходит схему без изменений `ASK_KINDS`; значение Masking в заголовке вопроса на Linked machine не видно.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts --repeats 9` exit 0 · mac - · 41f1ec056
- [ ] Unit test: ни одно место из списка пункта 3 не показывает разметку раунда.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/notify.test.ts --repeats 9` exit 0 · mac - · 41f1ec056
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-history-tail.test.tsx --repeats 9` exit 0 · mac - · 41f1ec056
- [ ] E2E `test/e2e/poll.spec.ts`: нажатие в Needs you открывает Session на опросе; после ответа строки нет.
- [ ] Снимки Needs you в обеих темах, широкая и узкая панель.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Session, которая прислала раунд вопросов и ждёт, стоит в Needs you: «Answer · 5 questions: Storage, Retries, …». Нажатие открывает её и прокручивает к опросу. После ответа строка уходит. Так же и у Orchestrator-а.

**Что сделано**

- Ask: `session-question`, `answerHere: false`, id `session:<id>:poll`, `target` — Session без `requestId`. `ASK_KINDS` не менялся. «Session ждёт» решает одна функция с Product Session (`turnWaits`).
- Раунд узнаёт тот же код, что в чате: `read-polls.ts` переехал в `src/shared/polls/`, разбор id сообщения — в `src/shared/agent/quoted-message.ts`. На прежних местах остались re-export-ы.
- main читает transcript один раз на сообщение, которое похоже на раунд. Хранятся заголовки вопросов, id сообщения и время, текст — нет: это считает test.
- Раунд, заданный до запуска worfy или до Resume, находится по последним 256 KB transcript-а, один раз на Session.
- Ask уходит после ответа кнопками, любых слов человека (и с другой Machine, и из очереди), следующего сообщения агента, `/clear`, Close и архива. Пока работает Subagent или задача в фоне, его нет.
- Переход: `src/renderer/polls/poll-jump.ts`, тем же механизмом, что у цитат. Опрос сложен или ушёл — прокрутки нет. На Linked machine с доступом Read only нажатие открывает опрос, и причину говорит он.

**Где виден текст агента (пункт 3)**

| Место | Решение |
|---|---|
| Системное уведомление о конце turn-а (`src/main/notify.ts`) | изменено: раунд словами |
| Ответ на Session Node на Canvas (`SessionNode.tsx`) | изменено: раунд словами |
| Строка Product Session в Needs you (`firstLines`) | уже словами, Ticket 02 |
| Сложенный опрос в чате | уже словами, Ticket 02 |
| Toast | только вопросы и запросы разрешения, текста агента нет |
| Tooltip и название вкладки, списки истории | название Session, не ответ |
| Лента Assistant-а | «Finished its turn» или вопрос |
| Карточки Subagent-ов, Schedules, Sequence, Autopilot | итог Subagent-а, отказ, prompt-ы, журнал: раунда там нет |
| Поиск по transcript-ам | отрывок вокруг найденного: человек ищет именно этот текст, оставлено |
| Заметки Assistant-а, ответы MCP-инструментов | читает модель, не человек |

**Решения и отличия от текста Ticket-а**

- Опрос в чате остаётся открытым под следующим сообщением агента и после прерванного turn-а, а Ask-а нет: так сказано в Ticket-е, агент уже не ждёт. После `/clear` опрос виден, Ask-а нет: агент своих вопросов не помнит.
- Очень длинная история, загруженная в чат не целиком: чат может нарисовать опрос, не зная, что skill не вызывали. main читает файл целиком и строки не даёт.
- `/compact` и другие команды, а также слова самого worfy ответом не считаются.
- Только Claude Code: Codex — Ticket 07.
- Правки вне списка файлов Ticket-а: `events.ts`, `queue.ts`, `continuity.ts`, `session/store.ts` (метка `waited`, см. ниже), `notify.ts`, `SessionNode.tsx`, `SessionView.tsx`, `quote-comments.ts`.
- Отдельный commit `f57a13808` — место для Ticket-а 08: опрос может стоять в чате, который не Session.
- Поиск `qmd` по теме решений против этого не нашёл; формат раунда — ADR-0131.

**Остатки Ticket-а 04**

- `poll-store.ts`, старое нажатие побеждало новые слова: исправлено, у каждого вопроса остаётся более поздний ответ.
- `Poll.tsx`, «Waiting to send» без причины после Close: исправлено, под строкой стоит «Resume this Session to answer».
- Ответ словами, который ждал в очереди и ушёл после restart, оставлял опрос открытым: исправлено. Сообщение несёт метку `waited`: слова человека, хотя отправил их worfy.
- Две буквы без скобок: исправлено для букв после «option», «variant», «вариант» — отметки нет. Голая буква без такого слова остаётся ограничением.
- `round.ts`, варианты пропадают, когда вопрос «да или нет» после них называет один по слову: отказ. Иначе кнопками становились бы факты, а неверная кнопка хуже, чем никакой (ADR-0131). У человека есть «Yes» и поле.
- `round.ts`, «Better (a): remove it»: отказ. Слова выбирают (a), и отметка верна; без «better» пропали бы правильные отметки.

**Как проверено**

- 34 правила сломаны по одному. 31 сразу дало красный test. Для двух (файл больше одного окна чтения; Close, ответ в терминале, Resume) test добавлен, теперь красные. Последний mutant (первый опрос вместо последнего) ничего не меняет: открытым бывает один опрос, более ранний раунд становится «replaced», и это закреплено test-ом. Mutants стояли в этом же worktree, файл каждый раз восстановлен.
- Снимки: 320 и 640 px, обе темы, агент их посмотрел. Они сделаны из настоящих компонентов и CSS в headless Chrome, не из приложения. В ветке их нет: пиксели должен проверить человек (правило про `scrub:`), пути названы в отчёте.
- E2E написан и не запускался: его гоняет CI.
