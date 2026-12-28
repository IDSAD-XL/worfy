# 220 — Needs you: три вида вместо одного «Answer» — Question, Action и Waiting

Type: task
Status: done 2026-12-06T15:47Z
PR: #2737
Branch: worfy-polish/220
Blocked by: —
Source: владелец 2026-12-06, Work panel screenshots

Кто: агент. Глубина review — `medium`.

## Что происходит

- Заблокированный Ticket со строкой `Waits: owner` попадает в раздел Needs you вкладки Work панели Project-а как Ask
  «Answer»: строка с обрезанным названием, а в раскрытом виде — его `Blocked reason:` и пустое поле ответа.
- Ни один из 11 таких Ticket-ов на main (2026-12-06) не держит вопроса. В `Blocked reason:` — состояние («owner
  acceptance on Mac Stable after a Stable update»), а не то, что ответить или сделать. Владелец не понимает, что писать
  в поле, и идёт на Canvas открывать Ticket.
- Часть этих Ticket-ов ничего от владельца не ждёт: ждут релиза, даты или отложены владельцем. Они всё равно стоят в
  Needs you и в счёте на вкладке Work и в sidebar.
- Ticket в Needs you выбирает `waitsForYou` (`src/shared/acceptance/queue.ts:54-64`): `blocked` и `Waits: owner`
  (`src/shared/asks/who-waits.ts`), без ручного пункта, который ждёт владельца. Ask из него строит
  `src/shared/asks/asks.ts:364-379`: `text` — `Blocked reason:`, срезанный до `ASK_TEXT_MAX` = 300 символов
  (`asks.ts:77`, `:103-104`).
- Строка Ask рисуется в `src/renderer/project-panel/NeedsYou.tsx:259-272`; название обрезает `.w-needs-you__name`
  (`src/renderer/project-panel/project-panel.css:460-465`, `text-overflow: ellipsis`), подпись — `.w-needs-you__summary`
  (`:475-482`). Раскрытый Ask Ticket-а — `TicketAnswer` (`NeedsYou.tsx:98-200`): `Blocked reason:`, поле «Your answer»,
  Send, Open Ticket. Сообщение Orchestrator-у собирает `ticketAnswerMessage` (`src/renderer/project-panel/needs-you.ts:49-63`).
- Строки `Blocked reason:` и `Waits:` пишет `harness/bin/ticket block <epic> <NN> <reason> [--waits W]`
  (`harness/bin/ticket:32-36`, флаг — `:172-173`, проверка — `:198-199`; строки заголовка, которые `claim`, `open` и
  `done` убирают, — `GROUP`, `:395`). Читает их `harness/bin/epic-status` (`:350-351`, JSON — `:476`), дальше
  `src/main/workflow/reader.ts:102-112` (`statusFacts`) и схема `Ticket` (`src/shared/workflow/types.ts:68-71`).
- Skill-ы, которые велят Orchestrator-у блокировать Ticket на владельце: `harness/skills/epic-wave/step-2-dispatch.md:17-20`
  (`ticket block … --waits owner`, «`<reason>` names the question») и `harness/skills/orchestrator-rules/SKILL.md:48-52`.
  Форма заголовка описана в `harness/bin/TICKETS.md:19-43` («Header»).

## Что строить

Три вида Ticket-а, который ждёт, вместо одного «Answer»:

1. **Question.** В заголовке Ticket-а — `Question:` (вопрос целиком, кончается на «?») и `Options:` (по строке на
   вариант, рекомендуемый помечен `(recommended)`). Ask показывает вопрос целиком, с переносом строк, без обрезки;
   варианты — кнопками; ниже — поле для своего ответа. Кнопка варианта и Send идут Orchestrator-у тем же каналом, что
   сейчас (`agent.send`, `ticketAnswerMessage`), с вопросом и выбранным вариантом в тексте. Полный текст вопроса Ask
   берёт из модели workflow, как `TicketAnswer` уже берёт `blockedReason` (`NeedsYou.tsx:114-115`): `Ask.text` срезан
   до 300 символов.
