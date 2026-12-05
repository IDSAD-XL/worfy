# Обзор Epic-а: открыть Epic целиком и прочитать его — карта

Тема Product Session `epic-overview`, начата 2026-12-04 из темы [affectui](../affectui/map.md). Владелец: «не хватает
овервью по эпику, в ворфи нельзя открыть эпик целяком что бы прочитать его текст, все связанные файлы, материалы,
работу и т.д. Это более понятный человеку вью, потому что эпики дробятся на много тикетов каждый из которых
просматривать человеку лень».

## Destination

Владелец решил три вещи:

- что показывает обзор Epic-а: текст, Ticket-ы, связанные файлы, материалы, работа;
- где обзор открывается;
- как обзор связан с соседними поверхностями.

Владелец принял черновик Epic-а для обзора.

## Notes

- Соседние поверхности, которые нужно сверить:
  - Epic frame на Canvas: [docs/features/epic-frames.md](../../features/epic-frames.md);
  - панель Project-а — принятый черновик
    [worfy-project-panel](../claude-projects-parity/drafts/worfy-project-panel.md), строки работы сгруппированы по Epic-ам;
  - Epic `worfy-results`, «что получилось» — черновик [worfy-results](../claude-projects-parity/drafts/worfy-results.md);
  - Code story Epic-а: [docs/features/code-stories.md](../../features/code-stories.md);
  - сводка возвратов Epic-а в черновике [worfy-ticket-path](../affectui/drafts/worfy-ticket-path.md).
- Факты 2026-12-04, main `9a86156d4`: [research-что-есть-про-epic.md](research-что-есть-про-epic.md). Главное:
  - текст spec-а не показывает ни одна поверхность. worfy читает spec целиком, но берёт из него только заголовок
    (`src/main/workflow/reader.ts:528-530`). Канал `docs.read` отдаёт только `HANDOFF.md` и ADR
    (`src/shared/ipc/docs.ts`);
  - текст Ticket-а читается в focus mode, по одному: двойной щелчок по карточке
    (`docs/features/workflow.md:43-44`);
  - материалы Epic-а worfy с Epic-ом не связывает: черновик Product Session, разбор критика, прототипы, заметки, ADR.
    Связь есть только текстом: ссылки в строках `Source:` (59 spec-ов) и `Critic:` (24) и номера `ADR-NNNN` (60);
  - строка `PR:` есть в 1 223 Ticket-ах, раздел `## Итог` (результат Ticket-а) — в 1 109. Отдельно в UI не
    показывается ни то, ни другое;
  - размеры: 63 Epic-а. Ticket-ов на Epic — медиана 13, максимум 207. Spec — медиана 389 строк, максимум 1 202;
  - ограничения:
    - worfy только читает (ADR-0002, ADR-0005);
    - всё видимое берётся из одного commit-а main (ADR-0107);
    - шапка рамки уже занимает 625 px, и каждая кнопка её расширяет (`src/renderer/canvas/epic-layout.ts:36-45`);
    - действует budget main thread (ADR-0116);
  - прежние решения владельца:
    - в панели Project-а нет вкладки Epics (Q19), Epic-и там не идут отдельной группой
      (Q25, [карта](../claude-projects-parity/map.md));
    - Code story — свой вид на всё окно со входом с рамки
      (Q21, [Ticket](../code-stories/issues/09-где-читают-code-story.md)).

## Decisions so far

Владелец, 2026-12-04:

- Состав обзора — «согласен». Всё берётся из файлов main, без вызовов GitHub и модели:
  1. шапка: этап Epic-а из `epic-status`, прогресс, дата принятия;
  2. текст spec-а целиком, с оглавлением по разделам;
  3. Ticket-ы по волнам: состояние, PR, раздел `## Итог`; полный текст раскрывается на месте;
  4. материалы: файлы, на которые ссылаются spec и Ticket-ы (черновик Product Session, разбор критика, ADR по номеру,
     прототипы, заметки), и файлы папки Epic-а;
  5. работа: PR-ы из строк `PR:`, Session-ы, Run history, Code story, Evidence и сводка возвратов из
     [worfy-ticket-path](../affectui/drafts/worfy-ticket-path.md). Своей кнопки в шапке рамки у сводки нет.
- Где открывается — «Подходит». Свой вид на всю основную область окна, как Code story, Changes и Run history; Esc —
  назад на Canvas. Входы:
  - двойной щелчок по рамке Epic-а: сейчас он на рамке ничего не делает (`src/renderer/canvas/Canvas.tsx:369-372`);
  - строка Epic-а в sidebar;
  - Command palette «Open epic overview»;
  - закрытый Epic — из Command palette или после разворота рамки с полки Done.

  Новой кнопки в шапке рамки нет. Обзор есть и у закрытых Epic-ов.
- Сводка возвратов, если Epic `worfy-ticket-path` пойдёт раньше обзора, — «да»: пункт «Returns» в меню «⋯» рамки,
  рядом с Run history и Code story. В обзоре та же сводка — часть раздела «Работа». Черновик и записка
  `worfy-ticket-path` поправлены.
- Связь с Epic-ом `worfy-results` — «да». Оба Epic-а делаются независимо. Тот, что пойдёт вторым, добавляет:
  - в Library — фильтр по Epic-у: Card-ы, скриншоты, клипы и Code stories уже знают свой Ticket или Epic
    ([черновик worfy-results](../claude-projects-parity/drafts/worfy-results.md), «Откуда результат»);
  - в обзоре, в разделе «Материалы», — один ряд плиток результатов этого Epic-а и «View all in Library» с фильтром.

  Прототип знает только тему Product Session, поэтому обзор берёт его по ссылке из spec-а.
