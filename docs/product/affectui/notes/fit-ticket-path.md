# Путь Ticket-а: какие данные есть, где показать, сколько стоит

Заметка темы [affectui](../map.md), 2026-12-04, main `2592c55aa`. Факты для spec Epic-а «путь Ticket-а».

Задача Epic-а — отладка workflow. Вопрос пользователя: «почему этот Ticket шёл так долго и где он возвращался назад?».
Для любого Ticket-а, не только в Autopilot run, Epic показывает:

1. историю Stage-ей Ticket-а со временем;
2. возвраты на прежнюю Stage, со счётом и причиной. Вид — как Agent Loop в affectUI: Stage-и в ряд, каждый возврат —
   дуга со счётом ([fit-live-work.md](fit-live-work.md), раздел «Agent Loop»);
3. счёт на карточке Ticket-а: `↺2` вместо `↺`;
4. граф переходов одного Ticket-а. Вид — как Agent State Machine: Stage-и — узлы, у перехода — сколько раз он был
   (там же, раздел «Agent State Machine»);
5. сводку по Epic-у: переходы со счётом по всем его Ticket-ам, например «Agent review → Implementing, 14 раз».

Как читать:

- `path:line` — строки, прочитанные на main `2592c55aa`. Пока шла работа, main ушёл на `bb0930911`. Файлы из ссылок
  между ними не менялись (`git diff --name-only 2592c55aa bb0930911`). Короткие имена: `spans.ts`, `facts.ts`, `from-github.ts`,
  `from-journal.ts`, `from-gate.ts`, `pr-facts.mjs` лежат в `src/shared/flight-recorder/`; `pipeline.ts` —
  `src/shared/workflow/pipeline.ts`; `prs.ts` — `src/main/github/prs.ts`; `ticket-status.ts` —
  `src/main/work-track/ticket-status.ts`. Остальные файлы — полным путём.
- «Оценка» — суждение автора заметки, не факт из кода.

Слова:

- **Run** — один запуск Autopilot. Его события пишутся в Journal — файл JSONL `<data dir>/autopilot/<run>.jsonl`.
- **Stage** — место Ticket-а в Pipeline: Queued, Implementing, CI, Agent review, Gate & merge, Closing, Done. Stage
  вычисляется и нигде не хранится (`CONTEXT.md:95-97`).
- **Отметка** (mark) — commit status агента на head-е ветки: `review`, `check/<name>`, `deploy`.
- **span** — отрезок времени в модели Flight Recorder: Run, Wave, Ticket, Stage или работа (агент, CI run, gate run,
  script).
- **attempt `#N`** — номер захода в ту же Stage или повтора той же работы.
- **Возврат** — переход Ticket-а на Stage раньше той, где он стоял.

## Коротко

**Модель spans вне Run-а.**

- Функция Stage spans (`stagesOf`) годится для любого Ticket-а. Ей нужны события Ticket-а: статус, PR, push, CI,
  отметка, approval, merge.
- На источниках Work track — нет. Work track читает merged PR-ы и CI runs за период. Отметок, push-ей, approval и
  открытых PR там нет. Модель увидит только ход вперёд, без возвратов.
- На источниках Flight Recorder — да. Это GitHub по ветке Ticket-а, marks file и reflog для Ticket-а без PR. К ним —
  история строки `Status:` из git, её уже читает Work track.
- Правка кода нужна. `stagesOf` не экспортирована. Строка Ticket-а есть только у Ticket-ов из Wave-ов Journal-а.
- Вне Run-а не будет того, что есть только в Journal: Waits, причин `session-error` и `ticket-continued`, ходов
  Orchestrator-а, `Blocked reason:` и `Waits:` блокировки. Время статуса бывает временем commit-а или merge-а.
- Общий предел, и в Run-е тоже. GitHub отдаёт статусы только head-а. Отметка `failure` на прежнем head-е видна только
  через комментарий-вердикт Gate. Без него возврат виден как «back to CI», без причины.
- У Ticket-а из Run-а путь обрезан концом Run-а. Целый путь нужен и ему.

**Цена в вызовах `gh`.**

- Один Ticket целиком: до 3 вызовов `gh` (PR-ы ветки, CI runs ветки, CI runs merge commit-а) и 2 `git log`.
- Epic из 28 Ticket-ов, как `worfy-flight-recorder`: до 84 вызовов на один расчёт. С опросом раз в минуту — 1 680
  GraphQL-запросов и 3 360 REST-запросов в час. Это две трети REST-квоты.
- Ticket-файлов в репозитории 1 349. Путь каждого на каждой карточке — вне квоты.
- Дешёвый источник для счёта: PR tracker уже раз в минуту читает 100 новых PR-ов вместе с comments. Счёт раундов Gate
  (REJECTED и NARROW) из них стоит 0 новых вызовов. Но это раунды Gate, а не все возвраты.
