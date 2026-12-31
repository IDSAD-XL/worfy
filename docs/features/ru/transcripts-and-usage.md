# Transcripts and usage

> Перевод [английской версии](../transcripts-and-usage.md), commit `same-pr`.

Четыре Feature вокруг [Session](sessions.md). **Transcript** — запись Session на экране. **Claude home** — то, что worfy читает
из собственной папки Claude Code. **Memory** — объём памяти собственных процессов worfy, а не память Claude. **Limits** — окна
подписки каждого [Vendor-а](vendors.md) в toolbar. Термины объяснены в [Concepts](concepts.md).

## Transcript

### Behaviour

**Строки.** Когда включён Detailed (см. «Compact и Detailed» ниже): prompt, текст Claude как markdown (streaming, пока он приходит; его ссылки выделены акцентным цветом и
открываются в браузере по умолчанию, как в [Projects](projects.md)), свёрнутый thinking, вызовы tools в одну строку с галочкой
или ошибкой, Subagent, hook, который что-то сказал (и Stop hook Codex, пока он работает), notice, result и error. Строка
показывает время: `HH:MM`, дату для другого дня (`Oct 4`) и год для другого года (`Dec 31 '25`). Полное время — в tooltip.
Собственные сообщения пользователя (prompt и slash command) стоят у правого края, справа от них «you» и время, а правая
сторона рамки — акцентного цвета; все остальные строки начинаются слева.

**Длинный Transcript.** Он открывается на последних 4 MB файла, а «Load earlier» добавляет более старые окна спереди. До 150 строк,
по счёту Detailed, рисуются все. Дальше рисуются только строки в зоне видимости и 1000 пикселей вокруг них, не больше 250. Renderer хранит 5000
последних live-событий Session.

**Прошлое и live.** View Session с transcript-ом показывает сначала файл, а за ним live-события, причём ни один ход не повторяется
дважды. Сообщение, которое Claude Code взял в уже идущий ход, есть в файле только как queued command, а не как сообщение
пользователя. Файл читается с ним как с prompt-ом пользователя, поэтому сообщение остаётся на экране, когда view читает эту
часть из файла: после перезапуска worfy или когда Autopilot снова запускает Orchestrator.

**Пока история читается.** Чат, который читается дольше 150 ms, показывает серые контуры сообщений внизу, где встанут
последние. Через 5 секунд поверх них появляются слова: «Still loading…», а в окне Linked machine с именем Studio — «Still
loading from Studio…». Когда строки приходят, конец чата остаётся на месте. «No messages yet» значит, что история прочитана и
пуста; если сообщений нет только в последней прочитанной части, там стоит «Load earlier». История, которая не
прочиталась, говорит почему, а «Retry» читает её снова. Чат, который уже показывали, сразу
открывается на последней копии, без контуров. Пока читается история уже работающей Session, её новые сообщения видны, а
над верхом чата стоит «Loading earlier…»; «Load earlier» во время чтения крутит то же маленькое кольцо. То же в чате
Subagent-а и Product Session, а в секции Assistant-а — пока не пришёл его экран. В скрытом окне и когда система просит
меньше движения, контуры не двигаются. Screen reader слышит одно сообщение, «Loading the messages…».

**Compact и Detailed.** Transcript открывается в виде Compact: всё, что агент делал между двумя сообщениями (thinking, вызовы
tools, hooks, «Added by Claude Code»), — одна строка значков по порядку. Слева время первого шага, справа число шагов и сколько
они заняли: `14 steps · 1 min 20 s`. Свой значок есть у чтения, правки, terminal, поиска, сети, skill, MCP, thinking, hook, текста
Claude Code и любого другого tool-а; шаги одного вида подряд делят один значок с числом, `×5`. Tooltip значка называет шаг, его
аргумент и длительность. Щелчок раскрывает шаг под строкой в том же виде, что и в Detailed, второй щелчок закрывает его;
стрелка в начале строки раскрывает все шаги. Когда значки не помещаются, более старые становятся `+38` в начале, и щелчок по нему тоже
раскрывает все шаги. С клавиатуры строка — одна остановка Tab: по ней ведут стрелки, Home и End, а Enter раскрывает. Find
(⌘F) и «Show in Transcript» раскрывают шаг, к которому переходят; «Show in Transcript» раскрывает и подсвечивает один этот шаг, даже
если его значок стоит за двадцать.

**Вызов и его hook-и.** Значок hook-а — молния. Вызов tool-а и hook-и, которые сработали для него, стоят в одной тонкой рамке:
hook-и до вызова, вызов, hook-и после него; hook-и тише вызова. Одинаковые вызовы подряд делят одну рамку и её числа.
Вызов без своего hook-а в рамку не попадает. Он стоит рядом, поэтому строка бывает на значок длиннее, чем без рамок. Если
несколько hook-ов до и после вызовов заняли бы ещё больше места, в рамке один значок на все hook-и, после вызовов. Файл transcript-а называет вызов
hook-а сам. Live-hook называет только tool, поэтому он относится к открытому вызову этого tool-а, а если агент сделал
несколько сразу — ко всем ним. Hook стоит сам по себе, если его вызов не известен точно: он не называет tool, вызовы стоят не рядом
или работает Subagent, у вызовов которого есть свои hook-и (служебная задача, например наблюдатель live-обновлений, не считается). Так же стоят hook-и не о вызове, например SessionStart и Stop, и все
hook-и Session Codex: их имя не называет tool. У упавшего шага и в рамке свой значок и свой цвет.

**Thinking.** Session Claude Code и чат Assistant-а просят краткое содержание размышлений (`showThinkingSummaries`): модели
начиная с Opus 4.7 сами его не присылают. Размышления это никому не включает. Блок без текста, как в старых
Transcript-ах, не показывается и не считается ни в Compact, ни в Detailed.

Команда в фоне держит мигающий значок, пока не кончится её задача, в том числе после хода, а tooltip вместо времени говорит
«running»; так же выглядит вызов без ответа, пока идёт его ход. У упавшего шага, а также у hook-а, который упал или
заблокировал (кодом выхода или ответом в JSON), значок цвета ошибки, а под значками — строка с именем и
началом ошибки: три последних, а на остальные — «N more failed». Сообщения, запросы разрешения, вопросы, карточки Subagent-ов,
итог хода и compaction остаются своими строками. Карточки Subagent-ов стоят вместе: удачный hook или текст
Claude Code между двумя из них уходит в строку перед карточками, а если её нет — в строку после них. Пока ход идёт, последняя
строка говорит рядом с последним значком, что агент делает сейчас и сколько времени; там же стоит «Move to background».

Кнопка «Detailed» в шапке рисует вместо этой строки отдельную строку на каждый шаг. Выбор хранится для каждой Session в local
storage окна и следует за Session на её новый id. Чат Product Session шагов не показывает, поэтому и кнопки в нём нет.