2. **Action.** В заголовке — `Action:` (один конкретный шаг: что и где). Ask показывает шаг и кнопку «Done» (сообщение
   Orchestrator-у тем же каналом: шаг сделан) и «Open», когда шаг называет вид worfy или ссылку; поля ввода нет.
   worfy сам статус Ticket-а не пишет (ADR-0002).
3. **Waiting.** `Status: blocked` без строки `Waits:` — ждёт релиза, даты или отложен владельцем (сказано в
   `Blocked reason:`). Такой Ticket — не Ask: его нет в Needs you и в счёте (`needYouCount`, `asks.ts:278`), он стоит
   в отдельном свёрнутом разделе «Waiting» вкладки Work (`src/renderer/project-panel/work-sections.ts:36-40`) одной
   строкой: название и `Blocked reason:`.
4. **Details.** У Ask-а Question и Action — кнопка «Details»: раскрывает в панели раздел «Что происходит» Ticket-а
   (текст файла — `tickets.read`, как `src/renderer/canvas/nodes/ticket-text.ts:40`) и ссылку на решение, если в
   `Source:` Ticket-а она есть. «Open Ticket» на Canvas остаётся отдельной ссылкой.
5. **Старые Ticket-ы.** `Waits: owner` без `Question:` и без `Action:` показываются как сейчас («Answer»,
   `Blocked reason:`, поле) с пометкой «No question recorded» — ничего не пропадает из Needs you.
6. **Harness** (английский текст, правило language-neutral, ADR-0074):
   - `ticket block <epic> <NN> <reason> --waits owner` отказывает (exit 2, ничего не записано) без `--question "…?"`
     или `--action "…"`; `--question` без «?» в конце — тоже отказ. `--option "…"` можно повторять; рекомендуемый
     помечается текстом `(recommended)`.
   - Строки `Question:`, `Options:` и `Action:` пишутся в заголовок рядом с `Waits:` и уходят вместе с ним на `claim`,
     `open` и `done` (`GROUP`, `ticket:395`). Форма `Options:` (по строке на вариант до следующей строки заголовка) —
     в `harness/bin/TICKETS.md`, «Header».
   - `epic-status --json` отдаёт `question`, `options` (массив строк) и `action`; `Ticket` (`types.ts`) и
     `statusFacts` (`reader.ts`) несут их, отсутствие читается как null (старый Harness).
   - `step-2-dispatch.md` и `orchestrator-rules/SKILL.md` называют новые флаги: блок на владельце — либо вопрос с
     вариантами, либо одно действие.
   - `harness/bin/ticket` — не путь проверок: его нет ни в `DEFAULT_VERIFICATION_PATHS`
     (`harness/lib/verification-paths.cjs:44-52`), ни в `verification.paths` профиля worfy (там из `harness/bin/`
     только `land`, `verdict`, `silent-check`, `evidence-check`). Отметка `owner` для PR не нужна.

## Где в коде

- `harness/bin/ticket` — `--question`, `--option`, `--action`, отказ `block --waits owner` без них, `GROUP`
- `harness/bin/epic-status` — чтение `Question:`, `Options:`, `Action:` и поля JSON
- `harness/bin/TICKETS.md` — «Header»: три строки и их форма
- `harness/skills/epic-wave/step-2-dispatch.md`, `harness/skills/orchestrator-rules/SKILL.md` — новые флаги
- `harness/bin/tests/ticket-header.test.sh` — отказ и запись строк; чтение `epic-status --json`
- `src/shared/workflow/types.ts` — `question`, `options`, `action` в схеме `Ticket`
- `src/main/workflow/reader.ts` — `statusFacts`
- `src/shared/acceptance/queue.ts` — `waitsForYou` и группа Waits for you вида Acceptance (Ticket вида Waiting уходит и
  оттуда)
- `src/shared/asks/asks.ts` — вид Ask-а Ticket-а (question, action, legacy) и счёт
- `src/shared/ipc/asks.ts` — контракт Ask-а, если вид идёт отдельным полем
- `src/renderer/project-panel/NeedsYou.tsx` — карточки Question, Action и старая, «Details»
- `src/renderer/project-panel/needs-you.ts` — `ticketAnswerMessage` с вопросом, вариантом и «Done»
- `src/renderer/project-panel/work-sections.ts` и новый `src/renderer/project-panel/Waiting.tsx` — раздел «Waiting»
- `src/renderer/project-panel/project-panel.css` — вопрос без обрезки, кнопки вариантов, «Waiting»
- `docs/features/project-panel.md` (строки 96-128 о Needs you и ответе Ticket-у), `docs/features/ru/project-panel.md` —
  описание трёх видов
