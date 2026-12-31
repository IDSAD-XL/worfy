# Results and Library

> Перевод [английской версии](../results.md), commit `same-pr`.

Что сделала работа Project-а, в одном месте. **Result** — то, что сделала работа и что можно открыть: Card, HTML-прототип
темы Product Session, скриншот или клип из Evidence Ticket-а, или Code story. **Results** — раздел Project panel, который
показывает самые новые из них плитками; **Library** — слой поверх окна со всеми Result-ами Project-а. **Pinned Card** —
Card, которая держится вкладкой Project panel. Термины объяснены в [Concepts](concepts.md); сама панель описана на
странице [Project panel](project-panel.md).

## Results

### Behaviour

**Где стоит.** Results — второй раздел вкладки Work в Project panel, между Needs you и In work. Панель стоит только рядом
с разговором Orchestrator-а, поэтому другого места у Results нет.

**Плитки.** Плиткой становится только Result с картинкой: Card, прототип, скриншот, клип. Code story плиткой не бывает
никогда. Плитки идут от новых к старым: четыре в сетке 2×2 или один ряд из двух, пока в Needs you ждёт больше одного Ask.

- Скриншоты одного Ticket-а — одна плитка: его самый новый скриншот и «+N» за остальные.
- Светлый и тёмный снимок одного экрана (`<name>-light.png` и `<name>-dark.png`) — один скриншот; плитка показывает тот,
  что соответствует теме worfy. `<name>.png` — светлый снимок для `<name>-dark.png`, у которого нет `<name>-light.png`;
  рядом с `<name>-light.png` это отдельный скриншот.
