# Updates

> Перевод [английской версии](../updates.md), commit `99930c06`.

Одна Feature. **Update** заменяет Stable copy новой сборкой `main` вместе с её Harness. **Available update** — commit
`main`, который новее запущенной Stable copy, с зелёным CI и меняет приложение или Harness. Термины объяснены в
[Concepts](concepts.md).

## Update

### Behaviour

**Где Update включён.** Только в Stable copy: в упакованном приложении, которое запущено из того места, куда ставит
`pnpm install:stable`, — `~/Applications/worfy-stable.app` на macOS и `%LOCALAPPDATA%\worfy-stable` на Windows.
Dev-сборка, копия установщика и упакованная сборка в любом другом месте Update не проверяют и ничего о нём не показывают.
Так worfy никогда не заменяет Stable copy, которая не запущена. У второй worfy, которую открывает проверка
([Acceptance](acceptance.md#sitting), «Окно проверки»), Update тоже выключен, хотя запущена она из того же места.

**Проверка.** Через десять секунд после старта и потом раз в час worfy без входа спрашивает GitHub о голове `main`
публичного репозитория `IDSAD-XL/worfy`. Голова — Available update, когда выполнено всё это:

- это не тот commit, который запущен;
- её check `ci-ok` от push прошёл успешно. Pending, упавший или отсутствующий check — Available update нет до следующей
  проверки;
- сравнение GitHub говорит, что она впереди запущенного commit-а. Копия, собранная с ветки, которой на GitHub нет, Update
  не получает;
- commit-ы между ними меняют хотя бы один путь вне `docs/`, `.scratch/`, `test/`, `.github/`, `insights-server/`, `push-server/`
  (они работают в Cloudflare, а не в приложении), `mobile/` (приложение на iPhone) и Markdown-файлов корня репозитория. Список из 300 файлов, на котором GitHub его обрезает, считается изменением.

Тексты называют версию по номеру сборки, как version chip: `<major>.<minor>.<N>`, где N — число commit-ов от начала истории
до этого commit-а ([Settings → General → Version](app-shell.md#settings)). Номер новой версии — номер запущенной копии
плюс `ahead_by` из сравнения GitHub. Прежняя копия при откате сохраняет номер той копии, которая была запущена, когда
перезапуск её заменил (`restart.json`). Где номер неизвестен (у запущенной копии его нет, GitHub не даёт `ahead_by`,
прежняя копия сохранена ещё до появления номеров), текст называет `<version из package.json на этом commit-е>+<short
SHA>` — в том же виде, что build version приложения. Кандидат — только голова `main`: каналов обновлений и Update на
другой commit нет. Нет сети, отказ или сбой GitHub, запрос дольше 15 секунд — проверка пропускается: одна строка в log
main process. Плановая проверка на экране ничего не показывает; проверка, которую запустил «Check now», показывает свою
причину в Settings. Без входа GitHub даёт 60 запросов в час с одного адреса, проверка тратит от одного до четырёх.

**Где это видно.**

| Место | Что |
|---|---|
| Version chip | Версия приложения на правом конце footer-а ([App shell](app-shell.md#footer)) получает янтарную точку, а когда Harness нужен пользователь, — красную ([Harness](harness.md)); тихий Available update точки не даёт. Tooltip chip-а начинается с его имени, `worfy v<version> — <what the dot is for>`, потом говорит «worfy <version> is available», «Building worfy <version>…», «worfy <version> is ready — restart to update» или «The update to <version> failed — see Settings → Health»; когда chip показывает номер, последняя строка tooltip-а — build version этой копии с её commit-ом. Нажатие на chip открывает его popover. Первая строка popover-а — версия с состоянием Update («update <version> available», «building <version>…», «update <version> ready», «the update to <version> failed — see Settings → Health») и её кнопки: «Update worfy» (после сборки — «Restart now», а пока что-то работает — «Restart when idle» и «Restart now»; во время сборки — неактивный «Building worfy <version>…») и «What's new». Нажатие на действие закрывает popover; Esc или нажатие снаружи закрывают его тоже. Пока Update идёт, chip говорит об этом без наведения (см. «Пока идёт сборка») |
| Toast-ы | См. следующую таблицу |
| Settings → General | Блок из четырёх строк: «Updates», «Update automatically», «Install updates at a Wave boundary» и «Roll back to previous version» |
| Settings → Health | Строка «worfy version» группы «worfy»: «<version>, up to date», «<version> available», «update failed» с «Show log» или «<tool> not found». Её сбои сами First run не открывают |
| Command palette | «Update worfy» в группе Action, с подробностью «worfy <version> available», «ready — restart», «ready — restart when idle» (пока что-то работает) или «check for a new version». Пока что-то работает, рядом стоит «Restart now» с подробностью «restart into worfy <version>» |

Точка и строка Health остаются, пока Update не поставлен. Toast-ы:

| Текст | Кнопки | Когда |
|---|---|---|
| «New worfy <version> available» | Update, Later | Available update, пока «Update automatically» выключен |
| «worfy <version> ready» | Restart now, Later; пока что-то работает — Restart when idle, Restart now, Later | Сборка готова. Кнопки меняются на месте, когда работа начинается или кончается |
| «worfy restarts when no Session and no chat with the Assistant is working, no request waits for you, no Autopilot Wave, scheduled run, move of workflow files, read or install of the Harness is under way, no check window is open, every Canvas is saved and GitHub answers» | Нет | После кнопки «Restart when idle» в toast-е «ready», когда worfy начинает ждать |
| «Update failed» | Show log | Сборка упала; если нет git, node или pnpm: «Update failed: git, node and pnpm are needed, and <tool> was not found». Один раз на упавшую сборку: перезапуск, который застаёт ту же упавшую сборку, ничего не показывает. Когда причину знает сам worfy, например полный диск, текст — «Update failed: <reason>»; у сборки, которая не смогла начаться, нет ни log-а, ни кнопки |
| «The update did not start: <reason>» | Show log, если сборка оставила log | «Update worfy» получил отказ: новой версии для сборки нет, или этот Update уже собирается |
| «Harness out of date: <from> → <to>» | Update, Later | Установленный Harness отстаёт от Harness этой копии |
| «worfy updated to <version>. The new Harness applies from the next Session.» | Нет | Первый старт после перезапуска в Update |
| «Fixed: <text>. You hit this <N> times.», до трёх таких строк | Got it | Под «worfy updated to …», когда эта сборка исправляет ошибки, которые у вас были. Только пока worfy отправляет ежедневные Report-ы: см. [Ежедневные Report-ы](insights.md#fixed--после-update) |
| «worfy is back to <version>. Automatic updates wait for the next commit on main.» | Нет | Первый старт после отката |
| «worfy was not updated to <version>: <reason>» или «rolled back» вместо «updated» | Нет | Перезапуск или откат не случился, или после него не запускается новая копия |
| «The Harness was not updated» | Open Health | Harness новой копии не встал |
| «worfy <version> did not restart: the Wave did not end within 3 h» | Restart now, Later | «Install updates at a Wave boundary» ждал 3 часа, пока ничего не будет работать; дальше worfy сам не перезапускается. Один раз на сборку |
| «worfy did not restart: <reason>» | Нет | worfy отказался от перезапуска, который должен был сделать сам: «Restart when idle» получил отказ, который сам не проходит, или Wave кончилась, а перезапуск не удалось сделать за 3 часа, в том числе когда его держал только несохранённый Canvas. Toast уходит со следующим запрошенным перезапуском — нажатием или ожиданием границы Wave, — а закрытый не возвращается, когда окно загружается снова |
| Причина отказа | Нет | «Restart now» или «Restart when idle» в toast-е, version popover-е или «What's new» получил отказ. Settings показывает причину под строкой |

«Later» или любой другой способ закрыть toast держит его закрытым до следующего старта; toast «available» приходит один
раз за загрузку окна, какой бы ни был commit. Новое состояние (другая сборка, новый сбой, другая версия Harness)
предлагается снова. Итог перезапуска сообщается один раз, а не при каждом старте.

**Settings → General → Updates.** Строка «Updates» говорит «worfy <version>. Last checked <time>.», «worfy <version> is
available.», «Building worfy <version>…» или «worfy <version> is ready.». Её кнопки — «Check now» и «Update worfy», а
для собранного Update — «Restart now», и пока что-то работает, рядом с ней «Restart when idle». Во время сборки строка
добавляет шаг и время с начала сборки, например «Building worfy <version>… 2/3 Installing dependencies · 3:12», а «Show
log» открывает log сборки на этот момент. Если проверка, которую запустил «Check now», была пропущена, под строкой видна
причина. Пока «Restart when idle» ждёт, под строкой видно «worfy restarts when no Session and no chat with the
Assistant is working, no request waits for you, no Autopilot Wave, scheduled run, move of workflow files, read or install of the Harness is under way, no check window is open, every Canvas is saved and GitHub
answers», а её кнопка «Restart when idle» неактивна; «Restart now» остаётся активной. В строке «Update
automatically» переключатель, в «Roll back to previous version» — кнопка «Roll back» (см. ниже). Где Update выключен,
блока нет.

**Update automatically.** Переключатель по умолчанию включён: «Build new versions of worfy in the background. worfy
restarts only when you say so.» Включён — worfy сам собирает Available update, когда `main` простоял тихо 20 минут:
сразу после проверки, которая его нашла, если commit головы уже такой старый, иначе — в тот момент, когда станет. Тогда
worfy проверяет ещё раз и собирает голову, которую найдёт; более новый commit ждёт свои 20 минут, так что серия merge-ей
собирается один раз, после последнего. Время commit-а головы приходит в ответе GitHub о `main`; нет его в ответе —
голова собирается сразу. «Update worfy» не ждёт никогда.
Toast «available» тогда не приходит: chip показывает сборку, а toast «ready» приходит в её конце. Выключен — ничего не
собирается, пока пользователь не нажмёт «Update worfy» в version popover-е, в Settings или в Command palette, или «Update» в
toast-е. В обоих случаях сборка сама worfy не перезапускает, если не включён «Install updates at a Wave boundary».

**Install updates at a Wave boundary.** Второй переключатель в Settings → General → Updates, по умолчанию выключен:
«When an update is built, the Orchestrator finishes its Wave and starts no new one; worfy then restarts by itself once
nothing works, and the Orchestrator continues its Epic. Waits 3 h at most.» Включить его — согласиться на перезапуск без
нажатия. Включён — когда сборка готова, worfy один раз на Update пишет Orchestrator-у каждого Project-а с Epic-ом в работе
сообщение «Update <version> is ready: finish this Wave, start no new one». Epic в работе — тот, у которого больше всего
Ticket-ов в работе; Project без такого сообщения не получает. Не получает его и Orchestrator, который не открыт или
который держит Autopilot run: run проходит перезапуск по-своему (см. [Autopilot faults](autopilot-faults.md)). Дальше
worfy ждёт так же, как «Restart when idle»: пока Wave в работе, что-то работает, и перезапуска нет. Что Orchestrator
делает после сообщения, говорят правила Orchestrator-а в Harness: новых implementer-ов и новой Wave не запускает, доводит
Wave в работе до merge и отчёта, сохраняет `wave-brief` и заканчивает ход. Как только всё тихо, worfy перезапускается в
Update. Если за 3 часа после сообщения тишины не было, worfy перестаёт ждать и показывает toast «worfy <version> did not
restart: the Wave did not end within 3 h»; после этого сам не перезапускается. Wave, которая кончилась, виноватой не
называется: если всё стихло, а перезапуск получил временный отказ (GitHub не ответил), worfy пробует снова так же, как
«Restart when idle», а в конце 3 часов показывает вместо этого «worfy did not restart: <reason>». Если эта пауза прошла и
что-то снова работает, перезапуск держит уже работа, и в конце называется Wave. worfy, который стартовал снова до
перезапуска (упал, его закрыли), с той же готовой сборкой ждёт остаток 3 часов, без второго сообщения. Если установка
этой сборки не удалась (замену отказали и снова запустилась старая копия, с toast-ом «worfy was not updated to
<version>: <reason>»), ожидание кончается сразу: сам worfy больше не пробует, а Orchestrator-ы, которым писали,
продолжают свои Epic-и, как описано ниже. Выключенный переключатель кончает ожидание, и Orchestrator-ы, которым писали,
продолжают так же; если включить его снова, ожидание начинается заново. Выключенный переключатель, ушедшая сборка
(установлена, отложена или заменена новой) и конец 3 часов снимают только тот «Restart when idle», который попросило
само ожидание. «Restart when idle», нажатый владельцем — до готовности сборки или во время ожидания, — остаётся и
перезапускает при следующей тишине. «Restart now», нажатый во время ожидания, перезапускает как всегда и считается
перезапуском на границе Wave: Orchestrator-ы, которым писали, после него получают продолжение. Если «Restart now» получил отказ,
ожидание просит свой перезапуск снова, кроме случая, когда всё тихо, а причина сама не проходит: о ней только что
сказано, и конец 3 часов скажет о ней ещё раз. Отмена владельца окончательна: снова не просит ничто, и конец 3 часов
говорит «worfy did not restart: "Restart when idle" was cancelled», если только Wave тогда ещё не идёт. Если следующий
Update готов раньше перезапуска и раньше конца 3 часов, ожидание начинается заново уже для него, со своими 3 часами, а
Project-ы, которым писали о прежнем, после его перезапуска тоже получают продолжение, хотя их Wave-ы уже кончились.
Перезапуск после конца ожидания — обычный.

После перезапуска на границе Wave Orchestrator каждого Project-а, которому писали, получает «worfy updated to <version>;
continue <epic>.» с текстом `wave-brief <epic>` из Harness, напечатанным в Project-е (его gh обращается к GitHub от имени
account-а GitHub из Profile Project-а, а если этот account нельзя прочитать или у gh нет для него входа — от имени
собственного account-а gh), и строку `notice` «worfy: updated to
<version> at 14:05 (Wave boundary), sent "continue <epic>"» в своём Session view. Получает даже тогда, когда до
перезапуска простаивал. Тот, кого «Restart now» оборвал в ходе, получает его после сообщения об этом ходе, а если этот ход
не продолжается, не получает вовсе (см. [Sessions](sessions.md)). Если установка не удалась, сообщение говорит «worfy was
not updated to <version>; continue <epic>.» и что сам worfy этот Update больше не пробует, а строка — «worfy: not updated
to <version> at 14:05 (Wave boundary), sent "continue <epic>"»; остальное так же. Время в обеих строках — по часам компьютера,
на котором открыт чат. Сообщение «Update <version> is ready»,
которое при завершении worfy ещё ждало в очереди Orchestrator-а, при следующем старте убирается, если только worfy не ждёт
по-прежнему перезапуска в этот Update; остальные сообщения очереди остаются. У Orchestrator-а, который не открывается,
сообщение остаётся до следующего старта.

Перезапуска может и не быть совсем. Тогда каждый Orchestrator, которому писали, один раз получает то же «worfy was not
updated to <version>; continue <epic>.», сразу или при следующем старте worfy, и ожидание кончается. Это верно только в
пределах 3 часов после сообщения «Update <version> is ready»: позже не отправляется ничего, при следующем старте worfy тоже,
потому что worfy мог быть закрыт несколько дней. Сообщение, которое к этому времени держит пауза Project-а, и дальше ждёт
её снятия. Так бывает, когда:

- место сборки, о которой им писали, заняла более новая, и она упала. Пока новая сборка идёт, не отправляется ничего, а
  когда она готова, ожидание начинается заново уже для неё, как описано выше;
- сборку отложили прямо перед установкой, потому что она не впереди запущенной копии. Если она и есть эта копия,
  установленная руками, сообщение — «worfy updated to <version>; continue <epic>.»;
- переключатель выключили. Когда worfy уже завершается ради перезапуска, переключатель для Orchestrator-ов, которым писали,
  ничего не меняет: следующий старт говорит им, установлен ли Update.

В Project-е на паузе сообщение тоже ждёт её снятия. Если следующий Update готов раньше, чем паузу сняли, сообщение не
отправляется: Project присоединяется к ожиданию этого Update, и его Orchestrator продолжает после того перезапуска. Если
worfy стартует в старой копии, а перезапуск не оставил итога (пропало питание или worfy слишком рано открыли руками),
ожидание тоже кончается, с toast-ом «worfy was not updated to <version>: <reason>».

После продолжения Orchestrator действует по «How to resume a wave» skill-а `epic-wave` и берёт следующую Wave. Правила
продолжения те же: перезапуск, запрошенный больше часа до старта, ничего не продолжает, и за час приходит не больше двух
таких продолжений (см. [Sessions](sessions.md)). В [Project-е на
паузе](projects.md#the-pause-of-a-project) продолжение ждёт её снятия, сколько бы пауза ни длилась; если пользователь
за это время сам поработал в этом Orchestrator-е или отпустил его придержанную очередь через «Send queued», оно не
отправляется вовсе. В очереди продолжение не стоит никогда: оно уходит тогда, когда агент получит его сразу, то есть после
идущего хода и после того, как агент, который стартует снова, запустился. Только тогда появляется строка «sent "continue
<epic>"». Если агент падает в этом ходе, продолжение получает его следующий процесс.

Пользователь важнее Epic-а, и чат говорит об этом один раз на каждое продолжение:

- Новое сообщение пользователя, которое ещё ждёт в очереди, задерживает продолжение, после снятия паузы тоже. Когда
  сообщение ушло, продолжение не отправляется; когда пользователь убрал его из очереди, продолжение уходит.
- Interrupt в ходе, конца которого ждёт продолжение, задерживает его так же, пока его место не займёт следующее сообщение
  пользователя или «Send queued».
- Сообщение, отправленное сразу, в том числе пока worfy ещё получает `wave-brief`, занимает место продолжения. Чат тогда
  говорит, что продолжение не отправлено и что «continue <epic>», написанное руками, продолжает Epic.

То, что задержало продолжение, задерживает и продолжение более позднего Update. Не задерживают его сообщение, которое
стояло в придержанной очереди до того, как продолжение начало ждать, Interrupt, нажатый до этого, и сообщение о прежнем
Update. Если worfy завершается, пока пользователь задерживает продолжение, следующий старт возвращает его сообщение и
продолжения не отправляет, даже если он потом уберёт сообщение; чат говорит, что Epic сам не продолжается. В Project-е
на паузе чат говорит это при её снятии; но если пользователь продолжил там работу, а более поздний Update после этого
разрешил Wave идти дальше, его продолжение уходит при снятии паузы, а пока пользователь задерживает и его, ждёт по
правилам выше. Если до снятия паузы готов ещё один Update и эта Wave ждёт его перезапуска, при снятии чат ничего не
говорит: продолжение приходит после перезапуска в тот Update. После 3 часов этого ожидания продолжение не приходит уже
ниоткуда, и чат при снятии паузы говорит, что Epic сам не продолжается.

То, что worfy отправляет туда сам, места продолжения не занимает: сообщение об оборванном ходе, очередь за ним, «continue»
от Auto-continue и просьба сохранить `docs/product` или правки Epic overview. Поэтому пауза, снова нажатая сразу после них,
только задерживает продолжение до следующего снятия, а если worfy завершается раньше, чем продолжение ушло, его один раз
отправляет следующий старт. Сообщение о более новом Update, «Update <version> is ready», его место занимает: продолжение
приходит после перезапуска в тот Update.

**Сборка.** worfy собирает в своём clone в папке данных (см. [Storage and diagnostics](storage-and-diagnostics.md)):
`~/Library/Application Support/worfy/update/repo` на macOS, `%APPDATA%\worfy\update\repo` на Windows. Clone делается
один раз `git clone`, потом в него делается fetch. Сборка — та же, что у `pnpm install:stable`: `pnpm install
--frozen-lockfile`, потом `pnpm package`. Установка получает ещё `--config.confirmModulesPurge=false`: pnpm, которому нужно
сделать `node_modules` заново (другой store, новое устройство), делает это, а не падает оттого, что спросить не в чем:
terminal-а нет. Между ними worfy проверяет, что Electron, который пакует `pnpm package`, лежит
в `node_modules/electron/dist`. Если его загрузка после прошлой установки не закончилась, `pnpm install` её заново не
запускает, поэтому сборка запускает `node node_modules/electron/install.js` отдельным шагом и проверяет снова. Electron
так и нет или нет вообще `node_modules/electron` — сборка падает до `pnpm package`. `pnpm install` пропускается, если
`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc` и `scripts/postinstall.mjs` commit-а байт в байт те
же, что у последней сборки, закончившейся ready, и `node_modules` в clone есть; тогда `build.log` пишет «pnpm install
skipped». `git clean -fdx -e node_modules` перед ним идёт по-прежнему. Каждый шаг сборки идёт с приоритетом ниже
обычного: nice 10 на macOS и Linux, класс `BELOW_NORMAL` на Windows; процессы, которые шаг запускает, получают его тоже.
Приоритет не удалось понизить — строка в `build.log`, сборка идёт дальше. Checkout пользователя и папки
Project-ов не трогаются никогда. Вывод идёт в `build.log` рядом с clone, новый на каждую сборку. Неудачная сборка
оставляет последние 20 строк упавшего шага ещё и в [собственном log-е worfy](storage-and-diagnostics.md#собственный-log-worfy). Сборка идёт одна за
раз. При включённом «Update automatically» более новый commit, найденный во время сборки, собирается после неё; при
выключенном более новый commit ждёт «Update worfy». Выход из worfy во время сборки её останавливает, и commit считается
не собранным, а не упавшим.

**После оборванной сборки** (worfy вышел или упал посреди шага) следующая сборка чинит clone сама. Убитый git оставляет
файлы-замки, с которыми любой следующий git отказывается работать. Перед своим первым git-шагом сборка убирает из `.git`
clone-а `index.lock`, `config.lock`, `HEAD.lock`, `shallow.lock`, замок `refs/remotes/origin/main` и замок формата reftable;
про каждый в `build.log` есть строка. Делает она это, только когда ни один шаг прежней сборки не работает: состояние
называет процесс идущего шага, и шаг, который остался после worfy, сборка ждёт до 10 секунд. Если он работает и дальше, в
clone ничего не меняется, и сборка падает с «a build that worfy left behind is still at work (process <pid>): try again
once it has ended». Сборка, которая упала раньше этой проверки по другой причине, например из-за полного диска, оставляет
запись о шаге следующей. Первый clone приносит tag-и репозитория, а fetch после него их не загружает; git в clone не запускает своего наблюдателя за файлами
(`core.fsmonitor`), что бы ни просил config пользователя. Clone, оборванный раньше, чем у него появились `HEAD` и remote,
делается заново. Clone, чьи файлы повреждены иначе, например при потере питания, не чинится: нужно удалить папку `repo`, и
следующая сборка сделает clone заново.

**Пока идёт сборка.** Main записывает в своё состояние шаг сборки перед каждым процессом, который запускает, и каждое
окно слышит каждое изменение; log для этого main никогда не читает. Шаги: «Fetching source» (`git clone` или `git
fetch`, потом checkout), «Installing dependencies» (`pnpm install`), «Downloading Electron» (только если его загрузка не
закончилась) и «Building app» (`pnpm package`). Сборка считает 3 шага или 4, когда появился «Downloading Electron».
Version chip показывает вращающееся кольцо вместо точки и «Updating · 2/3 Installing dependencies»; кольцо стоит на
месте, когда система просит уменьшить движение. Шаг не длиннее 28 символов и кончается многоточием, так что
сборка не расширяет footer; в окне шириной 1100 px и меньше chip во время сборки показывает только версию. Tooltip — весь шаг, потом «Building worfy <version>… 3:12», время с начала сборки; оно
считает каждую секунду, пока указатель или фокус на chip-е. Нажатие «Update worfy» в chip-е, Settings, Command palette
или toast-е сразу отвечает «Starting update…», пока сборка не дошла до первого шага. Когда main отказывает нажатию в
chip-е, Command palette или toast-е, toast говорит почему (см. toast-ы выше); в Settings причина видна под строкой.
Toast-а во время сборки нет: знак сборки — chip. Когда перезапуск в Update (или откат) начался, chip говорит
«Restarting…», пока окно не закроется.

**Упавшая сборка** оставляет запущенную Stable copy как есть. Tooltip chip-а называет сбой, toast «Update failed»
предлагает «Show log», который открывает `build.log` программой системы для такого файла, а строка Health говорит «update
failed» с последней строкой log-а или с причиной, когда её знает сам worfy. Если git, node или pnpm нет в PATH, ничего
не запускается: Settings говорит «Updates
need git, node and pnpm: <missing> not found. See Settings → Health.», а Health называет инструмент с командой, которая
его ставит. Шаг git дольше 30 минут останавливается, и сборка падает. Полный диск — такая же упавшая сборка:
проверки свободного места заранее нет. Упавшая сборка удаляет приложение, которое оставила в `dist` clone-а. Если места
не хватило для hash-а зависимостей, сборка от этого не падает: следующая ставит их снова. Если нет места даже для записи
о том, что сборка упала, worfy держит её итог в памяти: его показывает каждое окно, «Update worfy» снова работает, а
следующая запись `state.json` переносит его в файл. Сборка, которая не смогла даже начаться, потому что не записались log
или состояние, — тоже упавшая, с причиной и без log-а. Если при этом готова другая сборка, она остаётся готовой: «Update
worfy» получает отказ с причиной, а сборка, которую начинает «Update automatically», говорит об этом только в log-е
worfy. Когда начался перезапуск в Update, ни одна сборка не начинается. После перезапуска worfy сборка, которую файл ещё
называет идущей, не считается: commit считается не собранным. Упавший commit worfy сам заново не собирает: следующий
новый commit `main`
собирается как обычно, а «Update worfy» собирает тот же ещё раз.

**Перезапуск.** Собранный Update ставится нажатием «Restart now» или «Restart when idle» — в toast-е, version
popover-е, Settings или Command palette, — или на границе Wave, когда включён тот переключатель (выше). «Restart now» предлагается всегда; пока что-то работает, рядом стоит «Restart when idle».
Ничего не работает, когда ни одна Session не в ходе (busy или ждёт разрешения), ни у одной Session нет background task
или запроса, который ждёт человека, ни одно сообщение в очереди Session не уходит само (такое ждёт до 30 секунд отчёта
background task; придержанная очередь не считается), не идёт ни один scheduled run, ни один run Autopilot не в работе и
чат [Assistant-а](assistant.md) не занят сообщением: его ответ, который ещё не пришёл, и его вопрос, который ждёт Allow, —
работа, а собственные пробуждения Assistant-а — нет. Scheduled run
([Schedules](schedules.md)) идёт от своей даты до своего конца, в том числе пока ни одна его Session не в ходе: создаётся
его worktree (медленный `git fetch` занимает до 2 минут), стартует или закрывается его Session, убирается его worktree. У
каждого из этих шагов свой предел, а у run-а — его 2 часа, так что ожидание кончается; run, который кончился с Needs you,
завершён, и его Session считается как любая другая. Run Autopilot, который ждёт Limits, бюджет или Start window, не в
работе: перезапуск
приостанавливает его, а после старта он продолжает то же ожидание. В работе: run с Wave-ом в работе, run, который ждёт
повтора после ошибки API или своего Orchestrator-а, run, который останавливается, и остановленный run, который ещё ждёт
background tasks своего Orchestrator-а. Terminal-ы не считаются: их процессы worfy и так закрывает при выходе.
Перенос файлов workflow Project-а между Full mode и Silent mode ([Projects](projects.md)) считается работой, пока не
кончится, и для «Roll back» тоже. Открытое окно проверки ([Acceptance](acceptance.md#sitting)) — тоже работа: оно закрывается вместе с worfy, и набранное в нём пропадает.
«Restart when idle» перезапускает сам, как только всё стихло. Если в этот миг worfy читает состояние своего Harness-а из
Claude Code и Codex или ставит Harness, этот перезапуск и перезапуск на границе Wave дожидаются конца, не дольше 2 минут:
worfy, который только что обновился, делает это при старте. «Restart now» и «Roll back» не ждут. Ход, начатый за это время, заставляет ждать дальше, а
выход из worfy снимает ожидание; снимает его и конец ожидания границы Wave, если попросило его оно (выше). Временный
отказ, полученный в тишине,
ожидания тоже не снимает: не удалось сделать сравнение GitHub (ниже), собирается следующий Update или открыт диалог
отката. worfy пробует снова через минуту, потом через 2, 4, 8 и дальше через 15 минут, когда ничего не работает, и
перезапускается в ту сборку, которая готова тогда. Любой другой отказ кончает ожидание, с toast-ом «worfy did not
restart: <reason>». «Restart now», нажатый, пока что-то работает, всё равно перезапускает: нажатие — это
согласие на отсрочку выхода, в которую worfy ждёт до 60 секунд вызовы Session-ов, которые могут действовать за
пределами машины (окно **Quitting worfy**), и на приостановку run-ов Autopilot. После старта оборванные Session-ы и run-ы
идут дальше, и те и другие называют причиной Update (см. [Sessions](sessions.md) и [Autopilot
faults](autopilot-faults.md)). Нажатие «Restart now» снимает ждущий «Restart when idle». Откат по-прежнему отклоняется,
пока что-то работает.

[Canvas](canvas.md), который нельзя записать на диск, держит перезапуск так же, как работа: иначе его последние изменения
пропали бы, а согласиться на это некому. worfy записывает каждый Canvas прямо перед перезапуском, который делает сам, —
и для «Restart when idle», и на границе Wave. Если записать не удалось, перезапуск ждёт и никого не спрашивает; он приходит
сам, когда Canvas сохранён. Пока какой-то Canvas не сохранён, кнопки те же, что при работе: «Restart when idle» рядом с
«Restart now». Если до конца 3 часов на границе Wave перезапуск держал только Canvas, toast — «worfy did not restart: the
Canvas of <Project> could not be saved: <reason>». «Restart now» не ждёт: до того как что-либо начнётся, каждое окно
спрашивает «Restart without saving the Canvas?», с каждым Project-ом, Canvas которого не сохранён, и причиной. «Restart and
lose the changes» перезапускает, даже если 3 часа на границе Wave тем временем вышли; если к этому моменту готов другой
Update, нажатие получает отказ, который об этом говорит. Cancel или Esc оставляет worfy открытым; ожидание границы Wave
тогда идёт дальше, а нажатый раньше «Restart when idle» снят. Откат спрашивает то же после своего диалога (ниже), и выход
из worfy тоже, см. [Canvas](canvas.md). Выход, нажатый, пока на экране вопрос о перезапуске, занимает его место, и
перезапуска не происходит; пока на экране вопрос, сам worfy не перезапускается. Если worfy всё же записал все Canvas,
вопрос закрывается сам, как если бы вы нажали Cancel: то, о чём вы просили, не делается, поэтому нажмите ещё раз, а
перезапуск, который ждал, ждёт дальше. На диске, который отказывает в записи любому файлу worfy, перезапуск в Update невозможен
вообще: `restart.json` тоже не записать.

Тот же вопрос называет и чат [Assistant-а](assistant.md). Когда «Restart now» нажат, пока чат занят сообщением, каждое окно
спрашивает «Restart while the Assistant’s chat is working?»: его ответ оборвётся, сделанное до этого останется, а шаг, на
котором он стоит, может остаться сделанным наполовину. «Restart anyway» перезапускает; Cancel или Esc оставляет чат работать.
Если не сохранён и Canvas, один вопрос говорит о том и о другом. Когда чат закончил, пока вопрос на экране, а несохранённых
Canvas нет, вопрос закрывается сам, и то, о чём вы просили, не делается. Выход спрашивает то же: «Quit while the Assistant’s
chat is working?»; при выключении системы вопроса нет.

Прямо перед перезапуском worfy снова спрашивает сравнение GitHub, впереди ли сборка commit-а, который запущен сейчас:
запущенная копия могла смениться с начала сборки. Сборка, которая совпадает с этим commit-ом, отстаёт от него, разошлась
с ним или неизвестна GitHub, не ставится. Её откладывают (toast «ready» уходит, а `state.json` хранит причину как
`discarded`), и нажатие отвечает «<version> was not installed: <reason>». Если сравнение сделать нельзя (нет сети),
нажатие «Restart now» получает отказ, а сборка остаётся готовой.

Затем worfy пишет `update/restart.json` (что делает перезапуск, из какой копии и его причину, `update`) и выходит, а
замену делает отдельный процесс. Он ждёт выхода worfy, не больше двух минут, потом ещё до двух минут каждый другой
процесс копии, например Claude Code той Session, которая ещё завершается. Он отодвигает работавшую копию в
`worfy-stable.previous`, ставит сборку на её место и запускает её. Нажатие — это и согласие на Harness новой копии (см.
ниже). Если в замене отказано, например потому что процесс старой копии после ожидания ещё работает на её месте, ничего
не меняется: старая копия запускается снова и показывает «worfy was not updated to <version>: <reason>». Для процесса,
который не вышел, причина начинается с того, что делать («quit it, then press Restart now again»), и называет его pid и
программу; сборка остаётся готовой.

Команда, которую worfy запустил из своей копии, например `codex plugin list`, надолго замену не держит. При выходе worfy
завершает свои команды. Если команда всё же работает дальше, например потому что не слушает сигнал, её завершает отдельный
процесс: через 20 секунд после выхода worfy он просит её завершиться (SIGTERM), а ещё через 5 секунд останавливает
(SIGKILL; на Windows оба раза `taskkill`: вместе с тем, что команда запустила, если всё это программы копии, иначе только
саму команду). Каждую завершённую команду называет `restart.log`. Завершает он только программу копии, которую видел под
этим worfy, пока тот работал, и у которой больше нет родителя, и прямо перед каждым сигналом проверяет, что pid всё ещё
принадлежит этой программе с тем же временем старта. То, что запустили из shell вы или агент, script Harness-а, который ещё
работает, и worfy, открытый руками, не завершаются никогда.

Каждую такую команду, пока она идёт, worfy записывает: её pid и время старта. Если worfy упал или был убит, следующий worfy на
своём старте завершает оставшиеся команды: SIGTERM, а через 5 секунд SIGKILL. Он завершает процесс, только когда с
записанными совпали и pid, и время старта (разница не больше 2 секунд). Если система не говорит, когда процесс начался, его
никто не завершает. Тогда замена ждёт его свои две минуты и получает отказ, где названы его pid и программа. Завершите этот
процесс сами, в Activity Monitor или Task Manager, и нажмите «Restart now» ещё раз.

Процесс копии, который запустил не worfy, например встроенный Codex, запущенный в terminal-е, не ждут: в замене сразу
отказано с «Codex is open in a terminal (pid N): close it, then press Restart now again». Свои процессы worfy узнаёт по
их родителям. На macOS программа, у которой путь копии только среди аргументов, например `tail -f`, не считается; node,
python, perl, ruby и shell, которые запускают script из копии, считаются.

Процессы проверяются ещё раз прямо перед заменой: worfy, который тем временем открыли руками, например из Dock, на ходу не
заменяется. Когда отдельный процесс закончился, такой worfy показывает «worfy was not updated to <version>: worfy was opened
before the restart had ended: press Restart now again. Nothing was changed.», а сборка остаётся готовой. До этого, но не
дольше 10 минут, «Restart now» и «Roll back» отвечают отказом «the last restart has not ended yet: try again in a moment».
На macOS отдельный процесс кончается сразу, если worfy открыли, пока процессы старой копии ещё завершаются; на Windows он
ждёт свои две минуты, и причина тогда просит закрыть копию.

Чем кончился перезапуск, решает работающая копия. Если это новая, Update считается установленным, хотя отдельный процесс не
смог записать `worfy-stable.json` или свой результат. Если это старая и результата нет, worfy показывает «worfy was not
updated to <version>: the restart left no result, and <old version> runs».

Перезапуску нужен системный `node`; без него на нажатие приходит отказ с «node was not found: a restart
into an Update needs it (Settings → Health)».

**Harness после Update.** При первом старте новой копии worfy ставит её Harness, если установленный устарел или его нет,
без второго диалога и только один раз. Claude Code берёт его со следующей Session. Сбой показывает «The Harness was not
updated» с «Open Health», а строка Harness в version popover-е — своё состояние
ошибки с Retry, и на chip-е красная точка. Когда Harness встал, через Retry или руками, при следующем старте toast не
возвращается. Старая копия, открытая до замены, оставляет установку новой. Подробности — на странице
[Harness](harness.md#installing-from-the-app).

**Harness out of date.** Harness, который отстаёт от Harness этой копии, виден в трёх местах. Кнопка «Update Harness» в
version popover-е получает акцент и точку, а version chip — янтарную точку; toast «Harness out of date: <from> → <to>» предлагает «Update», а строка Health «Harness
plugin» падает с «<from> → <to>» и «Update it to the Harness of this build». Меньший semver отстаёт в любой сборке, но
toast приходит только там, где Update включён. Для того же semver из другого commit-а worfy спрашивает GitHub, и только
пока Update включён; нет ответа от GitHub — нет сигнала, остаётся простой «Replace Harness».

**Откат.** Settings → General → Updates, строка «Roll back to previous version», кнопка «Roll back». Строка называет
копию: «Return to worfy <version>. Automatic updates wait for the next commit on main.» Сначала спрашивает нативный
диалог: «Roll back to worfy <version>?», «worfy quits, puts the previous copy back and starts it. Its Harness is
installed too, unless the one installed is newer.», с «Roll back» и «Cancel». Откат отклоняется, пока что-то работает, а
замену делает тот же процесс, что и при перезапуске. Если ничего не работает, но какой-то Canvas нельзя записать, worfy
спрашивает после диалога: «Roll back without saving the Canvas?», с Project-ами и причинами. «Roll back and lose the
changes» продолжает откат, так что уйти можно и с версии, которая не может записать Canvas; Cancel или Esc оставляет worfy
как есть.

Хранится только одна прежняя копия. Копия, с которой откатились, удаляется, так что строка затем говорит «No previous
version is kept.», а её кнопка неактивна до следующего Update. После отката commit, с которого откатились, молчит: нет
точки на chip-е, нет toast-а, нет красной строки Health, и «Update automatically» его не собирает. Settings говорит
«worfy is back to <version>. Automatic updates wait for the next commit on main.» Следующий новый commit `main`
предлагается как обычно, а «Check now» снова предлагает и тот, что молчит.

**Когда новая копия не стартует.** Кнопка отката живёт в запущенной копии. Копию, которая падает до того, как откроется
окно, откатывают руками, при закрытом worfy. Рядом со Stable copy лежат прежняя копия и её файл: `worfy-stable.previous` и
`worfy-stable.previous.json`. На macOS, в `~/Applications`:

```sh
mv worfy-stable.app worfy-stable.failed.app
mv worfy-stable.previous worfy-stable.app
mv worfy-stable.previous.json worfy-stable.json
```

На Windows, в `%LOCALAPPDATA%`, те же три переименования: `worfy-stable` в сторону, `worfy-stable.previous` в
`worfy-stable`, `worfy-stable.previous.json` в `worfy-stable.json`. Файл называет commit, который запущен, и worfy сравнивает
с `main` именно его. Скрипт из clone делает то же с проверками:
`node ~/"Library/Application Support/worfy/update/repo/scripts/install-stable.mjs" --rollback` на macOS. Если новая
копия упала раньше, чем прочитала, чем кончился её перезапуск, первый старт после отката руками видит, что запущен не тот
commit, который поставил перезапуск. Он показывает «worfy was not updated to <version>: <old version> runs instead: the
new copy did not start, or was rolled back by hand», и commit, с которого откатились, молчит, как после «Roll back».
Новая копия, упавшая позже, это уже прочитала: тогда commit не молчит, и «Update automatically» собирает его снова;
выключите эту настройку, пока в `main` не появится более новый commit.

**What's new.** «What's new» в version popover-е открывает на его месте popover у chip-а: «What's new in worfy
<version>», строку «<PR title> #<number>» на каждый PR, влитый между запущенной копией и новой версией, новые сверху, и
первое действие строки worfy этого popover-а как кнопку. Новая версия — сборка, которая запущена или готова, иначе Available update. Строки берутся из одного
сравнения на GitHub: первая строка каждого commit-а, который кончается на `(#<number>)`, как пишет squash merge. Commit,
запушенный в `main` без PR, в список не попадает. Сравнение отдаёт не больше 250 commit-ов; при 250 последняя строка —
«…and more on GitHub», ссылка на страницу сравнения. Номера и эта ссылка открываются в браузере системы. Пока список
читается, popover говорит «Reading the pull requests on GitHub…», без PR — «No pull requests between this copy and the
new version.», при сбое показывает причину. Файла changelog нет.

#### On Windows

- Stable copy — папка `%LOCALAPPDATA%\worfy-stable`, прежняя копия — `%LOCALAPPDATA%\worfy-stable.previous`, данные
  Update — `%APPDATA%\worfy\update\`. Замена запускает `worfy.exe` новой копии.
- Перезапуску нужен `node.exe` в Path. Один `node.cmd` отказывается: «the node found is no program worfy can start by
  itself (node.exe)».
- Clone берёт байты `main` как есть (`core.autocrlf` выключен), что бы ни просил Git for Windows.
- `pnpm package` пишет ещё и неподписанный установщик, `dist\worfy Setup <version>.exe`, который ставит worfy в
  `%LOCALAPPDATA%\Programs\worfy`; перед его первым запуском спрашивает SmartScreen (More info → Run anyway). Установщик
  останавливает каждую запущенную программу, путь которой начинается с этой папки, поэтому `pnpm install:stable`
  отказывается от цели внутри неё, вокруг неё или с путём, который начинается с её пути (`…\Programs\worfy-stable`), от
  папки, где лежит `Uninstall worfy.exe`, и от папки, которая не пуста и не прежняя копия. Папка с `worfy.exe` считается
  прежней копией и заменяется целиком: не держите в ней ничего своего.

#### On a Linked machine

Update принадлежит Machine, на которой запущен. Все каналы Update закрыты для Linked machine, и каждая Machine обновляет
свою Stable copy сама.

### How it works

- **Источник — `main`, читается без входа.** worfy пользуется публичным GitHub API и никогда — токеном `gh`
  пользователя: ни один запрос не несёт заголовок Authorization, а `GH_TOKEN` и `GITHUB_TOKEN` не читаются
  ([ADR-0089](../../adr/0089-update-builds-main-in-own-clone.md), пункт 1).
- **Сборка идёт на Machine, в своём clone worfy.** Так не нужны подписанные сборки, а повторная сборка тянет только
  изменения. Цена — git, node, pnpm и место под clone на Machine. Checkout пользователя не используется никогда: в нём
  бывают незакоммиченные правки и чужие ветки, а worfy ничего не пишет в репозитории Project-ов
  ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)).
- **Граница доверия — зелёный `ci-ok` на `main` репозитория worfy.** Перед каждым fetch remote clone-а снова ставится на
  заданный адрес, и commit собирается, только если он предок `main` там. Так API, который отвечает что угодно, может
  назвать только commit настоящего `main`. Шаги сборки идут без `GH_TOKEN` и `GITHUB_TOKEN`.
- **Замена — после выхода worfy, системным node.** Файлы запущенного приложения заменить нельзя, поэтому помощник —
  `scripts/install-stable.mjs` из clone, который системный `node` запускает отдельным процессом (detached). Его рабочая
  папка — папка Update, а не Stable copy: иначе Windows отказалась бы её переносить. Раз он приходит из clone, его
  исправления приходят вместе с самим Update. Итог он пишет в файл, и следующий старт его читает.
- **Перезапуск — нажатие пользователя или согласие переключателя.** Сборка идёт минуты, и перезапуск посреди работы был
  бы неожиданностью. Нажатие — это и согласие на новый Harness, поэтому второго диалога нет
  ([ADR-0089](../../adr/0089-update-builds-main-in-own-clone.md), пункт 5). «Install updates at a Wave boundary» — то же
  согласие, данное один раз, и ждёт оно конца Wave в работе, а не нажатия
  ([ADR-0108](../../adr/0108-work-continues-after-a-restart-of-worfy.md), Amendment 2026-11-29).
- **Одна прежняя копия.** Замена хранит заменённую копию как прежнюю и удаляет ту, что хранилась до неё. Ручной `pnpm
  install:stable` прежней не хранит: он, как раньше, удаляет копию, которую заменяет.
- **Временные папки рядом с целью.** Пока `pnpm install:stable` работает, он держит рядом с целью
  `<target>.installing-<pid>` и `<target>.replaced-<pid>`, а следующий запуск убирает то, что оставил прерванный; не
  держите ничего своего под такими именами.
- **Не здесь: подписанные сборки.** GitHub Releases, `electron-updater`, подпись Developer ID, нотаризация Apple и
  подпись установщика Windows остаются в E4 [roadmap](../../roadmap.md)
  ([ADR-0089](../../adr/0089-update-builds-main-in-own-clone.md), пункт 8;
  [ADR-0019](../../adr/0019-harness-claude-code-plugin.md)). На macOS копия, собранная Update, подписана ad hoc, как и
  копия `pnpm install:stable`.

### Implementation

| Что | Где |
|---|---|
| GitHub API без входа: голова `main`, `ci-ok`, сравнение, версия | `src/main/update/github.ts` |
| Является ли голова Available update; расписание проверок | `src/main/update/check.ts` |
| Где лежит Stable copy, какой commit она запускает, включён ли Update | `src/main/update/stable-copy.ts` |
| Файл состояния `update/state.json` | `src/main/update/state.ts` |
| «Update automatically»: какой Update собирается и ожидание тихого `main` | `src/main/update/auto.ts` |
| Clone, сборка, `build.log`, недостающие инструменты | `src/main/update/build.ts` |
| Работает ли что-нибудь и есть ли несохранённый Canvas | `src/main/update/idle.ts`, для чата Assistant-а `src/main/assistant/session/chat-work.ts` |
| Вопрос о несохранённом Canvas и о чате Assistant-а, который ещё работает, при «Restart now» и при откате | `src/main/quit-grace.ts`, `src/renderer/shell/QuittingDialog.tsx` |
| «Restart now», «Restart when idle», откат, итог последнего перезапуска | `src/main/update/restart.ts` |
| Читается или ставится ли сейчас Harness: этого дожидается перезапуск, который worfy делает сам | `src/main/harness/in-flight.ts` |
| Команды, которые завершаются вместе с worfy | `endOnExit` в `src/main/workflow/profile.ts` |
| Команды копии, оставшиеся после упавшего worfy | `src/main/update/left-commands.ts` |
| «Install updates at a Wave boundary»: сообщение, ожидание, его 3 часа, запись для старта после | `src/main/update/wave-boundary.ts` |
| Продолжение Orchestrator-ов после перезапуска на границе Wave | `src/main/agent/continuity.ts`, `src/main/agent/app-orchestrators.ts`, тексты в `src/shared/agent/continue-plan.ts` |
| Harness при первом старте после перезапуска | `src/main/update/harness-after-update.ts` |
| Harness out of date; конец «The Harness was not updated» | `src/main/update/harness-lag.ts` |
| Работает ли ещё шаг сборки или процесс перезапуска, оставшийся после worfy | `src/main/update/left-process.ts` |
| What's new | `src/main/update/whats-new.ts` |
| Номер сборки и версия в том виде, как её называет экран | `scripts/build-version.ts`, `src/main/build-number.ts`, `src/shared/version-number.ts` |
| Замена, `--keep-previous`, `--rollback`, `--wait-pid`, `--relaunch`, `--result` | `scripts/install-stable.mjs` |
| Каналы `update` и сервис за ними; нативный диалог отката | `src/shared/ipc/update.ts`, `src/main/ipc/update.ts` |
| Старт и выход в приложении | `src/main/index.ts` |
| Настройки `autoUpdate` и `installAtWaveBoundary` в `app-settings.json` | `src/shared/settings/app-settings.ts`, `src/main/settings/store.ts` |
| Строка Health «worfy version» и строка Harness | `src/main/first-run/checks.ts` |
| Снимок в renderer; тексты шагов, прошедшее время, «Starting update…» и toast отказа | `src/renderer/update/store.ts` |
| Version chip, его popover и What's new | `src/renderer/shell/footer/VersionChip.tsx`, `src/renderer/shell/footer/version-dot.ts`, `src/renderer/update/UpdateChip.tsx` (строка приложения), `src/renderer/update/useChipFace.tsx`, `src/renderer/update/update-signal.ts`, `src/renderer/update/WhatsNew.tsx` |
| Toast-ы | `src/renderer/update/toasts.ts`, `src/renderer/update/fixed-toast.ts` |
| Settings → General → Updates | `src/renderer/settings/UpdatesBlock.tsx` |
| «Update worfy» в Command palette | `src/renderer/palette/commands.ts` |
| Акцент «Update Harness» | `src/renderer/harness/harness-lines.ts` |

Файлы Update лежат в `<папка данных>/update`: `state.json` (во время шага сборки ещё и его процесс, `buildProcess`, а пока идут команды копии — и они, `commands`), clone `repo`, `build.log`, `restart.json` (что делает
перезапуск, из какой копии и каким процессом, `helper`; после перезапуска на границе Wave ещё и Project-ы, которым писали, `waveBoundary`), `result.json` (что записал помощник) и `restart.log` (что помощник напечатал). Переменные
окружения для test-ов: `WORFY_UPDATE=1` включает Update в неупакованной сборке, `WORFY_UPDATE_API` подменяет адрес GitHub
API, `WORFY_UPDATE_REPO` — репозиторий clone-а, `WORFY_UPDATE_BUILD` — команду сборки, `WORFY_UPDATE_STABLE` — место
Stable copy, `WORFY_UPDATE_QUIET_MINUTES` — 20 минут тишины `main` (целое число; `0` — собирать сразу, не больше суток).

Test-ы: stub GitHub `test/update-stub.ts`; `test/unit/update-check.test.ts`, `test/contract/update-github.test.ts`,
`test/contract/update-state.test.ts`, `test/contract/update-build.test.ts`, `test/unit/update-build-light.test.ts`,
`test/unit/update-idle.test.ts`,
`test/contract/update-restart.test.ts`, `test/unit/update-restart-late.test.ts`, `test/unit/update-left-process.test.ts`, `test/contract/update-restart-continuity.test.ts`, `test/unit/update-wave-boundary.test.ts`, `test/contract/update-wave-boundary.test.ts`,
`test/contract/update-harness.test.ts`, `test/unit/update-harness-lag.test.ts`, `test/unit/update-whats-new.test.ts`,
`test/unit/install-stable-update.test.ts`, `test/unit/install-stable-left-behind.test.ts`, `test/contract/commands-end-with-worfy.test.ts`; интерфейс — в `test/unit/update-chip.test.tsx`,
`test/unit/version-dot.test.tsx`, `test/unit/update-toasts.test.tsx`, `test/unit/updates-block.test.tsx`, `test/unit/whats-new-view.test.tsx`, и e2e
test-ы `test/e2e/update-toolbar.spec.ts`, `test/e2e/footer.spec.ts`, `test/e2e/update-toasts.spec.ts` и `test/e2e/update-settings.spec.ts`.