- `test/unit/asks.test.ts`, `test/unit/acceptance-queue.test.ts`, `test/unit/project-panel-needs-you.test.tsx`,
  `test/contract/asks-hub.test.ts` — test-ы модулей выше

## Готово, когда

- [ ] Unit- и contract-test-ы: Ticket с `Question:` и `Options:` даёт Ask вида Question с вариантами; с `Action:` — вида
      Action без поля; `blocked` без `Waits:` — не Ask, не в счёте и стоит в «Waiting»; старый `Waits: owner` без
      вопроса — Ask «Answer» с пометкой «No question recorded». Каждый — красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/asks.test.ts test/unit/acceptance-queue.test.ts test/contract/asks-hub.test.ts test/contract/workflow-reader.test.ts` exit 0 · mac - · 05aa7dfcde3ee820e3b5e21b8351d592b356d08a
  - evidence: review pass · PR #2737 · - - · a59f8ace2b500d366ae35625a77099dc44495d70
- [ ] Test Harness: `ticket block … --waits owner` без `--question` и без `--action` — exit 2, файл не изменён;
      `--question` без «?» — отказ; с ними строки записаны, `claim` их убирает, `epic-status --json` отдаёт
      `question`, `options`, `action`.
  - evidence: test-run pass · `bash harness/bin/tests/ticket-header.test.sh` exit 0 · mac - · 05aa7dfcde3ee820e3b5e21b8351d592b356d08a
  - evidence: review pass · PR #2737 · - - · a59f8ace2b500d366ae35625a77099dc44495d70
- [ ] Component test (jsdom): вопрос длиннее 300 символов виден в Ask-е целиком, без обрезки; кнопка варианта отправляет
      Orchestrator-у вопрос и вариант; «Details» раскрывает «Что происходит».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 0 · mac - · 05aa7dfcde3ee820e3b5e21b8351d592b356d08a
  - evidence: review pass · PR #2737 · - - · a59f8ace2b500d366ae35625a77099dc44495d70
- [ ] `docs/features/project-panel.md` и перевод описывают три вида и раздел «Waiting».
  - evidence: commit pass · worfy-polish/220: Needs you shows a Ticket's question, action or waiting · - - · 05aa7dfcde3ee820e3b5e21b8351d592b356d08a
  - evidence: review pass · PR #2737 · - - · a59f8ace2b500d366ae35625a77099dc44495d70
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47652566591/job/146097756490 · ci - · a59f8ace2b500d366ae35625a77099dc44495d70
- [x] (вручную) Сделай: на Mac Stable после обновления до main открой панель Project-а worfy → вкладка Work → Needs you
      → Должно быть: Ticket-ы с вопросом показывают вопрос целиком и варианты кнопками, Ticket-ы с действием — шаг и
      «Done»; ждущие релиза или даты — только в «Waiting», счёт на вкладке Work их не считает.
  - needs: mac
  - evidence: owner-check pass · 2026-12-28: Delegated by the owner 2026-12-09 (Q4: keep only what needs the owner); checked by an agent (worfy-guided-acceptance 01), not by the owner, on 17d054100: test/unit/project-panel-needs-you.test.tsx:1168 (whole question, options as buttons), :1208 (step and Done), :1234 (Waiting, not counted on the tab); test/contract/asks-hub.test.ts:845 (main makes a question, an action and no Ask of a Ticket blocked without Waits:); vitest of the cited files EXIT=0 · mac dev · 17d05410052bbe5f0bfd700a0b338d8c65f0fafe

## Решения владельца

2026-12-06, по снимкам Work panel, приняты все:
- Три вида: Question (вопрос целиком и варианты), Action (один шаг и «Done»/«Open»), Waiting (не в Needs you и не в
  счёте, свой раздел).
- «Details» раскрывает «Что происходит» Ticket-а прямо в панели; «Open Ticket» на Canvas остаётся.
- `ticket block --waits owner` без `--question` или `--action` отказывает; skill-ы называют новые флаги.
- В том же PR, что этот Ticket (docs), 11 существующих Ticket-ов с `Waits: owner` переписаны: четыре только ждут
  (строка `Waits:` убрана), у семи `Blocked reason:` начинается с действия владельца.

## Итог

Сделано на ветке `worfy-polish/220`.

- Harness: `ticket block … --waits owner` требует `--question "…?"` (с `--option` на вариант) или одно `--action "…"`;
  без них, с обоими, с вопросом без «?» или с `--option` без вопроса — exit 2, файл не тронут. Флаги идут только с
  `--waits owner` (иначе exit 2) и только с `block` (иначе exit 1, как у `--waits`). Строки `Question:`, `Options:` (под
  ней строки `- вариант`) и `Action:` стоят после `Waits:` и уходят на `claim`, `open`, `done`. `epic-status --json`
  отдаёт `question`, `options`, `action` только у Ticket-а, у которого они есть: объект остальных не изменился ни на
  байт (тесты `epic-status.test.sh` сравнивают его целиком).
- worfy: поля в схеме `Ticket` и в `statusFacts`; Ask Ticket-а несёт `form` (`question`, `action`, `legacy`), строка
  начинается со слова Question, Action или Answer. Раздел Waiting — `src/renderer/project-panel/Waiting.tsx`, после In work.

Выбор там, где Ticket молчит:
- `--waits owner` без вопроса и действия отказывает и в форме «только Waits» (уже заблокированный Ticket без новой
  причины) — правило одно для любого блока на владельце.
- Сообщение Autopilot-а «set aside» (`src/shared/autopilot/continuation.ts`) теперь несёт `--action "Read why the Ticket got
  stuck and tell the Orchestrator to reopen or rewrite it"`: иначе Harness отказал бы его команде. Файл и три его test-а
  вне списка «Где в коде»; страница `docs/features/autopilot-faults.md` (и перевод) поправлена вместе с ним.