- Work track: Week — 8 вызовов, Month — около 35. Stage-ей из них не построить.

**Где жить.**

- Счёт: флаг `↺` в Stepper-е становится `↺N`, на доске — `Rework ×N`. Высоту карточки считает `ticket-card.ts`: ему нужна
  ширина числа.
- Popover «путь»: по нажатию на `↺N` или из нового badge. Popover в Node уже есть у «N sessions», с e2e.
- Граф одного Ticket-а: вкладка того же popover-а или Focus mode.
- Сводка Epic-а: action в шапке Epic frame рядом с «N sessions» и «Code story», или над колонками Pipeline board.
- Run history: ряд Stage-ей с дугами — в Detail panel выбранного Ticket-а и во вкладке Rounds. Сегодня возвраты Stage не
  считает ни `Retries`, ни Rounds. Нового чтения для этого не нужно.

**Нарезка (оценка).** 8 Ticket-ов и приёмка, размер L. Первой — чистая модель пути. Run history можно сделать сразу
после неё. Reader целой жизни Ticket-а блокирует popover, граф и сводку Epic-а.

## 1. Модель Flight Recorder

**Входы.** Шкала Run-а строится из `RunFacts` (`facts.ts:328-343`): run, now, pipeline, waves, ticketEvents, work,
retryCauses, waits, turns, lost, orchestratorMarks. Кто что заполняет — таблица `facts.ts:54-70`:

- Journal: Run, Wave-ы, статусы `ticket-status`, Waits, причины повторов, отметки Orchestrator-а.
- GitHub: `pr-opened`, `push`, `ci-started`, `ci-finished`, `approved`, `merge`, отметки в Full mode, CI runs как
  работа, Wait `other-machine`.
- marks file и commit-ы `gate: VERIFIED` / `gate: REJECTED` — отметки в Silent mode и при `local-green`.
- git: `push` и `merge` Ticket-а без PR.
- transcripts: агенты и ходы Orchestrator-а.
- gate logs: gate runs и их scripts.

**Как строятся Stage spans.** `stagesOf` проигрывает события Ticket-а по времени (`spans.ts:252-266`). После каждого
события Stage — это `stageOf` по фактам, известным к этому моменту. Правила те же, что у доски (`pipeline.ts:300`).

- Событий восемь видов: `status`, `pr-opened`, `push`, `ci-started`, `ci-finished`, `mark`, `approved`, `merge`
  (`facts.ts:145-165`).
- Шаг вперёд закрывает span всех пройденных Stage-ей. Если источник не разделил две Stage, span один, с пометкой
  `no boundary in sources` (`spans.ts:254-255`, `:438`).
- Шаг назад закрывает span как `rejected` или `stopped` и открывает прежнюю Stage заново (`spans.ts:372-385`).
- attempt — 1 плюс сколько раз эту Stage уже открывали (`spans.ts:408-414`).
- Stage, пройденная за нулевое время, span-а не даёт (`spans.ts:406-407`).
- Блокировки, deploy и e2e lock в проигрыш не входят: `blockedReason: null`, `deploys: []`, `lock: null`
  (`spans.ts:279-290`). Pipeline со Stage Deploy в истории стоит на Deploy до `done`.

**Откуда причина.**

| Случай | Исход span-а | Причина | Где |
|---|---|---|---|
| Отметка `failure`, Ticket снова на Implementing | `rejected` | причина события, иначе `<mark>: failure` | `spans.ts:373-381` |
| Любой другой шаг назад | `stopped` | `back to <Stage>` | `spans.ts:380-381` |
| Stage открыта заново | исход нового захода | `after <прежний span>: <его причина>` | `spans.ts:415-432` |
| Повтор работы (агент, CI, gate, script) | исход работы | причина из Journal, иначе `after <работа> <исход>` | `spans.ts:624-629`, `:647-670` |

Причина у самой отметки:

- commit status на GitHub — без причины (`from-github.ts:154-163`);
- комментарий Gate `REJECTED` от аккаунта Project-а — причина `REJECTED comment`, без текста находок
  (`from-github.ts:165-170`);
- commit `gate: REJECTED: <список>` при `local-green` — причина `REJECTED: <список>` (`from-gate.ts:162-166`).

**Причины из брифа, по одной.**

- Отметка `failure` на head-е. Возврат `rejected` на Implementing. Это и есть сегодняшний `↺` (`pipeline.ts:408`).
- Verifier REJECTED. На уровне Stage — отметка `review` `failure` или комментарий REJECTED. На уровне работы — исход
  агента `rejected` по первой строке его отчёта (`from-transcript.ts:13-14`, `:670-675`). Следующий implementer —
  attempt `#2` с причиной «after … rejected».
- CI красный. Это не возврат. Ticket стоит на CI с подписью `failing` (`pipeline.ts:361`, `:413`). Повтор CI на том же
  head-е — attempt `#N` работы CI (`from-github.ts:250-264`).