**Sequence.** Переключатель `Transcript | Sequence` в шапке Session view и read-only view, в том числе view Subagent-а,
показывает один ход как sequence diagram вместо лога; пока он показан, «Detailed» скрыт. В окне размера по умолчанию
переключатель показывает свои иконки, а названия — только в более широкой шапке. Ход длится от сообщения человека до его
следующего сообщения. `‹ Prompt 5 of 6 · 3 turns ›` выбирает его, начиная с последнего, из сообщений, которые держит
Transcript; пока у Transcript-а есть ещё не прочитанная ранняя часть, он пишет «of the last 6», а ‹ на первом читает эту
часть. Внутри — раздел на каждый ход Claude Code, `Turn 1 · you` или `Turn 2 · report from Explore`; он сворачивается до
своей шапки с длительностью и числом шагов. Lifeline-ы: You, Agent, каждый Subagent хода и каждый вызванный tool. Вызов —
сплошная стрелка с именем tool в виде цветного chip-а и его аргументом моноширинным шрифтом: имя файла жирное, его папка
тусклая, программа команды жирная. Короткий успешный ответ остаётся на строке вызова (`✓ 0.4 s`); ошибка и вызов длиной
10 s и больше отвечают своей пунктирной стрелкой. Вызовы, чьё время перекрывается, стоят в рамке `parallel ×N`, упавший
вызов и его повторы — в `retry ×N`, а три и больше вызовов одного tool подряд сворачиваются в одну строку (`Read ×14`),
которая раскрывается по щелчку. Вызов стоит один раз: повторённый — в рамке `retry`, а не ещё и в `parallel`. Lifeline
Subagent-а идёт от его старта до конца, с его шагами на ней; то, что пришло после
следующего сообщения человека, стоит после линии, которая об этом говорит, а его отчёт отмечен. Когда процесс агента
остановился (ошибка, закрытая Session, worfy выключился), то, что ещё шло, кончается там: вызов без результата отвечает
`no result: the agent stopped first`, а lifeline Subagent-а обрывается. Compaction — полоса поперёк
всех дорожек. Щелчок по шагу открывает его панель: tool, аргумент, начало, длительность и первая строка результата или
ошибки, и «Show in Transcript», которая возвращает в лог и подсвечивает вызов. Текст — это текст событий, которые
показывает Transcript, включая placeholder-ы Masking. У Session, которой Claude Code ещё не дал имени, Sequence нет.

Над схемой полоса **Where time went** делит время хода на Tools, Model, Subagents, Waiting for you и Compaction, у каждой
части — длительность и доля. Каждый момент идёт в одну часть: сначала ожидание вас, затем compaction, затем вызов (вызов,
который запустил Subagent, считается в Subagents), затем модель, пока идёт раздел; фоновый Subagent считается, только пока
ни один раздел не идёт. Ход Session Claude Code берёт журнал её состояний, который ведёт worfy (см.
[Storage and diagnostics](storage-and-diagnostics.md)): ожидание вашего ответа — отдельная пунктирная стрелка от Agent к
You, поэтому `git push`, который 25 минут ждал ответа на permission, отвечает за свои 2 s, а его панель показывает «Waited
for you»; compaction начинается с её статуса `compacting`; а шапка каждого раздела показывает длительность, токены и цену
(прирост накопленной суммы Vendor-а). Ход из времени до журнала — или ход Session, которую worfy не вёл, — говорит, что
журнала у него нет, и не показывает ни ожиданий, ни чисел разделов. Ожидание без конца в журнале кончается по правилу
[Work track](work-track.md#how-it-works): оно продолжается, только пока worfy ведёт Session. Отрезок, в котором агент затих (ни одного признака
жизни 10 минут), — отметка `quiet N min` на lifeline Agent-а; в живом ходе время, пока компьютер спал, в неё не входит. В
ходе, прочитанном из файлов, это 10 минут и больше внутри раздела без записи хода, без ожидания вас, без идущего
Subagent-а и без compaction, и только в ходе, который покрывает журнал.

**Open in Sequence** в Links Run history (ход Orchestrator-а, агент) и в Span panel Work track (ход Session, Subagent)
открывает Session view сразу в Sequence, на ходе, в который попадает момент: на последнем сообщении человека в этот момент
или раньше, прочитанном из ранней части transcript-а, если Transcript так далеко не прочитал. Раздел, в котором лежит
момент, прокручивается наверх и подсвечивается. Кнопка слева от выбора хода, `← Run history` или `← Work track`, один раз
возвращает туда; Session остаётся на этом ходе.

**Живой ход.** Последний ход Session, которую ведёт worfy, если его сообщение отправлено, пока worfy держал Session, растёт в
Sequence по мере прихода событий: новые вызовы, их ответы, новый раздел, отчёт Subagent-а. Шаги фонового Subagent-а
появляются, как только он их делает, и после ответа агента тоже, а его отчёт начинает следующий раздел. Пока Session ждёт
вашего permission или ответа, пунктирная стрелка к You пишет `waiting for you · 12 s` и продолжает считать; после ответа
она сохраняет длительность ожидания. Под схемой, пока что-то из хода идёт, строка говорит, что сейчас делают агент и каждый
работающий Subagent и как долго, как строка в конце Transcript-а; она уходит, когда весь ход закончился. Пока view остаётся
внизу, он следует за новыми строками; раздел, к которому прокрутил Open in Sequence, остаётся на виду, пока вы не
прокрутите сами. Ещё идущий вызов и ещё открытое ожидание считаются до текущего момента в полосе Where time went и в
«Waited for you» панели. Живой ход строится из потока, а не из журнала состояний: его ожидания — запросы permission и
вопросы потока, отметка `quiet N min` берётся из собственного сигнала тишины потока, а шапки его разделов не показывают ни
токенов, ни цены. Он не говорит, что журнала у него нет.

**Чего Sequence не показывает.** Старый ход Session Codex читается из Codex, только когда вы его открываете, коротким
`codex app-server`; последний ход читается снова, пока он открыт и thread изменился. Codex не хранит transcript Subagent-а, поэтому каждый его Subagent — одна lifeline от старта до конца
без шагов на ней. У такого хода нет журнала состояний, и он ничего о журнале не говорит. Окно на Project-е Linked machine не
читает старых ходов её Session: канал хода — `local`, поэтому окно спрашивает свою Machine, у которой нет transcript-а этой
Session. Sequence не спрашивает модель: нет ни сводки хода, ни схемы состояний Session.

**Masked values.** События Session несут placeholder-ы, которые Masking поставил вместо скрытых значений (`‹API_KEY_1›`),
такими, какими их получила модель. Transcript показывает вместо них настоящие значения — в prompt-ах, тексте агента (и в
прозе, и в коде) и thinking, а также на карточке вопроса с его ответом, каждое с пунктирным подчёркиванием и своим
placeholder-ом в tooltip-е. Имя приложенного файла тоже показывает их, без подчёркивания. Вызовы tools показывают то,
что запустил агент, вместе с placeholder-ами, и ссылка тоже: адрес, который она показывает, — тот, который она
открывает. «As the model saw it» над логом, видная, пока в Transcript-е есть masked values, показывает placeholder-ы; Copy
берёт сообщение таким, каким оно показано. Комментарий к цитате хранит цитату с placeholder-ами, и в черновике тоже:
выделение, которое начинается или кончается внутри показанного значения, берёт значение целиком. Значения берутся из таблицы
Session в папке данных worfy, поэтому после перезапуска worfy они возвращаются. Окно на Linked machine показывает
placeholder-ы: таблица никогда не покидает Machine, на которой идёт Session.
История, которую view читает из собственного transcript-а агента (ранняя часть, «Load earlier», записи Subagent-а, thread
Codex), хранит то, что получила модель, включая значение, открытое через «Send as is», и ключ в результате tool; для Linked
machine main маскирует её на выходе. Каждое значение таблицы Session становится своим placeholder-ом, а остальное
маскируют детекторы Masking Project-а — в Mask и даже в Detect only — в ту же таблицу, поэтому окно на этой Machine
показывает настоящее значение за новым placeholder-ом. Маскируется каждый текст события, весь вход tool вместе с ключами
его объектов; как есть остаются только поля, которые называют вид события или связывают его с другим (`type`, `kind`,
`toolUseId`, …). Subagent-ы Session (результат Agent tool, последний ответ Subagent-а, статус задачи, дерево Codex) и её
сигналы Binding (команда `ticket claim`, аргументы skill-а), запрошенные или присланные push-ем, snippet-ы и заголовки
поиска по Project, заголовки Session в истории и счёт Find приходят на Linked machine замаскированными так же: кусок
настоящего значения там ничего не находит. Эти тексты и заголовки Session читаются целиком и обрезаются до своих пределов
длины или сводятся к строке, которую показывает список, только после маскирования и никогда внутри placeholder-а: значение,
на которое приходится обрез или чьё написание строка изменила бы, маскируется целиком, и ни один его кусок не уходит. Окно
получает их обрезанными так же. Placeholder, который стоит вместо значения из файла, не находит ни поиск, ни Find в ещё не
загруженной части: в файле лежит значение, а не placeholder.

