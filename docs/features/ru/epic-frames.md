# Epic frames

> Перевод [английской версии](../epic-frames.md), commit `same-pr`.

Два Feature на [Canvas](canvas.md). **Epic frame** рисует Epic и его Ticket-ы. **Done shelf** держит готовые Epic-и как chip-ы.
Термины объяснены в [Concepts](concepts.md). Что значат Ticket-ы и их состояния, написано на странице [Workflow](workflow.md).

## Epic frame

### Behaviour

Каждый Epic из workflow рисуется рамкой, если он не на Done shelf. Epic с Ticket-ами и без spec тоже получает рамку. Рамку нельзя
выделить или удалить. Её тащат за заголовок, а Ticket-ы не перетаскиваются вовсе.

**Заголовок.** В нём тег «Epic», имя, заголовок, полоса прогресса из 12 сегментов (done, working, blocked, open), счёт done/total, действия
Epic-а и chevron, который сворачивает рамку. Рамка шириной не меньше 520 и такая, чтобы влезло всё имя. Свёрнутая рамка высотой ровно 56.
Рамка без Ticket-ов говорит «No tickets in this epic.»

**Колонки.**

| Колонка | Что в ней |
| --- | --- |
| Done | Готовые Ticket-ы в сложенной стопке с «N done» и их номерами; идёт первой, когда они есть |
| Level 1 … Level n | Неготовые Ticket-ы по глубине в `Blocked by` среди неготовых |
| Needs attention | `Blocked by`, который не разбирается, пуст или которого нет вовсе, отсутствующий blocker или цикл |

На Level 1 есть chip «Ready wave · N», когда готовых к запуску Ticket-ов N, а у такого Ticket-а есть chip Ready. Ticket шириной 240 и высотой
не меньше 138, по своему содержимому. Между колонками 24, между строками 12. Двойной клик по Ticket-у открывает focus mode.