- Новый commit. Возврат `stopped` «back to CI». Отметки считаются только на head-е, новый head их снимает
  (`spans.ts:300-307`; `docs/features/workflow.md:365`).
- Human review. События «changes requested» нет. Есть только `approved` (`facts.ts:163-164`), и проигрыш его не снимает
  (`spans.ts:359-361`). Возврат после ревью человека виден только как новый commit.
- Узкий раунд (narrow round), `session-error`, `ticket-continued` — причины повторов работы из Journal
  (`from-journal.ts:56-58`, `:519-533`). Узкий раунд есть и в комментариях PR: `NARROW: …` (`pr-facts.mjs:115-133`).

**Можно ли запустить вне Run-а.** Как есть — нет.

- `stagesOf` не экспортирована (`spans.ts:267`).
- `buildTimeline` делает строку Ticket-а только для Ticket-ов, которых называют Wave-ы Journal-а (`spans.ts:506-508`,
  `:532-548`).
- В Run-е путь обрезан его концом: «what happened after the Run ended … is not part of the Run» (`spans.ts:28-29`,
  `:330-331`). Merge на следующий день в путь не попадает.
- Нужна функция одного Ticket-а с окном «первое событие — `done` или now». Вариант (оценка): дать `buildTimeline`
  синтетический Run с одной Wave на всю жизнь Ticket-а. Не пробовал.

**На источниках Work track — нет.** Work track читает за период:

- merged PR-ы: номер, заголовок, ветка, открытие, merge, merge commit, последний commit
  (`src/main/work-track/github.ts:37-43`; поиск `is:pr is:merged` — `:250`);
- CI runs за день: имя, ветка, head sha, статус, итог, время, PR (`src/main/work-track/github.ts:81-92`, `:267-280`);
- смены `Status:` из git (`ticket-status.ts:1-16`).

Отметок, комментариев-вердиктов, commit-ов PR-а, approval и открытых PR в этом наборе нет. Без отметок `stageOf` не
проходит Agent review до merge. Без push-ей и отметок нет шагов назад. Получится одна линия вперёд.

**На источниках Flight Recorder — да.** Те же `StageEventFact` по одному Ticket-у дают:

- GitHub по ветке Ticket-а (`src/main/flight-recorder/github.ts:113-126`; `from-github.ts:313-325`). Окно сегодня —
  время Run-а (`from-github.ts:94-112`), для пути окном будет жизнь Ticket-а;
- marks file и reflog ветки для Ticket-а без PR (`src/main/flight-recorder/local-verdicts.ts:1-16`);
- смены `Status:` из git вместо `ticket-status` Journal-а — reader Work track (`ticket-status.ts:1-16`).

**Чего не будет вне Run-а.** Это есть только в Journal.

- Wave-ы. У ручной Run wave есть маркеры Harness: начало, конец и номера Ticket-ов
  (`src/main/work-track/harness-state.ts:11-14`). Статусов в них нет.
- Waits: Limits, Start window, background tasks, gate queue, Orchestrator busy, restart (`from-journal.ts:12-21`). Из
  GitHub есть только `other-machine` (`from-github.ts:278-311`).
- Причины `session-error` и `ticket-continued`.
- Ходы и отметки Orchestrator-а.
- `Blocked reason:` и `Waits:`. Reader git читает только строку `Status:` в первых 15 строках файла
  (`ticket-status.ts:10`, `:28`).
- Точное время статуса. Оно берётся из значения `Status:`, иначе из commit-а ветки, иначе из commit-а main, то есть из
  момента merge (`ticket-status.ts:12-14`).

**Общие пределы — и в Run-е тоже.**

- `gh` отдаёт статусы только head-а (`from-github.ts:14-16`). Отметки прежних head-ов теряются.
- `review` прежнего head-а восстанавливается по комментариям Gate от аккаунта Project-а (`from-github.ts:146-171`).
- `check/<name>` прежнего head-а не восстанавливается. Возврат после него виден как `stopped` «back to CI», без
  причины.
- Читаются 50 новых CI runs ветки (`src/main/flight-recorder/github.ts:28-29`). commits PR-а `gh` отдаёт до 100
  (`pr-facts.mjs:157-159`).
- transcripts живут 30 дней, gate logs — 31 день (`docs/features/flight-recorder.md:248-258`).

**Как считать возвраты.** По исходам span-ов — ненадёжно.

- `stopped` бывает и без возврата: последний span берёт исход Ticket-а, например «Wave кончилась раньше Ticket-а»
  (`spans.ts:390-404`, `:558`).
- attempt считается по Stage-и. Один возврат Agent review → Implementing даёт `#2` у Implementing, CI и Agent review.
- Значит, модели нужно отдавать переходы явно: откуда, куда, когда, почему.

## 2. Reader Work track

**Что читает за период** (`src/main/work-track/service.ts:133-184`; `docs/features/work-track.md:209-219`):