**Таблицы.** Таблица в ответе агента, Claude Code или Codex, читается как данные; агенту об этом ничего не говорят. Колонка, где в
каждой непустой ячейке одно число и у всех одна единица (`94 %`, `11 мин`, `$0.12`, `1 234`), выровнена вправо, если агент не задал
выравнивание сам. Время из двух частей, дата, версия и колонка с разными единицами — текст; числа с нулём впереди (`04`, `03.12`) и
дроби разной длины, где одна кончается нулём (`1.9` рядом с `1.10`), — тоже. Даты вида `12.11` и `31.10` от дробей не отличить, они
считаются числами. От трёх строк заголовок — кнопка: первое нажатие сортирует по убыванию, второе — по возрастанию, третье возвращает
порядок агента; нажатие, которым выделили слова заголовка, не сортирует. Равные строки сохраняют порядок, пустые
ячейки и прочерки всегда в конце. «Bars» — значок над правым углом таблицы, виден, пока pointer или focus в таблице, — рисует под
каждым числом таблицы линию от нуля, у отрицательного числа — в другую сторону. Пока ответ пишется, его таблица растёт как простой текст: без
выравнивания, сортировки и полосок. Пока открыта панель поиска, строки стоят в порядке агента, в котором считает поиск; закрыта —
выбранный порядок возвращается. Таблица шире чата прокручивается внутри себя. Порядок и Bars живут в памяти окна: другая Session и
обратно их сохраняет, перезапуск — нет. Таблицы в Ticket-ах, ADR и pull request-ах — как написаны.

**Find.** ⌘F открывает панель поиска над Transcript-ом. Запросу нужно 2 символа, регистр не учитывается. Поиск идёт по сообщениям
пользователя, тексту Claude, thinking, имени tool и одной строке о нём, описанию Subagent-а, имени и выводу hook-а, notice и error.
Весь вход и результат tool не ищутся. Считается текст, который показывает строка, поэтому вывод hook-а и добавленный notice считаются
по первым 20 000 символам. Совпадения считаются от самых старых, как «1 of M». Подсвечено не больше 5000. Часть файла, ещё
не загруженная, тоже считается. Masked values считаются такими, какими их показывает Transcript: находится настоящее значение,
а не placeholder за ним, а с «As the model saw it» — наоборот. Ссылка и сообщение с комментариями к цитатам показывают
placeholder-ы, поэтому там находятся они. Настоящие значения для этого никуда не уходят: для незагруженной части main берёт их из
таблицы самой Session, а Linked machine находит только placeholder-ы.

**Поиск по Project.** «In transcripts» в Command palette принимает от 3 до 200 символов. Он охватывает только сообщения пользователя
и ответы агента — в transcript-ах Claude Code и в thread-ах Codex этого Project вместе — и отвечает максимум 20 совпадениями со
snippet-ом в 120 символов, в пределах 200 transcript-ов и 64 MB; thread Codex считается за один transcript. Каждое совпадение
заканчивается логотипом своего Vendor-а. Выбор совпадения открывает Session. Подробности — в [App shell](app-shell.md).

