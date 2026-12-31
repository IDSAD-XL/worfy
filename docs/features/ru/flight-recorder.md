# Flight Recorder

> Перевод [английской версии](../flight-recorder.md), commit `same-pr`.

Flight Recorder показывает на одной оси времени, что происходило за один run Autopilot-а: его Wave-ы, Ticket-ы, Stage-ы,
агентов, CI run-ы, gate run-ы, повторы, ожидания и блокировки, а над ними — на что ушло больше всего времени. Экран
называется **Run history**. Он читает journal run-а и источники, в которых подробности уже лежат, и ничего своего не
хранит. Сам run описан на странице [Autopilot](autopilot.md). Тот же вид **Runs** содержит
[Work track](work-track.md) — всю работу Project-а за Day, Week или Month. Если термины незнакомы, начните с [Concepts](concepts.md).

## Run history

### Behaviour

#### Открытие экрана

Run history занимает всю главную область окна вместо Canvas. Он открывается
отсюда:

- **View button Runs**, по умолчанию в footer-е ([App shell](app-shell.md)): экран на самом новом run-е
  активного Project-а, в списке run-ы всех его Epic-ов. Пока экран открыт, кнопка нажата, а любой другой View button
  уводит с экрана. У Project-а без run-ов кнопка тоже есть, экран показывает своё пустое состояние. Без Project-а
  кнопка неактивна, с tooltip "Open a Project to see its Runs".

- **Toast остановки.** Когда run останавливается, по любой причине, toast говорит `Run stopped: <reason> · N done,
  M blocked · <duration>` с кнопкой **Open history**, которая открывает экран на этом run-е. Toast не исчезает сам.
  Project держит toast только своего последнего остановленного run-а: новая остановка закрывает toast предыдущего
  run-а, а run, который закончился раньше того, чей toast показан, toast не получает. Окно показывает toast run-а один
  раз и не показывает вовсе для run-а, который остановился до открытия окна. Run, запущенный кнопкой, командой в чате
  или инструментом агента, получает такой же toast. Операционная система уведомления не получает.
- **History** справа от строки состояния Autopilot на рамке Epic-а, пока run этого Epic-а остановлен: экран на этом
  run-е. Пункт исчезает, когда стартует следующий run.
- **Run history** в меню «⋯» справа от кнопки Autopilot: экран со списком run-ов, ограниченным этим Epic-ом, на его
  самом новом run-е. Пункт есть всегда, в том числе на экране только для чтения. Epic, у которого все Ticket-ы done,
  не рисует кнопку Autopilot, но всё равно имеет «⋯» с этим пунктом, когда у него есть прошлые run-ы, и с **Code story**, когда она у него есть.
- **Open Run history** в Command palette: экран на самом новом run-е активного Project-а.
- **Run history of <epic>** на вкладке Work в Epic overview: список run-ов, ограниченный этим Epic-ом.
- **Open Run** панели Work track: экран на этом run-е.

Над экраном стоит переключатель `Run history | Work track` вида Runs ([Work track](work-track.md)). Project
показывает Run history, пока для него не выбран Work track. Тогда, пока приложение работает, вид показывает для
этого Project-а Work track. **Open Run history** в Command palette всегда показывает Run history и снова делает его
выбором Project-а. Toast остановки, **History**, **Run history** в «⋯» и **Open Run** панели Work track называют run
или Epic, поэтому тоже всегда показывают Run history.

**Esc** возвращает туда, откуда экран открыли, — в разговор Session (ту же Session), на Canvas или в другой вид, если
только его не забирает диалог, меню или текстовое поле. Если экран открыли из Command palette или из toast-а
остановленного Run-а, Esc возвращает на Canvas. Открытие другого Run-а с самого экрана не меняет, куда ведёт Esc. Выбор
другого Project-а в боковой панели тоже возвращает на Canvas.

Возврат на экран из вида, открытого поверх него (**← Run history** в Sequence, Esc из Code story), снова подхватывает run:
всё, что за это время изменилось, уже на экране, живой run продолжает меняться, а выбранный span, открытые строки и
отрезок времени остаются. Если run больше нельзя прочитать, notice «The timeline stopped following the Run: <reason>»
стоит над шкалой времени, которая остаётся прежней.

#### Заголовок

В заголовке есть выбор run-ов Project-а, самые новые первыми, каждый — как местное время его старта и Epic, с `live` у
run-а, который ещё идёт. Run по очереди Epic-ов называет их по порядку, `worfy-faults → worfy-retry → worfy-guide`, не
больше трёх, а остальные — `+N`. При открытии из меню Epic-а в списке run-ы, в чьей очереди есть этот Epic, а chip
говорит `Epic filter: <epic>`. Затем идут факты выбранного run-а:

- Epic (`Epics` и очередь для run-а по нескольким Epic-ам, все они — в tooltip), старт и конец (`now`, пока run идёт)
  по местному времени и длительность;
- как он остановился: `running`, `stopped: <reason>` или `no stop in the Journal`, когда journal просто обрывается:
  приложение ушло (выход, Update, выключение, падение), и run так и не продолжили. Run, который продолжили после такого
  перезапуска, — это один run, в том же journal-е под тем же id, с ожиданием `restart` внутри (дорожка **Waits**, ниже),
  и он говорит, как остановился, в своём настоящем конце.
  Остановка из-за блокировки или сбоя показана цветом проблемы. Run, который ждал своего Orchestrator-а, говорит это
  словами: `start-cancelled: cancelled while it waited for the Orchestrator`; так же и run, которому отказали тогда или
  при старте, `start-refused: the Run was refused: <why>`, с причиной из journal, и очередь, последний Epic которой ждёт
  владельца: `waits-owner: the last Epic of the queue waits for the owner`, это блокировка;
- число Wave и Ticket-ы `done`, `blocked` и `cut-off`. `blocked` и `cut-off` считаются только после остановки run-а:
  пока он идёт, Ticket, который не `done`, в том числе заблокированный, считается `not done yet`. После остановки
  Ticket-ы, не попавшие ни в одну из этих трёх групп, считаются `stopped`. Ticket, который открыли снова после `done`,
  не `done`: его строка проходит через каждую Wave, где над ним работали, а оставшийся в конце открытым подписан
  `opened again after it was done` или своей блокировкой;