- Journals: Runs, Wave-ы, Wait `restart`;
- маркеры Wave-ов Harness, ручных тоже;
- transcripts: ходы, Subagent-ы с исходом, ответы модели без текста;
- GitHub: merged PR-ы и CI runs;
- gate logs: gate runs;
- git: смены `Status:`.

**Что per Ticket.** Отдельного чтения на Ticket нет. Факт относится к Ticket-у по ветке `<epic>/<NN>` или по цепочке
родителей (`src/main/work-track/github.ts:11-13`, `:127-131`).

**Вызовы GitHub за период** (`src/main/work-track/github.ts:6-10`, `:133-148`, `:249-280`):

- merged PR-ы — 1 GraphQL search на неделю, 100 на страницу;
- CI runs — 1 REST-вызов `actions/runs` на день, 100 на страницу; дни, которые ещё не начались, не читаются;
- Week — 8 вызовов, Month — около 35: 5 недель и до 31 дня. Страницы добавляют вызовы;
- первое чтение Month — около 50 с на GitHub (`docs/features/work-track.md:243-247`).

**git** (`ticket-status.ts:84-113`, `:146-153`): 2 вызова `git log -p` по `.scratch/*/issues/*.md`. Первый — main с
начала периода. Второй — удалённые ветки не в main, с запасом 14 дней. Плюс 1–3 вызова `rev-parse`. Timeout — 60 с
(`ticket-status.ts:26`).

**Cache.**

- Ответ GitHub держится в памяти 60 с. Ключ — Project, репозиторий и период (`src/main/work-track/github.ts:14-15`,
  `:200-217`).
- transcripts и GitHub читаются в фоне, первый ответ называет их в `loading` (`src/main/work-track/service.ts:19-23`).
- Разбор transcripts хранится по пути, времени и размеру файла, ещё есть индекс на диске
  (`docs/features/work-track.md:199-207`).
- Чтение ничего не пишет (`src/main/work-track/service.ts:17-18`).

**Другие readers — для сравнения цены.**

| Reader | Что читает за раз | Вызовов `gh` | Как часто |
|---|---|---|---|
| Flight Recorder | на ветку Ticket-а: `gh pr list --head` (до 10 PR-ов: commits, comments, статусы head-а, reviews, files, labels), `gh run list --branch` (50 runs), `gh run list --commit` merge commit-а (20 runs) | 1–3 на Ticket | ответ держится 60 с; в live Run с открытым экраном — заново раз в минуту |
| PR tracker (Stage-и доски) | `gh pr list --state all --limit 100`: статусы head-а, comments, reviewDecision, merge | 1 в минуту на Project; до 10 поисков ветки за чтение, ветка — не чаще раза в 5 мин | при отказах интервал растёт до 32 мин |
| `scripts/critical-path.mjs` | на Ticket: `gh pr view`, `gh run list --branch`, иногда `gh api …/statuses` | 2–3 на Ticket | вручную, CLI |

Источники строк: `src/main/flight-recorder/github.ts:6-11`, `:21-30`, `:113-126`; `src/main/flight-recorder/service.ts:21-25`,
`:327`; `prs.ts:2-15`, `:41-48`; `scripts/critical-path.mjs:265`, `:292`, `:302-304`.

Каждый вызов через `PrTracker.gh` сначала запускает `gh auth token -u <account>`, если Profile называет аккаунт. Это
локальный процесс, без запроса к API (`prs.ts:187-205`, `:495-498`).

**Цена жизни одного Ticket-а** (оценка по коду):

- GitHub: 3 вызова для Ticket-а с одним merged PR. 1 GraphQL (`gh pr list`) и 2 REST (`gh run list`).
- git: те же 2 вызова `git log -p`, но по одному файлу Ticket-а вместо маски.
- Ticket без PR: ещё `rev-parse`, reflog ветки, reflog main и двоичный поиск по нему
  (`src/main/flight-recorder/local-verdicts.ts:63-103`, `:106-119`).
- Work track за Week стоит 8 вызовов на весь Project. Для пути одного Ticket-а этих фактов мало.

**Квота.** Квота GitHub — общая для всей работы worfy: агенты, land, PR tracker, Flight Recorder, Work track.

- Числа GitHub: REST — 5 000 запросов в час, GraphQL — 5 000 points в час, search — 30 запросов в минуту. Search —
  из `src/main/work-track/github.ts:10` и `.scratch/worfy-work-track/spec.md:237`.