**Read-only view.** Session, запущенная в другом месте, открывается в том же view с пометкой «Read-only: started in terminal» или
«Read-only: started in Claude desktop». Transcript Subagent-а открывается как «Read-only: Subagent transcript». Без файла view пишет
«No transcript of this Session yet», а о thread-е, которого Codex не нашёл в папке, отличной от `~/.codex`, — где искал и где лежат прежние или что login shell не ответил ([Vendors](vendors.md)). Session, которую запускал worfy, в том числе Product Session и прежний разговор
Orchestrator-а, открывается здесь, пока она не работает, например после перезапуска worfy или из «In transcripts». Источник у
неё — «worfy», строка — «Not running — Resume to continue», рядом
кнопка Resume. Resume продолжает Session на её Node с Vendor и kind этого Node, как Resume самого Node, или на новом Node,
когда её не называет ни один, и view становится
live. Отказ Resume виден рядом с кнопкой. Пока worfy ведёт эту Session, строка — «Running in worfy», и Open показывает
live view. Текущий разговор Orchestrator-а, пока он не работает, пишет «The Orchestrator's conversation», а Open ведёт к
Orchestrator-у. Session worfy, которую ведёт процесс вне worfy, пишет «Still running in terminal» или «Still running in Claude
desktop», и Resume у неё нет, пока этот процесс не закончится. Где Session запущена, определяет правило истории
([Sessions](sessions.md)). Пока Node-ы Canvas и live Session не прочитаны, строка — «Read-only», без кнопки. У thread-а Codex,
который запустил worfy, есть Resume, пока его называет какой-то Node, в том числе read-only; без Node он пишет «Read-only:
started in worfy», а его Resume — в истории. Thread Codex, запущенный вне worfy, тоже открывается здесь:
его transcript читается из Codex целиком, его ответы
подписаны `codex`, а его chip пишет `unknown`, потому что Codex не говорит, идёт ли thread ещё. Пока открыт transcript
Subagent-а, стрелка назад или ⌘[ ведёт к тому, кто его запустил.

#### Windows

Панель поиска открывается по Ctrl+F, а назад — по Ctrl+[.

### How it works

- **Одна схема для live и файла.** Разобранные строки transcript-а и live-события — одни и те же `AgentEvent`, поэтому оба рисуются
  одним fold и одним набором строк. Неизвестная запись становится событием `unknown`, а parser не бросает исключений: формат
  принадлежит Claude Code.
- **Файл — это запись.** Ничего из store в renderer не сохраняется
  ([ADR-0002](../../adr/0002-worfy-is-a-view-over-the-workflow.md)).
- **Где в файле начинается live.** Сообщения, вызовы tools и задачи несут id, которые есть в обоих источниках. Live-часть начинается
  с первого общего id и идёт назад по prompt-ам, которыми открываются live-события.
- **Настоящие значения по локальному каналу.** View читает таблицу Masking Session через `agent.maskingTable` — `local`-канал,
  который link никогда не открывает, — когда в тексте появляется placeholder и снова, когда приходит новый. События несут
  placeholder-ы, а каналы `claudeHome`, которые отдают Linked machine текст, прочитанный из transcript-а, — transcript-ы,
  Subagent-ы и их push, поиск, заголовки, Find — маскируют его на выходе, как это делают `bindings.signals` и его push.
- **Sequence рисует готовую модель.** Ход Session приходит из `claudeHome.agentTurn`, прочитанный из её файлов там, где
  работает индекс transcript-ов, а не в окне ([ADR-0116](../../adr/0116-main-thread-budget.md)). Окно подписывается на него,
  пока его показывает, и main присылает его снова, когда файлы растут; ход Session Codex запрашивается, когда его
  открывают, а последний — ещё раз, когда история Project-а даёт thread-у другое время изменения (`src/renderer/claude-home/reread.ts`). Окно
  Subagent-а строит свой ход само из прочитанных событий. Его строки рисуются так же, как строки Transcript-а, не больше 250
  вокруг видимой части. Main передаёт индексу вместе с вопросом папку журналов состояний; индекс читает там журнал Session
  рядом с её transcript-ом, поэтому главный поток не разбирает ни то, ни другое.
- **Живой ход приходит из потока.** Идущий ход строится в окне из событий Session, а ожидания — из её запросов permission и
  вопросов. Шаги её Subagent-ов — списки, которые store Session держит по каждому Subagent-у отдельно от окна в 5000
  событий. Пока открыт view Sequence, эти списки хранят каждый шаг хода — всего 10 000 событий, дальше первыми уходят самые
  старые шаги того Subagent-а, чей последний шаг был раньше всех, — и список закончившегося Subagent-а остаётся; store
  называет его закончившимся, поэтому у него нет строки статуса, и тогда, когда о его конце говорит только дерево Codex.
  Когда view закрывается, списки возвращаются к последним 100 шагам каждого ещё работающего Subagent-а, не больше 20
  списков. Шаги, которых список уже не держал, когда view открылся, берутся из файла Subagent-а, если индекс transcript-ов
  его прочитал.
- **Бюджеты.** Чтение большого хода не занимает главный поток: для хода из 5638 вызовов с 60 фоновыми Subagent-ами, чьи
  файлы занимают около 72 MB, запрос и push после ещё одного шага держат главный поток не дольше 50 ms каждый
  ([ADR-0116](../../adr/0116-main-thread-budget.md)). `pnpm test:frames` измеряет кадры Sequence на этом ходе, прокрученном
  до конца и обратно, и живого хода с пятью работающими фоновыми Subagent-ами, по тому же бюджету кадров, что и остальные
  части, которые он измеряет.
- **Хвост безопасно перечитывать.** Курсор движется только за целые строки и несёт идентичность файла, поэтому обрезанный или
  заменённый файл даёт `reset`.

### Implementation

| Что | Где |
| --- | --- |
| Разбор записей | `src/shared/transcript/parse.ts` |
| Чтение файла от курсора | `src/main/claude-home/tail.ts` |
| Контуры, маленькое кольцо, неудавшееся чтение; когда и с какими словами | `src/renderer/theme/kit/Skeleton.tsx`, `src/renderer/theme/kit/Spinner.tsx`, `src/renderer/theme/kit/loading.ts`, `src/renderer/session/ChatRead.tsx` |
| Fold, строки, окно отрисовки | `src/shared/chat/fold.ts`, `src/renderer/session/row-window.ts`, `src/renderer/session/Transcript.tsx`, `src/renderer/session/rows/` |
| Таблицы | `src/renderer/markdown/DataTable.tsx`, `src/renderer/markdown/data-tables.ts`, `src/renderer/markdown/data-table.css`, `src/shared/markdown/table-number.ts` |
| Find | `src/shared/transcript/find.ts`, `src/main/claude-home/transcript-find.ts`, `src/renderer/session/transcript-find.ts`, `src/renderer/session/SessionFind.tsx` |
| Compact и Detailed | `src/shared/chat/work-rows.ts`, `src/shared/agent/hook-calls.ts`, `src/renderer/work-strip/WorkStrip.tsx`, `src/shared/chat/steps.ts`, `src/renderer/session/transcript-view.ts`, `src/renderer/session/DetailedButton.tsx` |
| Sequence | `src/renderer/agent-turn/SequenceView.tsx`, `src/renderer/agent-turn/sequence.ts`, `src/renderer/agent-turn/live.ts`, `src/renderer/session/store.ts`, `src/renderer/agent-turn/turn-store.ts`, `src/renderer/agent-turn/ViewSwitch.tsx`, `src/renderer/agent-turn/session-mode.ts`, `src/shared/agent-turn/model.ts`, `src/shared/agent-turn/time.ts`, `src/main/usage/transcript-index/turns.ts` |
| Masked values | `src/renderer/session/transcript-view.ts`, `src/shared/masking/shown.ts`, `src/shared/ipc/agent.ts`, `src/main/ipc/agent.ts`, `src/main/masking/store.ts`, `src/main/ipc/claude-home.ts`, `src/main/ipc/bindings.ts`, `src/main/agent/session/masking.ts` |
| Поиск по Project | `src/main/claude-home/search.ts`, `src/renderer/palette/CommandPalette.tsx` |
| Transcript thread-а Codex | `src/main/vendors/codex/history.ts`, `src/main/vendors/codex/sessions-on-canvas.ts`, `src/main/ipc/claude-home.ts` |
| Read-only view | `src/renderer/session/ExternalSessionPanel.tsx`, `src/renderer/session/read-only-line.ts`, `src/renderer/session/session-source.ts` |
| Загрузка файла и слежение за ним | `src/renderer/claude-home/useClaudeHome.ts` |

**Поток данных.** Renderer просит у `claudeHome.transcript` последнее окно. Main читает строки, разбирает их и отвечает событиями и
курсором. Следующие чтения продолжают от курсора, а «Load earlier» читает назад от начала загруженного. `joinPastAndLive`
(`src/shared/chat/past-and-live.ts`) соединяет события файла с live-событиями, а `foldTranscript` превращает их в строки.

**Главные test-ы.** `test/contract/transcript-parse.test.ts`, `test/contract/transcript-find.test.ts`,
`test/unit/transcript-find.test.ts`, `test/unit/transcript-compact.test.tsx`, `test/unit/work-strip.test.tsx`, `test/unit/sequence-view.test.tsx`, `test/contract/agent-turn-run-history.test.ts`, `test/unit/sequence-live.test.tsx`, `test/unit/sequence-live-script.test.ts`, `test/contract/main-thread-budget.test.ts` (большой ход), `test/e2e/frame-budget.spec.ts` (части `sequence` и `live-turn`, report-only: печатаются, но не оцениваются), `test/unit/session-find.test.tsx`, `test/unit/data-table.test.tsx`, `test/unit/table-number.test.ts`, `test/unit/session-find-masked.test.tsx`, `test/unit/session-read-only-resume.test.tsx`,
`test/contract/session-history-tail.test.tsx`, `test/e2e/session-history-tail.spec.ts`, `test/e2e/external-session.spec.ts`,
`test/contract/codex-history.test.ts`, `test/e2e/codex-transcript-search.spec.ts`.

## Claude home

### Behaviour

Claude home — собственная папка Claude Code, `~/.claude`, и папка, которую называет `CLAUDE_CONFIG_DIR`, когда окружение
login shell её задаёт: Session, которые запускает worfy, получают это окружение, а второй аккаунт Claude Code, который
держат через shell, пишет туда свои transcript-ы и live Session. worfy читает каждую папку этого списка, а этот Feature
ничего туда не пишет; единственный transcript, который создаёт worfy, — копия «Fork from here» ([Sessions](sessions.md)).
Для Project он даёт worfy три вещи: live Session, прошлые Session и их transcript-ы — из всех папок сразу. Тот же список
служит поиску, правилу Resume, сохранённой Session Orchestrator-а, очистке таблиц Masking, Work track, Flight Recorder и
Limits ledger.

Папка записывается так, как её даёт окружение; папка, которая называет сам `~/.claude` — через ссылку или в другом
регистре букв на macOS и Windows, — входит в список один раз. Session, чей transcript лежит в двух папках (один скопирован в
другую), читается один раз, из самого нового файла: это верно для списка, разговора, его Subagent-ов и ходов, поиска, Work
track, Flight Recorder и Limits ledger. Открытый view переходит на другой файл и читает его с начала, как только тот
становится самым новым. Папка, которую нельзя прочитать, не мешает открыть разговор из другой. Когда папка в списке одна,
больше ничего не ищется: если у Session есть файлы в двух папках проектов внутри неё, разговор и поиск читают файл из
первой по имени. Когда login shell не ответил и Session получили минимальное окружение,
в списке может не хватать папки: тогда Masking не удаляет ни одной таблицы, а Orchestrator и на Claude Code, и на Codex
сохраняет свою сохранённую Session, а не принимает отсутствующий transcript за исчезнувший. Сообщение ему не проходит, а чат и
Node говорят, что shell не ответил и что worfy нужно запустить снова. Для Codex это длится до такого запуска, даже если shell
ответил позже: папка у него остаётся первой ([Vendors](vendors.md)). Run test-а или e2e задаёт `WORFY_CLAUDE_HOME`: тогда
читается только эта папка, и папка shell никогда не попадает в test.

Папка каждого [Vendor account](vendors.md) Machine (Settings → Vendors) идёт за ними в списке, записанная так, как её
хранит аккаунт; для Codex так же — после `~/.codex` и `CODEX_HOME`. Папка, которая уже есть в списке, второй раз не
читается. Каждый читатель выше находит transcript-ы и live Session папки аккаунта так же, как в `~/.claude`, и так же
их находят Work track, Limits ledger и Run history; папка, которая попала в список во время работы worfy (добавили аккаунт
или login shell ответил поздно), читается со следующего запроса, без перезапуска. Live или
прошлая Session, найденная в папке аккаунта, несёт id этого аккаунта, по которому интерфейс может показать метку аккаунта;
Session из `~/.claude` или из папки shell — первый аккаунт — его не несёт. Canvas и правило Resume читают список вместе с
id. Thread-ов Codex из папки аккаунта на Canvas пока нет: worfy спрашивает у Codex его историю через один app-server,
который читает папку, где работает первый аккаунт: `CODEX_HOME` из login shell, иначе из окружения самого worfy, иначе
`~/.codex`, и до перезапуска worfy это одна и та же папка. Thread-ов, начатых в другой папке, в списке нет
([Vendors](vendors.md)).

**Live Session** — запись в registry Session-ов Claude Code, процесс которой работает и время старта которой совпадает, поэтому
повторно использованный id процесса не считается. Её статус — idle, busy или unknown. Session, запущенная вне worfy, получает read-only Node
при старте, рядом со своим Ticket-ом или Epic-ом, если её Binding уже известен. Node остаётся, в статусе finished, и после ухода
процесса. Node, который убрал пользователь, в этом запуске приложения не возвращается. Session, которую ведёт сам worfy, такого Node
не получает.

**Прошлая Session** — файл transcript-а, который записал Claude Code, или его копия, сделанная «Fork from here»; после
копирования его пишет только Claude Code.

**Какие Session относятся к Project.** Session относится к Project, когда её рабочая директория — корень Project, один из его worktree
или папка внутри них. Само имя папки ничего не доказывает. Session, рабочую директорию которой прочитать нельзя, считается только для
локального вызова и только в папке с точным именем.

**Слежение за изменениями.** Список обновляется при изменении файлов, в пределах секунды: main присылает live Session, когда
они изменились. Пока Session живая, main ещё каждые 2 секунды смотрит, работает ли её процесс: процесс может умереть, не
удалив свой файл. Каждые 30 секунд список читается заново — на случай изменения, событие о котором потерялось. Linked
machine с worfy, который не присылает push, опрашивается каждые 5 секунд, пока у неё есть live Session.

#### On a Linked machine

Вызов Linked machine судится строго: неизвестная рабочая директория не считается, а корень должен быть Project или его worktree.

#### Windows

- Пути сравниваются без учёта регистра.
- Время старта процесса приходит от скрипта PowerShell, запросы собираются в batch по 25 ms и кешируются на 30 секунд.

### How it works

- **Только чтение — это решение.** Это файлы Claude Code, а своё состояние worfy хранит в своей папке данных
  ([ADR-0002](../../adr/0002-worfy-is-a-view-over-the-workflow.md), [ADR-0005](../../adr/0005-worfy-own-state-inventory.md)).
  Исключение — Amendment ADR-0005 от 2026-12-03: когда человек нажимает «Fork from here», worfy создаёт один новый
  transcript рядом с исходным, под ещё не занятым именем. Существующий transcript он не пишет.
- **Где что лежит.** Live Session — `sessions/<pid>.json`, прошлая — `projects/<folder>/<id>.jsonl`. Имя папки выводится из рабочей
  директории: символы, кроме букв и цифр, становятся `-`, а имя длиннее 200 символов обрезается с добавлением hash.
- **Файл читается с обоих концов.** Строке истории нужны начало и конец: по 64 KB, начало растёт до 1 MB при необходимости. Одновременно
  читается не больше 16 файлов, а результат кешируется в памяти по размеру и времени изменения. Рабочая директория ищется в пределах
  32 MB или 1000 строк.
- **Слежение с debounce.** За папками следят на два уровня вглубь, об изменениях сообщается через 150 ms, а registry ещё и опрашивается
  каждые 250 ms, одним таймером на все окна и Project-ы. Новая папка получает ещё один листинг через 1 секунду: иначе файл,
  записанный до старта слежения, теряется.
- **Список запускает мало процессов.** Worktree Project-а снова спрашиваются у git, когда изменились файлы его репозитория,
  которые их называют, и не реже раза в 30 секунд. Список, который не удался или вернулся пустым для репозитория со
  связанными worktree, спрашивается снова каждый раз. На macOS и Linux старт процесса live Session читается через `ps` раз в
  30 секунд; работает ли процесс ещё, спрашивается при каждом списке, без запуска процесса. Повторно использованный id
  процесса, новый владелец которого не имеет своего файла в registry, замечается при следующем списке, если какой-то список
  видел этот id свободным, а иначе — в пределах 30 секунд.
- **Список спрашивает о немногих файлах.** Папки листаются каждый раз, поэтому новый и удалённый transcript попадают в
  следующий список. В папке под watch transcript спрашивается о размере и времени, когда watch сообщил о его изменении,
  когда он был записан за 2 секунды до последнего запроса, и не реже раза в 30 секунд: столько изменение, событие файла о
  котором потерялось, может оставаться вне списка. Без watch, и под watch, который начался до появления Claude home, каждый
  transcript спрашивается каждый раз.

### Implementation

| Что | Где |
| --- | --- |
| Live и прошлые Session, слежение, проверка процессов | `src/main/claude-home/registry.ts` |
| Хранимые списки worktree; один опрос папки registry | `src/main/claude-home/worktree-lists.ts`, `src/main/claude-home/registry-poll.ts` |
| Модель и effort пользователя | `src/main/claude-home/user-model.ts` |
| Список папок Claude Code и Codex на Machine (ADR-0124) | `src/main/storage/vendor-homes.ts` |
| Путь к папке, `WORFY_CLAUDE_HOME` в test-ах | `src/main/storage/paths.ts` |
| Handler-ы и подписки, один watcher на клиента и Project | `src/main/ipc/claude-home.ts` |
| Каналы | `src/shared/ipc/claude-home.ts` |
| Renderer | `src/renderer/claude-home/useClaudeHome.ts` |
| Read-only Node | `src/renderer/claude-home/session-nodes.ts`, `src/renderer/canvas/overlays/SessionNodes.tsx` |
| Раздел sidebar, popover истории | `src/renderer/shell/sidebar/SessionsSection.tsx`, `src/renderer/session/HistoryPopover.tsx` |

**Поток данных.** `claudeHome.sessions` отвечает списками и подписывает клиента на `claudeHome.changed` для этого Project. Watcher также
передаёт live Session в `liveSessionListeners`: так `src/main/notify.ts` видит, что Session перешла в idle.

**Главные test-ы.** `test/contract/claude-home-registry.test.ts`, `test/contract/claude-home-registry-missed-event.test.ts`,
`test/contract/claude-home-registry-processes.test.ts`, `test/contract/claude-home-registry-watch-cost.test.ts`,
`test/contract/claude-home-isolation.test.ts`, `test/contract/claude-home-process-starts.test.ts`,
`test/contract/claude-home-link-root.test.ts`, `test/contract/claude-home-search.test.ts`, `test/contract/claude-config-dir.test.ts`,
`test/contract/claude-home-two-copies.test.ts`,
`test/contract/vendor-account-homes.test.ts`, `test/unit/vendor-homes.test.ts`, `test/unit/vendor-homes-readers.test.ts`.

## Memory

### Behaviour

Popover chip-а версии в footer-е показывает, сколько памяти используют собственные процессы worfy, на своей последней строке.
Текст — `412 MB` ниже 1024 MB и `1.3 GB` выше, а до первого замера `…`. Tooltip называет Feature и раскладывает сумму:
`Main … · Windows … · GPU … · Other …`. Terminal-сессии не считаются. «Memory in the version popover» в Settings → General выключает показатель
во всех окнах. По умолчанию он включён.

#### On a Linked machine

Показатель всегда относится к Machine, на которой работает окно.

### How it works

Ничего не читается, пока никто не смотрит: таймер работает, только когда у окна показатель открыт и настройка включена. Окно, открывшее
остановленный sampler, сразу получает замер. Reload сбрасывает открытия старой страницы, потому что она не присылает close.

### Implementation

| Что | Где |
| --- | --- |
| Sampler, каждые 5 секунд через `app.getAppMetrics()` | `src/main/diagnostics/memory.ts` |
| Сумма и форматы | `src/shared/memory.ts` |
| Handler-ы, каналы | `src/main/ipc/memory.ts`, `src/shared/ipc/memory.ts` |
| Показатель | `src/renderer/memory/AppMemory.tsx`, `src/renderer/memory/useAppMemory.ts`, `src/renderer/shell/footer/VersionChip.tsx` |
| Настройка | `src/renderer/settings/GeneralSection.tsx`, `src/shared/settings/app-settings.ts` |

**Главные test-ы.** `test/unit/memory.test.ts`, `test/contract/memory.test.ts`, `test/contract/memory-app.test.ts`,
`test/unit/app-memory.test.tsx`, `test/e2e/memory.spec.ts`.

## Limits

### Behaviour

Toolbar показывает «Limits» с секцией на каждого Vendor-а, одними и теми же для всех Project. Session view их не повторяет. Пока
данных нет, написано «no data yet». Окно без данных пишет «no data». Что заняло окно 7-day — по Ticket-у, роли, раунду и
модели, — показывает [Limits ledger](limits-ledger.md): оценка по токенам каждого ответа, откалиброванная по окну, которое
показано здесь.

- **Claude Code** идёт первым, с полосой на каждое окно плана: 5-hour и 7-day. План без окна 5-hour показывает одну полосу
  7-day; план, у которого окно есть, но данных по нему ещё нет, показывает его полосу с «no data».
- **Codex** получает секцию, только пока пользователь в него вошёл. Его полосы — окна, о которых сообщает его план, от короткого к
  длинному, каждое подписано своей длиной (`5h`, `weekly`). План без окон показывает «No limits reported».
- **Короткие подписи.** Toolbar показывает подпись окна в короткой форме: `5h` для окна 5-hour Claude Code и `7d` для окна 7-day; у
  Codex `5h` остаётся, `weekly` становится `7d`, а `daily` — `1d`. Подпись без очевидной короткой формы (`monthly`, `annual`)
  остаётся как есть. Полная подпись остаётся в tooltip-е значения и в accessible name полосы (`5-hour limit`).
- **Логотипы Vendor-ов.** Каждая секция, и секция Claude Code тоже, начинается с логотипа своего Vendor-а цвета текста и не
  показывает его имени, чтобы сберечь ширину toolbar-а: Vendor-а называют tooltip секции и её accessible name
  (`Codex limits`). Секция без полос показывает логотип рядом со своей строкой: `No limits reported`, `no data yet`.
- **Одна строка на окно.** Окна одного Vendor-а стоят друг под другом, по одной компактной строке: подпись, значение и время сброса,
  под ними тонкая полоса; подписи, значения и время выровнены между строками. Текст — 10 px, строка сброса — только время
  (`Thu 09:00`), а `resets …` — её tooltip. Vendor больше чем с двумя окнами получает второй столбец из двух. Так же — с одним
  Vendor-ом и с несколькими.
- **Бегущие цифры.** Когда доля меняется, её цифры прокручиваются к новому значению. Первое значение появляется сразу, как и
  каждое новое при Reduce motion. Screen reader получает итоговое значение.
- **Несколько секций** делают панель компактной, чтобы в окне 1280 px она помещалась рядом с остальным toolbar-ом и заголовок
  Project-а со строкой ветки оставался целым: без заголовка «Limits», с тонкой линией между секциями.
- **Секция на каждый Vendor account.** Vendor с двумя аккаунтами и больше ([Vendors](vendors.md)) получает секцию на каждый
  аккаунт, у каждой свои окна и метка аккаунта рядом с логотипом (у первого аккаунта — `Default`, пока его не
  переименуют); tooltip и accessible name пишут `Claude Code · Work limits`. E-mail никогда не показывается. С одним
  аккаунтом на Vendor-а панель такая, как описано выше.

- **Значение:** использованная доля, `62%`. Без доли — статус словами: allowed, near limit, limit reached.
- **Сброс:** `14:20` для окна 5-hour и `Thu 09:00` для окна 7-day, с tooltip-ами `resets 14:20` и `resets Thu 09:00`; окно Codex
  длиннее суток тоже показывает день недели.
- **Цвет:** меняется на 60% и 85%. Статус near limit тоже даёт первый цвет, а rejected — второй; так же и исчерпанное окно
  Codex.
- **После сброса:** когда время сброса прошло, доля и статус относились к старому окну. До новых чисел полоса говорит
  `unknown`, без цвета и без времени сброса.
- **Старые данные:** старше часа полоса тускнеет, а её tooltip заканчивается на `as of 13:05`.
- **Узкое окно:** до 1100 px в ширину каждая полоса показывает только значение, без заголовка «Limits», подписи и времени сброса.
  Остальное называет tooltip значения: `5-hour: 62% · resets 14:20`, для старых данных с `· as of 13:05`.

#### Доля недели на Canvas

Limits ledger считает, что работа этой Machine заняла из окна 7-day: токены каждого ответа модели, взвешенные по ценам API
и переведённые в долю недели по курсу текущего окна. Run history показывает это полностью ([Flight Recorder](flight-recorder.md),
«Where the Limits went»). На Canvas это число за последние 28 дней:

- **Chip на карточке Ticket-а и на Session Node:** `≈3% · 91% cached`. Он стоит на отдельной строке внизу карточки, и
  карточка выше на одну строку, только пока у ledger-а есть токены этого Ticket-а. Tooltip даёт долю и окно, по которому
  она посчитана (`week at 30%`), токены и долю контекста, прочитанную из prompt cache, и доллары API с пометкой
  `API-equivalent`. Когда указатель доходит до chip-а, tooltip добавляет первый проход и переделку, роли, модели и потери
  cache этого Ticket-а или Session. У рамки Epic-а chip-а нет.
- **Node Orchestrator-а** показывает тот же chip, `≈15% · 90% cached`, там, где были его доллары; доллары Session — в
  tooltip-е, а при наведении — раунды, роли, модели и потери cache Session.
- **Без оценки** — доля окна неизвестна или меньше 5 % сразу после сброса — chip и Node показывают токены (`42K tokens`), а
  tooltip говорит почему.
- **Работа Codex** имеет только токены и долю чтения из cache: её ответы ничего не весят в окне Claude, поэтому она никогда
  не показывает ни доли недели, ни долларов.

Числа читаются снова каждые две минуты, пока у окна фокус, а у Orchestrator-а — в конце хода, не раньше чем через 20 секунд
после предыдущего чтения.
Шапка Session view показывает ту же долю в своём поле **Week** ([Sessions](sessions.md)).

### How it works

- **Три источника.** `rate_limit_event` SDK от любой Session и от запросов, которые worfy делает сам: Session-ы
  Assistant-а, его проверки Slack и Jira, текст Summary и live summary Product Session. `rate_limits`, которые
  Claude Code передаёт команде status line: их копирует в файл небольшой скрипт, который worfy ставит перед собственной
  командой пользователя. И usage-запрос SDK.
  Claude Code обновляет status line до трёх раз в секунду, пока идёт стриминг, поэтому скрипт переписывает файл, только
  когда его содержимое изменилось, и не чаще раза в 5 секунд. Изменение, пришедшее раньше, ждёт следующего обновления
  status line, а оно может прийти только со следующим ходом.
  worfy следит за папкой этого файла и ещё проверяет файл каждую секунду (на Windows — только проверка, см. ниже).
- **Сначала пассивные источники.** Usage-запрос идёт раз в 30 минут и пропускается, пока пассивные источники свежие. Он не
  тратит токенов: его процесс не хранит session и не имеет настроек, MCP-серверов, tools и API-ключей
  ([ADR-0058](../../adr/0058-terminal-ai-assist-process.md)). Timeout — 30 секунд. Autopilot может попросить значение посвежее.
  Окно, в котором отказано, никогда не считается свежим, поэтому worfy спрашивает о нём каждые 30 минут, пока отказ не
  кончится. Ответ считается полученным в момент запроса: отказ, который пришёл, пока ответ был в пути, новее его.
- **Другой план или аккаунт.** Его окно может сбрасываться раньше известного, и тогда его status line неотличима от строки
  старого терминала: worfy её отбрасывает и сразу посылает usage-запрос. Решает ответ, поэтому полоса и порог Autopilot-а
  показывают новую долю примерно за минуту. Этот запрос идёт не чаще раза в минуту, сколько бы терминалов ни было открыто, а
  неудачный сам не повторяется: пока ответа нет, действует правило слияния ниже. Старый терминал может рисовать днями, поэтому
  с каждым таким запросом пауза растёт: 1, 2, 5, 10, затем 30 минут. Заново её начинает только сброс, которого worfy ещё не
  видел, в строке или в ответе. Поэтому там, где чередуются два известных окна, например Session старого аккаунта рядом с
  терминалом нового, доля другого окна может стоять до 30 минут, а если Session старого аккаунта работает во время каждого запроса, то дольше. Ответ, который называет другое окно, важнее status line, пришедшей, пока он
  был в пути. Когда ответ или событие SDK заменили окно на окно с более ранним сбросом, старый терминал заменённое окно не
  возвращает: worfy помнит последние пять таких окон до их сброса и спрашивает об их строках только раз в 30 минут. Поэтому
  возврат на прежний план может стать виден на 30 минут позже, если о нём не сообщит Session. Если этот запрос не удался,
  строка считается так, будто окно никогда не заменяли, до следующего удачного запроса.
- **Status line требует согласия.** `statusLine` пользователя в `settings.json` меняется только через миграцию Harness
  ([ADR-0040](../../adr/0040-harness-delivery-local-marketplace.md),
  [ADR-0047](../../adr/0047-harness-lessons-by-pr-early-owner-switch.md)). Status line пользователя сохраняет свой вывод и exit code.
- **Скрипт живёт в доме Harness.** worfy копирует его из приложения в `~/.claude/worfy-harness/` и направляет status line
  туда, поэтому после удаления приложения status line продолжает работать: скрипт всё так же запускает собственную команду
  пользователя. Status line, которая запускает копию внутри приложения, как писали прежние сборки, перенаправляет форма
  миграции Harness. Каждый старт установленного приложения заменяет эту копию своей, если они различаются, поэтому Update
  приносит исправленный скрипт; копию он никогда не создаёт и никогда не идёт за командой status line, которая принадлежит
  самому пользователю.
- **Одно правило слияния.** Более новое обновление заменяет старое того же окна. Обновление без времени сброса сохраняет известный сброс,
  пока тот впереди, а обновление без статуса сохраняет известный статус в пределах того же окна: сбросы не дальше часа друг от друга.
  Обновление об окне, сброс которого к моменту получения уже прошёл, ничего не говорит о том, что сейчас: окно, сброс
  которого ещё впереди, оно не заменяет. Не заменяет его и status line со сбросом больше чем на час раньше известного:
  терминал, открытый с прошлой недели, снова рисует её числа.
- **Что кончает отказ.** Окно, в котором Vendor отказал, остаётся закрытым до своего сброса, а если время сброса
  неизвестно, — час. Раньше его открывают три вещи: доля ниже 100 % из события SDK или из usage-запроса (Limits
  сбросили раньше срока или план повысили), статус этого окна, который разрешает работу, и время сброса больше
  чем на час позже: это уже новое окно. Обновление без доли отказ не кончает, обновление о другом окне тоже. Не кончает
  его и status line: терминал снова рисует числа своего последнего ответа, а они могут быть старше отказа. Если работают
  только терминалы, worfy узнаёт о раннем сбросе из usage-запроса, в пределах 30 минут. До времени, до которого
  продлился бы снятый отказ, status line не возвращает и его долю. Не отменяет она и того, что сказали об окне SDK или
  usage-запрос: `limits.json` хранит, когда они в последний раз сказали, что место есть (`roomToldAt`), под долями,
  которые терминал рисует для того же окна. Ожидание, которое слушает только такое слово, слышит его, что бы ни пришло последним.
  Исключение — доля 100 %: и из терминала она говорит, что окно исчерпано, и отменяет такое слово.
- **Часы, которые спешили.** Данные с временем из будущего считаются полученными сейчас, поэтому более новые
  их заменяют.
- **Окно, которого у плана нет.** Сказать это может только usage-запрос: окно, которое его ответ отдаёт как null, — окно,
  которого у плана нет, и `limits.json` хранит это в `absent`. Окно, которое ответ пропускает, ничего не говорит: когда
  usage endpoint падает, Claude Code отвечает по прежним данным и пропускает окно, сброс которого прошёл. Два других
  источника пропускают окно, по которому у них нет данных, поэтому оно остаётся «no data». Побеждает более новое слово:
  ответ убирает окно, известное до него, а данные, полученные после него, возвращают окно. Usage-запрос пропускается, пока
  окна, которые есть у плана, свежие.
- **Окна Codex.** Два источника: фоновый опрос при старте и каждые 30 минут — полный список, который заменяет известное
  (он сначала спрашивает аккаунт и забывает окна, когда пользователь вышел), — и уведомление
  `account/rateLimits/updated` во время хода Session Codex, которое сливается с окнами, прочитанными последними: окно,
  которого в нём нет, остаётся, а окно с `limitId`, отличным от `codex` (это quota одной модели), ничего не меняет. Они
  хранятся только в памяти; `limits.json` хранит форму Claude.
- **Ход Codex, отклонённый его Limits,** даёт событие `limit_reached` перед результатом хода: окна читаются снова на
  собственном app-server Session, и исчерпанное окно с временем сброса — то, которого надо ждать; иначе это quota, ждать
  которую нечего.
- **Своё окно у каждого Vendor account.** Каждый аккаунт хранит свои Limits: первый аккаунт Vendor-а — в `limits.json` и
  `statusline-limits.json` папки данных, как до аккаунтов, любой другой — в `limits-<id>.json` и
  `statusline-limits-<id>.json`, названных по id аккаунта, никогда по его e-mail
  ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md), Amendment от 2026-12-09). `rate_limit_event` Session идёт
  аккаунту, под которым она запущена, что бы Project ни называл к этому времени.
  Status line папки аккаунта называет аккаунт скрипту
  (`--worfy-account <id>`); «Set up…» в «Limits from terminal» направляет status line каждой существующей папки аккаунта,
  после того же согласия. Usage-запрос и опрос Codex для аккаунта, отличного от первого, идут в папке этого аккаунта и
  только пока его использует какой-то Project.