**Строка статуса агента на Ticket-е.** Пока над Ticket-ом работает агент, его карточка показывает строку статуса этого
агента под заголовком: что он делает сейчас и сколько идёт этот шаг, `Running pnpm test · 12 s`. Агент — Session или
Subagent, привязанный к Ticket-у Binding-ом, в любом режиме: Autopilot run, Wave, которую ведут руками, Ship ticket или
Session, привязанная вручную. Если работают двое, например implementer и reviewer, карточка показывает строку того, чей
шаг начался позже, и `+1`. Если не работает никто или есть только Session, которую ведёт не worfy, строки нет.
Строка — одна строка, обрезанная по ширине карточки, с полным текстом в tooltip. Выше на 20 пикселей становится только
карточка со строкой, поэтому рамка раскладывает свои карточки заново, когда строка появляется или уходит, а не на
каждом шаге. Остальное — на странице [Workflow](workflow.md#строка-агента-на-карточке).

**Возвраты Epic-а.** Действие **Returns** в шапке, справа от «N sessions» и «Code story», открывает popover
`Returns · <epic>`: все переходы Ticket-ов Epic-а назад, на более раннюю Stage, посчитанные по парам «откуда → куда».
Самая частая пара идёт первой, например `Agent review → Implementing ×14`, с полосой по её счёту, а под ней — её причины
со счётом (`Gate REJECTED 9 · check/windows 5`) и её Ticket-ы (`05×2` — два возврата Ticket-а 05). Строка над списком
говорит, сколько возвратов на сколько Ticket-ов. Возвраты, у которых виден только новый commit, в пары не входят: это
одна отдельная строка `New commit · reason unknown ×N` со своими парами и Ticket-ами. Epic без возвратов говорит `No
Ticket of this Epic went back to an earlier Stage.` Ticket, чей путь не прочитан, и источник, который не ответил,
перечислены под сводкой. Красный CI — не возврат: его запуски остаются внутри CI, в [пути Ticket-а](workflow.md#pipeline).

Сводка читается только при открытии popover-а и никогда не опрашивается: пока main не ответит, видна строка `Reading the
paths of N Tickets…`, и каждое открытие спрашивает заново. Пути, которые reader уже держит, берутся как есть; остальные
читаются одним поиском GitHub по PR всех веток Epic-а, затем запусками CI каждой ветки с PR, и остаются в памяти. Для
Epic-а из 28 Ticket-ов это не больше 29 вызовов `gh`, когда у каждого Ticket-а есть PR, один раз. Модель не вызывается, ничего не пишется. Окно на Linked
machine с доступом на чтение открывает сводку так же, с Machine Project-а.

**Стопка done.** На метке колонки Done есть переключатель. Открытие стопки не сдвигает ни открытый Ticket, ни полосу. Это состояние view: оно не
сохраняется и не входит в undo. Esc без выделения, без открытого диалога или меню и не в текстовом поле сворачивает стопку, открытую последней. Под слоем [focus mode](focus-mode.md) оно ничего не сворачивает, и стопка остаётся открытой; что
нажатие делает там, описано в таблице Esc на той странице.

**Сворачивание.** Epic с Ticket-ами, где все готовы, свёрнут по умолчанию, пока пользователь его не откроет. Chevron — один шаг undo.

**Полоса.** Рамки стоят в K колонках в порядке полосы: рамка i идёт в колонку i mod K. Каждая колонка шириной с самую широкую рамку полосы, между рамками и
колонками 48. Полоса начинается с y = 0. Её левый край — первый x от 0 вправо, который на 48 отстоит от всех Node-ов на плоскости в полосе высоты
всей полосы рамок. Node ниже этого её не сдвигает. Размер окна не учитывается.

**Сколько колонок.** K целится в форму 16:10. Без прежнего K выигрывает ближайший к ней кандидат, при равенстве меньший. Прежний K остаётся, пока он в
пределах 30 % от цели. Иначе его заменяет новый K, когда новый в пределах 30 %, или когда прежний дальше от цели более чем в 1.3 раза.

**Порядок полосы.** Без записи о раскладке рамки идут по имени. С записью порядок сохраняется: исчезнувшие Epic-и выпадают, новые идут в конец по имени.
Сама по себе активность ничего не меняет. Запись о раскладке автоматически меняется в трёх случаях, всегда мимо undo: первое открытие Project-а за календарный день ставит активные
Epic-и первыми и выбирает K заново, Epic, попавший на Done shelf по умолчанию, уходит из порядка, а новый K пишется, когда меняется K. Активный Epic — это Ticket в работе, live-агент, привязанный к Epic-у или его
Ticket-у, или работающий Autopilot. «Re-pack» ставит активные Epic-и первыми и выбирает K без предпочтения прежнему, одним шагом undo.

**Перетаскивание рамки.** Смещение округляется, и рамка [прилипает как Node](canvas.md#node-и-layout). Это один шаг undo, и двигается только эта рамка:
рамки ниже остаются на автоматических местах. Сдвинутая рамка уступает: если она оказалась ближе 16 к Node или другой рамке, она рисуется на ближайшем
свободном месте и сохраняет своё смещение.

#### On a Linked machine

При доступе Read only рамки не двигаются и chevron неактивен. Открыть стопку done всё равно можно, она ничего не сохраняет. Автоматические изменения записи о раскладке
не выполняются, а «Re-pack» неактивен.

### How it works

**Рамка никогда не закрывает Node**, и отступает именно рамка ([ADR-0032](../../adr/0032-epic-frames-avoid-nodes.md)). Внутренность рамки раскладывает ELK в
Web Worker, чтобы было меньше пересечений и линии шли в обход Ticket-ов ([ADR-0037](../../adr/0037-epic-frame-layout-by-elk.md)). Колонка Done для ELK один
блок, поэтому её открытие ничего не меняет в графе ([ADR-0039](../../adr/0039-done-column-is-one-block-for-elk.md)). В полосе K колонок, потому что одна
колонка разрослась до нескольких высот экрана. Полоса не зависит от окна, поэтому два экрана показывают один Project с одними местами
([ADR-0075](../../adr/0075-epic-frames-in-columns-and-done-shelf.md)).

**Для самих рамок Layout хранит только то, что изменил пользователь.** Сама рамка берётся из workflow
([ADR-0002](../../adr/0002-worfy-is-a-view-over-the-workflow.md)). На каждый изменённый Epic в Layout есть заблокированный Node `epic-frame` размером 1 × 1.
Его x и y хранят смещение, а его data — `collapsed`.

### Implementation

| Модуль | Что в нём |
| --- | --- |
| `src/renderer/canvas/sources/epics.ts` | Строит рамки и Ticket-ы из workflow, первая запись, сворачивание и смещение |
| `src/renderer/canvas/epic-layout.ts` | Размеры, колонки, уровни, полоса и синхронная раскладка |
| `src/renderer/canvas/epic-arrangement.ts` | K, его предпочтение и порядок |
| `src/renderer/canvas/arrangement-record.ts` | Запись `epic-arrangement` и когда она пишется |
| `src/renderer/canvas/elk/client.ts`, `src/renderer/canvas/elk/layout.ts` | Запросы к ELK и работа Web Worker |
| `src/renderer/canvas/nodes/EpicFrameNode.tsx`, `src/renderer/canvas/epic-frame.css` | Рамка |
| `src/renderer/canvas/edges/blocking.ts`, `src/renderer/canvas/edge-types/RoutedEdge.tsx` | Линии `Blocked by` |
| `src/renderer/canvas/ticket-agent-line.ts`, `src/renderer/canvas/sources/workflow-bindings.ts` (`ticketAgentsOf`), `src/renderer/canvas/nodes/TicketNode.tsx` | Строка статуса агента на Ticket-е: привязанные к нему агенты, кто из них работает, строка и `+N` |
| `src/renderer/canvas/ticket-card.ts` (`AGENT_LINE`), `src/renderer/canvas/epic-layout.ts` (`agentLines`) | Место под эту строку — только у карточек, где она есть сейчас |
| `src/renderer/canvas/actions/EpicReturns.tsx`, `src/renderer/canvas/actions/epic-returns.css` | Действие Returns и его popover |
| `src/shared/flight-recorder/epic-returns.ts` | `epicReturns`: пары, их причины и Ticket-ы и строка неизвестных причин из путей. Чистая функция |
| `src/shared/ipc/epic-returns.ts`, `src/main/ipc/epic-returns.ts`, `src/main/flight-recorder/ticket-path-reader.ts` (`readEpic`) | Канал `epicReturns.read` и чтение всех путей Epic-а |

**Поток данных.** Модель workflow приходит в `sources/epics.ts`. Синхронный `layoutEpic` рисует Ticket-ы по номерам с прямыми линиями, пока ELK не дал первый ответ.
Пока идёт более новый запрос, прежние места сохраняются, а новый Ticket ждёт. На неудачный запрос отвечает синхронная раскладка, а свёрнутая или пустая рамка
пользуется ею всегда. Затем размеры идут в `placeStrip` вместе с K и порядком из записи, и итоговые места рамок становятся Node-ами React Flow.

**Главные test-ы:**

- `test/unit/epic-layout.test.ts`: размеры, колонки и полоса.
- `test/unit/epic-arrangement.test.ts`, `test/unit/epic-arrangement-record.test.tsx`: K, порядок и автоматические записи.
- `test/unit/epic-canvas.test.tsx`, `test/unit/elk-client.test.tsx`: рамки из workflow, запросы к ELK и сбои.
- `test/e2e/epic-frame.spec.ts`, `test/e2e/epic-columns.spec.ts`, `test/e2e/epic-frame-undo.spec.ts`: в настоящем окне.
- `test/unit/ticket-card.test.tsx`: строка статуса агента на карточке (один агент, двое, ни одного), её место и раскладка;
  `test/e2e/ticket-agent-line.spec.ts`: строка на карточке Ticket-а, запущенного вручную, затем Ticket-а, привязанного
  вручную.
- `test/unit/epic-returns.test.ts`, `test/unit/epic-returns-action.test.tsx`: сводка возвратов и её popover;
  `test/contract/epic-returns.test.ts`: чтение путей Epic-а на fake `gh` и число вызовов;
  `test/e2e/epic-returns.spec.ts`: действие в приложении, с клавиатуры и с axe.

## Done shelf

### Behaviour

Epic с Ticket-ами, где все готовы, и со свёрнутой рамкой — это chip на полке, а не рамка. Открытая рамка готового Epic-а остаётся в полосе. Пустая полка не
рисуется. Полку нельзя выделить, перетащить или удалить.

**Chip-ы.** У полки метка «Done» с числом Epic-ов, а chip читается как `✓ <epic> N/N`. Tooltip говорит `<epic>: every Ticket is done. Expand the frame`. Клик
открывает рамку в конце порядка полосы, одним шагом undo. Chip-ы идут в записанном порядке, затем остальные по имени. Chip шире полки получает свой ряд и
обрезается многоточием.

**Место.** Полка стоит у левого края полосы, на 48 ниже самой высокой колонки рамок в том виде, как они нарисованы. Ширина — как у полосы, не меньше 520.
Открытая стопка done сдвигает полку вниз, только когда её колонка до полки доходит. Место под открытую стопку зарезервировано, поэтому её открытие никогда не
сдвигает полосу. Сдвинутая рамка уступает полке, как Node.

**Появление и уход.** Chevron на рамке, где все Ticket-ы готовы, отправляет её на полку и убирает из порядка полосы одним шагом undo. Epic, попавший на полку по
умолчанию, уходит из порядка автоматической записью, мимо undo. Если Ticket открыли заново или добавили, Epic возвращается в полосу последним. Epic-и на полке в K
не считаются.

**Поиск.** Sidebar, Go to в Command palette и Find приводят к chip-у. Линия Binding к Epic-у на полке заканчивается на его chip-е, а
[Arrange by Epic](canvas.md#node-и-layout) считает его Session-ы Unbound.

#### On a Linked machine

При доступе Read only chip-ы неактивны.

### How it works

Рамки готовых Epic-ов занимают место в полосе, поэтому они становятся рядом chip-ов под ней
([ADR-0075](../../adr/0075-epic-frames-in-columns-and-done-shelf.md)). Полка стоит под рамками в том виде, как они нарисованы, а не под местом, зарезервированным
для открытых стопок: это место бывает намного выше рамок, а далёкая полка растягивала minimap ([ADR-0082](../../adr/0082-done-shelf-under-visible-frames.md)).
Полка считается из workflow и состояния сворачивания, своего Node в Layout у неё нет.

### Implementation

| Модуль | Что в нём |
| --- | --- |
| `src/renderer/canvas/epic-layout.ts` | `onDoneShelf`, `layoutShelf` и как `placeStrip` резервирует место |
| `src/renderer/canvas/sources/epics.ts` | `doneShelfNode`, `expandFromShelf`, `toggleFrame`, `shelfChipRect` |
| `src/renderer/canvas/nodes/DoneShelfNode.tsx`, `src/renderer/canvas/done-shelf.css` | Полка и chip-ы |
| `src/renderer/find/node-rect.ts` | Где совпадение Find для Epic-а на полке |

**Размеры.** Отступ 12, метка высотой 24, chip высотой 24, между chip-ами 8. Ширина chip-а считается из текста, 7.2 на символ плюс 46.

**Главные test-ы:**

- `test/unit/done-shelf.test.tsx`: кто на полке, её место и chip-ы.
- `test/unit/done-shelf-binding.test.tsx`: линии Binding к chip-у.
- `test/e2e/done-shelf.spec.ts`: в настоящем окне.