- Клип показывает свой первый кадр со значком ▶.
- Card и прототип показывают нарисованную плитку — значок своего вида и заголовок, — пока их картинка не снята
  ([Pictures of Cards and prototypes](#pictures-of-cards-and-prototypes)).
- Под картинкой плитка пишет заголовок, вид и как давно («just now», «5 min ago», «3 h ago», «2 d ago»).

Плитка показывает копию своего скриншота шириной не больше 480 пикселей — для `.png`, `.jpg`, `.jpeg`, `.gif` и `.webp`
одинаково. worfy делает её один раз на файл, в JPEG (в PNG, если у картинки есть прозрачные пиксели). Открытый скриншот
показывается целиком.

**Пока список читается.** Через 150 ms на месте плиток встают контуры одного их ряда того же размера; до этого они места не
занимают, и у Project-а, которому показать нечего, остаётся один заголовок. Через 5 секунд поверх контуров появляется «Still
loading…», а в окне Linked machine — с её именем. Список, который не прочитался, говорит почему, рядом «Retry». Плитка, чья
картинка ещё едет, показывает контур на месте картинки, а клип показывает ▶, когда пришёл его первый кадр. Правила те же,
что у [Transcript](transcripts-and-usage.md).

**Семь дней тишины.** Если за последние 7 дней не появилось ничего с картинкой, плиток нет. Заголовок с «View all»
остаётся, строка Code stories тоже.

**Строка Code stories.** Под плитками строка «N Code stories since yesterday →» («1 Code story», если одна) считает
Code stories с начала вчерашнего дня по местному времени. Если их нет, строки нет. Она открывает Library только на Code
stories; «View all» в заголовке открывает её со всеми видами.

**Открытие плитки.**

| Вид | Что открывается |
|---|---|
| Card | Её подробности на месте разделов, назад — «← Work»: её картинка, когда она менялась, Open on Canvas и Pin |
| Prototype | [Prototype viewer](#prototype-viewer) поверх окна |
| Screenshot | Скриншот поверх окна, в теме worfy |
| Clip | Клип, который играет поверх окна |
| Code story | Её Story view ([Code stories](code-stories.md)) |

**In work.** Строка In work, у Ticket-а которой в Evidence есть скриншот или клип, показывает самый новый из них слева от
заголовка. Картинка Card там не показывается: её снимают, только пока на экране её собственная плитка.

Плитки — это кнопки, до них доходят клавишей Tab. Screen reader слышит заголовок, вид и как давно, а затем число других
скриншотов, за которые стоит плитка.

#### On a Linked machine

Окно на Project-е Linked machine показывает те же картинки, что и окно самой этой Machine: плитки, подробности Card и
строки In work. Само оно картинок не снимает. Machine Project-а отправляет каждый файл по link по Result-у, к которому он
относится, и никогда по пути, в том числе при доступе Read only. Скриншот или клип и там открывается поверх окна, а
прототип — в viewer этой Machine. Скриншот Linked machine приходит целиком, без копии в 480 пикселей. Machine, чей worfy
ещё не отправляет такие файлы, показывает «Preview on the other Machine» на месте картинки. Файл, который не пришёл, на
своём месте пишет почему, на плитке и поверх окна: «The other Machine is not reachable», «File not found», «File over 8
MB» или «File cannot be shown». worfy запрашивает его снова каждые 30 секунд, десять раз подряд и ещё десять каждый раз,
когда вы возвращаетесь в окно, и показывает, как только он появился. Файл больше 8 MB снова не запрашивается. Файл,
который окно не может нарисовать, загружается ещё один раз и ещё по разу каждый раз, когда вы возвращаетесь в окно.
Скриншот или клип этой Machine, который не загрузился поверх окна, тоже пишет почему и так же появляется снова; его
плитка остаётся нарисованной, с заголовком. Сам link описан на странице [Link](link.md).

### How it works

- **Что такое Result**, решается один раз, в main, для всего приложения: четыре вида выше, у каждого своё время, своё
  происхождение и то, что его открывает. Окно только показывает список, который присылает main. Модель не спрашивается
  ([ADR-0120](../../adr/0120-results-and-library.md)).
- **Время Result-а зависит от его вида.** Result-ы идут по нему, от новых к старым.

  | Вид | Его время |
  |---|---|
  | Card | Последнее изменение её файлов |
  | Prototype | Commit, который принёс эту версию файла в main-ветку; для версии, которой в main-ветке никогда не было, — время файла на диске |
  | Screenshot, clip, файл Code story | Commit, который добавил файл в main-ветку |
  | Code story, сделанная кнопкой | Когда worfy её сохранил |

  При чтении из папки (Silent mode, корень Tickets вне git) временем файла считается его время на диске.
- **Откуда Result.** Card: Session, которая правила её последней, и Epic или Ticket, к которому её привязал `link_card`.
  Прототип: его тема. Скриншот или клип: его Ticket и PR этого Ticket-а. Code story: её PR и Ticket.
- **Время commit-ов берётся из `git log`**, в двух собственных процессах, никогда не чтением в main thread. Они
  запускаются снова, только когда main-ветка стоит на другом commit, чем при прошлом чтении, и только пока окну нужен
  список.
- **Список следует за своими источниками.** Список Project-а читается, когда окно впервые его просит, а затем снова по
  событиям его источников, пока хоть одно окно подписано: файлы его Card, папки тем (обходятся каждые 2 секунды — без
  watcher), модель workflow и сдвиг main-ветки, Code story, сохранённая кнопкой, сохранённая картинка Card. Project
  читается не чаще раза в секунду, а список, равный предыдущему, повторно не отправляется. Когда уходит последнее окно,
  список сбрасывается.
- **Файл Evidence берётся из commit своей строки.** Адрес скриншота или клипа несёт commit main-ветки, из которого была
  прочитана его строка Evidence, а байты берутся из git-объектов этого commit. Поэтому папка Project-а, отставшая от main,
  всё равно показывает файл ([Evidence](evidence.md), «Screenshots and clips»).
- **Копию скриншота делают вне main process приложения**, чтобы новая плитка не держала приложение, пока декодирует
  большой скриншот. На macOS PNG уменьшает системный Quick Look; любую другую картинку, а на Windows и Linux — каждую,
  уменьшает скрытая страница самого worfy: без окна, без сети, ей дают только байты картинки. Копию, которую ни один из
  них не сделал за 2 секунды, и копию, запрошенную до того, как скрытая страница готова, main process делает сам, а его
  log пишет почему.
- **В репозиторий ничего не пишется.** Список нигде не хранится. Картинки Card и прототипов и Pinned Card хранятся в
  папке данных Project-а ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)).

### Implementation

| Что | Где |
|---|---|
| Контракт Result-а | `src/shared/results/result.ts` |
| Правила: что такое Result, его время, его происхождение, порядок, плитки и «+N» | `src/shared/results/rules.ts` |
| Факты и события списка; время commit-ов | `src/main/results/sources.ts`, `src/main/results/times.ts` |
| Hub: один список на Project для всех окон | `src/main/results/hub.ts` |
| Каналы `results.get`, `results.changed`, `results.close` | `src/shared/ipc/results.ts`, `src/main/ipc/results.ts` |
| Список в окне | `src/renderer/project-panel/results-store.ts` |
| Раздел, его плитки, 7 дней, сетка или ряд | `src/renderer/project-panel/Results.tsx`, `src/renderer/project-panel/results-tiles.ts` |
| Картинка плитки, нарисованная плитка, подробности Card | `src/renderer/project-panel/ResultPicture.tsx` |
| Открытие Result-а; что открывается поверх окна | `src/renderer/project-panel/open-result.tsx`, `src/renderer/project-panel/ResultOverlay.tsx`, `src/renderer/project-panel/results-actions.ts` |
| Копия скриншота и файл из commit | `src/main/images/protocol.ts`, `src/main/images/copy-renderer.ts`, `src/main/images/stores.ts` |
| Строка In work | `src/renderer/project-panel/InWork.tsx` |

**Поток данных.** Окно просит `results.get` для своего Project-а. Hub читает факты из `sources.ts` — Card, папки тем,
модель workflow, время commit-ов, истории, сохранённые кнопкой, картинки, — и `assembleResults` из `rules.ts` собирает
упорядоченный список. Пока окно подписано, hub следит за источниками и отправляет каждый новый список через
`results.changed`. Окно выбирает плитки через `shownTiles`.

**Главные test-ы:**

- `test/unit/results.test.ts`: правила — виды, время, происхождение, порядок, две темы одного экрана, «+N».
- `test/contract/results-list.test.ts`: список настоящей папки Project-а и git-репозитория и его события — Card
  изменилась, `git log` снова только при сдвиге main-ветки, Silent mode, неизменённый список не отправляется дважды,
  версии картинок, тот же список для окна Linked machine.
- `test/unit/project-panel-results.test.tsx`: раздел — сетка и ряд, 7 дней, строка Code stories, открытие каждого вида,
  имя, которое слышит screen reader.
- `test/contract/evidence-from-commit.test.ts`: файл Evidence из commit своей строки.

## Library

### Behaviour

**Как открывается.** «View all» в Results открывает Library со всеми видами, а строка Code stories — на Code stories.
«Library» в Command palette и View ▸ Library в меню приложения (⇧⌘L, на Windows Ctrl+Shift+L) открывают её из любого
вида, с Canvas тоже, на Project-е, который показывает окно. «View all in Library» во вкладке Materials в Epic overview
открывает её на Result-ах этого Epic-а ([Epic overview](epic-overview.md)). View button для неё нет.

**Что показывает.** Library — слой поверх окна; Esc закрывает её. Result-ы идут по дням, от новых к старым: «Today»,
«Yesterday», затем дата. День показывает сверху свои плитки — те же, что в Results, скриншоты одного Ticket-а в одной
плитке с «+N», — а под ними свои Code stories строками: заголовок, PR, Ticket, время. Каждый Result говорит, откуда он:
его Ticket, PR и Session (первые 8 символов её id), а прототип — свою тему.

- **Фильтр** по виду: All, Cards, Prototypes, Screenshots (клипы тоже), Code stories.
- **Поле Epic**: All Epics или один Epic, из которого пришёл Result. Открытая из Epic overview, Library держит этот Epic,
  даже если у него ещё нет ни одного Result-а. Поле работает вместе с фильтром и поиском.
- **Поиск** по заголовку, Ticket-у («worfy-results 06» или «worfy-results/06»), PR («#2692»), Session и теме прототипа.
  Каждое слово запроса должно найтись в одном из них. Новый запрос или новый фильтр возвращает к первым 300.
- **Сначала 300 самых новых**, а «Show older» добавляет следующие 300.
- Пустой список пишет «No Results yet.», а поиск, который ничего не нашёл, — «Nothing matches.». Список, который ещё не
  прочитан, показывает контуры дня и его плиток, а который не прочитался — причину и «Retry», как в Results.

Result открывается так же, как из плитки Results. Скриншот, клип и viewer прототипа открываются поверх Library.
Подробности Card открываются внутри Library, назад — «← Library». Code story и Open on Canvas у Card переходят в другой
вид, и Library за ними закрывается.

**Картинки при прокрутке.** Плитка загружает свою картинку, только когда оказывается рядом с видимой частью списка, и
снова сбрасывает её, когда уходит от неё дальше чем на 1500 пикселей списка. Поэтому при долгой прокрутке в памяти только
картинки вокруг видимой части. Плитки, которые оказались рядом одновременно, идут по очереди: четыре картинки за кадр,
сначала видимые, а первый кадр клипа — по одному, когда окно простаивает (не позже чем через полсекунды), после
картинок; картинки, которые оказались рядом за это время, его не ждут.

#### On a Linked machine

Library Project-а Linked machine показывает картинки этой Machine, как и Results. Ничто в Library не пишет, поэтому при
доступе Read only видно всё.

### How it works

- **Один список.** Library показывает список, который main присылает для Results; второго списка и второго правила нет.
- **Чистые правила.** Дни, фильтр, поиск, 300 и число Code stories со вчерашнего дня — чистые функции от списка и
  времени. Начало дня берётся из календарной даты, поэтому день, в который летнее время начинается в полночь, не
  отрезает первый час от вчерашнего дня.
- **Слой, а не вид** ([ADR-0120](../../adr/0120-results-and-library.md)): он открывается из панели, строки Code stories и
  Command palette, где бы человек ни работал, и не добавляет View button. Он монтируется один раз в app shell.

### Implementation

| Что | Где |
|---|---|
| Дни, фильтр, Epic, поиск, 300, Code stories со вчерашнего дня | `src/shared/results/library.ts` |
| Слой, его плитки и строки, картинки рядом с видимой частью | `src/renderer/results/Library.tsx`, `src/renderer/results/library.css` |
| Открытие, с фильтром и Epic-ом | `src/renderer/results/library-store.ts` |
| Команда в Command palette; View ▸ Library | `src/renderer/palette/commands.ts`, `src/main/menu.ts` |
| Где монтируется | `src/renderer/shell/AppShell.tsx` |

**Главные test-ы:** `test/unit/library.test.ts` (дни, фильтр, Epic, поиск, 300, начало вчерашнего дня при переходе на летнее
время) и `test/unit/library-view.test.tsx` (слой, «Show older», имя, которое слышит screen reader, картинки рядом с
видимой частью, открытие Result-а).

## Pictures of Cards and prototypes

### Behaviour

**Когда.** Картинка Card снимается, пока её плитка на экране и окно показано, по одной за раз. worfy рисует страницу Card
поверх плитки на своей временной странице, в размере Node этой Card (360×280, если Card не показывает ни один Node), и
снимает картинку после 1,5 секунды тишины, но не позже 6 секунд. Картинка прототипа снимается так же, по одной за раз
вместе с картинками Card, со страницы, разложенной в 1280×800. Меню, toast-ы и tooltip-ы поверх плитки на картинку не
попадают.

**Повторно.** Изменение файлов или данных Card или темы worfy снимает картинку заново; у каждой темы своя картинка.
Изменение одних только данных не прерывает снимок, который уже идёт: плитка держит последнюю картинку тех же файлов и
снимает новую не чаще раза в 30 секунд. Картинка прототипа снимается заново, когда меняется его файл или тема worfy.

**Сбои.** После двух сбоев подряд плитка остаётся нарисованной, пока не изменятся файлы. Сбои считаются в памяти: после
перезапуска worfy пробует ещё два раза.

**Где хранятся.** В папке данных Project-а (`card-pictures`), никогда в репозитории. Картинка уходит вместе со своей Card
или прототипом; удаление Project-а из worfy удаляет его картинки, а остальная папка данных остаётся.

#### The rights of the page a picture is taken from

У этой страницы меньше прав, чем у Card на Canvas, а у страницы прототипа — ещё меньше:

| | Card на Canvas | Страница картинки Card | Страница картинки прототипа |
|---|---|---|---|
| Сеть | `connect-src https:` | Нет, даже после того как Card перешла на другую свою страницу | Нет |
| `data.get`, `workflow.get` | Отвечают | Отвечают | Card API нет совсем |
| `data.set` | Пишет | Отвечает успехом и ничего не пишет | — |
| `ask` | Спрашивает вас | Отвечает «canceled», без диалога | — |
| localStorage, IndexedDB | Свои у Card | Свои, в памяти, стираются до и после каждой картинки; Card на Canvas их никогда не видит | Нет |
| Мышь и клавиши | Да (мышь — когда её Node активен) | Нет | Нет |
| Окна, диалоги, загрузки, разрешения | Нет | Нет | Нет |
| Отдаваемые файлы | Файлы Card | Файлы Card | Только файлы `.html` из папки своей темы: никаких других файлов, никаких путей за пределы папки, никаких ссылок на файлы в другом месте |

Одно известное ограничение: `<link rel="dns-prefetch">` с именем, которое выбрала Card, всё равно делает обычный
DNS-запрос для этого имени. Страница ответа от него не получает ([ADR-0121](../../adr/0121-card-and-prototype-picture.md),
Amendments).

### How it works

- **Временный `<webview>`.** Страница — это `<webview>` на собственной partition в памяти (`worfy-card-snapshot`), со
  своим handler `worfy-card` и своим фильтром запросов; main снимает собственную поверхность guest. Spike сравнил его с
  iframe в плитке и снимком окна: iframe забирал клавиши, предназначенные разговору, и замораживал окно при зависшей Card,
  а `<webview>` не делал ни того, ни другого ([ADR-0121](../../adr/0121-card-and-prototype-picture.md)).
- **Защита в несколько слоёв.** CSP снимка (`connect-src 'none'`, изображения и шрифты только свои и `data:`), фильтр
  запросов session, который пропускает только `worfy-card:` (`worfy-prototype:` для прототипа), `data:` и `about:`, proxy
  в никуда для WebRTC, `disableDialogs`, запрет `window.open`, отмена загрузок, отказ в разрешениях. Card API вставляется
  в страницу протоколом: моста к окну нет.
- **В CSP sandbox прототипа нет `allow-same-origin`**: его origin непрозрачный, поэтому localStorage, IndexedDB и cookies
  ему недоступны. В sandbox Card он есть — для её собственного хранилища в памяти.
- **Страница следует теме картинки**, а не системы: main задаёт ей `prefers-color-scheme` через собственный debugger.
- **Версия картинки** записана в имени её файла: hash того, когда менялись файлы Card, и её данных, или того, когда менялся
  файл прототипа.

### Implementation

| Что | Где |
|---|---|
| Движок: очередь, тайминги, защита, файлы | `src/main/results/card-pictures.ts` |
| Страница картинки Card: её CSP и её Card API | `src/main/cards/protocol.ts` |
| Страница прототипа: схема `worfy-prototype`, её CSP, папка темы | `src/main/results/prototype-pages.ts`, `src/main/schemes.ts`, `src/main/product/topic.ts` |
| Какой `<webview>` может подключиться | `src/main/browser/attach-policy.ts`, `src/main/window.ts` |
| Страница поверх плитки и очередь окна | `src/renderer/project-panel/CardSnapshot.tsx`, `src/renderer/project-panel/card-snapshots.ts` |
| Store `card-pictures-<project label>`; их удаление вместе с Project-ом | `src/main/images/stores.ts`, `src/main/projects/store.ts` |

**Главные test-ы:** `test/contract/card-pictures.test.ts` (тайминги, сбои, повторный снимок через 30 секунд, файлы и их
удаление), `test/contract/card-snapshot-protocol.test.ts` (Card API страницы), `test/contract/prototype-scheme.test.ts`
(какие файлы страница прототипа получает и в каких ей отказано), `test/contract/web-policy.test.ts` и
`test/unit/webview-attach-policy.test.ts` (правило подключения), `test/unit/card-snapshot.test.tsx` (очередь окна),
`test/e2e/results-card-picture.spec.ts` (настоящая картинка, сеть, зависшая Card, обе темы, прототип).

## Prototype viewer

### Behaviour

Прототип открывается внутри worfy, в viewer поверх окна, из Results и из Library. Шапка viewer называет прототип и его
тему. Вкладка Materials в [Epic overview](epic-overview.md) открывает прототип `.html` из материалов Epic-а в том же
viewer, и тогда его шапка называет Epic. Close и Esc закрывают его, Esc — и когда фокус внутри страницы. Вторая кнопка, «Open in the default program»,
открывает файл там после вопроса, который worfy задаёт для любого HTML-файла.

У страницы в viewer права страницы картинки прототипа, с одним отличием: она может обращаться к сети по https, как Card
на Canvas. Она не получает ни хранилища, ни API worfy, не открывает окон, диалогов и загрузок, не получает разрешений и
никогда не уходит с адреса прототипа (якорь внутри него остаётся). Она следует теме worfy, в том числе её смене.

Окно, которое загружается заново (View ▸ Reload), закрывает свои viewer-ы, и так же делает окно, страница которого упала.
Прототип, открытый после этого, читается или запрашивается заново.

Прототип из материалов Epic-а может ещё грузить файлы рядом с собой: картинки, CSS, скрипты и шрифты в своей папке и в
папках под ней. Они читаются так же, как Epic overview читает свои материалы: в Full mode из того же commit-а main, в
Silent mode из Workflow folder, и только внутри корня Ticket-ов и Workflow folder. Путь за пределы папки прототипа — `..`,
абсолютный путь, скрытый файл или папка, ссылка на файл в другом месте — не получает ничего. Прототип темы Product
Session, открытый из Results, отдаётся один, как раньше ([ADR-0121](../../adr/0121-card-and-prototype-picture.md),
Amendment 2026-12-09).

#### On a Linked machine

Прототип Project-а Linked machine открывается в viewer этой Machine. Пока viewer открыт, worfy держит копию его файла в
своей папке данных (не больше 8 MB; прототип больше этого там не открывается), удаляет её, когда закрывается viewer или
его окно или когда это окно загружается заново, и убирает оставшиеся при своём запуске. «Open in the default program» там
показывает «File is on <Machine>». Прототип из материалов Epic-а приходит так же, через `epic.material` той Machine, и
отдаётся без файлов рядом с ним.

### How it works

- **Та же схема, что у картинки**, `worfy-prototype`, на собственной session (`worfy-prototype-viewer`, в памяти), с CSP
  страницы картинки плюс `connect-src https:`. Session пропускает только эту схему, `data:`, `about:` и `https:`. Handler
  отдаёт только файл, который открыт в каком-нибудь окне
  ([ADR-0120](../../adr/0120-results-and-library.md), Amendment 2026-12-06).
- **Прототип из материалов Epic-а** получает адрес, который называет его viewer,
  `worfy-prototype://material-<token>/<file>`, поэтому каждый такой viewer — свой origin; путь под ним — файл папки
  прототипа. main читает прототип и каждый файл рядом с ним внутри границы чтения каналов `epic` и отдаёт только те виды,
  которые может отдать Card.
- **Несколько viewer-ов сразу.** У каждого viewer свой token, поэтому viewer поверх Results и viewer поверх Library
  работают рядом, и закрытие одного оставляет другой. Два viewer-а одного прототипа темы делят его адрес, в том числе в
  двух окнах. Для прототипа Linked machine каждый держит свою копию, а странице отдаётся самая новая копия из ещё открытых.
- **Окно, которое загружается заново**, сохраняет свои web contents, и его старая страница ничего не закрывает. main
  забывает viewer-ы этой страницы, когда приходит новый document, а прототип, который ещё читается или запрашивается для
  старой страницы, не открывается.
- **Esc внутри страницы** перехватывает main до того, как его получит страница, и отправляет окну, а окно закрывает
  viewer.

### Implementation

| Что | Где |
|---|---|
| Viewer-ы в main: session, guest, Esc, тема | `src/main/results/prototype-viewer.ts` |
| CSP viewer и страница по её адресу | `src/main/results/prototype-pages.ts` |
| Прототип из материалов Epic-а и файлы рядом с ним, внутри границы чтения | `src/main/ipc/epic.ts` (`materialPrototype`) |
| Копия прототипа Linked machine | `src/main/results/linked-prototypes.ts` |
| Каналы `results.prototype.open`, `results.prototype.close`, `results.prototype.escape` | `src/shared/ipc/results.ts`, `src/main/ipc/results.ts` |
| Dialog | `src/renderer/results/PrototypeViewer.tsx`, `src/renderer/results/prototype-viewer.css` |

**Главные test-ы:** `test/contract/prototype-viewer.test.ts` (два viewer-а в одном окне, два viewer-а одного прототипа,
окно, которое загружается заново, поздний ответ, сеть только по https, Esc внутри страницы, тема, удаление копии прототипа
Linked machine, прототип из материалов Epic-а в Full mode и Silent mode с отданными файлами рядом и отказом пути наружу),
`test/contract/prototype-scheme.test.ts` (адреса
прототипа из материалов Epic-а), `test/e2e/results-prototype-viewer.spec.ts` (открытие из Results, из Library и из
вкладки Materials, чего странице нельзя, Esc внутри неё, тема).

## Files of a Linked machine's Results

### Behaviour

Что видит окно на Project-е Linked machine, описано в разделах выше, под «On a Linked machine». Смотреть картинки,
подробности Card и прототип — это чтение: работает при доступе Read only и при Full access.

### How it works

- **По Result-у, никогда по пути.** Machine окна спрашивает Machine Project-а через `results.file`: Project, id Result-а
  и нужную часть (`light`, `dark` или `prototype`), со смещением и длиной. Та Machine находит Result в своём списке и
  читает только его файл: картинку Card или прототипа — из картинок своей папки данных, файл Evidence — из commit его
  строки, `.html` прототипа — из папки его темы.
- **Отказы.** Project не этой Machine — ошибка; id не из списка и часть, которой у Result-а нет, — `missing`; картинка или файл
  Evidence больше 8 MB — `too-large`, а прототип больше 8 MB — `missing`: папка темы его не отдаёт. Файл идёт кусками не
  больше 4 MB.
- **Уменьшенная копия картинки** — тоже часть: `light-small` и `dark-small`, картинка этой темы шириной не больше 600
  пикселей. Ни одно окно worfy её пока не запрашивает: плитка скриншота Linked machine по-прежнему получает весь файл.
  Machine Project-а находит картинку с теми же проверками и тем же пределом 8 MB, что и целую, делает копию на каждый
  запрос и нигде её не хранит. Картинка не шире приходит как есть. Клип и картинка, которую не удалось прочитать,
  отвечают `no-copy`; Code story, у которой картинки нет, — `missing`. Копии делаются по четыре сразу, и картинка никогда
  не декодируется в main process приложения, даже когда Quick Look и скрытая страница не справились: тогда ответ —
  `no-copy`. Если скрытая страница упала, каждую её копию пробуют ещё раз, по одной. worfy, который не знает эту часть,
  отказывает в вызове.
- **Адрес в окне** — `worfy-image://results.<machine label>/<result id>`, с Project-ом, частью и ключом, который меняется
  вместе с файлом, поэтому новый файл — это новый адрес. Клип отдаётся диапазонами, как на своей Machine.

### Implementation

| Что | Где |
|---|---|
| Канал `results.file` | `src/shared/ipc/results.ts`, `src/main/ipc/results.ts` |
| Поиск файла Result-а | `src/main/results/result-files.ts`, `src/main/results/hub.ts` |
| Уменьшенная копия | `src/main/results/result-files.ts`, `src/main/images/protocol.ts` (`offMainOnlyResizer`), `src/main/images/copy-renderer.ts` |
| Сторона окна: адрес, файлы, полученные по link | `src/renderer/project-panel/result-files.ts`, `src/shared/images.ts`, `src/main/images/remote.ts`, `src/main/images/protocol.ts` |

**Главные test-ы:** `test/contract/results-file.test.ts` (отказы, целые куски, Evidence из commit, диапазоны, уменьшенная
копия каждого вида Result-а, Read only и Full access по настоящему link), сценарий `results-small-pictures` в
`test/contract/main-thread-budget.test.ts` (60 уменьшенных копий сразу), `test/unit/link-access.test.ts` (`results.file` — это чтение),
`test/unit/result-file-failed.test.tsx` (причина на месте файла, который не пришёл, и как часто его запрашивают),
`test/e2e/results-linked.spec.ts` (два связанных worfy: Library, подробности Card и прототип другой Machine).

## Pinned Card

### Behaviour

**«+»** стоит слева от шеврона панели, «Add to the Project panel». В нём два пункта:

- **Scheduled tasks** открывает вид Schedules ([Schedules](schedules.md)).
- **Pin a Card** показывает Card Project-а, от новых к старым, на месте вкладки, с «← Back»; если их нет, пишет «This
  Project has no Cards yet.»

Pin a Card или Pin в подробностях Card делает эту Card четвёртой вкладкой панели, **Pinned Card**: это сама Card, живая,
в том же frame, с тем же Card API и теми же правами, что на Canvas ([Cards](cards.md)). Её Node-ы на Canvas не меняются.
Project закрепляет одну Card: второй Pin заменяет первую, а Unpin на вкладке убирает вкладку. Pin в подробностях уже
закреплённой Card открывает её вкладку. Вкладка стоит последней и есть только, пока Card закреплена; Card, чьей папки
нет, показывает «Card files missing», как на Canvas. После перезапуска закреплённая Card снова на месте.

#### On a Linked machine

Окно на Project-е Linked machine показывает вкладку и Card в ней, но ничего не закрепляет и не открепляет: Pin, Pin a
Card и Unpin неактивны, рядом указана причина. Machine Project-а тоже отказывает в таком вызове, при любом доступе,
включая Full access: «A Card is pinned only on the Machine of its Project, not from a Linked machine.»

### How it works

- **Тот же frame, а не копия.** Вкладка рисует тот же iframe, что и Node Card, а её обёртка несёт id Card, поэтому мост
  Card API окна отвечает ей с теми же правами, что и Node.
- **Одна запись на Project**, `pinned-card.json` в папке данных Project-а (`{ "cardId": … }`; Unpin пишет `null`),
  никогда в репозитории ([ADR-0120](../../adr/0120-results-and-library.md)). Окно читает её, когда впервые показывает
  панель, и меняет только своими Pin и Unpin.
- **Pin по link отказывает handler.** `pinnedCard.set` отказывает каждому вызову, пришедшему через Link, при любом
  доступе; `pinnedCard.get` — это чтение.

### Implementation

| Что | Где |
|---|---|
| «+» и Pin a Card | `src/renderer/project-panel/PanelPlus.tsx` |
| Вкладка, Pin и Unpin | `src/renderer/project-panel/PinnedCardTab.tsx`, `src/renderer/project-panel/pinned-card.ts`, `src/renderer/project-panel/tab.ts` |
| Frame Card, общий с Node | `src/renderer/canvas/nodes/card-frame.ts` |
| Каналы `pinnedCard.get` и `pinnedCard.set` | `src/shared/ipc/pinned-card.ts`, `src/main/ipc/pinned-card.ts` |
| Запись в папке данных | `src/main/projects/pinned-card.ts` |

**Главные test-ы:** `test/unit/project-panel-pinned.test.tsx` (вкладка, «+», второй Pin, мост отвечает вкладке, окно
Linked machine) и `test/contract/pinned-card-ipc.test.ts` (запись, отказ через Link).