- **Ожидание читает аккаунт своей Session.** Ожидание Limits у run-а Autopilot, Auto-continue Orchestrator-а и ожидание
  Limits у Session на Canvas идут по аккаунту, под которым работает ждущая Session. Ждать под другим аккаунтом, чем у её
  Project-а, приложение Session не оставляет: пока идёт run Autopilot-а, аккаунт не меняется, а без run-а «Stop Sessions and
  change» сначала останавливает Sessions Project-а, и их ожидания на этом кончаются ([Projects](projects.md)).
- **Всё остальное читает аккаунт Project-а.** Бюджет run-а перед Wave, порог Schedule
  ([ADR-0118](../../adr/0118-schedules.md), Amendment от 2026-12-09), прогноз run-а и действия Assistant-а над
  Orchestrator-ом читают окно аккаунта, который называет Project ([Projects](projects.md)); Project на
  «Work» никогда не ждёт сброса другого аккаунта. Собственное пробуждение Assistant-а, его проверка бюджета и
  Terminal AI по-прежнему читают окно первого аккаунта: они работают на Machine, а не на
  аккаунте Project-а. Пресет Plan в Settings читает план аккаунта, в котором работает Session, и называет его, когда у
  Vendor-а два аккаунта. Limits ledger считает в окне аккаунта только Session в папках этого аккаунта, в том числе Session
  самого Project-а, а вызовы Assistant-а — только в окне первого аккаунта. Список того, что потратил Project, по-прежнему
  показывает его работу на всех аккаунтах: у Project-а, который перешёл на другой аккаунт внутри окна, доля недели в
  строке — это её вес по курсу аккаунта, который Project называет сейчас. Поэтому работа на другом аккаунте показывает,
  сколько она заняла бы здесь, а строки в сумме могут дать больше, чем процент аккаунта.

