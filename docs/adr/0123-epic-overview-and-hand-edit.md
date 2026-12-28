# 0123 — Обзор Epic-а и правка руками: что обзор читает, что в нём можно править, где живёт несохранённая правка и что делает «Save» в каждом режиме
Дата: 2026-12-08. Статус: принят.

Epic `worfy-epic-overview`, Ticket 03; spec — [`.scratch/worfy-epic-overview/spec.md`](../../.scratch/worfy-epic-overview/spec.md),
принят владельцем 2026-12-04; критика —
[`docs/product/critic/worfy-epic-overview-2026-12-04.md`](../product/critic/worfy-epic-overview-2026-12-04.md) (Split), все
три возражения приняты владельцем. Ниже **обзор Epic-а** (в UI — Epic overview) — новый вид этого Epic-а: spec, Ticket-ы,
материалы и работа одного Epic-а на одном экране. **Материалы** — файлы, на которые ссылаются spec и Ticket-ы, и остальные
файлы папки Epic-а. **Workflow folder** — папка с файлами workflow: корень репозитория в Full mode, папка вне репозитория в
Silent mode ([ADR-0042](0042-profile-on-machine-full-and-silent-modes.md)). Код ещё не написан: это решение для Ticket-ов
04 (канал чтения), 10 (канал правки), 11 («Save» в Full mode) и 12 (редактор во вкладках).

**Контекст.**

- Текст spec-а сейчас не показывает ни одна поверхность worfy: reader берёт из `spec.md` только заголовок
  (`src/main/workflow/reader.ts`), `docs.read` отдаёт только `HANDOFF.md` и ADR, `tickets.read` — только файлы Ticket-ов
  (spec, «Проблема»).
- worfy ничего не пишет в репозиторий Project-а, собственное состояние — только в папке данных worfy (`WORFY_DATA_DIR`,
  [ADR-0005](0005-worfy-own-state-inventory.md)). worfy — вид над workflow и меняет его состояние только инструментами
  workflow ([ADR-0002](0002-worfy-is-a-view-over-the-workflow.md)).
- Full mode читает workflow из commit-а main, а не из checkout-а: checkout держит Orchestrator, и он может отставать от
  main ([ADR-0107](0107-workflow-read-from-main-branch.md)). Silent mode читает Workflow folder с диска: у неё нет веток,
  у Ticket-а одна копия (`src/main/workflow/main-ref.ts`, `resolveSource`).
- Файлы Workflow folder уже пишут другие: `bin/ticket` — строки шапки Ticket-а, переписывая файл целиком через временный
  файл и rename (`harness/bin/TICKETS.md`: «`bin/ticket` is the only writer of the status lines»); агенты — результат
  Ticket-а и Code story; Orchestrator — `ticket done`, строки Evidence, ADR и уроки
  ([research-silent-mode.md](../product/epic-overview/research-silent-mode.md), раздел 4).
- В Full mode у Product Session уже есть путь «правка → docs PR»: `product_save` отдаёт Orchestrator-у изменённые файлы
  `docs/product/`, он делает commit и docs PR (`src/main/product/save-signal.ts`, `docs/features/product-session.md`,
  «Saving»). В Silent mode `product_save` отвечает «Silent mode: nothing to save»: docs PR там нет.
- Владелец 2026-12-04: «пора больше давать свободы и в плане редактирования, ибо это удобно что можно поправить прямо на
  месте», и «обязательно уточни работает ли корректно в silent mode» (spec, «Решения владельца»).

**Решение.**

1. **Обзор Epic-а — вид на всё окно** (spec, «Решение», 1 и 3). Он занимает основную область окна, как Code story,
   Changes и Run history; Esc возвращает назад. Вкладки — Overview, Spec, Tickets, Materials, Work. Обзор только читает
   файлы: модель он не вызывает, GitHub не спрашивает, номера PR берёт из строк `PR:` Ticket-ов (spec, «Решение», 6).

2. **Что обзор читает в каждом режиме и где граница чтения** (spec, «Решено советником», «Источник чтения», «Где лежат
   материалы», «Ссылки»).
   - **Full mode** — один commit main, как reader workflow (ADR-0107). Поверх него обзор показывает несохранённые правки
     из папки данных worfy (пункт 4). Checkout Project-а обзор для текста не читает.
   - **Silent mode** — Workflow folder с диска.
   - **Граница чтения** — та же, что у `workflowPlaces` (`src/main/ipc/shell.ts`): корень Ticket-ов; ADR — `docs/adr/` в
     Full mode и `<Workflow folder>/docs/adr/` в Silent mode; черновики, разборы критика и прототипы — `docs/product/` в
     Full mode и `<Workflow folder>/product/` в Silent mode. Относительная ссылка считается от папки самого файла, как у
     `tickets.read`; абсолютный путь принимается только внутри корня Ticket-ов и Workflow folder; `ADR-NNNN` находится
     как `docs/adr/NNNN-*.md`. Файл вне границы обзор не открывает.
   - **Linked machine** — чтение идёт на Machine Project-а, каналом `read`
     ([ADR-0066](0066-read-only-access-for-a-linked-machine.md)).