- PR tracker: 60 GraphQL-запросов в час на открытый Project.
- Live Run из 10 Ticket-ов с открытым Run history: до 30 вызовов в минуту, до 1 800 в час. Так работает уже сегодня.
- Сводка Epic-а из 28 Ticket-ов: до 84 вызовов на расчёт. Опрос раз в минуту — 1 680 GraphQL и 3 360 REST в час.
- Путь всех 1 349 Ticket-файлов — около 4 000 вызовов. Без хранения ответов так нельзя.
- Хранить ответы GitHub на диске Flight Recorder сегодня не может. ADR-0092 (Run history: шкала вычисляется при
  открытии) запрещает свой индекс, cache и копии источников (`docs/adr/0092-run-history.md:33-34`). Amendment
  2026-12-01 снял запрет только для индекса transcripts (`:62-64`). Факты merged Ticket-а не меняются, но хранить их —
  новый Amendment.
- Вариант (оценка, не пробовал): один поиск `gh pr list --search head:<epic>/` отдаёт PR-ы всех веток Epic-а.
  Квалификатор `head:` ищет по префиксу (`prs.ts:5-8`). Тогда сводка Epic-а — 1 вызов на 100 PR-ов, а не 3 на Ticket.
  CI тогда берётся из checks head-а, как уже умеет `from-github.ts:212-234`.

## 3. Карточка Ticket-а сегодня

**Stepper.** Точка на каждую Stage: пройдена, текущая, будущая, пропущенная Check. Дальше — имя Stage, флаги и кто ждёт
(`src/renderer/pipeline/Stepper.tsx:1-11`). Узкая форма — `N/M` без точек. Tooltip говорит всё словами
(`Stepper.tsx:37-49`).

- `↺` — rework, tooltip «rework: Implementing again after a failed mark» (`Stepper.tsx:182-187`).
- `!` — blocked, причина в tooltip (`Stepper.tsx:188-193`).
- На Pipeline board тот же случай — флаг `Rework`, tooltip «Back in work after a failed review or check»
  (`src/renderer/pipeline/PipelineBoard.tsx:134-138`). Все флаги — таблица `docs/features/workflow.md:367-378`.

**Как ставится `rework`.**

- `rework` — Ticket на Implementing, и среди последних отметок каждого вида на head-е есть `failure`
  (`pipeline.ts:342-343`, `:408`).
- Это boolean, без счёта (`pipeline.ts:239-240`).
- Новый push снимает отметки head-а, и `↺` пропадает (`docs/features/workflow.md:365`).

**Как часто пересчитываются Stage-и.**

- На каждое изменение полей Ticket-а и раз в 60 с (`docs/features/workflow.md:440-443`).
- `gh` идёт, только когда прошёл интервал PR tracker-а: 60 с, при отказах вдвое, до 32 мин (там же).
- Факты PR, git и отметок получают только Ticket-ы `claimed` и `blocked`. `open` — всегда Queued, `done` — всегда Done
  (`src/main/workflow/stages.ts:17-21`; `docs/features/workflow.md:347-349`).
- Карточка берёт Stage из общего снимка Project-а, своей подписки у неё нет
  (`src/renderer/canvas/nodes/TicketNode.tsx:153-155`).

**Popover на карточке сегодня.** Это «N sessions». Там Session-ы Ticket-а, которые автоматический архив убрал с Canvas.
Список: новые первыми, у каждой — заголовок, время конца и Show; Show возвращает Node к Ticket-у
(`src/renderer/canvas/badges/SessionHistory.tsx:6-8`; `src/renderer/canvas/session-history.tsx:1-5`). Stage-ей там
нет.

- Popover взят из kit-а (`theme/kit/Popover.tsx`).
- e2e `layers-popover` проверяет popover в Node: нажатие внутри не двигает Node, Esc закрывает только popover
  (`test/e2e/layers-popover.spec.ts:17-25`, `:216-262`).

**Высота карточки.**

- Высота считается из данных до рисования, без замеров. От неё зависит раскладка (`src/renderer/canvas/ticket-card.ts:1-12`).
- На флаг `↺` отведена ширина одного знака (`ticket-card.ts:297-298`).
- «Whatever is added here needs room there too» (`src/renderer/canvas/nodes/TicketNode.tsx:43-45`).
- Слот badges и actions имеет постоянную высоту на две строки chips (`ticket-card.ts:57`).

**Где может жить на карточке.**

- Счёт — `↺N` в том же флаге Stepper-а. В `ticket-card.ts` — ширина самого длинного числа, например `↺99`.
- Popover «путь» — по нажатию на `↺N`. Или badge: новый файл в `src/renderer/canvas/badges/` подхватывается без
  правки Node (`src/renderer/canvas/badges/index.ts:1-11`, `:42`).
- Focus mode — над текстом Ticket-а. Evidence matrix уже стоит там над файлом (`TicketNode.tsx:28-31`;
  `docs/features/focus-mode.md:75`).

**Pipeline board.**

- Колонка: заголовок Stage и число Ticket-ов (`PipelineBoard.tsx:176-181`).
- Над колонками: имя Project-а и строка «Some Stages may be short of facts» (`PipelineBoard.tsx:231-237`).
- Места: над колонками — сводка переходов Project-а или одного Epic-а; в заголовке колонки — сколько раз в неё
  возвращались; на карточке доски — `Rework ×N`.