- `Retries`: попытки агентов, CI run-ов, gate run-ов и скриптов начиная с `#2`. Это повторы работы, а не возвраты
  Ticket-а на более раннюю Stage: возвраты — дуги его ряда Stages в [панели подробностей](#панель-подробностей);
- режим Run, `Mode Budget-aware`, и прогноз Epic-а рядом с долей недели, которую run занял на деле:
  `Forecast 18–31% · actual 24%`. Что пишет каждая часть, когда она неизвестна, — на странице
  [Run planning](run-planning.md). Режим виден всегда, когда journal его называет; прогноз и факт — только при строке
  `forecast` в journal;
- `Started by`: `the Autopilot button`, `a command in a chat` или `a Session (autopilot_start)`. Последнее
  стоит у любого run-а, который запустил инструмент `autopilot_start`, чей бы агент Session его ни вызвал. В journal,
  записанном до того, как это стали записывать, такой строки нет.

#### Сводка

Под заголовком три группы говорят, на что ушло время:

- **Longest Stages by self time**: три карточки. Self time (собственное время) — длительность минус время span-ов
  внутри. Клик по карточке выбирает этот Stage на шкале времени и открывает строки над ним.
- **Work inside Stages (summed; parallel)**: время implementer-ов, verifier-ов, других агентов, CI run-ов, gate run-ов и
  скриптов, каждое просуммировано по его span-ам, с их числом. Параллельная работа складывается, поэтому сумма может
  превысить длину run-а.
- **Waits by cause**: итог каждой причины и его доля в run-е. Причина `background tasks` считает только время, когда
  никакая работа run-а не идёт, и говорит `without work`: её итог короче её полос на дорожке Wait.

#### Куда ушли Limits

Под сводкой блок **Where the Limits went** говорит, какую долю 7-дневного окна Limits занял run и на что. Каждое число —
оценка по токенам transcript-ов этой Machine и несёт `≈`. Заголовок называет долю недели, от которой посчитана оценка:
`estimate from tokens at this window’s rate (week at 58%)`.

- **Итог**: `≈22% of the week by tokens · actual 24% (journal)`. Факт — собственная доля journal-а run-а, как в
  заголовке: `actual: unknown`, когда ни одна Wave не дала замера, и tooltip с числом Wave, которые он считает, когда
  какая-то законченная Wave в него не вошла. У run-а, который ещё идёт, есть оценка, а факта пока нет.
- **Not counted (journal − estimate)**: факт минус оценка, может быть отрицательным. Tooltip называет то, чего
  transcript-ы этой Machine не видят: другие Machine, claude.ai, Live summary, Terminal AI. Строка видна, только когда
  факт посчитал каждую Wave run-а.
- **Без оценки** (неделя использована меньше чем на 5 %, её доля или сброс неизвестны, или ничто ничего не весит) итог
  показывает токены и `not enough data yet` с причиной, например `the week is at 2%`, и ни одна строка не показывает
  долю. Run на Codex показывает свои токены и не показывает долю недели: никогда `Not counted`, никаких долларов API и
  никаких слов о доле окна или `not enough data yet` — ответ Codex ничего не весит в окне Claude.
- **Вкладки** Tickets, Roles, Rounds, Models и Cache losses: строка на Ticket (Orchestrator — строка своего Epic-а),
  роль, раунд (первый проход или rework по его причине), модель и причину потери prompt cache, у каждой — доля, токены и
  часть контекста, прочитанная из кэша. У run-а на Claude доллары API строки — только в её tooltip, как
  `API-equivalent`. Под Roles подсказка говорит, что меняет Eco mode, со ссылкой, которая открывает меню Modes
  Orchestrator-а. Под Rounds у каждого Ticket-а с rework перечислены его попытки `#2`, `#3`; клик выбирает эту попытку
  на шкале времени. Ниже у каждого Ticket-а, который возвращался на более раннюю Stage, — его ряд Stages с дугами, как
  в [панели подробностей](#панель-подробностей).

Блок читается, когда run открывают, и снова, когда run на экране останавливается, а не на каждое изменение живого
run-а. Если ledger не прочитать, блок говорит это с причиной. Как считается оценка и чего она не видит — [Limits
ledger](limits-ledger.md).

#### Шкала времени

Над деревом стоят элементы управления: **Fit** (весь run; следует за концом живого run-а), **Zoom out** (вдвое больший
отрезок на экране), **Expand all**, **Collapse** (открытыми остаются только run и его Wave-ы), поле фильтра и
**Problems only**.

Под ними — ось времени с мини-картой всего run-а. Чтобы приблизить, протяните мышью вдоль оси или вдоль мини-карты либо
используйте Ctrl или Cmd с колесом вокруг указателя. Shift с колесом сдвигает отрезок. Простое колесо прокручивает
строки. Самый узкий отрезок — одна минута. Время на оси местное.

Строки, сверху вниз:

1. Дорожка **Waits**: ожидания run-а, по полосе на каждое, названные по причине: `Limits`, `Limits budget`, `Start window`,
   `Background tasks`, `Gate queue`, `Other Machine`, `Retry after an API error` (от `turn-retry` до `resumed` или до
   `limits-hit`, который его сменяет; сюда же входит ожидание после временного 429 от API, с причиной `rate limited`)
   или `Orchestrator busy` (run, принятый, пока Orchestrator был занят, от
   `orchestrator-busy` до `orchestrator-free` или до остановки run-а, отменённого во время ожидания; его причина —
   `turn`, `N queued` и task-и Orchestrator-а по имени) или `restart (<cause>)`: worfy ушёл из-под run-а, который потом
   продолжили, от `run-suspended` (после падения, которое его не пишет, — от последней строки journal-а перед ним) до
   `run-continued`, а причина — то, после чего пошёл дальше `run-continued`: `quit`, `update`, `shutdown` или `crash`; её
   подпись — `restart (update) · 3m 00s`. Продолжение, в котором отказали (`continue-refused`), начинает ещё одно такое
   ожидание, до следующего `run-continued`. Wave в работе обрезается там, где начался перезапуск; ожидания background
   task-ов, занятого Orchestrator-а и gate queue тоже кончаются там, а ожидание Limits, Start window, budget или повтора
   идёт сквозь него. В Waits by cause это `restart`. Journal, записанный до того, как перезапуск стали продолжать (выход
   писал `run-stopped` `app-quit`), читается как остановленный run без ожидания `restart`. Tooltip полосы `Start window` называет её причину:
   `outside, until <time>` или `wave-too-long, until <time>`, когда следующая Wave не закончилась бы внутри окна.
   Время `until` у ожидания — местное, как и остальное время на экране, в tooltip и в панели деталей.
2. Дорожка **Orchestrator**: turn-ы Orchestrator-а. Turn связан с Ticket-ами, которых он касался, и не вложен в них.
   Отметка `i` стоит за каждый отклонённый диалог и за каждый раз, когда вмешался человек, в том числе за `Start now`
   ждущего run-а. Запрос, на который Auto-approval ответил в Shadow, On или All, — это строка `auto-approval`, а не
   отклонённый диалог, и отметки у него нет.
3. Дерево: Run → Wave → Ticket → Stage → работа. Работа — это агент (implementer, verifier или другой), CI run, gate run
   или скрипт. Ticket, который прошёл через несколько Wave, — одна строка под Wave, в которой он начался, с одной частью
   на каждую Wave и промежутком между ними. В run-е по очереди Epic-ов каждый Epic считает свои Wave-ы с 1, поэтому
   Wave называется вместе со своим Epic-ом, `Wave 1 · worfy-retry`; у двух Epic-ов может быть один номер Ticket-а,
   поэтому и Ticket называется вместе с Epic-ом, `Ticket worfy-retry/01`. Отметка `i` в строке run-а стоит за старт
   каждого следующего Epic-а (`Epic 2/3: worfy-retry`) и за Epic, который run пропустил (`Epic worfy-retry skipped:
   waits for the owner`, `runs elsewhere` или `no Tickets found: was the Epic renamed or removed?`).

Сначала открыты run, его Wave-ы и Ticket-ы и дорожка Waits. У строки есть `▸` или `▾`, точка цвета её вида, её имя и её
исход словами, когда он не `ok`. Свёрнутая строка рисует своих детей тонкими полосами под своей полосой. Подпись полосы
стоит целиком внутри полосы или справа от её конца, но никогда поверх другой полосы строки. Когда места нет ни там, ни
там, подпись не рисуется, и её показывает tooltip полосы.

Что показывают полосы:

| На экране | Значение |
|---|---|
| `#2` на полосе и в её строке | Повтор (retry): implementer, отправленный обратно после REJECTED от verifier-а, узкий круг исправления, агент, запущенный снова после ошибки Session, CI run заново. Выбор повтора обводит пунктиром span, который его вызвал. |
| Красный `!` в строке Ticket-а | Блокировка, с её `Blocked reason:` и `Waits:`. Строка заштрихована серым с этого места, пока блокировку не снимут или run не кончится. |
| Зубчатый, угасающий конец | Оборван (cut off): у span-а нет конца ни в одном источнике, поэтому он кончается на последнем событии о нём. |
| Серая штриховка и подпись | Источника подробностей больше нет: `transcript deleted`, `gate logs deleted (kept 31 days)`, `GitHub did not answer` или `branch deleted`. |
| Одна полоса Stage с несколькими именами | Ни один источник не отмечает границ между этими Stage-ами; в заметке span-а стоит `no boundary in sources`. |

Шаг, о котором не говорит ни journal, ни другой источник, не происходил, и полосы у него нет.

Выбор Wait или turn-а Orchestrator-а подсвечивает строки его Ticket-ов.

#### Фильтр и Problems only

Поле фильтра принимает Ticket (`07`, `Ticket 7` или `worfy-pipeline/07`), агента (его имя, например `verify-05`, или
начало его id), PR (`#460`, `PR 460`, `460`) или слово из причины или из причины ожидания (`rejected`, `background`).
Одни цифры совпадают с номером Ticket-а или PR, но никогда с частью sha, id агента или причины. Имя Epic-а run-а
(`worfy-pipeline`) оставляет span-ы Ticket-ов этого Epic-а, но не Epic-а, чьё имя с него начинается.

**Problems only** оставляет сбои (`failed`, `rejected`, `blocked`, `stopped`, `cut-off`), повторы, Ticket-ы с отметкой
блокировки и каждое ожидание. Сам run никогда не считается. Ticket, который run оставил незаконченным, становится
`stopped` только после остановки run-а: пока run идёт, у такого Ticket-а нет исхода, и он не считается проблемой.

Фильтр и Problems only работают вместе. Строки над оставленным span-ом остаются как путь к нему. Под фильтром открыта
каждая строка, а строка, закрытая под ним, открывается снова при следующем фильтре. У каждого run-а свой фильтр.

#### Панель подробностей

Клик по полосе или строке открывает внизу панель с тремя вкладками:

- **Overview**: вид, старт, конец, длительность, self time, исход, попытка (со ссылкой на span, который повтор
  повторяет), причина, путь в дереве, заметка span-а, а для Ticket-а — его блокировки. Под ними у Ticket-а — его ряд
  Stages: Stages, до которых он дошёл в этом run-е, в ряд, у каждой — время (`≈`, когда граница — время commit-а из git
  или span покрывает Stages, которые источники не разделяют) и попытки `×N`. Stages стоят в том порядке, в каком Ticket
  проходил их вперёд, то есть в порядке Pipeline-а; Stage, куда он впервые попал возвратом, стоит перед Stage, откуда
  он вернулся, и перед любой Stage, чей вид идёт после её вида в списке видов Stage (`STAGE_KINDS`; у check-а места там
  нет). Stage, на которой он стоял последней, — в цветах working и со словом `now` (живой run) или `last`; у Ticket-а,
  дошедшего до Done, такой нет. Каждый возврат на более раннюю Stage считается на одной дуге на пару «откуда → куда» под
  рядом. Дуга приходит в Stage, куда Ticket вернулся: вердикт Gate или неудачная отметка возвращают Ticket на
  Implementing, даже если он ушёл с Implementing в ту же секунду; такая Stage, где он не провёл времени, получает
  коробку без времени. Под дугами строка на каждую дугу называет причины: `Gate REJECTED`, `Gate NARROW` (так же и для
  статуса `review`, согласного с Gate), имя отметки, например `check/windows`, `new commit · reason unknown`, когда
  head сменился, и `reason unknown`, когда нет. У Ticket-а, который ни разу не возвращался, дуг нет, а есть строка
  `No returns to an earlier Stage.` Ряд строится из Stage spans run-а, которые уже на экране: открытие ничего не
  читает. Stages и причины — текст для screen reader-а, дуги — картинка.
- **Links**: PR и commit, transcript, Ticket-ы, вердикт, id агента и id Session — те из них, что есть у span-а. PR и
  commit открываются в системном браузере, на странице репозитория, которую называет remote `origin` Project-а, на
  хосте этого remote или на том, который стоит за его ssh alias ([Projects](projects.md)). Без такого remote они — простой текст, и их tooltip говорит почему. Transcript открывается там,
  где worfy его уже показывает, только для чтения из файла: transcript агента — в view Subagent-а, transcript
  Orchestrator-а — в Session view. У turn-а Orchestrator-а и у агента есть ещё **Open in Sequence**: Session
  Orchestrator-а в её виде Sequence ([Transcripts and usage](transcripts-and-usage.md)), на ходе, в который попадает
  начало span-а, с прокруткой к разделу, где лежит это начало, и с его подсветкой; **← Run history** там возвращает на
  этот экран. Ticket выбирает свою строку.
- **Source**: откуда взяты старт и конец (journal Autopilot-а, transcript, GitHub, gate log, файл отметок Harness, git)
  и что ограничивает источник, например gate run, на который целиком ответил зелёный кэш и который поэтому не оставляет
  log-а.

#### Блок Auto-approval

Под панелью подробностей, что бы ни было выбрано, run с решениями Auto-approval показывает блок **Auto-approval**. У
run-а без них (Off или ни одного запроса) блока нет. В блоке:

- счётчики каждого режима, в котором у run-а есть решения: `On: allow · deny · park · hard-deny`, а для Shadow —
  `would-allow · would-deny · would-park · hard-deny`. All показывает `allow`, а `deny`, `park` и `hard-deny` — только когда
  они были: вопрос или план и при All идёт к policy. Запрос, чей park закончился (`park-answered`, `park-expired`),
  есть в списке, но второй раз не считается;
- при решении Shadow в run-е — `Shadow: N decisions so far`: решения Shadow всех run-ов Project-а, чтобы владелец мог
  понять, когда список `would-allow` достаточно длинный, чтобы переключиться на On;
- список строк `auto-approval` run-а в порядке journal, в том числе тех, что после остановки: время, исход, rule, tool
  с Subagent-ом, который спрашивал, цели и команда. Команда и цели — такие, какими их хранит journal, сокращённые и с
  секретами в виде `***`; ничего не читается заново.

Когда список длинный, блок прокручивается сам по себе. Linked machine видит такой же блок.

#### Блок Guard

Run, в котором guard hook Harness-а отказал вызову, показывает в заголовке `Guard · N refused` после причины остановки,
а под панелью подробностей — блок **Guard**. У run-а без отказов нет ни того, ни другого. Блок перечисляет строки
`guard-deny` journal-а run-а по времени:

- **Time** — когда guard отказал, по местному времени;
- **Who** — Subagent, сделавший вызов, с его Ticket-ом, если guard его знал, или `Orchestrator` для главной Session;
- **Rule** — правило guard-а словами, например `merge outside land`; id правила — в tooltip. Правило, для которого
  у этой сборки нет слов, показано своим id — так старый journal показывает правила убранных путей проверки
  (`verification-path`);
- **Command** — команда, как её хранит journal, сокращённая и с секретами в виде `***`, или tool для правки.

worfy даёт каждой Session, которую запускает, на Claude Code и на Codex, переменную `WORFY_GUARD_LOG`: по файлу на
Session в папке данных (`guard-log/<id>.jsonl`), куда guard дописывает строку на каждый отказ. Autopilot run читает
файл своей Session в конце каждого хода и один раз, когда отпускает Session, и пишет в свой journal отказы, сделанные с
тех пор, как он взял Session. У Session, которую запустил не worfy, такого файла нет, и её отказов в Run history нет.

#### Живой run

Экран может быть открыт, пока run идёт. Шкала времени следует за ним: она вычисляется заново не чаще раза в 5 секунд,
когда вырос journal или transcript (run на Codex: см. [Run на Codex](#how-it-works)), а GitHub спрашивается не чаще
раза в минуту. Линия отмечает текущий момент, span, который ещё идёт, тянется до неё со словом `running`, а агент, чьего
transcript-а ещё нет, говорит `transcript not found yet`. Когда run на экране останавливается, заголовок и список
говорят об этом при следующем изменении. За run-ом без остановки в journal, который открыт на экране, когда Autopilot
продолжает его после перезапуска, экран снова следит сам.

Если повторное вычисление не удалось, notice говорит «The timeline stopped following the Run» и называет причину. Шкала
времени на экране остаётся последней вычисленной. Повторное открытие run-а делает новую попытку.

#### GitHub

Для Project-а, чьи Ticket-ы кончаются PR, факты о PR, CI и merge берутся из GitHub с аккаунтом Profile-а. Когда `gh`
падает, над сводкой стоит строка «GitHub did not answer», полосы PR и CI несут ту же подпись, а шкала времени строится
из локальных источников. PR из чужого fork-а, ветка которого называется как ветка Ticket-а, не берётся вместе с CI тех
commit-ов, которые есть только в нём, если его не называет строка `PR:` этого Ticket-а. Пока gh ни разу не сказал, под каким
аккаунтом он запущен, свой fork не отличить от чужого. Тогда подпись «GitHub did not answer» стоит только у Ticket-а, на ветке
которого нет другого PR, с причиной от gh в **Source note** его полосы CI, а у остальных Ticket-ов факты остаются; если открыть
Run ещё раз, worfy спросит снова ([Gate и GitHub](gate-and-github.md)). **Retry** сразу спрашивает GitHub. Project в Silent mode или с `local-green` GitHub не
спрашивает: его вердикты и merge-и берутся из файла отметок и git.

Когда Profile не удалось прочитать, его аккаунт неизвестен, и `gh` не запускается под другим: на том же месте стоит та же
строка, с этой причиной. **Retry** читает Profile снова; открытый живой run перечитывает его сам, не чаще раза в минуту.

#### Что хранится и сколько

Run history не хранит копий. Run живёт, пока живут его источники:

| Источник | Хранится |
|---|---|
| Journal Autopilot-а | worfy никогда его не чистит, поэтому каркас каждого run-а остаётся: его Wave-ы, ожидания, статусы Ticket-ов и остановка. |
| Файлы guard-а (`guard-log/<id>.jsonl` в папке данных) | worfy их никогда не чистит. Блок Guard читает journal, а не эти файлы: отказ есть в нём, как только run его скопировал. |
| Transcript-ы | Пока их хранит Claude Code: `cleanupPeriodDays` в его настройках, по умолчанию 30 дней. Текущий Month в [Work track](work-track.md) уходит назад не больше чем на 31 день, поэтому значение 35 или больше сохраняет его целиком; более раннему Month нужно больше. |
| Gate log-и | Запись каждого gate run-а (`timings.json`) — 31 день. Папка run-а, потерявшая запись, тоже помечается. |
| GitHub | Не чистится. |

Подробность, чьего источника больше нет, показывается серой штриховкой с подписью этого источника. Строки journal,
которые не являются JSON или имеют неизвестный вид, пропускаются, а сноска их считает.

#### На Linked machine

Окно на Linked machine открывает Run history Project-а этой Machine, пока включено «Linked machines can work with my
Projects». Run-ы читаются на той Machine, где они шли. Открытие и Retry только читают, поэтому доступа только для
чтения достаточно. Open in Sequence хода там не показывает: ход Session по link не читается
([Transcripts and usage](transcripts-and-usage.md)). В словах агента, tool-а или человека в run-е там стоят
placeholder-ы вместо значений, которые скрывает Masking ([Masking](masking.md)). Placeholder означает одно значение во всём
открытом run-е: если две его Session назвали так два разных значения, у пришедшего позже номер там не тот, что в его чате.
Placeholder, который агент написал сам в тексте неизвестной Session, остаётся как есть и может совпасть с именем значения другой Session.

### How it works

**Это view, а не хранилище.** Шкала времени вычисляется из источников каждый раз, когда run открывают. worfy не пишет
индекса span-ов и ничего не копирует на потом
([ADR-0002](../../adr/0002-worfy-is-a-view-over-the-workflow.md),
[ADR-0005](../../adr/0005-worfy-own-state-inventory.md)). Id run-а из journal связывает источники между собой. PR и
commit-ы находятся по ветке Ticket-а и по sha; в них ничего не вписывается.

**Что даёт каждый источник.**

| Источник | Даёт |
|---|---|
| Journal Autopilot-а | Run и его Wave-ы, ожидания Limits, budget, background task-ов и gate queue, повтора после ошибки API, занятого Orchestrator-а и перезапуска (`run-suspended`, `run-continued`), Epic-и очереди и их старты, статусы Ticket-ов (`ticket-status`), узкий круг исправления, ошибки Session, отклонённые диалоги, действия человека, остановку. |
| Transcript Orchestrator-а | Его turn-ы, вызовы `Agent` и вызовы `SendMessage`, которые возобновляют агента, task-notification-ы. На Codex: запуски агентов, `send_message` и `followup_task`, а также концы Subagent-ов. |
| Transcript-ы Subagent-ов | Старт, конец и исход каждого агента. |
| GitHub | Открытие PR и его новые head-ы, CI run-ы и их повторы, комментарии с вердиктами, отметки агентов на head, merge и label cross-machine gate (ожидание `Other Machine`). |
| Gate log-и | Каждый gate run: его время, исход, head, worktree и шаги. |
| Файл отметок и git | Для Ticket-ов без PR: отметки, commit-ы `gate:` у `local-green`, новые head-ы и локальный merge в main branch. Это локальная ветка, которую называет `worktree.base` Profile-а, без своего remote (`origin/main`, `upstream/main`), если только нет локальной ветки с таким полным именем; если Profile её не называет — `main`, иначе ветка, на которую указывает HEAD remote-а, иначе `master`. |

Journal — это каркас. Две его строки существуют ради Run history: `ticket-status`, потому что файл Ticket-а хранит
только его текущий статус, и `gate-queue-finished`, конец turn-а «Process gate queue». Три необязательных поля тоже ему
помогают: `wave-started.session` называет transcript Orchestrator-а, в который ушла Wave, а `run-started.by` и
`run-started.tickets` говорят, кто запустил run и по каким Ticket-ам. Страница [Autopilot](autopilot.md#файл-journal)
перечисляет строки. Harness ничего не пишет в journal, и gate ради него не меняется
([ADR-0092](../../adr/0092-run-history.md)).

**Какой transcript принадлежит Wave.** Его называет `wave-started.session`. В journal без этого поля есть текст Wave, и
берётся Session, чей prompt с этим текстом лежит ближе всего к старту Wave. Prompt ищется только рядом со стартом
Wave: записи transcript-а идут по порядку своего времени, поэтому место находится делением файла пополам, и читаются
записи от часа до старта до часа после него, а не весь transcript. Prompt, чья запись выбилась из этого порядка больше
чем на час, может не найтись. Journal без того и другого или файл,
которого больше нет, дают подпись `transcript deleted`. Transcript принадлежит Project-у, когда папка, которую называют
его записи, лежит в корне Project-а; имя папки самого transcript-а здесь не решает.

**Run на Codex.** Когда `run-started.vendor` равен `codex`, transcript-ы читаются через историю драйвера Codex, а не из
домашней папки Claude: `wave-started.session` называет thread Codex-а у Orchestrator-а, и собственный thread каждого
Subagent-а тоже читается. Span агента начинается, когда агента запускают (`spawn_agent`), и кончается, когда его thread
сообщает, что он закончил. `send_message` или `followup_task` агенту, который уже закончил, начинает его следующий span
(`#2`). Агент Codex-а может называться `impl_NN`; такое имя называет его Ticket так же, как `impl-NN`. Wave, чей thread
Codex не может прочитать, даёт `transcript deleted`. Journal без `vendor` — это run Claude. Каждое чтение thread-а может
запустить процесс Codex, по одному thread-у за раз. Thread-ы run-а на Codex читаются целиком при каждом повторном
вычислении, потому что историю Codex пока не дочитывают с места, где остановилось прошлое чтение. Рост thread-а не
заставляет живой run на Codex вычисляться заново; это делают рост его journal и новый ответ GitHub, как для любого
run-а.

**Какому Ticket-у принадлежит работа.** Ticket агента берётся из его имени (`impl-NN`, `verify-NN`), иначе из его
описания, ветки или пути Ticket-а в его prompt. В run-е по очереди Epic-ов Ticket выбирает Epic в ветке или в пути, а
одинокий номер, общий для двух Epic-ов, не называет ни один из них. Агент без названного Ticket-а, работающий в worktree
агента какого-то Ticket-а, получает этот Ticket; любой другой принадлежит run-у. Gate run принадлежит Ticket-у по head
его PR, а без PR — по своему worktree.

**Span-ы.** У span-а есть вид, старт, конец или его отсутствие, исход, причина, попытка, ссылки и источники его старта
и конца. Виды фиксированы: run, wave, ticket, stage, agent, ci, gate, script, wait и orchestrator turn. Ожидание,
повтор и каждый исход, кроме `ok`, несут причину. Span агента — один отрезок активной работы, от вызова `Agent` или
возобновляющего `SendMessage` до его отчёта, а не вся жизнь его Session.

**Stage-ы вычисляются.** Stage не хранится
([ADR-0067](../../adr/0067-pipeline-in-profile-and-sha-bound-agent-marks.md)). На каждом событии источника Stage
Ticket-а вычисляется по фактам, известным к этому событию, по тем же правилам, что и доска на странице
[Workflow](workflow.md). Событие — это граница: claim, открытие PR, старт и конец CI, вердикт или отметка, merge,
`done`. Без события границы нет. Та же функция Stage spans (`stagesOf`) строит путь любого Ticket-а вне run-а, целиком,
по `↺N` на карточке ([Workflow](workflow.md#pipeline)); ряд Stages Ticket-а здесь берётся из уже посчитанных span-ов
run-а, поэтому кончается вместе с run-ом и ничего нового не читает.

**Блокировка — отметка, повтор — span.** Блокировка не span: это отметка в строке Ticket-а, которая длится, пока её не
снимут или run не кончится. Повтор — новый span того же вида со следующим номером попытки, связанный со span-ом,
который его вызвал.

**Self time** — длительность минус объединение интервалов span-ов внутри, а не их сумма, потому что дети идут
параллельно. То, что случилось после конца run-а, например merge вручную на следующий день, частью run-а не является.

**Живая шкала времени.** Пока окно держит открытым живой run, main каждые 5 секунд смотрит, вырос ли journal или
transcript run-а, и вычисляет заново только тогда, а для GitHub — раз в минуту: он хранит свой ответ столько же, как
это делают badge-и PR. Когда нового нет, ни один файл не читается и окну ничего не уходит. На открытый run, который не
идёт и не имеет `run-stopped`, смотрит тот же таймер: шкала вычисляется заново, как только вырос его journal или Autopilot
работает над его Epic-ом и это самый новый run Project-а.

- Transcript-ы дочитываются в worker thread-е индекса transcript-ов ([Limits ledger](limits-ledger.md)) одним
  чтением, общим с Limits ledger: каждый файл дочитывается с места, где остановилось прошлое чтение, и разбор берёт
  только новые строки. Файл открывается снова, только когда файловая система сообщила об изменении; потерянное событие
  ловится в пределах минуты. Run с Wave, которая не называет Session, тоже дочитывается. Journal разбирается дальше с
  последней строки, запись gate run-а читается один раз, а journal-ы других run-ов заново не читаются.
- Тот же worker строит шкалу времени и сводку из фактов всех источников и отвечает тем, что изменилось на шкале: span-ы,
  новые или изменённые (span, который ещё идёт, тянется до текущего момента, поэтому он среди них). Вся шкала
  вычисляется заново из сохранённых фактов; ограничено только чтение — новыми строками. Окно получает изменения
  (`runs.patched`) и номер вида, который они меняют; окно, у которого другой вид, открывает run заново. Окно более
  старого worfy получает весь вид (`runs.changed`), так же как и каждое окно после перезапуска worker-а.
- К остановившемуся worker-у обращаются ещё раз; если и это не удалось, следующий шаг, через 5 секунд, спрашивает
  снова. Так же и тогда, когда worker работает, но не ответил за 5 минут. Если worker вообще не может запуститься, индекс работает в main process, и шкала строится там.
- Thread-ы run-а на Codex читаются целиком в main process: см. «Run на Codex» выше.
- Оконченный run читается целиком, один раз на вычисление, и нигде не хранится. Во время чтения от каждого transcript-а
  в памяти только то, что нужно шкале времени, никогда не весь файл. То, что хранилось для живого run-а,
  уходит, когда он останавливается и когда ни одно окно не держит его открытым.

### Implementation

#### Модули

| Путь | Что в нём |
|---|---|
| `src/shared/flight-recorder/facts.ts` | Контракт между reader-ами и моделью: факты run-а, виды span-ов, исходы, причины ожиданий, источники и подписи потерянного источника, а также какой reader заполняет каждое поле. |
| `src/shared/flight-recorder/spans.ts` | `buildTimeline`: span-ы, дерево, Stage-ы, отметки блокировок, повторы, оборванные span-ы. Чистые функции. |
| `src/shared/flight-recorder/summary.ts` | Self time и сводка: самые длинные Stage-ы, работа по подвидам, ожидания по причинам. Чистые функции. |
| `src/shared/flight-recorder/from-journal.ts` | Факты journal Autopilot-а. |
| `src/shared/flight-recorder/from-transcript.ts` | Факты transcript-ов: агенты, попытки, turn-ы Orchestrator-а; для живого run-а transcript читается по частям. |
| `src/shared/flight-recorder/from-github.ts` | Факты GitHub: PR, CI run-ы, вердикты, отметки, merge-и, ожидание `other-machine`. |
| `src/shared/flight-recorder/from-gate.ts` | Факты gate log-а и commit-ов `gate:`. |
| `src/shared/flight-recorder/journal-walk.mjs`, `src/shared/flight-recorder/pr-facts.mjs` | Разбор journal и PR, общий со `scripts/critical-path.mjs`; простые модули с объявлениями типов. |
| `src/main/flight-recorder/service.ts` | Сервис: run-ы Project-а, шкала времени одного run-а из всех reader-ов, живое повторное вычисление и Retry. |
| `src/main/flight-recorder/journal-tail.ts` | Journal открытого run-а, разобранный дальше с последней строки. |
| `src/main/flight-recorder/run-timelines.ts` | Шкала времени и сводка run-а, построенные там, где читаются его transcript-ы (в worker-е индекса transcript-ов), и что изменилось у живого run-а. |
| `src/main/usage/run-reads.ts` | Transcript-ы run-а, как их читает worker: одно чтение живого run-а для шкалы времени и для Limits ledger. |
| `src/main/flight-recorder/tail-lines.ts` | Строки transcript-ов живого run-а, дочитанные с прошлого чтения. |
| `src/main/flight-recorder/wave-prompts.ts` | Когда отправлен prompt Wave, которая не называет Session: поиск рядом со стартом Wave. |
| `src/main/flight-recorder/transcripts.ts` | Находит и читает transcript-ы Orchestrator-а и Subagent-ов run-а; для run-а на Codex — его thread-ы через часть драйвера Codex, отвечающую за историю. |
| `src/main/vendors/codex/history.ts` | Thread Codex-а в виде записей transcript-а, со стартами и концами Subagent-ов как событиями `subagent`. |
| `src/main/flight-recorder/github.ts` | Спрашивает `gh`, не чаще раза в минуту, и страницу репозитория по remote `origin`. |
| `src/main/flight-recorder/gate-logs.ts` | Читает gate log-и в домашней папке Harness. |
| `src/main/flight-recorder/local-verdicts.ts` | Файл отметок и git для Ticket-ов без PR. |
| `src/main/flight-recorder/worktree-path.ts` | Единая форма пути worktree, которую передаёт каждый reader. |
| `src/shared/flight-recorder/patch.ts` | Что изменилось между двумя шкалами времени и как получить вторую из первой. Чистые функции. |
| `src/main/ipc/runs.ts`, `src/shared/ipc/runs.ts` | Каналы IPC `runs`, форма view run-а и форма его изменения. |
| `src/renderer/flight-recorder/RunsView.tsx` | Вид Runs: переключатель `Run history \| Work track`; Run history остаётся смонтированным, скрытым, под Work track. |
| `src/renderer/flight-recorder/RunHistoryView.tsx` | Экран: заголовок, notice-ы, сводка, шкала времени, панель; Esc. |
| `src/renderer/flight-recorder/Timeline.tsx` | Элементы управления, ось и мини-карта, масштаб, строки и полосы. |
| `src/renderer/flight-recorder/label-layout.ts` | Куда ставится подпись полосы. Чистые функции. |
| `src/renderer/flight-recorder/filter.ts` | Фильтр, Problems only, что подсвечивает выбор. Чистые функции. |
| `src/renderer/flight-recorder/DetailPanel.tsx` | Панель подробностей, notice GitHub и Retry, блок Auto-approval, блок Guard. |
| `src/renderer/flight-recorder/StageRow.tsx`, `src/renderer/flight-recorder/stage-row.css` | Ряд Stages Ticket-а с дугами, в панели подробностей и под Rounds. |
| `src/shared/flight-recorder/ticket-path.ts` | Путь Ticket-а; `stageRowOfTicket` строит ряд Stages с дугами Ticket-а run-а из его Stage spans. Чистые функции. |
| `src/shared/autopilot/guard-deny.ts`, `src/main/agent/guard-log.ts` | Строка log-а guard-а как строка journal `guard-deny`, слова его правил, счёт `Guard · N refused`; файл log-а Session и reader, который за ним следует. |
| `src/shared/autopilot/auto-approval-summary.ts` | Счётчики решений Auto-approval run-а и строка в чате Orchestrator-а в конце run-а. Чистые функции. |
| `src/renderer/flight-recorder/SummaryStrip.tsx` | Сводка. |
| `src/renderer/flight-recorder/LimitsBlock.tsx` | Блок Where the Limits went, над ledger-ом run-а из `ledger.read` (`src/shared/ipc/ledger.ts`, `src/main/usage/service.ts`). |
| `src/renderer/flight-recorder/store.ts` | Состояние экрана, ledger run-а и строки дерева. |
| `src/renderer/flight-recorder/stop-toast.ts` | Toast остановки. |
| `src/renderer/flight-recorder/open.ts` | `openRunHistory`, который вызывает каждый вход. |
| `src/renderer/canvas/actions/AutopilotAction.tsx` | «History» у строки состояния и «Run history» в «⋯». |
| `src/renderer/palette/commands.ts` | «Open Run history». |
| `src/renderer/shell/views.tsx` | **View button Runs**; `src/renderer/shell/ViewZone.tsx` рисует его в его зоне. |
| `src/renderer/theme/tokens.css` | Цвета `--span-*` обеих тем. |

#### Поток данных

1. Вход вызывает `openRunHistory`. Окно показывает view `history`, спрашивает `runs.list` о run-ах Project-а и
   `runs.open` о выбранном.
2. Сервис читает journal run-а из папки данных, затем transcript-ы, GitHub (только для Project-ов, чьи Ticket-ы
   кончаются PR), gate log-и, а для Ticket-ов без PR — файл отметок и git. Каждый reader передаёт факты;
   `buildTimeline` делает из них span-ы, а `summarize` — сводку. Строки `auto-approval` run-а попадают во view как
   есть; если среди них есть строка в Shadow, сервис ещё читает каждый journal Project-а ради
   `Shadow: N decisions so far`. Когда шкала времени готова, окно спрашивает `ledger.read` о ledger-е run-а, и снова —
   когда run на экране останавливается.
3. Пока run живой и окно его держит, сервис вычисляет заново при росте его файлов и шлёт то, что изменилось,
   `runs.patched`. `runs.close` отпускает run, когда окно показывает другой run или уходит из view; окно снова
   спрашивает `runs.open`, когда возвращается во view с этим run-ом.
4. `runs.retry` сразу спрашивает GitHub и отвечает новой шкалой времени.
5. Toast остановки приходит из `autopilot.changed`: остановленное состояние несёт id run-а и его счётчики.

#### Windows

В модели нет ветвлений по платформе. Journal лежит в папке данных в `%APPDATA%`, transcript-ы — в домашней папке Claude
в папке профиля пользователя, а gate log-и — в домашней папке Harness. Пути worktree сравниваются после `realpath`, с
`/` вместо `\` и в нижнем регистре на Windows, поэтому агент и gate run одного worktree совпадают. Время берётся только
изнутри файлов, никогда из времени изменения файла.

#### Test-ы

Эти test-ы не вызывают ни модель, ни GitHub: journal и transcript-ы — fixture-ы в `WORFY_DATA_DIR` и
`WORFY_CLAUDE_HOME`, а `gh` — подмена, которую называет `WORFY_GH`. Общая fixture — анонимизированный ночной run в
`test/fixtures/flight-recorder/night-run/`.

| Test | Что покрывает |
|---|---|
| `test/unit/flight-recorder-spans.test.ts` | Модель span-ов: дерево, Stage-ы, блокировки, повторы, оборванные span-ы, потерянные источники. |
| `test/unit/flight-recorder-summary.test.ts`, `test/unit/flight-recorder-summary-waits.test.ts` | Self time и сводку; ожидание background tasks без работы. |
| `test/unit/flight-recorder-journal.test.ts`, `test/unit/flight-recorder-transcript.test.ts`, `test/unit/flight-recorder-github.test.ts`, `test/unit/flight-recorder-gate.test.ts` | Факты каждого источника. |
| `test/unit/flight-recorder-sources.test.ts` | Разбор, общий со `scripts/critical-path.mjs`. |
| `test/unit/flight-recorder-view.test.tsx`, `test/unit/flight-recorder-detail.test.tsx` | Экран над ночным run-ом: заголовок, сводку, `#N`, блокировки, панель; изменения живого run-а; уход с экрана и возврат на него; ряд Stages Ticket-а с дугами в панели и под Rounds без вызова main. |
| `test/unit/ticket-path.test.ts` | Путь Ticket-а и ряд Stages, который дают Stage spans run-а: те же Stages, попытки и дуги, что у пути из тех же событий; порядок Pipeline-а и цель дуги, когда span-ы обрезаны или выброшены. |
| `test/unit/view-return.test.tsx` | Куда Esc возвращает с экрана — по тому, откуда его открыли. |
| `test/unit/flight-recorder-reason-words.test.tsx` | `until` в причине ожидания по местному времени, в фиксированном часовом поясе и в день перевода часов. |
| `test/unit/flight-recorder-filter.test.ts`, `test/unit/flight-recorder-label-layout.test.ts` | Фильтр и Problems only; место подписей. |
| `test/unit/flight-recorder-stop-toast.test.ts` | Toast остановки: один на run, последний на Project. |
| `test/unit/canvas-actions.test.tsx`, `test/unit/palette-commands.test.tsx` | «History», «Run history» в «⋯», «Open Run history». |
| `test/unit/toolbar-runs.test.tsx` | **View button Runs**: его место после Canvas, Session и Pipeline при раскладке, где все шесть в toolbar, Project, который он передаёт, нажатость на экране, неактивность без Project-а, его tooltip. |
| `test/unit/work-track-view.test.tsx` | Переключатель `Run history \| Work track`, который запоминается для каждого Project-а. |
| `test/contract/flight-recorder-service.test.ts` | Сервис над всеми reader-ами, живое повторное вычисление, Retry, решения Auto-approval run-а и решения Shadow Project-а на данный момент. |
| `test/contract/flight-recorder-live-steps.test.ts` | Шаги живого run-а: после 100 дописанных строк и после случайных изменений его файлов, в main process и через настоящий worker, вид тот же, что даёт чтение целиком; шаг без нового не открывает ни одного файла и ничего не шлёт; prompt Wave, которая не называет Session, найденный без чтения transcript-а целиком; worker, который умирает; потерянное событие; кто держит чтение run-а; journal, разбираемый по мере роста. |
| `test/unit/flight-recorder-patch.test.ts` | Изменения между двумя списками, шкалами времени и видами дают второй из первого. |
| `test/contract/main-thread-budget.test.ts` | Flight Recorder живого run-а тяжёлого пользователя в пределах бюджета main thread ([ADR-0116](../../adr/0116-main-thread-budget.md)). |
| `test/contract/flight-recorder-transcripts.test.ts`, `test/contract/flight-recorder-github.test.ts`, `test/contract/flight-recorder-gate-logs.test.ts` | Reader-ы в main. Test transcript-ов ещё читает run на Codex из поддельного app-server (`test/fixtures/codex-scripts/flight-recorder-run.jsonl`). |
| `test/contract/local-merge-main-branch.test.ts` | Локальный merge Ticket-а без PR в `master`, в run-е и в пути Ticket-а; main branch другого remote и Profile, который её не называет. |
| `test/unit/auto-approve-summary.test.ts` | Решения Auto-approval из journal, их счётчики, схема view, которая их сохраняет, и строка в чате в конце run-а. |
| `test/unit/guard-deny.test.ts` | Log guard-а над `test/fixtures/guard-log/refusals.jsonl` и над настоящим hook-ом, строка `guard-deny` и её факты, reader, файл log-а на Session. Run, который их пишет, покрывает `test/unit/autopilot-run.test.ts`. |
| `test/contract/runs-ipc.test.ts` | Каналы `runs`. |
| `test/contract/flight-recorder-night-returns.test.ts` | Ночной run над `test/e2e/night-returns.ts` — вариантом его ответов `gh`, где Ticket 07 вернулся дважды: в его ряду дуги REJECTED Gate-а и нового commit-а. |
| `test/e2e/flight-recorder.spec.ts`, `test/e2e/flight-recorder-detail.spec.ts` | Собранное приложение: экран, подписи, которые не пересекают ни одной полосы, панель, Retry, Problems only; ряд Stages Ticket-а с возвратами и без, в панели и под Rounds, с axe; Links → Open in Sequence на разделе turn-а Orchestrator-а и обратно. |
| `test/contract/agent-turn-run-history.test.ts` | Начало turn-а Orchestrator-а или агента ночного run-а попадает в тот раздел хода, прочитанного main, который подсвечивает вид Sequence. |
