# Для Orchestrator-а: черновик `worfy-epic-overview` — в Epic

Решение владельца 2026-12-04, тема `epic-overview`: «да». Перед приёмкой черновик разобрал критик:
[разбор](../critic/worfy-epic-overview-2026-12-04.md), вердикт Split. Владелец принял все три возражения, правки внесены
в [черновик](drafts/worfy-epic-overview.md).

## Что сделать

1. Перенести черновик в `.scratch/worfy-epic-overview/spec.md` и нарезать 15 Ticket-ов `issues/01`–`issues/15`. Номера,
   `Blocked by:` и волны взять из разделов «Ticket-ы» и «Волны» черновика. В самом черновике поставить строку
   «Moved to» под заголовком.
2. **Место в очереди решает владелец.** Когда начинать, спросить его.
3. **ADR называет Ticket 3.** Новый ADR «Обзор Epic-а и правка руками» и Amendment-ы к ADR-0005 и ADR-0002 — только для
   Silent mode. ADR-0107 не меняется. Implementer пишет Amendment, только если его бриф это называет, поэтому бриф
   Ticket-а 3 должен перечислить все три документа.

## Связи с другими Epic-ами

Правило владельца: связь добавляет тот Epic, который пойдёт вторым. Перенеси это правило в нарезку соседей, когда до
них дойдёт очередь.

- **`worfy-ticket-path`**: сводка возвратов во вкладке Work обзора. Правило Silent mode уже внесено в его черновик и
  записку: PR и CI по строке `Branch:`.
- **`worfy-results`**:
  - ряд плиток в Materials и фильтр по Epic-у в Library;
  - способ показа прототипа один на оба Epic-а: без Card API и хранилища. Его выбирает тот, что пойдёт первым: здесь
    это Ticket 8, там — spike Q57 (`docs/product/claude-projects-parity/drafts/worfy-results.md:83-84`). Черновик
    `worfy-results` эту связь ещё не знает.
- **`worfy-project-panel`**: группа Epic-а в панели Project-а открывает обзор.
- **`worfy-agent-activity`**: строка статуса агента у Ticket-а в работе на вкладке Tickets.

## Что учесть при нарезке

- **Текст spec-а сейчас не отдаёт ни один канал.** Reader берёт из spec-а только заголовок
  (`src/main/workflow/reader.ts:528-530`). `docs.read` отдаёт только `HANDOFF.md` и ADR (`src/shared/ipc/docs.ts`).
  `tickets.read` — только файлы Ticket-ов (`src/shared/ipc/tickets.ts:14-25`).
- **Источник чтения по режиму.**
  - Full mode — один commit main (ADR-0107).
  - Silent mode — Workflow folder с диска (`src/main/workflow/main-ref.ts:168`).
  - Ссылки считать от папки самого файла, как у `tickets.read`.
  - Факты по Silent mode — [research-silent-mode.md](research-silent-mode.md).
- **Watch** видит в папке Epic-а только `spec.md`, `map.md`, `story.md`, `issues/` и `stories/`
  (`src/main/workflow/watch.ts:197-210`). Остальные материалы событий не дают.
- **Вход двойным щелчком.** Сейчас двойной щелчок обрабатывается только на пустом Canvas
  (`src/renderer/canvas/Canvas.tsx:369-372`). Шапка рамки уже занимает 625 px (`src/renderer/canvas/epic-layout.ts:36-45`),
  поэтому новой кнопки в ней нет.
- **«Save» в Full mode, Ticket 11.**
  - Сигнал сохранения сейчас привязан к `docs/product`: `git status`, `ls-tree` и script Orchestrator-а после merge
    (`src/main/product/save-signal.ts:89`, `:143`).
  - Сравнение идёт с main, а не с HEAD checkout-а: тот может отставать (`:11-12`).
  - Правка до «Save» живёт в папке данных worfy. В checkout worfy не пишет (`docs/adr/0107-workflow-read-from-main-branch.md:79-81`).
- **Канал правки, Ticket 10.**
  - Строки шапки Ticket-а пишет только `bin/ticket` (`harness/bin/TICKETS.md:20`). Он переписывает файл целиком через
    rename.
  - e2e test `test/e2e/silent-project.spec.ts:16-17` требует, чтобы worfy ничего не писал в Workflow folder. Ticket 10
    меняет это правило на «пишется только правка человека».
- **Прототип вживую, Ticket 8.** Протокол Card не годится: он встраивает Card API в каждый HTML-файл
  (`src/main/cards/protocol.ts:19-21`).
- **Размеры.**
  - 63 Epic-а. Ticket-ов на Epic — медиана 13, максимум 207 (`worfy-polish`).
  - Spec — медиана 389 строк, максимум 1 202.
  - Ticket-ы одного Epic-а вместе — максимум 25 768 строк. Нужна ленивая загрузка и e2e test на budget main thread
    (ADR-0116).
- **Пустые части.** У Silent Project-а на машине владельца у Epic-ов нет `spec.md`. Обзор должен показывать это спокойно.
- **Вид.** Вариант B [прототипа](prototype-epic-overview.html), его выбрал владелец. Данные в прототипе — Epic
  `worfy-schedules`, часть выдумана и помечена «made up». Прототип выбросить после переноса.
- **Факты** — в заметках [research-что-есть-про-epic.md](research-что-есть-про-epic.md) и
  [research-silent-mode.md](research-silent-mode.md).