**Epic frame.**

- Шапка: «Epic», имя, заголовок, полоса из 12 сегментов, done/total, actions Epic-а, chevron
  (`docs/features/epic-frames.md:14-16`).
- Actions — тот же механизм слотов, что на карточке (`src/renderer/canvas/badges/index.ts:5-6`, `:44`). Там уже
  «N sessions» и «Code story» (`src/renderer/canvas/actions/EpicStory.tsx:6-8`).
- В «⋯» Epic-а есть «Run history» (`src/renderer/canvas/actions/AutopilotAction.tsx:63-68`).
- Done Ticket-ы сложены в стопку «N done» (`docs/features/epic-frames.md:22`). Счёт на их карточках виден редко.
- Места: action «Path» с popover-ом сводки, или пункт в «⋯».

## 4. Run history сегодня

- **Шапка.** `Retries` — attempts от `#2` у агентов, CI runs, gate runs и scripts (`docs/features/flight-recorder.md:65`;
  `src/renderer/flight-recorder/RunHistoryView.tsx:67-68`, `:148-149`). Stage spans там не считаются.
- **Вкладка Rounds** блока «Where the Limits went». По каждому Ticket-у с rework — его attempts `#2`, `#3`. Нажатие
  выделяет attempt на шкале (`docs/features/flight-recorder.md:101-105`; `src/renderer/flight-recorder/LimitsBlock.tsx:159-190`).
  Берёт только работу, не Stage.
- **Строки.** Дерево Run → Wave → Ticket → Stage → работа. Ticket — одна строка на весь Run, по части на каждую Wave
  (`docs/features/flight-recorder.md:140-146`). Бар Stage с `#2` — заход заново (`:157`;
  `src/renderer/flight-recorder/Timeline.tsx:42-45`, `:330-332`). Бар с несколькими именами — `no boundary in sources`
  (`flight-recorder.md:161`).
- **Detail panel, Overview.** Kind, время, исход, attempt со ссылкой на причину, reason, путь в дереве. У Ticket-а — его
  блокировки (`flight-recorder.md:184-185`; `src/renderer/flight-recorder/DetailPanel.tsx:209-217`, `:264`).

**Где ряд Stage-ей с дугами.**

- Detail panel, Overview выбранного Ticket-а: Stage-и в ряд, дуги возвратов со счётом и причиной. Данные — его Stage
  spans.
- Вкладка Rounds: возвраты Stage рядом с attempts работы.
- Шапка: число возвратов рядом с `Retries`.
- Не в само дерево (оценка). Дерево стоит на оси времени (`Timeline.tsx:1-8`), а ряд с дугами — без времени.
- Всё это — без нового чтения: spans уже посчитаны.

## 5. Пересечения

- **`worfy-flight-recorder`** — закрыт, 28/28. Дал модель Stage spans и attempts. Вне его остались аналитика по многим
  Run-ам и Run для ручной Run wave (`.scratch/worfy-flight-recorder/spec.md:163`, `:394-395`;
  `.scratch/worfy-flight-recorder/map.md:42-43`). Сводка по Epic-у — первая такая аналитика.
- **`worfy-pipeline`** — закрыт, 10/10. Дал `stageOf`, `rework` и Stepper. Метрики времени он отдал `worfy-throughput`,
  Ticket 05 (`.scratch/worfy-pipeline/spec.md:211`). От этого осталась CLI `scripts/critical-path.mjs`. Она считает на
  каждый Ticket время claim → PR → CI → Gate → merge, раунды rework и узкие раунды. По Epic-у пишет итог «Rework rounds:
  N. Narrow rounds: N.» (`scripts/critical-path.mjs:1-30`, `:393-396`, `:504`). Это отчёт в файл, не экран. Раунды она
  считает той же функцией `verdicts` (`pr-facts.mjs:135-154`). `worfy-throughput` сейчас 66/67.
- **`worfy-work-track`** — закрыт, 13/13. Читает смены `Status:` вне Run-а. «Свой журнал работы» — статусы вне Run-а,
  ручная Run wave — только если Work track не покажет нужного. Это частичная отмена ADR-0092 и новый ADR
  (`.scratch/worfy-work-track/spec.md:226-227`).
- **`worfy-stuck-agents`** — 9/11, Ticket 11 (приёмка владельцем) blocked. Run ladder: до двух продолжений Ticket-а за
  Run, потом Ticket откладывается через `block … --waits owner` (`.scratch/worfy-stuck-agents/spec.md:86-96`).
  Продолжения — причина `ticket-continued` в Journal (`from-journal.ts:56-58`). Показ call log в UI — вне его
  (`:414`). Общего кода нет. Путь покажет его следы.
