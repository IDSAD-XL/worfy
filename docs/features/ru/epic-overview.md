# Epic overview

> Перевод [английской версии](../epic-overview.md), commit `aa66545b`.

Один Feature. **Epic overview** показывает один Epic на всю основную область окна: его spec, его Ticket-ы с их
результатами, его материалы и его работу, и позволяет править их текст по разделам там же, где вы его читаете. Термины
объяснены в [Concepts](concepts.md). Epic на Canvas описан на странице [Epic frames](epic-frames.md), а что значат
Ticket-ы и их состояния — на странице [Workflow](workflow.md).

## Epic overview

### Behaviour

**Как открывается.**

| Вход | Что его открывает |
| --- | --- |
| Epic frame | Двойной клик в любом месте рамки, кроме её кнопок и Ticket-ов; рамка, раскрытая с Done shelf, тоже |
| Sidebar | Двойной клик по строке Epic-а; Epic другого Project-а сначала открывает этот Project |
| Project panel | Имя группы Epic-а в In work |
| Command palette | «Open epic overview», по строке на каждый Epic Project-а, закрытые тоже |
| Разговор с Orchestrator-ом | Имя одного из Epic-ов Project-а в ответе, в тексте или как inline code; `<epic>/<NN>` открывает его на вкладке Tickets с раскрытым Ticket-ом NN |

В разговоре ссылками становятся только имена Epic-ов Project-а: другое слово, путь, блок кода и текст ссылки остаются как
есть, а в ответах любой другой Session таких ссылок нет. Обзор открывается на вкладке Overview, а если назван Ticket — на
вкладке Tickets, с фокусом на title Epic-а. Esc или **Back** возвращает к виду, из которого его открыли, например к
Canvas, Project panel или разговору; открытый из Command palette — к Canvas. Открытые диалог, меню или список и текстовое
поле с фокусом оставляют Esc себе. Выбор другого Project-а в sidebar закрывает обзор и показывает Canvas.

**Шапка.** Тег «Epic», имя, title (первый заголовок `spec.md`, иначе имя) и откуда обзор прочитан:

| Строка | Когда |
| --- | --- |
| `read from main · <commit>` | Full mode: один commit ветки main, первые семь его символов |
| `read from the Project folder` | Full mode, когда ветка main не находится |
| `Workflow folder` | Silent mode: Workflow folder на диске |

Под ней: этап Epic-а по правилу `epic-status` (`/to-spec`, `/wayfinder`, `/to-tickets`, `/implement` или `closed`,
иначе `no stage`), полоса прогресса с `N of M done` (`No Tickets yet` без Ticket-ов) и `Spec accepted <дата>`, `Spec
not accepted yet` или `No spec.md`. В Full mode, пока есть несохранённые правки, в шапке есть **Save** (см. «Правка по
разделам» ниже).

**Вкладка Overview.**

- **Progress by wave**: строка на каждую Wave таблицы Wave-ов spec-а; номер каждого Ticket-а окрашен по его состоянию,
  title и состояние — в tooltip; справа `done/total`. Ticket, которого таблица не называет, стоит под `Outside the plan`,
  последним. Без таблицы Wave-ов, которая читается, Wave-ы — это уровни `Blocked by`, и строка говорит об этом.
- **Next**: `Next: NN <title>` — первый открытый Ticket, все blocker-ы которого готовы, или `No Ticket is ready to start.`
- **Latest results**: пять самых новых результатов, у каждого Ticket, местная дата (`done <дата>`), его PR (`no PR`) и первый
  абзац результата. Без них — `No Ticket has a result yet.`
- Справа три сводки, у каждой ссылка на свою вкладку: spec (когда принят, сколько в нём строк и разделов `##`, или
  `No spec.md`), материалы (сколько каждого вида и сколько не найдено, или `No materials`) и работа (pull request-ы и
  результаты, `none yet`).