3. **Что можно править: по разделам, только текст документов** (spec, «Решение», 5; «Решено советником», «Код продукта
   только читается»; «Не в этом Epic-е»).
   - Правка идёт по разделам: у раздела spec-а, Ticket-а или материала кнопка «Edit», по ней раздел на месте становится
     своим markdown-текстом, «Done» возвращает обычный вид (ответ владельца 2026-12-04 на вопрос 1 spec-а).
   - Править можно текст spec-а, текст Ticket-ов, материалы-документы (markdown и простой текст) и файлы папки Epic-а;
     код продукта — нет.
   - **Код продукта только читается.** Файлы кода, на которые ссылается Ticket (например в разделе `## Где в коде`),
     открываются только для чтения: правке кода нужны test-ы и gate, она идёт через Ticket.
   - **Строки шапки Ticket-а только для чтения** — `Status:`, `Blocked by:`, `Blocked reason:`, `PR:`, `Branch:`, `Repo:` и
     другие. Их пишет только `bin/ticket`. У шапки нет кнопки «Edit», и канал правки строк шапки не меняет.

4. **Несохранённая правка и прежние версии файлов — собственное состояние worfy в папке данных** (spec, «Решения
   владельца», возражение критика 1; «Решения по реализации», «Канал правки»).
   - **Full mode.** Несохранённая правка — путь файла, blob версии main, на которой она сделана, и новый текст — лежит в
     `WORFY_DATA_DIR`. В checkout и в репозиторий Project-а worfy её не пишет. Обзор показывает её поверх main с пометкой
     «not in main yet». Пометка и запись уходят, когда файл в main совпал с текстом правки (довод этого ADR: так правка
     живёт ровно до docs PR, который её влил).
   - **Прежняя версия.** Перед каждой записью файла (пункты 5 и 6) worfy кладёт прежний текст файла в `WORFY_DATA_DIR`. Так
     «Undo» работает в обоих режимах и без git.
   - В репозиторий Project-а эти записи не попадают, на другие Machine не синхронизируются. Имена файлов, сколько
     прежних версий держать и код записи — за Ticket-ом 10.

5. **«Save» в Full mode — сообщение Orchestrator-у** (spec, «Решение», 5; «Решения по реализации», «Save» в Full mode).
   - «Save» отдаёт Orchestrator-у все несохранённые правки Project-а: путь, версия main и текст каждой. Orchestrator
     делает commit в ветку от main и открывает docs PR, как при `product_save`. Сигнал сохранения выходит за пределы
     `docs/product/` (Ticket 11). Сам worfy не commit-ит, не открывает PR и checkout не трогает (ADR-0107).
   - **Поверх никто не пишет.** Если main изменил файл после версии правки, Orchestrator этот файл не commit-ит и сообщает
     об этом; правка остаётся в папке данных, и человек видит обе версии — main и свою.
   - «Undo» несохранённой правки возвращает прежний текст из папки данных; правка, которую уже влил docs PR, отменяется
     новой правкой и новым «Save».

6. **«Save» в Silent mode — сама запись в Workflow folder** (spec, «Решение», 5; «Риски», первый пункт).
   - «Save» пишет файл в Workflow folder — без PR, без пометки «not in main yet» и без commit-а worfy: Workflow folder в
     Silent mode сама источник правды (ADR-0042), а `product_save` там ничего не отправляет.
   - **Сверка версии.** Перед записью worfy сравнивает файл на диске с версией, которую прочитал. Если файл изменили
     `bin/ticket`, агент или человек снаружи, worfy поверх не пишет: правка остаётся, и человек видит обе версии.
   - «Undo» пишет прежнюю версию из папки данных той же записью и с той же сверкой.

7. **Файл при записи** (spec, «Решено советником», «Файл при записи»). worfy сохраняет окончания строк (LF или CRLF —
   на Windows бывают CRLF), кодировку и BOM файла такими, какими они были. Правка текста не меняет ни одной строки файла
   вне правленного раздела.

8. **Linked machine** (spec, «Решено советником», «Linked machine»). Чтение и запись идут на Machine Project-а: там лежат
   папка данных с несохранёнными правками и Workflow folder. Править и сохранять из окна Linked machine можно только при
   Full access (ADR-0066); при Read only обзор только читается, и канал правки отказывает каждому вызову.