- **Limits ledger** (`worfy-limits-ledger`, 12/13, ждёт приёмки владельцем). Раунды Ticket-а: «First pass» и «Rework ·
  <причина>». Вне Run-а — только раунды implementer-а после Subagent-а с REJECTED (`src/shared/usage/ledger.ts:145-178`,
  `:358-362`). Chip на карточке показывает их в tooltip (`src/renderer/canvas/badges/LimitsShare.tsx:6-11`). На одной
  карточке будут два «счёта раундов» из разных источников. Им нужно сходиться или называться по-разному.
- **Черновик `worfy-project-panel`** — принят 2026-12-03. Строка Ticket-а в «In work» с шагами Working / PR / Landing и
  детали Ticket-а: шаг, PR, кто работает, состояние и время
  (`docs/product/claude-projects-parity/drafts/worfy-project-panel.md:152-164`). Детали — ещё одно место для пути.
- **Черновик `worfy-results`** — принят 2026-12-04. Добавляет картинку результата в строку «In work»
  (`docs/product/claude-projects-parity/drafts/worfy-results.md:107`). Данных не делит, делит место в строке.
- **Кандидат из исследования конкурентов.** Предел в три раунда review в политике Autopilot: счётчик раундов на Ticket-е,
  после предела — передача владельцу в PR inbox и check run на PR (`docs/research/2026-11-13-competitors/README.md:1112`).
  Счётчик — то же число, что `↺N`, если `↺N` считает раунды Gate. Предел и передача — политика, не вид. В этот Epic
  они не входят (оценка).

## 6. Риски

**Main thread.**

- Бюджет: p99 блокировок ≤ 50 ms, ни одной дольше 200 ms (`test/contract/main-thread-budget.test.ts:9-11`;
  `package.json:20`). Сценарии идут на Linux в CI (`main-thread-budget.test.ts:5-7`).
- Сценарии `flight-recorder` и `tickets-and-stages` уже есть (`main-thread-budget.test.ts:190-255`, `:399-400`). Второй —
  это `StageReader.read` на каждое изменение Ticket-ов.
- Счёт из ответа PR tracker-а — проход по comments 100 PR-ов в `StageReader`. Он попадёт в `tickets-and-stages`.
- Путь от reader-а — разбор JSON GitHub и сборка spans. Flight Recorder строит шкалу в worker thread индекса
  transcripts (`src/main/flight-recorder/service.ts:26-29`). Новому reader-у — так же.

**Кадр.**

- Бюджет: p99 кадра ≤ 16 ms, ни одного дольше 200 ms, пока Session стримит на тяжёлом Canvas
  (`test/e2e/frame-budget.spec.ts:13-26`; `package.json:21`). Меряется только на macOS (`frame-budget.spec.ts:28-29`, `:44`).
- Число меняет ширину флага. Значит, может поменять высоту карточки и раскладку Epic frame. Раскладку ELK считает в Web
  Worker (`docs/features/epic-frames.md:66-67`). Число меняется редко — с новым вердиктом.
- Popover и граф рисуются по нажатию, вне потока.

**Квота GitHub.** Цифры — в разделе 2. Сводка Epic-а — по запросу, без опроса. Popover одного Ticket-а — до 3 вызовов,
ответ держится 60 с. Счёт на всех карточках от reader-а — вне квоты.

**Неполная история.** Статусы только head-а, 50 CI runs ветки, transcripts 30 дней, gate logs 31 день. Подробно — в
разделе 1. Экран должен говорить, чего не хватает, как Run history говорит про потерянный источник
(`docs/features/flight-recorder.md:155-161`).

**Windows.**

- Модели Flight Recorder и Work track — без ветки по платформе (`docs/features/flight-recorder.md:419-422`;
  `docs/features/work-track.md:295-298`).
- `gh` идёт через правила Windows в `ghRunner` (`src/main/flight-recorder/github.ts:3-4`). Каждый вызов — два процесса:
  `gh auth token -u` и сам вызов (`prs.ts:187-205`, `:495-498`). Сколько стоит запуск процесса на Windows, не мерили.
- `test:frames` на Windows не идёт (`frame-budget.spec.ts:44`). Main-thread budget меряется только на Linux.
- git reader Work track запускает `git` с `windowsHide` и timeout 60 с (`ticket-status.ts:26`, `:276-281`).

**Linked machine, экран только для чтения.**

- Stage-и считает Machine Project-а. Linked machine читает её снимок (`docs/features/workflow.md:420`). Run history тоже
  читается на своей Machine (`docs/features/flight-recorder.md:265-267`).
- Новый канал — `project` и `read`: не меняет файлов и состояния (`src/shared/ipc/channels.ts:40-48`). Так объявлены
  `runs.open` и `workTrack.read` (`src/shared/ipc/runs.ts:279`; `src/shared/ipc/work-track.ts:98`).
- Ответ Linked machine разбирается по схеме этой Machine (`src/main/link/remote-calls.ts:8-13`). Новое поле в
  `TicketStage` должно быть необязательным: старый worfy на другой Machine его не пришлёт (`pipeline.ts:246-249`).