- Материалы и правка — направление владельца: «Думаю пора больше давать свободы и в плане редактирования, ибо это
  удобно что можно поправить прямо на месте. В то же время как мы постепенно отходим от канваса (текущая
  запланированная работа по рефакторингу интерфейса и разработке нового режима отображения), стоит думать в эту
  сторону больше». Прежние варианты советника отклонены: материал в sandbox-е с вопросом перед открытием; материал как
  Node на Canvas.
- Схема правки и материалов без Canvas — «вроде всё так, но обязательно уточни работает ли корректно в silent mode,
  потому что там репозиторий и так и так не используется»:
  1. материал открывается на месте в обзоре, рядом со spec-ом или Ticket-ом (две колонки); кнопка «Ask about this»
     передаёт его в разговор с Orchestrator-ом; Node-ов на Canvas нет;
  2. править можно markdown-материалы, текст spec-а и Ticket-ов, текст и код. Строки шапки Ticket-а (`Status:`,
     `Blocked by:`, `PR:`) только для чтения: их пишет только `bin/ticket`;
  3. worfy пишет файл в checkout Project-а; «Save» отдаёт его Orchestrator-у на обычный docs PR, как «сохрани» Product
     Session. До merge обзор показывает правку с пометкой «not in main yet». Нужно исключение в ADR-0005;
  4. входы из нового режима: группа Epic-а в панели Project-а и имя Epic-а в разговоре с Orchestrator-ом.
- Правила Silent mode — «да»:
  1. «Save» в Silent mode — это запись файла в Workflow folder; PR и пометки «not in main yet» нет;
  2. перед записью worfy сверяет файл с прочитанной версией и не пишет поверх изменённого `bin/ticket` или агентом;
  3. прежнюю версию worfy держит в своей папке данных, поэтому «Undo» работает и без git;
  4. исключение в ADR-0005 называет checkout в Full mode и Workflow folder в Silent mode; e2e test Silent mode
     меняется;
  5. путь Ticket-а и сводка возвратов (`worfy-ticket-path`) в Silent mode берут PR и CI из GitHub по строке `Branch:`;
     без PR остаются только отметки агентов и reflog, и экран это говорит.
- Вид — «Вариант B самый удачный»: вариант B [прототипа](prototype-epic-overview.html). Шапка (этап, прогресс, дата
  принятия) и вкладки Overview, Spec, Tickets, Materials, Work. Overview — прогресс по волнам, последние `## Итог`,
  справа сводки spec-а, материалов и работы.

## Not yet specified

- ~~Что входит в обзор~~, ~~где он открывается~~, ~~нужен ли он закрытым Epic-ам~~ — решено выше.
- Правила Silent mode. Факты 2026-12-04 — [research-silent-mode.md](research-silent-mode.md):
  - worfy читает Workflow folder с диска, ADR-0107 там не действует (`src/main/workflow/main-ref.ts:168`);
  - docs PR в Silent mode нет, `product_save` отвечает `Silent mode: nothing to save`;
  - e2e test требует, чтобы worfy ничего не писал в Workflow folder (`test/e2e/silent-project.spec.ts:16-17`);
  - Flight Recorder в Silent mode не спрашивает GitHub (`src/main/flight-recorder/service.ts:574-575`), хотя Silent
    Project может заканчивать Ticket-ы PR-ом;
  - `bin/ticket` переписывает файл Ticket-а целиком через rename, так что правка worfy может с ним столкнуться;
  - у Silent Project-а этой Machine Workflow folder без git, и у его Epic-ов нет `spec.md`.
- ~~Вид обзора~~ — вариант B, решено выше.
- ~~Правила Silent mode~~ — приняты: «да», 2026-12-04. Вошли в черновик.
- Черновик Epic-а: [drafts/worfy-epic-overview.md](drafts/worfy-epic-overview.md), 2026-12-04. Правка по разделам —
  «да»: «Edit» у раздела превращает его в markdown на месте, «Done» возвращает вид. Решение советника, которое владелец
  может отменить: код продукта в обзоре только читается.
- Критик разобрал черновик: [разбор](../critic/worfy-epic-overview-2026-12-04.md), вердикт Split. Владелец принял все
  три возражения:
  1. «принимаем» — несохранённая правка в Full mode живёт в папке данных worfy, а не в checkout; «Save» отдаёт её
     Orchestrator-у на commit в ветку от main; для Full mode ADR-0005 и ADR-0107 не меняются;
  2. «да» — «прототип вживую» — отдельный Ticket; способ показа прототипа один на этот Epic и `worfy-results`, без
     Card API и хранилища; его выбирает тот Epic, что пойдёт первым;
  3. «да» — «Save» в Full mode и редактор во вкладках — два Ticket-а в одной волне.

  После правок в черновике 15 Ticket-ов в 7 волнах.
- Черновик принят 2026-12-04: «да». Перенос в Epic — [записка для Orchestrator-а](для-orchestrator-а-worfy-epic-overview.md),
  место в очереди решает владелец. [Прототип](prototype-epic-overview.html) выбросить после переноса.

## Out of scope

- Пока нет.