**Вкладка Spec.** Текст `spec.md` целиком, слева оглавление по его разделам `##`: клик прокручивает к разделу и ставит
фокус на его заголовок. Строки шапки spec-а (`Status:`, `Critic:`, `Source:` и другие между title и первым разделом)
идут таблицей над текстом. Ссылка spec-а открывает только материал, который обзор нашёл; любая другая показана как не
найденная и ничего не открывает. Epic без spec-а говорит `This Epic has no spec.md.`

**Вкладка Tickets.** Ticket-ы по Wave-ам, у каждого номер, title, состояние, PR из его строк `PR:` (PR собственного
репозитория Project-а открывает свою страницу GitHub в браузере, по правилу вкладки Work) и первый абзац его результата
простыми словами (без ссылок и оформления; в раскрытом тексте они есть), обрезанный до трёх строк, с датой результата.
Ticket без результата говорит `No result yet`. Клик, Enter или Space по Ticket-у раскрывают его полный текст на месте:
только тогда читается этот один файл, а сворачивание отпускает текст. Пока над Ticket-ом работает агент, его строка
показывает ту же строку статуса, что и его карточка. Стрелки, Home и End ходят по Ticket-ам, End — к последнему Ticket-у
Epic-а; screen reader слышит каждый как номер, title и состояние.

**Вкладка Materials.** Все файлы, на которые ссылаются spec и Ticket-ы, ADR, которые они называют как `ADR-NNNN`, и
остальные файлы папки Epic-а, по видам: черновики Product Session, разборы критика, ADR, заметки, прототипы, картинки,
PDF, файлы папки Epic-а. Относительная ссылка считается от папки файла, в котором она стоит; место в
файле после его имени, как в `notes.md:42`, в имя не входит. Файл, которого нет или
который лежит вне корня Ticket-ов и Workflow folder, показывает свой путь, «not found» и почему, и ничего не открывает.
Клик открывает файл на месте:

| Файл | Как открывается |
| --- | --- |
| Markdown | Как документ; его разделы `##` можно править (см. «Правка по разделам» ниже) |
| Текст и код | Только для чтения, моноширинным блоком с Copy |
| Картинка: PNG, JPEG, GIF, WebP, AVIF, BMP или SVG | Как изображение из её байтов, до 4 MB, если байты совпадают с видом |
| PDF | В просмотрщике PDF Chromium, до 20 MB, на своей странице, которая достаёт только этот файл и не открывает окон |
| Прототип `.html` | Вживую, в [prototype viewer](results.md#prototype-viewer) из Results, сразу при открытии и снова по **Run the prototype** |
| `.ico` | В приложении по умолчанию |

Странице прототипа доступны картинки, CSS, скрипты и шрифты рядом с ним, в его папке и папках под ней, и больше ничего
из Project-а. Сеть ей доступна только по https, хранилища и API worfy у неё нет, и у неё права страницы прототипа в
Results. Ничто из файла не выполняется в самом окне worfy.

У каждого открытого файла есть запасные действия: **Open in editor**, **Open in browser** у прототипа (его вторая кнопка
в viewer — **Open in the default program**), **Open in default app** у картинки и PDF, а также у PDF, который worfy
отказался показать. **Ask about this** кладёт путь файла в поле ввода разговора с Orchestrator-ом и показывает этот
разговор; ничего не отправляется. **Beside the spec** и **Beside a Ticket** ставят файл в две колонки рядом со spec-ом
или полным текстом Ticket-а. Разделитель между ними меняет их ширину, а **Close** на любой колонке оставляет одну. Под
списком **Results of this Epic** показывает до четырёх его Result-ов теми же плитками, что Results в Project panel, а
**View all in Library** открывает [Library](results.md#library) на этом Epic-е.

**Вкладка Work.** Работа Epic-а; открытие вкладки не спрашивает ни GitHub, ни модель.

- **Pull requests**: строка на каждую строку `PR:` его Ticket-ов, с Ticket-ом. PR ведёт на `<страница репозитория>/pull/<N>`,
  собранную из номера и `origin` Project-а. PR другого репозитория или Project-а без страницы на GitHub — простой текст.
  Собственный ли у Project-а названный репозиторий, решает его папка, а не имя на GitHub; пока worfy не знает
  репозиториев Project-а, PR с именем репозитория — простой текст. Голый `PR: #N` у Ticket-а с несколькими строками
  `Repo:` не говорит, к какому из них он относится, поэтому он тоже простой текст.
- **Sessions**: архивные Session-ы Epic-а и его Ticket-ов, список «N sessions» рамки. Клик открывает Session только для
  чтения, из её транскрипта.
- **Run history and Code story**: [Run history](flight-recorder.md) со списком run-ов, отфильтрованным по этому Epic-у,
  и [Code story](code-stories.md) Epic-а и каждого Ticket-а, у которого она есть. Story, которая не открывается, говорит
  почему.
- **Evidence**: для каждого Ticket-а с пунктами в разделе готовности — `N of M verified`, его ручные пункты и **Show the
  matrix**, матрица [Evidence](evidence.md) Ticket-а.
- **Returns**: сводка [Returns](epic-frames.md#epic-frame) рамки, из того же чтения. Она читается, только когда нажата
  **Read returns**; **Read again** читает ещё раз: только Ticket-ы, которые изменились, и те, по которым источник не
  ответил 5 минут назад или раньше. Пока сводка читается заново, прежняя остаётся на экране.

Пустая часть так и говорит: `No pull requests`, `No archived Sessions of this Epic.`, `No Code story yet.`,
`No Evidence`, а у Epic-а без Ticket-ов читать нечего.

**Правка по разделам.** У каждого раздела `##` spec-а (вкладка Spec), раскрытого Ticket-а (вкладка Tickets) и открытого
markdown-материала (вкладка Materials) есть **Edit**. Он на месте превращает раздел в его markdown в редакторе
(CodeMirror, грузится при первом **Edit**), с фокусом внутри; **Done** снова показывает раздел и возвращает фокус на его
**Edit**. Esc в редакторе сохраняет текст, оставляет обзор открытым и переводит фокус на **Done**. В файле в редакторе
одновременно только один раздел; пока он открыт, у остальных разделов файла нет **Edit**. Набранный текст держится до
**Done** или **Discard your text**: смена вкладки, сворачивание Ticket-а или закрытие и новое открытие обзора возвращают
раздел в редактор с этим текстом, а раздел, который убрало новое чтение, показывает текст как `Your text`. Окно ещё и
хранит его на этой Machine, по Machine Project-а, Project-у и файлу, поэтому он на месте и после того, как окно
загрузилось заново или worfy перезапустился: раздел открыт с этим текстом. **Done** тогда исходит из версии, на которой
раздел открыли, поэтому файл, изменённый за это время, показывает обе версии, как при любой правке; если в файле уже
стоит набранный текст (ответ на первый **Done** потерялся вместе с link-ом), раздел закрывается как записанный. То, что
набрано, пока **Done** ещё идёт, тоже сохраняется: раздел остаётся открытым с этим текстом поверх только что записанной
версии, и его пишет следующий **Done**. Если записанный текст сделал из одного раздела несколько, более поздний текст
вместо этого показан как `Your text` рядом с файлом, чтобы его скопировать и отбросить: снова он не открывается, потому
что **Done** записал бы остальные разделы второй раз. **Discard your text** рядом с **Done** убирает набранный текст, и
при read-only доступе тоже. После **Done** или **Discard your text** ничего не остаётся. Два окна с одним открытым
файлом хранят один текст — того окна, в котором набирали последним.

- **Full mode.** **Done** кладёт правку в папку данных worfy; ни репозиторий, ни его checkout не пишутся. Раздел
  показывает `not in main yet`, файл — `<name> has an unsaved edit`, а в шапке есть **Save** с числом несохранённых
  правок Project-а, которые он отправит. **Save** отдаёт их Orchestrator-у, который делает commit в ветку от main и
  открывает docs PR, и строка говорит, что отправлено: `Sent N files to the Orchestrator for a docs PR`, `These edits
  were sent to the Orchestrator already` или `Autopilot runs the Orchestrator: nothing was sent`. Те же правки уходят
  ещё раз только по **Send again**, которая стоит рядом со вторым ответом: для сообщения, которое убрали из очереди
  Orchestrator-а, или docs PR, который не сделан. Если main изменил файл после правки, различающиеся разделы показаны
  рядом, `Your edit, not in main yet` и `main now`, ничего не перезаписывается, и **Save** этот файл не отправляет и не
  считает; если текст правки был в main после версии, на которой её сделали, **Save** убирает эту правку (берётся
  последний раз, когда в main была эта версия, поэтому docs PR, который влили и откатили до правки, не считается). Если
  файла в main больше нет (Ticket переименован или удалён до **Save**), его не показывает ни одна вкладка, поэтому
  правка стоит над вкладками обзора каждого Epic-а этого Project-а: какой это был файл, **Show text**, **Copy text** и
  **Discard edit**. worfy сам не переносит такую правку на новое имя и не удаляет её, **Save** её не отправляет и не
  считает, а когда остались только такие правки, **Save** неактивен. После **Discard edit** на том же месте есть
  **Undo**, пока обзор не закрыт. Раздел, который набирали, пока файл исчез из main, сохраняется так же по **Done**.
- **Два окна, Full mode.** Если другое окно (или Linked machine) сохранило или убрало несохранённую правку того же
  раздела после того, как это окно его прочитало, **Done** ничего не сохраняет: раздел показан как `Your text` и `The
  unsaved edit now` (`main now`, если той правки уже нет), с **Edit again over that version** и **Discard your text**.
  Правка другого раздела файла ложится рядом с первой: раздел заменяется, только пока его текст тот же, что прочитало
  окно, что бы вокруг него ни правили, отменяли или отбрасывали. **Undo** правки, которую изменило другое окно, тоже
  отклоняется, и показывается более новая правка. worfy более старой версии на Linked machine не сообщает, какую правку
  он видел: его **Done** и **Undo** работают как раньше.
- **Silent mode.** **Done** пишет раздел в файл в Workflow folder; пометки и **Save** нет, и ни один репозиторий не
  пишется. Если файл изменился на диске после чтения (агент, `bin/ticket`), ничего не пишется: раздел показан как `Your
  text` и `On disk now`, с **Edit again over the version on disk**, которая открывает редактор с набранным текстом
  поверх новой версии, и **Discard your text**. У такого раздела нет обычного **Edit**, пока набранный текст не
  отброшен. Обе версии остаются, пока правится другой раздел, и когда в записи отказано и ему: каждый такой раздел
  файла, в обоих режимах, хранит свой набранный текст, пока для него не сделан выбор.
- **Undo** возвращает версию до последней правки файла, в обоих режимах, до десяти правок назад. Отказанная запись
  остаётся: её вторая сторона показывает файл таким, каким его оставил **Undo**. Раздел, открытый в это время в
  редакторе, правится поверх этого файла, если его собственный текст не изменился.

**Что только для чтения.** Нет **Edit** у:

- строк шапки Ticket-а (`Status:`, `Blocked by:`, `PR:` и других над его первым `##`): их пишет только `bin/ticket`;
- кода продукта: файла вне папки Epic-а, который не `.md`, `.markdown` или `.txt`; код меняется через Ticket, с его
  test-ами и gate;
- файла не в UTF-8, в обоих режимах, потому что worfy сохраняет кодировку файла, который пишет: `<name> is read only: not
  UTF-8 text: worfy keeps the encoding of a file it writes`. Несохранённая правка такого файла, оставшаяся от прежнего
  worfy, сохраняется, не считается и не отправляется по **Save**, который называет этот файл, а убирают её **Undo** или
  **Discard edit**: второй — целиком, сколько бы правок в ней ни было;
- в Silent mode — файла внутри репозитория Project-а;
- в Full mode — любого файла, пока ветка main не находится;
- материалов-текста и кода: они показаны только для чтения.

**Пока обзор открыт.** Обзор читает Epic заново, когда что-то меняется: в Full mode — когда двигается ветка main, в
Silent mode — когда меняется файл папки Epic-а или материал вне её. Ещё он читает заново после каждого **Done**,
**Undo** и **Save**. Открытый PDF при этом остаётся на своей странице: заново, с первой страницы, он открывается, только
когда изменился сам файл. Если очередное чтение не удалось, обзор остаётся на той же вкладке и с тем же материалом, а
строка над ним пишет «The overview of <Epic> could not be read again: <причина>. It is shown as last read.»; следующее
удачное чтение её убирает. До первого чтения на месте обзора стоят его контуры, а если оно не удалось — причина и **Retry**.

**Большой Epic.** Сначала обзор несёт только title-ы и результаты Ticket-ов; полный текст Ticket-а читается, когда его
раскрывают. Вкладка Tickets рисует по 20 Ticket-ов: следующие 20 приходят, когда конец списка подходит к видимой части
или клавиатура доходит до последних нарисованных Ticket-ов, а строки далеко от видимой части не раскладываются и не
рисуются.

**Чего он не делает.** Он не вызывает модель и ничего не спрашивает у GitHub: номера PR берутся из строк `PR:`.
Единственное чтение из GitHub — сводка возвратов, и только когда нажата **Read returns**.

#### On a Linked machine

Обзор читает на Machine Project-а. При Full access туда же идут правка, **Undo** и **Save**. При доступе Read only нет
ни **Edit**, ни **Save**. Окно само загружается заново, когда Machine возвращается больше чем через 10 секунд; раздел,
открытый в редакторе, снова открыт со своим текстом. PDF сохраняет **Open in default app** и на месте не открывается.
Прототип работает в prototype viewer этой Machine, без файлов рядом с ним.

### How it works

**Вид поверх workflow.** Обзор не владеет состоянием workflow
([ADR-0002](../../adr/0002-worfy-is-a-view-over-the-workflow.md)). Его модель — одна чистая функция из файлов Epic-а и
фактов, которые даёт о нём `epic-status`, в то, что показывает вид, одна и та же в обоих режимах. В Full mode файлы — один
commit ветки main, никогда не рабочее дерево checkout-а, поэтому Epic, влитый минуту назад, виден, даже когда checkout
отстаёт ([ADR-0107](../../adr/0107-workflow-read-from-main-branch.md)). В Silent mode это Workflow folder на диске
([ADR-0042](../../adr/0042-profile-on-machine-full-and-silent-modes.md)), а результат датируется временем его файла, а не
commit-ом.

**Граница чтения.** Материал читается только внутри корня Ticket-ов или Workflow folder: в Full mode — корня Project-а,
в Silent mode — Workflow folder, а не репозиториев. Ссылка, которая уводит из них через символическую ссылку,
отклоняется, а в commit-е символическая ссылка — не файл. `ADR-NNNN` ищется как `docs/adr/NNNN-*.md` в Full mode и в
`<Workflow folder>/docs/adr/` в Silent mode.

**Правка руками** ([ADR-0123](../../adr/0123-epic-overview-and-hand-edit.md)).

- **Full mode.** worfy ничего не пишет в репозиторий ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)):
  несохранённая правка — его собственное состояние, она лежит в папке данных Project-а с blob-ом main, на котором
  сделана, и новым текстом всего файла, и показывается поверх main с пометкой. Версия, которую окно возвращает вместе с
  правкой, Undo или Discard, — это тот blob и SHA-256 несохранённой правки, которую окну показали; правка несёт ещё и
  текст раздела, каким он был прочитан. **Save** отправляет все несохранённые правки Project-а Orchestrator-у одним
  сообщением, так же, как Save в Product Session ([Product Session](product-session.md)), а commit и docs PR делает
  Orchestrator. Правка, которая уже есть в main, уходит из папки данных.
- **Silent mode.** Правка — это запись файла в Workflow folder, единственное исключение, которое ADR-0123 добавляет к
  ADR-0005 и ADR-0002. worfy пишет, только пока файл всё ещё той версии, что была прочитана, — его SHA-256 и время,
  потому что эти файлы пишут и `bin/ticket`, и агенты. Запись идёт через временный файл в той же папке и rename, как у
  `bin/ticket`, и версия сверяется ещё раз прямо перед rename. Правка и **Undo** Ticket-а держат lock, под которым
  пишет `bin/ticket` ([Harness](harness.md)), поэтому ни одна запись не теряет строку другой. Пока lock держит другая
  команда, worfy ждёт до 10 секунд, затем отказывает и ничего не пишет. Агент, который правит файл руками, lock не
  берёт: для него сверка версии только сужает гонку.
- **Оба режима.** Версия до каждой правки или записи хранится в папке данных, поэтому **Undo** работает и без git.
  Правка сохраняет окончания строк файла (CRLF, если они у него есть) и BOM в его начале; шапка Ticket-а никогда не входит
  в раздел, который заменяет правка.

### Implementation

| Модуль | Что в нём |
| --- | --- |
| `src/shared/workflow/epic-overview.ts` | `epicOverview`: шапка, разделы и строки шапки spec-а, Wave-ы, Ticket-ы с результатами и PR, следующий Ticket, последние результаты, недостающие части. Чистая функция |
| `src/shared/workflow/epic-materials.ts` | Материалы: ссылки spec-а и Ticket-ов, `ADR-NNNN`, папка Epic-а, их виды, граница чтения по режиму. Чистая функция |
| `src/shared/ipc/epic.ts`, `src/main/ipc/epic.ts` | Каналы `epic.read`, `epic.material`, `epic.image`, `epic.pdf.open`, `epic.watch`: модель, тексты и материалы из источника workflow, внутри границы чтения; watch открытого обзора |
| `src/main/epic/pdf-viewer.ts`, `src/main/browser/attach-policy.ts` (`pdfAttachRefusal`), `src/main/schemes.ts` | Просмотрщик PDF: его partition в памяти, схема `worfy-pdf`, которая отдаёт только открытый PDF, стены его страницы |
| `src/main/ipc/epic.ts` (`materialPrototype`), `src/main/results/prototype-viewer.ts`, `src/renderer/results/PrototypeViewer.tsx` | Прототип из материалов в prototype viewer из Results, с файлами рядом |
| `src/shared/workflow/section-edit.ts` | Раздел, который заменяет правка, нетронутая шапка Ticket-а, окончания строк и BOM. Чистая функция |
| `src/shared/ipc/epic-edit.ts`, `src/main/ipc/epic-edit.ts`, `src/main/storage/epic-edits.ts` | Каналы `epic.edit`, `epic.undo`, `epic.discard`, `epic.save`; несохранённые правки и прежние версии в `epic-edits.json` папки данных Project-а |
| `src/main/product/save-signal.ts` (`saveOverview`) | Сообщение, которое **Save** отправляет Orchestrator-у |
| `src/renderer/epic-overview/open.ts`, `src/renderer/epic-overview/EpicOverview.tsx` | Открытие вида, Esc и **Back**, шапка и вкладки Overview и Spec |
| `src/renderer/epic-overview/TicketsTab.tsx`, `src/renderer/canvas/nodes/ticket-text.ts` (`useTicketText`) | Вкладка Tickets: по Wave-ам, рисуется частями, текст раскрытого Ticket-а через `tickets.read` |
| `src/renderer/epic-overview/MaterialsTab.tsx`, `src/renderer/epic-overview/materials.ts`, `src/renderer/epic-overview/ask-about.ts` | Вкладка Materials: файлы по видам, как каждый открывается, две колонки, Ask about this, Result-ы Epic-а |
| `src/renderer/epic-overview/WorkTab.tsx` | Вкладка Work |
| `src/renderer/epic-overview/SectionEditor.tsx`, `src/renderer/epic-overview/MarkdownEditor.tsx`, `src/renderer/epic-overview/edits-store.ts` | **Edit** и **Done** по разделам, редактор CodeMirror, `not in main yet`, **Save**, **Undo**, обе версии, набранный текст |
| `src/renderer/epic-overview/GoneEdits.tsx` | Правки, файла которых в main больше нет: их текст, **Copy text**, **Discard edit** и его **Undo** |
| `src/renderer/canvas/nodes/EpicFrameNode.tsx`, `src/renderer/shell/sidebar/EpicsSection.tsx`, `src/renderer/project-panel/InWork.tsx`, `src/renderer/palette/commands.ts`, `src/renderer/markdown/epic-links.ts` | Входы: рамка, sidebar, Project panel, Command palette, имена Epic-ов в ответах Orchestrator-а |

**Поток данных.** Вид спрашивает Epic у `epic.read`. main берёт факты Epic-а из модели workflow, которая уже есть у
окна, читает `spec.md`, файлы Ticket-ов и список материалов из того же источника, что и эта модель, кладёт
несохранённую правку Full mode поверх текста main и отвечает моделью. `epic.watch` шлёт `epic.changed`, пока обзор
открыт, и вид читает заново. Правка идёт через `epic.edit`, который кладёт её в папку данных (Full mode) или пишет файл
после сверки версии (Silent mode); **Save** идёт через `epic.save` в сигнал сохранения.

**Главные test-ы:**

- `test/unit/epic-overview-model.test.ts`: модель, её Wave-ы, результаты, PR по `Branch:` и `Repo:`, недостающие части,
  оба режима; `test/unit/epic-materials.test.ts`: ссылки, `ADR-NNNN`, граница, места в Silent mode.
- `test/contract/epic-read.test.ts`: канал чтения, картинка и PDF внутри границы и отказ вне её;
  `test/contract/epic-pdf-viewer.test.ts`, `test/unit/webview-attach-policy.test.ts`: просмотрщик PDF отдаёт только свой
  PDF.
- `test/unit/section-edit.test.ts`, `test/contract/epic-edit.test.ts`: канал правки: отказ при изменённом файле, **Undo**
  из папки данных, правка, файла которой больше нет, два окна над одним разделом, нетронутая шапка Ticket-а, сохранённый
  CRLF, Full mode и Silent mode, отказ Linked machine без Full access; `test/contract/epic-save.test.ts`: **Save** и его
  сообщение.
- `test/unit/epic-overview-view.test.tsx`: вид, его шапка, вкладки и входы;
  `test/unit/markdown-epic-links.test.tsx`: имена Epic-ов в ответах Orchestrator-а;
  `test/unit/epic-overview-tickets.test.tsx`: вкладка Tickets, Epic из 210 Ticket-ов, нарисованный частями;
  `test/unit/epic-overview-materials.test.tsx`: вкладка Materials; `test/unit/epic-overview-work.test.tsx`: вкладка Work,
  без вызова при открытии; `test/unit/epic-overview-edit.test.tsx`: **Edit**, **Done**, обе версии, **Undo**,
  правка, файла которой больше нет, случаи только для чтения, клавиатура и axe;
  `test/unit/epic-overview-unsaved.test.tsx`: набранный текст, который хранится по Machine, Project-у и файлу;
  `test/contract/epic-edit-over-link.test.tsx`: то же через настоящий link, который обрывается, с файлом, изменённым за
  это время.
- `test/contract/prototype-viewer.test.ts`, `test/e2e/results-prototype-viewer.spec.ts`: прототип из материалов в
  viewer с файлами рядом.
- `test/e2e/epic-overview.spec.ts`: двойной клик по рамке и Command palette открывают его, Esc возвращает; раздел spec-а,
  поправленный в Full mode, показывает `not in main yet` и **Save**, а репозиторий не пишется; Epic из 210 Ticket-ов
  открывается и прокручивается без блокировки main thread дольше 200 ms. `test/e2e/silent-project.spec.ts`: в Silent
  mode раздел Ticket-а, поправленный через **Edit** и **Done**, пишется в Workflow folder, и больше ничего.