#### Windows

На Windows приложение не открывает watch папки данных: файл status line только проверяется раз в секунду. Эта папка — ещё и профиль
Chromium, который пишет туда постоянно, а на каждое событие watch-а папки код слежения за файлами Node (libuv) заставлял главный процесс
ждать; страница в это время не отвечала (worfy-polish 47). Watch, явно переданный tracker-у, по-прежнему закрывается при первом
событии о том, что папки данных нет: Windows слала бы такие события без конца, а проверка раз в секунду продолжается.

### Implementation

| Что | Где |
| --- | --- |
| Чтение источников, слияние, полосы (чистый код) | `src/shared/agent/limits.ts` |
| Tracker, `limits.json` в папке данных, слежение за файлом status line; tracker на каждый Vendor account (`LimitsByAccount`) | `src/main/agent/limits.ts` |
| Limits Project-а: окно его Vendor account, аккаунты, которые спрашивает probe | `src/main/agent/project-limits.ts` |
| Usage-запрос, опрос Codex | `src/main/agent/limits-usage.ts` |
| Окна и события Codex | `src/main/vendors/codex/limits.ts`, `src/main/vendors/codex/session.ts` |
| Скрипт за status line | `scripts/statusline-bridge.sh`, `scripts/statusline-bridge.mjs` |
| Handler-ы, каналы | `src/main/ipc/limits.ts`, `src/shared/ipc/limits.ts` |
| Полосы | `src/renderer/shell/toolbar/LimitsMeter.tsx`, `src/renderer/limits/LimitBar.tsx`, `src/renderer/limits/useLimits.ts` |
| Доля недели на Canvas: снимок ledger-а, его слова, chip и место на карточке | `src/renderer/canvas/badges/limits-share.ts`, `src/renderer/canvas/badges/LimitsShare.tsx`, `src/renderer/canvas/badges/limits-share.css`, `src/renderer/canvas/ticket-card.ts` |
| Ledger, который она читает | `src/main/usage/service.ts`, `src/shared/ipc/ledger.ts` |