- GitHub читает аккаунт Project-а на его Machine. Квоту тратит она.

**Правила хранения.**

- Stage нигде не хранится. ADR-0067 (Pipeline в Profile, отметки привязаны к commit) отверг поле Stage в файле Ticket-а
  (`docs/adr/0067-pipeline-in-profile-and-sha-bound-agent-marks.md:22-23`, `:92-94`). Хранимый путь — такое же второе
  состояние.
- ADR-0067 отверг и «только журнал Autopilot»: работа вне Autopilot в журнал не попадает (`:89-91`). Тот же довод
  говорит за чтение источников, а не за новый журнал.
- Смена статуса вне Run-а не пишется нигде (`docs/adr/0092-run-history.md:43`).

## 7. Нарезка (оценка)

| # | Ticket | Размер | Blocked by |
|---|---|---|---|
| 1 | Модель пути. Stage spans одного Ticket-а за всю жизнь, без Run-а. Явные переходы: откуда, куда, когда, почему. Счёт возвратов. Граф: узлы и рёбра со счётом. Сводка переходов по многим Ticket-ам. Чистые функции, unit tests на fixture ночного Run-а и на синтетических событиях. | S | — |
| 2 | Run history: число возвратов в шапке, возвраты Stage во вкладке Rounds, ряд Stage-ей с дугами в Overview выбранного Ticket-а. Без нового чтения. | S | 1 |
| 3 | Reader целой жизни Ticket-а в main. GitHub по ветке (`GithubReader`), смены `Status:` одного файла из git, marks file и reflog для Ticket-а без PR, Journal-ы Run-ов, где Ticket был (Waits и причины повторов). Сборка spans в worker. Канал `project` / `read`. Contract test против stand-in `gh` и настоящего git. | M | 1 |
| 4 | Счёт `↺N` на карточке и `Rework ×N` на доске. Необязательное поле в `TicketStage`, ширина в `ticket-card.ts`, tooltip. Источник выбирает spec. | S | 1; 3, если источник — reader |
| 5 | Popover «путь» на карточке: Stage-и в ряд со временем, дуги со счётом и причиной. То же в Focus mode. e2e на popover в Node. | M | 3 |
| 6 | Граф переходов одного Ticket-а — вкладка popover-а. | S | 5 |
| 7 | Сводка Epic-а: переходы со счётом по всем Ticket-ам. По запросу, без опроса, с пределом вызовов `gh` или поиском по префиксу ветки. Место — action Epic frame или над колонками доски. | M | 3; вид графа — 6 |
| 8 | Страница Feature в `docs/features/`. Amendment ADR-0092 — если spec решит хранить факты merged Ticket-ов. | S | 2, 4–7 |
| 9 | Приёмка владельцем. | — | 8 |

Волны (оценка): 1 → 2, 3, 4 → 5, 7 → 6, 8 → 9. Итого 8 Ticket-ов и приёмка, размер L. Прежняя оценка в
[fit-live-work.md](fit-live-work.md): Agent Loop — S в Run history и M со счётом на карточке, Agent State Machine — M
(`fit-live-work.md:162-163`, `:345-346`). Вместе с reader-ом и сводкой Epic-а выходит больше.

**Что решить в spec.**

- Что считает `↺N`. Раунды Gate из comments PR tracker-а — 0 новых вызовов. Все возвраты Stage — reader, до 3 вызовов на
  Ticket.
- Done Ticket-ы. Путь только по нажатию — или хранить их факты на диске, с новым Amendment ADR-0092.
- Текст причины. Сегодня это `REJECTED comment`, без находок. Показывать первую строку вердикта? Правило Work track —
  «только имена» (`docs/features/work-track.md:186-187`).
- Ticket в двух Run-ах и между ними. Один путь целиком из GitHub и git; Journal добавляет Waits и причины там, где Run
  покрывает время.

## Что не проверено

- Вызовов GitHub не делал. Цену `gh pr list --json …` в GraphQL points не мерил. Делает ли `gh run list --json name`
  второй REST-запрос, не проверял.
- Числа квоты GitHub (5 000 в час) — публичные числа GitHub. `gh api rate_limit` на аккаунте Project-а не запускал.
- Поиск `head:<epic>/` по префиксу — по комментарию в `prs.ts:5-8`, не пробовал.
- Синтетический Run с одной Wave для `buildTimeline` — идея, не пробовал.
- Чтение статусов всех head-ов PR-а одним GraphQL-запросом (commits → status) не пробовал. Оно закрыло бы потерю
  `check/<name>` прежних head-ов.
- Сколько comments отдаёт `gh pr list --json comments` у длинного PR-а, не проверял.
- worfy не запускал, экраны не смотрел.
- Время `git log -p` по одному файлу Ticket-а не мерил.
- Нарезка — оценка по частям: модель, reader, вид, страница. Не по нарезанным Ticket-ам.
