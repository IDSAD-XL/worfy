# Для Orchestrator-а: черновик `worfy-ticket-path` — в Epic

Решение владельца 2026-12-04, тема `affectui`: «да». Владелец ответил на три вопроса черновика, ответы внесены в
[черновик](drafts/worfy-ticket-path.md):

- квота GitHub — «Все да»;
- возврат без причины — «окей, давай так»;
- вид — «Согласен, граф тут не несет пользы».

Критику черновик не отдавался.

**Внести в Epic две поправки, 2026-12-04.** Черновик перенесён в `.scratch/worfy-ticket-path/spec.md` (#2598) раньше,
чем в эту записку попали две поправки владельца из темы epic-overview (#2605). В spec и Ticket-ах на main их нет.
Внести в spec и в Ticket-ы 3 и 6, текст — в разделе «Что учесть при нарезке», пункты «Сводка переезжает в обзор
Epic-а» и «Silent mode, Ticket 3»:

- Ticket 6: сводка возвратов открывается пунктом «Returns» в меню «⋯» рамки Epic-а, кнопки в шапке рамки нет;
- Ticket 3: в Silent mode reader берёт PR и CI из GitHub по строке `Branch:`; без PR — marks file и reflog, и экран это
  говорит.

Черновик на main помечен «Moved to» и больше не правится, поэтому поправки — только здесь.

## Что сделать

1. Перенести черновик в `.scratch/worfy-ticket-path/spec.md` и нарезать 8 Ticket-ов `issues/01`–`issues/08`.
   Номера, `Blocked by:` и волны взять из разделов «Ticket-ы» и «Волны» черновика. В самом черновике поставить строку
   «Moved to» под заголовком.
2. **Место в очереди решает владелец.** Внутри темы порядок решён:
   1. `worfy-agent-activity`;
   2. этот Epic — первый из трёх Epic-ов отладки;
   3. ход агента;
   4. Conflict Radar;
   5. время;
   6. Prompt Library.

   Когда начинать, спросить владельца.
3. Отдельного ADR черновик не заводит. ADR-0092 («шкала вычисляется при открытии») остаётся в силе: путь на диск не
   пишется. Если Ticket 1 или 3 упрётся в это решение, оформить Amendment по правилам.

## Что учесть при нарезке

- **Модель пути, Ticket 1.** Функция Stage spans `stagesOf` не экспортирована
  (`src/shared/flight-recorder/spans.ts:267`). Сейчас она строит путь только для Ticket-ов из Wave-ов journal-а.
  Ручной Run wave journal не пишет (`docs/features/autopilot.md:98-100`).
- **Два вида возврата** (`spans.ts:255-257`):
  - отметка `failure` на head-е возвращает Ticket на Implementing;
  - новый commit возвращает Ticket на CI.

  Красный CI — не возврат: Ticket стоит на CI с пометкой `failing` (`src/shared/workflow/pipeline.ts:413`). Путь
  показывает внутри Stage CI число запусков и красных. Владелец это видел в прототипе.
- **«Причина неизвестна».**
  - `gh` отдаёт статусы только head-а (`src/shared/flight-recorder/from-github.ts:14-16`).
  - Вердикт Gate прежних head-ов восстанавливается по комментариям (`:146-171`), а отметка `check/<name>` — нет.
  - Из ревью GitHub читается только approval (`:174-178`).

  Возврат, у которого виден только новый commit, подписан «новый commit · причина неизвестна». Сводка Epic-а
  считает такие возвраты отдельной строкой.
- **Квота GitHub, Ticket 3.** Ticket-ы в работе пересчитываются раз в 5 минут: до 30 вызовов `gh` за пересчёт, около
  360 в час. Путь Ticket-а в Done читается по запросу и держится в памяти. Contract test считает вызовы за час.
- **Сводка Epic-а, Ticket 6.** По черновику она стоит до 84 вызовов на Epic из 28 Ticket-ов, один раз по кнопке. Есть
  способ дешевле, его не пробовали: `--search head:<epic>/` ищет ветки по префиксу (`src/main/github/prs.ts:5-8`).
  Один такой поиск отдал бы PR-ы всех веток Epic-а (`notes/fit-ticket-path.md:258-260`).
- **Сводка переезжает в обзор Epic-а.** Решение владельца 2026-12-04 в теме [epic-overview](../epic-overview/map.md),
  «согласен»: сводка возвратов — часть раздела «Работа» обзора Epic-а, своей кнопки в шапке рамки у неё нет. Там же,
  «да»: Ticket 6 открывает сводку пунктом «Returns» в меню «⋯» рамки, рядом с Run history и Code story
  (`src/renderer/canvas/actions/AutopilotAction.tsx:65-69`, `:168-169`). Ширины шапке пункт не добавляет. Ticket 6
  не зависит от порядка Epic-ов. Обзор потом покажет ту же сводку в разделе «Работа».
- **Silent mode, Ticket 3.** Решение владельца 2026-12-04 в теме epic-overview, «да»:
  - в Silent mode reader берёт PR и CI из GitHub по строке `Branch:`, как Pipeline (`src/shared/ipc/checks.ts:194-200`);
  - сейчас Flight Recorder в Silent mode GitHub не спрашивает (`src/main/flight-recorder/service.ts:574-575`);
  - если Ticket закончился без PR, остаются marks file и reflog, и экран это говорит;
  - история строки `Status:` есть, только когда у Workflow folder свой git.

  Факты — [research-silent-mode.md](../epic-overview/research-silent-mode.md), раздел 5.
- **Карточка, Ticket 4.** Ширину флага `↺` считает `src/renderer/canvas/ticket-card.ts:297`. Для `↺N` в ширину
  входит число. В модели сейчас только флаг `rework: boolean` (`src/shared/workflow/pipeline.ts:239-240`).
- **Содержимое** — только имена Stages и причины, без аргументов tools (`docs/features/work-track.md:186-187`).
- **Бюджеты.** Чтение и разбор не держат main thread дольше бюджета (`test/contract/main-thread-budget.test.ts`). В
  модели Flight Recorder нет ветки по платформе (`docs/features/flight-recorder.md:419-422`).
- **Вид.** Вариант A [прототипа](prototype-ticket-path.html), его выбрал владелец:
  - Stages в ряд с временем и попытками;
  - одна дуга на пару «откуда → куда» со счётом, причины строкой под дугами;
  - список попыток.

  Вкладки Graph нет. Сводка Epic-а — вариант A, список по частоте. Данные в прототипе выдуманы.