**Поток данных.** Каждый источник передаёт обновления по окнам в `LimitsTracker`, который их сливает, сохраняет состояние и сообщает
подписчикам. Окна Codex идут в тот же tracker как список на Vendor-а. Окно открывает `limits.open`, а затем получает
`limits.changed` с новым видом целиком: состояние Claude и окна каждого другого Vendor-а, в который выполнен вход. Окно
перерисовывается каждые 60 секунд, чтобы полоса устаревала и без нового значения.

**По link.** Оба канала открыты [Linked machine](link.md) с Read only или Full access, и ни один не даёт ей писать в Limits. Об
аккаунте они сообщают ей Vendor-а, номер и окна; номер стоит на месте метки и id аккаунта (`linkedLimitsView`), считается с 1 среди
аккаунтов своего Vendor-а и не меняется, пока worfy работает, в том числе после удаления другого аккаунта. Поля, которые уходят,
названы по одному. Toolbar окна на Linked machine показывает Limits своей Machine, с метками.

**Главные test-ы.** `test/unit/limits.test.ts`, `test/unit/limits-usage.test.ts`, `test/contract/limits.test.ts`,
`test/contract/limits-watch-root.test.ts`, `test/unit/limits-meter.test.tsx`, `test/contract/codex-session-limits.test.ts`,
`test/e2e/limits.spec.ts`, `test/e2e/limits-vendors.spec.ts`; Vendor account-ы: `test/contract/limits-accounts.test.ts`,
`test/unit/limits-accounts.test.ts`, `test/unit/limits-meter-accounts.test.tsx`; Linked machine: `test/contract/limits-linked.test.ts`; доля недели на Canvas:
`test/unit/limits-share.test.tsx`, `test/unit/ticket-card.test.tsx`, `test/unit/orchestrator-node.test.tsx`,
`test/e2e/limits-share.spec.ts`.