**Что это решение меняет и чего не меняет в прежних.**

- **ADR-0005** — Amendment 2026-12-08: исключение только для Silent mode — worfy пишет в Workflow folder правку человека,
  сделанную в обзоре (пункт 6); больше ничего. Для Full mode ADR-0005 не меняется: несохранённая правка и прежние версии —
  новые места состояния в `WORFY_DATA_DIR` (пункт 4).
- **ADR-0002** — Amendment 2026-12-08: в Silent mode worfy пишет файл по правке человека; в Full mode commit делает
  Orchestrator, как сейчас (пункт 5). Строки шапки Ticket-а по-прежнему пишет только `bin/ticket`.
- **ADR-0107 не меняется.** Full mode по-прежнему читает main и не пишет в checkout.
- **ADR-0066 не меняется:** чтение — канал `read`, правка — запись, которая требует Full access.
- Исключение ADR-0101 (`mind-map.json` в папке Product Session) остаётся как было.

**Последствия.**

- В Silent mode worfy пишет в Workflow folder теперь и правку человека, рядом с `bin/ticket` и агентами (раньше — только
  `mind-map.json`, ADR-0101). Сверка
  версии сужает гонку, но не закрывает её: между сверкой и записью остаётся короткое окно, а блокировки файла у
  `bin/ticket` нет. Страховка — прежняя версия в папке данных и шапка, которую worfy не пишет: старый `Status:` правка
  worfy не вернёт.
- Если у Workflow folder свой git, commit в конце Wave (`git add -A`) заберёт и правку человека, с сообщением Wave. Это не
  след в репозитории Project-а: Workflow folder лежит вне его.
- e2e test Silent Project-а (`test/e2e/silent-project.spec.ts`) требует сейчас, что worfy ничего не пишет в Workflow
  folder. Ticket 10 меняет правило на «пишется только правка человека».
- В Full mode агенты не видят правку до merge docs PR: они читают main и свои ветки, а правка до «Save» живёт только в
  папке данных worfy.

## Considered Options

- **Несохранённая правка в checkout Full mode.** Отклонено (возражение критика 1, принято владельцем): checkout держит
  Orchestrator, он может отставать от main, и запись в него нарушила бы ADR-0005 и ADR-0107.
- **worfy сам делает commit и открывает PR в Full mode.** Не выбрано; spec называет путь через Orchestrator. Довод этого
  ADR: по ADR-0002 workflow меняют его инструменты, путь `product_save` уже есть, а обзор не ходит в GitHub (пункт 1).
- **В Silent mode — как в Full mode: правка в папке данных, сохраняет Orchestrator.** Отклонено: в Silent mode docs PR
  нет, `product_save` ничего не отправляет, и Workflow folder сама источник правды; правка не дошла бы до файла.
- **Запись без сверки версии, последний пишет поверх.** Отклонено: `bin/ticket` переписывает файл целиком, и правка,
  прочитанная до его записи, вернула бы старый `Status:` (spec, «Риски»).
- **Правка прямо в отрисованном тексте (WYSIWYG) или редактор всего файла.** Отклонено владельцем 2026-12-04: правка по
  разделам.
- **Правка строк шапки Ticket-а в обзоре.** Отклонено: их пишет только `bin/ticket` (spec, «Не в этом Epic-е»).
- **Правка кода продукта в обзоре.** Отклонено советником: правке кода нужны test-ы и gate, она идёт через Ticket.

## Amendments

- 2026-12-28 — `worfy-polish` Ticket 569: у файла Ticket-а есть lock, и фраза «блокировки файла у `bin/ticket` нет» в «Последствиях»
  больше не верна. Остальное в силе, сверка версии (пункт 6) тоже.
  - **Кто берёт.** Каждая программа, которая пишет Ticket, держит lock от чтения до записи: `bin/ticket` (и `ticket migrate`), script
    skill-а `owner-check` и сам worfy для правки и Undo Ticket-а в Silent mode. worfy ждёт до 10 секунд, затем отказывает. Агент,
    который правит файл руками, lock не берёт: для него гонку по-прежнему только сужает сверка версии. Для spec и материалов тоже.
  - **Где лежит.** `<HARNESS_HOME>/ticket-locks/<hash настоящего пути файла>.lock`; код один, `harness/lib/ticket-lock.cjs`.
  - **Почему не рядом с Ticket-ом.** Команда, прерванная Ctrl+C, оставляет lock, и `git add` брал его в commit. Папка `.git` не подходит:
    Workflow folder может не быть репозиторием. На прежнем месте lock берётся, только если Harness home закрыт для записи.
  - **Предел.** Прежняя копия Harness ставит lock рядом с Ticket-ом и нового не видит: между двумя копиями ждёт только новая.