- «Details» ищет раздел `## What happens`; без него берёт первый раздел `## ` файла — у Ticket-ов worfy это «Что
  происходит». Так код остаётся без кириллицы (правило `worfy/no-cyrillic`) и читает Ticket на любом языке.
- «Open» у Action: первая ссылка http(s) в шаге, иначе вид Acceptance, Pull requests или Schedules по имени.
- Вариант с `(recommended)` обведён рамкой цвета accent; «Details» есть только у Question и Action, как сказано.
- Ответ вариантом идёт с подписью «The owner's choice:», свой текст — «The owner's words:».
- Waiting — Ticket `blocked` без `Waits:` (или с пустой строкой); `Waits: team`, `agent` или имя машины — не Waiting.
- Ticket-ы на main с `Waits: owner` этот PR не переписывает: это docs-PR Orchestrator-а (решение владельца выше).
- Round 2 (review): Ticket вида Waiting в очереди Epic-ов Autopilot-а (ADR-0100, п. 2) заканчивает свой Epic, как
  `Waits: owner`, и run идёт к следующему Epic-у (`leftAside` в `src/shared/autopilot/epic-queue.ts`). Раньше такой
  Ticket останавливал весь run: после этого PR четыре Ticket-а без `Waits:` иначе стали бы стопом. `ownersOwn` не
  тронут: Acceptance по-прежнему берёт в Waits for you только Ticket-ы владельца. `Waits: team`, `agent` или имя машины
  по-прежнему останавливают run. Skill `step-2-dispatch.md` и страницы `autopilot.md`, `autopilot-faults.md` (с
  переводами) говорят это.
- Известная несостыковка версий: команда «set aside» Autopilot-а (`src/shared/autopilot/continuation.ts:87`) несёт
  `--action`. worfy новее Harness-а (установку Harness-а отклонили после Update) получит от старого `ticket` отказ
  «unknown flag: --action»; Harness новее worfy откажет старой команде без `--action` (exit 2). В обоих случаях
  Orchestrator видит текст ошибки, а Ticket остаётся `claimed`, пока версии не сравняются.
