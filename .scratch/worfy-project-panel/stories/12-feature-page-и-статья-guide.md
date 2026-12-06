# Code story — worfy-project-panel 12: Feature page EN и RU, статья Guide

Kind: pr · Epic: worfy-project-panel · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Ticket-ы 03–11 описали Project panel и старт окна только на английских страницах, и разбросанно: Project panel — одним
длинным абзацем в `sessions.md`, старт окна и карточку Project-а — в `app-shell.md`. Отдельной страницы о Project panel не было,
таблицы всех видов Ask-ов — тоже. Русские переводы говорили, что окно открывается на Canvas, а карточка считает
«N PR need you · N waits». Guide о Project panel молчал.

- Требование: [Что происходит](../issues/12-feature-page-и-статья-guide.md#что-происходит)

## 2. Новая страница: все виды Ask-ов одной таблицей

Code: `docs/features/project-panel.md:94-108` · key lines: 96, 98, 99, 104, 106, 108

```markdown
| Verb | What waits | What the Ask shows | Where the answer goes |
|---|---|---|---|
| Answer | A Session's question with options | The question, its options and "Other", one question at a time | That Session |
| Allow | A Session's permission request | The command or action whole, Allow, Deny and the other options | That Session |
| Resume | An Autopilot run a restart cut off | What cut it off and when, Resume, Discard | Autopilot |
| Resume | An Autopilot run that ended in a failure | The reason from the run's journal, "Start again…", Dismiss | The Start Autopilot window over its Epic |
| Resume | A Session in error | The error and a field: your message continues the conversation | That Session |
| Resume | A Session a restart cut off | Why worfy did not continue it, Continue | That Session |
| Resume | A Ticket a run left to you over unknown side effects | The calls without a result, "Checked, include" | Autopilot, which takes the Ticket back |
| Resume | A Schedule paused after three failed runs | Its last error, Resume | The Schedules view |
| Answer | A Ticket of the group Waits for you | Its `Blocked reason:`, a field, Open Ticket | The Orchestrator, in your words |
| Answer | A Product Session that ended its turn and waits | Its topic and the first lines of its last message | That Session, which the line opens |
| Review | The pull requests of Needs my review, Needs my answer and Needs a fix | One Ask for all of them, "N PRs need you" | The Pull requests view |
| Review | A Schedule that needs Accept | Its name, "Not accepted yet" or "Changed since the last Accept" | The Schedules view |
| Accept | Ready to check of Acceptance | One Ask for the whole group, "N checks are ready" | The Acceptance view |
```

- Что делает: 13 строк в порядке `ASK_KINDS` из `src/shared/asks/asks.ts` — глагол, что ждёт, что показывает Ask и
  куда идёт ответ. Тексты кнопок и строк взяты из `NeedsYou.tsx` и `ResumeAsk.tsx`, тексты Ask-ов Schedule и PR — из
  `asksOf`. Та же таблица по-русски — в `docs/features/ru/project-panel.md`.
- Почему здесь: Ticket, пункт 1 «Что строить», называет `docs/features/project-panel.md` и требует все виды Ask-ов;
  первый пункт «Готово, когда» — все виды таблицы spec-а.
- Без него: виды Ask-ов были рассыпаны по одному абзацу `sessions.md`, и нигде не было видно, что их ровно 13 и в каком
  порядке.
- Требование: [Готово, когда](../issues/12-feature-page-и-статья-guide.md#готово-когда), пункт 1
- Риски и пробелы test-ов: `check-feature-docs.mjs` проверяет только, что пути существуют. Совпадение таблицы с
  `ASK_KINDS` и текстов кнопок с компонентами test не проверяет, только ревью.

## 3. Смена смысла «N need you» названа прямо

Code: `docs/features/project-panel.md:150-158` · key lines: 151, 152, 155, 156

```markdown
**"N need you" in the sidebar.** The card of a Project in the sidebar shows "N busy · N need you". "N need you" is the
number of Asks in Needs you, the number the tab Work shows, without the answers that read "Sent". It replaced "N PR need
you" and "N waits", and it counts something else:

- the pull requests that need you are one Ask, not one per pull request;
- a Ticket counts only when it is blocked and waits for you (`Waits: owner`); a Ticket that waits for the team or for
  another Machine is no longer in the number, and the dot of the Pipeline button still shows it;
- the questions and permission requests of Sessions, the Resume Asks, a Product Session that waits, the Schedules that
  wait for you and Ready to check of Acceptance are in it.
```

- Что делает: говорит, что новое число считает другое, и чем именно. Число — `needYouCount` (без «Sent»), Ticket —
  `blockedOnOwner` из `src/shared/acceptance/queue.ts`, точка Pipeline — `waitsForPerson` из
  `src/shared/ipc/project-pulse.ts` (все, кроме агента).
- Почему здесь: Ticket, пункт 2 «Что строить», и риск spec-а «Число в sidebar меняет смысл»: feature page говорит об этом
  прямо.
- Без него: владелец, привыкший к «N waits», не понял бы, куда делся Ticket, который ждёт team.
- Требование: [Что строить](../issues/12-feature-page-и-статья-guide.md#что-строить), пункт 2
- Риски и пробелы test-ов: правило проверяет `test/unit/asks.test.ts`, а слова страницы — только ревью.

## 4. Поправка на app-shell.md: «другая Machine», а не «команда»

Code: `docs/features/app-shell.md:124-126` · key lines: 125

```markdown
(one Ask for all of it). An answer to a Ticket that reads "Sent" is not counted. The card counted
"N PR need you" and "N waits" before; a Ticket that waits for the team or for another Machine is no longer in the card's
number, and the dot of the Pipeline button still shows it ([Project panel](project-panel.md#needs-you)). A click on "N need you" opens the Project, then the
```

- Что делает: прежний текст говорил «waits for the team or for a command». Точка Pipeline показывает Ticket, который ждёт
  владельца, другую Machine или team, а Ask берёт только владельца, так что из числа ушли team и другая Machine.
  Ссылка ведёт на раздел Needs you новой страницы.
- Почему здесь: Ticket, пункт 3 «Что строить», — поправить страницы о карточке Project-а и badge-ах.
- Без него: страница называла бы ожидание «команды», которого в коде нет.
- Требование: [Что строить](../issues/12-feature-page-и-статья-guide.md#что-строить), пункт 3
- Риски и пробелы test-ов: только ревью.

## 5. Старт окна на новой странице

Code: `docs/features/project-panel.md:13-15` · key lines: 13, 14, 15

```markdown
**The view a window opens on.** A window opens on the Orchestrator's conversation of the active Project, with the
Project panel beside it, or on the Canvas. "Open worfy on" in Settings → General chooses: Orchestrator until changed,
or Canvas. The choice is kept on the Machine and holds for the next window; the windows already open keep their view.
```

- Что делает: открывает раздел «The start of a window». Дальше на странице: вид при смене Project-а, Canvas, разложенный
  один раз невидимо, Retry, строка Linked machine, «← Orchestrator», Esc назад и `WORFY_OPEN_ON=canvas` у e2e. Сверено с
  `src/renderer/session/navigation.ts` (`startOn`, `followStartView`) и `GeneralSection.tsx` («the windows already open
  keep their view»). `canvas.md` и `projects.md` ссылаются сюда.
- Почему здесь: Ticket, пункт 1 «Что строить», — старт на разговоре Orchestrator-а и «Open worfy on»; пункт 3 — страницы,
  которые описывали старт на Canvas.
- Без него: `canvas.md` и русские страницы не говорили, что окно открывается не на Canvas.
- Требование: [Что строить](../issues/12-feature-page-и-статья-guide.md#что-строить), пункты 1 и 3
- Риски и пробелы test-ов: только ревью.

## 6. Раздел Guide в теме Sessions

Code: `src/renderer/guide/topics/sessions/en.json:7-7` · key lines: 7

```json
    "A window opens on the Orchestrator's conversation, unless \"Open worfy on\" in Settings → General says Canvas. Beside the conversation stands the Project panel. Its tab Work lists what waits for you in the Project as Asks, each starting with its verb: Answer a question or a Ticket, Allow a command, Resume a run or a Session, Review the pull requests, Accept the checks. You answer them in place, or the line opens their view. Then come the Results of the work and the Tickets in work, each on the step Working, PR or Landing. Context lists the instructions the agents read and the Claude memory; Session keeps the rail's Binding and Subagents. \"N need you\" on a Project's card in the sidebar counts the same Asks: it replaced \"N PR need you\" and \"N waits\", and a Ticket that waits for the team is no longer in it."
```

- Что делает: четвёртый абзац summary темы Sessions; в том же файле — абзац Under the hood о hub-е Ask-ов и строка
  limits. Те же три строки — в `ru.json`.
- Почему здесь: Ticket, пункт 4 «Что строить», разрешает раздел Topic-а `sessions`; выбран он, а не новый Topic: Project panel
  стоит в Session view Orchestrator-а, а новому Topic-у нужна своя сцена и строка в реестре.
- Без него: Guide не называл бы ни Project panel, ни старт на разговоре.
- Требование: [Готово, когда](../issues/12-feature-page-и-статья-guide.md#готово-когда), пункт 3
- Риски и пробелы test-ов: `test/unit/guide-content.test.tsx` проверяет, что у каждой строки есть обе версии, но не их
  смысл.

## 7. Что сознательно не меняли

- Абзац Project panel в `sessions.md`: к нему добавлена только ссылка на новую страницу. Внутри него предложения
  Results, которые параллельно правят Ticket-ы 06 и 09 `worfy-results`; перенос дал бы конфликт.
- `src/renderer/guide/topics/sessions/topic.json`: источник `project-panel.md` требует SHA, а у страницы его нет до merge.
- Шапки переводов, которые отставали и в других частях: `ru/app-shell.md` получил `d9067e4b`, `ru/autopilot.md` —
  `6244e105` вместо `same-pr`, остальные SHA не тронуты, чтобы `feature-docs-lag.mjs` продолжал показывать отставание.

## 8. Как проверено

- Красным первым: `test/unit/guide-content.test.tsx` с английскими строками без русских — 3 пропуска «missing in ru».
- 14 файлов test-ов Guide и feature pages — 262 test-а, exit 0; `node scripts/check-feature-docs.mjs`,
  `node scripts/feature-docs-lag.mjs`, `pnpm lint`, `pnpm typecheck` — exit 0.
- Пять mutant-ов, каждый красный: нет русской строки limits и нет английского абзаца Under the hood
  (`guide-content.test.tsx`); путь `whoWaits.ts` и ссылка на несуществующий ADR в `project-panel.md`
  (`check-feature-docs.mjs` exit 1); commit `deadbeef` в шапке `ru/project-panel.md` (`feature-docs-lag.mjs` exit 1).

## Проверить себя

1. Почему Ticket, который ждёт team, больше не входит в «N need you», а точка кнопки Pipeline его по-прежнему показывает?
   - Ответ: Ask берёт только Ticket, заблокированный на владельца (`Waits: owner`), а точка Pipeline — любого, кроме
     агента.
   - Строки: `docs/features/project-panel.md:155`, `docs/features/project-panel.md:156`
2. Куда уходит ответ на Ticket группы Waits for you и куда — ответ на вопрос Session?
   - Ответ: ответ на Ticket — Orchestrator-у, вашими словами; ответ на вопрос — в саму эту Session.
   - Строки: `docs/features/project-panel.md:96`, `docs/features/project-panel.md:104`
3. Сколько Ask-ов даёт группа Ready to check с пятью проверками и сколько — три pull request-а, которым нужны вы?
   - Ответ: по одной: «N checks are ready» на всю группу и «N PRs need you» на все pull request-ы.
   - Строки: `docs/features/project-panel.md:106`, `docs/features/project-panel.md:108`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of the medium review, two lenses (claims EN against the code, ru twins and Guide), on the delta 3d37fde50..e4b7ae918.
>
> Closed from round 1:
> - [med] the Russian texts now keep the glossary terms Ask / Ask-и / Ask-ов and Project panel as `CONTEXT.md` writes them, in `docs/features/ru/project-panel.md`, `ru/app-shell.md`, `ru/acceptance.md`, `ru/autopilot.md`, `ru/sessions.md`, `ru/projects.md`, `ru/README.md` and `src/renderer/guide/topics/sessions/ru.json:7`. The remaining «панель» / «просьба» words are older, unrelated places (the sidebar panel, Command palette, Find, the agent's `autopilot_start` request).
> - [optional] `ru/app-shell.md:217-220` names the three badges that count Asks, as the English `app-shell.md:223-226` does; the code backs them (`src/renderer/shell/views.tsx:105-106,111-112,124-125`).
> - [optional] `docs/features/project-panel.md:134-136` and `ru/project-panel.md:242` add the last Epic of a queue that waits for you: its outcome is `blocked` (`src/shared/flight-recorder/from-journal.ts:190`) and only `failed` gives a Resume Ask (`src/shared/asks/asks.ts:253`).
>
> Noted (low, unchanged): `src/renderer/guide/topics/sessions/topic.json` does not list `docs/features/project-panel.md`, so the Assistant does not offer the Sessions topic for that page and `scripts/guide-lag.mjs` does not watch it.
>
> Checked: `check-feature-docs.mjs` exit 0 (44 pages), `feature-docs-lag.mjs` exit 0, Guide unit tests + `feature-pages-in-build` 200 tests exit 0, `story-check` on e4b7ae918 exit 0; ru headers unchanged and honest (`d9067e4b`, `6244e105`).
>
> Review depth: medium — ticket header
> Review tokens: 310753

Code: `src/renderer/guide/topics/sessions/ru.json:7-7` · key lines: 7

```json
    "Окно открывается на разговоре Orchestrator-а, если только «Open worfy on» в Settings → General не говорит Canvas. Рядом с разговором стоит Project panel. Её вкладка Work перечисляет то, что ждёт вас в Project-е, — Ask-и, каждый начинается со своего глагола: Answer — ответить на вопрос или на Ticket, Allow — разрешить команду, Resume — продолжить Run или Session, Review — посмотреть pull request-ы, Accept — принять проверки. На Ask отвечают прямо в Project panel, или его строка открывает свой вид. Дальше идут Results работы и Ticket-ы в работе, каждый на шаге Working, PR или Landing. Context перечисляет инструкции, которые читают агенты, и Claude memory; Session хранит блоки rail-а: Binding и Subagent-ов. «N need you» на карточке Project-а в sidebar считает те же Ask-и: оно заменило «N PR need you» и «N waits», и Ticket, который ждёт team, в него больше не входит."
```

Code: `src/renderer/shell/views.tsx:105-106` · key lines: 105

```tsx
function useReadyBadge(): RailBadge | undefined {
  const ready = countOf(useEveryProjectAsks(), ['checks'])
```

Code: `docs/features/project-panel.md:134-136` · key lines: 134

```md
ended in a failure gives the reason from its journal. Only a failure gives an Ask: never a run a person stopped,
cancelled, interrupted or discarded, or that quitting worfy ended, nor one that ended with every Ticket done, no ready
Wave, only blocked Tickets left, or the last Epic of a queue waiting for you. "Start again…" opens the Start Autopilot
```

Code: `src/shared/flight-recorder/from-journal.ts:190-190` · key lines: 190

```ts
  'waits-owner': 'blocked',
```

Code: `src/shared/asks/asks.ts:253-253` · key lines: 253

```ts
export const stopAsks = (reason: AutopilotStopReason): boolean => STOP_OUTCOMES[reason] === 'failed'
```
