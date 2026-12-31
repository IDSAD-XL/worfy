# Acceptance

> Перевод [английской версии](../acceptance.md), commit `41e0de09`.

**Acceptance** — список проверок, которые ждут владельца во всех Project-ах Machine: ручные пункты Ticket-ов, которые ещё
никто не доказал, и Ticket-ы, которые ждут решения владельца. worfy держит эту очередь в main process, по группам, с Evidence
каждого пункта, строкой о том, есть ли изменение в Stable copy владельца, и отметкой «Sent» для решения, которое в пути.
Вид **Acceptance** окна её показывает, и владелец там ставит каждому пункту Pass или Fail. Решение уходит
Orchestrator-у Project-а текстом «Record owner check»; skill `owner-check` Harness-а пишет строку Evidence `owner-check`,
при Pass отмечает пункт, при Fail заводит Ticket доработки ([Evidence](evidence.md), «Кто пишет какую строку»). Сам worfy в
Ticket ничего не пишет ([ADR-0002](../../adr/0002-worfy-is-a-view-over-the-workflow.md)). Acceptance — не Stage Human review
[Pipeline](workflow.md): та Stage ждёт ревью на GitHub до merge, а Acceptance читает Evidence ручных пунктов, обычно после
него. Термины объяснены в [Concepts](concepts.md).

## Вид

### Behaviour

**Где открывается.**

- **View button Acceptance**, по умолчанию на rail-е sidebar-а ([App shell](app-shell.md)). В toolbar и в footer-е на нём
  счёт пунктов Ready to check без отметки Sent (пункт, чьё решение «Not recorded yet», снова считается); на rail-е этот
  счёт несёт секция Acceptance рядом с ним. Его tooltip — «Checks that wait for you». Он работает и без открытого
  Project-а: вид — по всем Project-ам Machine.
- Секция **Acceptance** sidebar-а считает очередь по Project-ам, а её кнопка на rail несёт счёт Ready to check
  ([App shell](app-shell.md#sidebar)). Клик по строке открывает вид на первой строке этой группы у этого Project-а.
- **Needs you** в [Project panel](project-panel.md#needs-you) держит Ready to check своего Project-а одним Ask-ом,
  «N checks are ready», посчитанным так же, как считает View button; щелчок открывает этот вид на первой из них, поэтому Pass и
  Fail стоят под проверкой того Project-а, в котором щёлкнули. Badge View button-а —
  сумма этих Ask-ов по всем Project-ам.
- В Command palette есть **Acceptance** в группе View. Её строка Manual check (находится только при вводе) открывает
  вид на своём пункте, когда пункт есть в очереди, иначе ведёт к своему Ticket-у.
- Клик по уведомлению «is waiting for you» открывает вид на этом Ticket-е, когда очередь его держит (на его
  вопросе, когда есть и проверки), иначе Pipeline board
  его Project-а ([Notifications](notifications.md)). Очередь, которая не ответила к тому времени, когда уведомление
  перестаёт ждать свою страницу, считается не держащей его.

Над панелями могут стоять полоса, которая открывает проверки одну за другой (см. [Sitting](#sitting)), и карточки,
которые предлагают принять весь Epic одним щелчком (см. [Accept by use](#accept-by-use)).

**Две панели**, как в [Pull requests](pr-inbox.md). Слева — группы, в которых есть строка, у каждой её счёт; **In work** и
**Older** закрыты, пока владелец не откроет их по заголовку. Строка показывает:

- Ticket и номер пункта;
- справа — платформу, которую называет строка `needs:` пункта, или «Sent», пока решение ждёт своей строки, или «Not
  recorded», когда оно прождало 24 часа или номер пункта с тех пор изменился. «Refused» на этом месте — отказ main в последнем
  решении по пункту, с причиной в tooltip-е; «May have been sent» на этом месте — решение, ответ на которое link потерял
  (см. [On a Linked machine](#on-a-linked-machine)). Оба переходят вместе с пунктом на новый номер, и их убирает
  следующее решение по пункту или отметка Sent, которая на нём появилась или ушла;
- начало текста пункта простым текстом, без ручной метки и разметки Markdown; у строки Failed вместо него — слова её
  последней строки `fail`; у строки Waits for you — её `Question:`, а без него
  `Blocked reason:`;
- Project.

Клик выбирает строку. **↑** и **↓** двигают выбор по открытым группам из любого места вида, кроме текстового поля, меню или
диалога, и останавливаются на концах; с нажатой клавишей-модификатором они ничего не делают. Других новых клавиш нет. Пока
владелец не выбрал, выбрана первая строка открытых групп — первая в Ready to check, когда там есть строка. Когда выбранная
строка уходит из очереди, выбирается строка, которая теперь стоит на её месте. Пока очередь читается, вид пишет «Reading the
Tickets…»; когда ни в одной группе нет строки — «No check waits for you».

**Когда Ticket-ы Project-а не прочитались** (`epic-status` упал или работал слишком долго), его проверки из последнего
удачного чтения остаются вместе с решениями до следующего удачного чтения, а строка над группами говорит об этом с причиной:
«The last read of the Tickets of <Project> failed, so its checks may be out of date: …». Та же строка появляется в пределах
минуты, если папку Project-а перенесли: «… Project folder not found: <путь>»; когда папка вернулась,
строка уходит. Project, чьи Ticket-ы с запуска worfy ни разу не прочитались, назван там же: «The Tickets of <Project> could
not be read: …». При любой из этих строк вид не пишет «No check waits for you». В разделе Acceptance в sidebar о тех же
Project-ах говорит короткая строка с причиной в tooltip, и «Nothing to check» там нет.

**Выбранный пункт**, справа:

- Project, Epic, Ticket и его заголовок; под ними «Item N of M · manual · needs <platform> <copy>», где M — пункты с
  флажком в разделе «готово, когда» Ticket-а («Item N», пока модель workflow Project-а не прочитана; без части `needs` у
  пункта без строки `needs:`);
- строка Stable copy у пункта Ready to check или Update first (см. [Stable copy](#stable-copy)), с **Update worfy**, когда
  изменение есть в Available update, или с фразой, которая говорит, почему его нет;
- у пункта, чья строка `needs:` называет не платформу этой Machine, — сборка Linked machine этой платформы (см.
  [On a Linked machine](#on-a-linked-machine));
- текст пункта, нарисованный как Markdown;
- Evidence пункта: матрица этого одного пункта, с миниатюрой снимка, который открывается поверх окна, и клипом, который
  играет на месте, с его contact sheet ([Evidence](evidence.md)). Вид — первое место вне focus mode, где они показываются;
- **Prepared by the Orchestrator · n of m verified**: пункты того же Ticket-а, которые не ручные, у каждого ✓ — verified,
  ✕ — failed, ○ — ещё нет;
- **Open Ticket** (карточка Ticket-а на Canvas его Project-а, который вид сначала выбирает) и **Open PR #N**, когда у
  Ticket-а есть строка `PR:` и страница репозитория этого PR известна. В Project-е над несколькими репозиториями `PR: #N` без
  репозитория относится к репозиторию единственной строки `Repo:` Ticket-а, а известна только страница репозитория в корне
  Project-а. Поэтому для PR другого репозитория и для `PR: #N` без репозитория у Ticket-а с несколькими строками `Repo:` кнопки
  **Open PR** нет. К такому PR ведут **Open Ticket**, а затем **Open PR** на карточке (пока у ветки Ticket-а есть там pull
  request).

**Строка решения**, под пунктом:

- поле комментария, «Comment (required for Fail)». Fail нужен комментарий: без него кнопка неактивна, и её tooltip говорит
  об этом. В Project-е в Full mode строка под полем говорит, что слова уходят в репозиторий вместе со строкой `owner-check`.
  Когда файл Ticket-а меняется, пока слова набраны, и строка показывает другой пункт, слова уходят из поля и остаются под ним,
  чтобы их можно было прочитать и скопировать, вместе с текстом пункта, для которого они были («Item N changed. This comment was
  for “…”, not for this item»). Они возвращаются в поле, когда возвращается этот пункт, или на его строке, если у него теперь
  другой номер. Из двух пунктов одного Ticket-а с одинаковым текстом ни один не получает слова другого. Слова остаются со своим
  пунктом, пока выбрана другая строка, пока его группа свёрнута или когда строка переходит в другую группу, до тех пор, пока main
  не примет решение или окно не закроют или не перезагрузят: они есть только в памяти окна;
- **Checked in:** платформа и копия, каждая — выбор. Платформа начинается с платформы Machine окна; копия — с той, что
  называет строка `needs:` пункта, иначе `stable`, когда изменение есть в Stable copy, иначе `installed`. На платформе
  Linked machine (Machine окна или подключённой Machine выбранной платформы) решение несёт commit сборки, которую та
  Machine запускает (у сборки с незакоммиченными изменениями commit-а нет, `-`), и строка показывает эту сборку. Иначе, с копией `stable` на платформе этой Machine, оно несёт commit
  Stable copy этой Machine (тот, что читает её строка Stable copy и что main шлёт вместе с очередью), и строка показывает
  его версию, когда окно — эта копия, иначе его короткий commit. Во всех остальных случаях commit — `-`, и skill пишет
  строку без него;
- **Pass** и **Fail**. Клик отправляет «Record owner check» ([Projects](projects.md), «Project settings…»): шаблон
  Project-а с пунктом, вердиктом, платформой, копией и commit-ом, а после него — слова владельца, Orchestrator-у Project-а,
  в его очередь, пока идёт ход. Текст пункта, как его показывает вид, тоже уходит: main отклоняет решение по пункту, чей
  текст с тех пор изменился («… has changed since you looked at it: reload the Acceptance view»). Пока main не ответил, обе
  кнопки неактивны с tooltip-ом «Sending…». Когда ответил, строка пишет **Sent · waits for the line (pass)** (или `fail`), и
  выбирается следующая строка; после нажатия с клавиатуры фокус встаёт на неё, поэтому ↓ идёт дальше от неё, а второй
  Enter ничего не решает. Пока пункт Sent, его Pass и Fail остаются неактивными («Sent: the decision waits for its
  line in the Ticket»), так что второе решение по ошибке не уйдёт. Через 24 часа без строки строка пишет **Not recorded
  yet (pass)**, с **Send again**, и Pass и Fail снова активны. Когда пункт получает другой номер, пока его
  решение ждёт строки, его строка пишет «This item changed or moved after you sent pass, so that decision may not be recorded:
  look again and decide», без Send again, а Pass и Fail активны: skill `owner-check` отклоняет такое решение и ничего не пишет
  (ниже, «Sent»). Отказ main остаётся под кнопками и на строке в списке, а слова остаются в поле: пустой шаблон, Autopilot,
  пункт, который больше не ручной пункт, ждущий владельца, изменённый текст, Orchestrator без Session.
- Пока в Project-е пункта работает Autopilot, Pass и Fail неактивны, и строка говорит почему: «Autopilot is running in
  this Project: stop it to record an owner check». На экране только для чтения первым идёт tooltip экрана только для
  чтения.

**Ticket из Waits for you** показывает «Waits for you», свой `Question:`, если он есть, свой `Blocked reason:`, **Open
Ticket** и **Open Orchestrator** (Session view Orchestrator-а Project-а); Pass и Fail у него нет: он ждёт решения, а не
проверки. У Ticket-а с вопросом и с проверками есть обе строки; Pass и Fail не отвечают на вопрос, а ответ не решает ни
одной проверки. Тот же Ticket — Ask
Answer в Needs you Project panel: его поле отправляет ваши слова Orchestrator-у, и во время run-а Autopilot-а тоже, и
он читается «Sent», пока Ticket не изменится ([Project panel](project-panel.md#needs-you)).

#### On a Linked machine

Вид Acceptance окна на Linked machine показывает очередь Project-ов той Machine, как Pull requests показывает её pull
request-ы. При Read only Pass и Fail неактивны с tooltip-ом только для чтения, и та Machine всё равно отклонит решение. При
Full access решение уходит Orchestrator-у Project-а на той Machine. «Checked in» начинается с платформы той Machine, а
commit — commit сборки, которую она запускает, из её `hello`. Строка Stable copy — тоже её: в Update first она пишет «Update
worfy on <name>» вместо кнопки Update worfy, которая обновила бы эту Machine.

Когда link теряет ответ на решение (его нет 30 секунд или соединение закрылось), решение всё же может дойти до
Orchestrator-а на той стороне. Тогда строка пишет «May have been sent: check the transcript before sending again», как и
Needs you, а слова остаются в поле. И то и другое держится, пока окно не загрузится заново; оно делает это само, когда
соединение, которое потеряло ответ, восстановилось ([Link](link.md)). Pass и Fail остаются активными: если первое
решение дошло, та Machine отклоняет второе (ниже, «Sent»), а строка пишет Sent, как только приходит его отметка. Слова,
которые ушли с этим решением, тогда уходят из поля; слова, изменённые с тех пор, остаются, как и слова решения с другим
вердиктом. Отметка слов не называет: если за это время в другом месте приняли решение с тем же вердиктом, но с другими
словами, слова из поля тоже уходят.

Пункт, чья строка `needs:` называет не платформу этой Machine, показывает сборку Linked machine этой платформы: `PC build:
<build> (<name>)` на Mac, пока ПК подключён (`Mac build: …` и `Linux machine build: …` так же), иначе `PC not connected` —
так же, пока соединение открыто, но его `hello` ещё не пришёл. worfy на той стороне без этого вида заставляет вид сказать
`Update worfy on <name>: its worfy has no Acceptance view yet`; окно, чья Machine в `hello` называет свою сборку, но не
платформу, пишет `Update worfy on <name>: it does not say its platform`. Другая Linked machine без платформы может
оказаться и Mac-ом и не считается. Снимки и клипы по связи не передаются, как на странице [Evidence](evidence.md). См.
[Link](link.md), «On a Linked machine».

### How it works

Окно читает очередь один раз через `acceptance.get`, а потом принимает каждое `acceptance.changed`; счёт View button-а и секция
sidebar-а читают ту же копию, поэтому окно спрашивает main один раз, что бы её ни показывало. Вид только рисует: группы,
строка Stable copy и отметки Sent приходят из main. Само окно держит выбор, какие группы открыты, набранные слова, решения, на
которые main
ещё не ответил, и те, на которые он ответил, пока в очереди нет их отметки Sent. Main ставит отметку раньше, чем отвечает,
поэтому свою такую отметку окно делает, только когда отметка main так и не пришла, и убирает её, когда main помечает пункт,
приходит строка `owner-check` или номер занимает другой пункт. Работает ли Autopilot — из
`autopilot.state` и `autopilot.changed` для Project-а выбранной строки; режим Project-а — из `checks.repos`; ссылки и превью
Evidence берут модель workflow Project-а, его репозитории и папку файла Ticket-а, как focus mode. Вид открывает эту модель, только
пока он на
экране, и держит её, пока выбор ходит по строкам одного Project-а: открытая модель делает fetch главной ветки Project-а
([ADR-0107](../../adr/0107-workflow-read-from-main-branch.md)). Фокус клавиатуры в списке следует за выбором. Текст пункта в
строке списка и в матрице Evidence — простой текст; панель рисует его как Markdown.

Окно на Linked machine отправляет `acceptance.get`, `acceptance.changed` и `actions.ownerCheck` той Machine по их отметкам
доступа, как любой другой канал ([Link](link.md)). Сборка и платформа каждой Linked machine приходят из её `hello`, которое
main держит, пока соединение открыто, и отдаёт окнам с `linked.state`. Значение платформы, которого эта сборка не знает,
отбрасывается, а остальное в `hello` сохраняется, так что такая Machine читается как Machine без платформы.

### Implementation

- `src/renderer/acceptance/AcceptanceView.tsx`: вид, две его панели и строка решения.
- `src/renderer/acceptance/useAcceptance.ts`: очередь в окне, выбор, `sendDecision`.
- `src/renderer/acceptance/open.ts`: открытие вида на строке или на первой проверке Project-а, Open Ticket и Open Orchestrator.
- `src/renderer/acceptance/acceptance.css`; View button — в `src/renderer/shell/views.tsx`, в его зоне его рисует
  `src/renderer/shell/ViewZone.tsx`, а вид смонтирован в `src/renderer/shell/AppShell.tsx`.
- Входы: `src/renderer/shell/sidebar/AcceptanceSection.tsx` (секция и badge её rail),
  `src/renderer/palette/commands.ts` (Acceptance и строки Manual check),
  `src/renderer/canvas/overlays/NotificationTarget.tsx` (клик по уведомлению «is waiting for you»).
- `src/shared/acceptance/linked-build.ts`: сборка Linked machine для пункта, commit решения, проверенного там, и «Update
  worfy on <name>».
- Решение в main: `actions.ownerCheck` (`src/shared/ipc/actions.ts`), его обрабатывает `ActionLauncher.ownerCheck`
  (`src/main/actions/launch.ts`), шаблон и его подстановки — в `src/shared/projects/action-templates.ts`.
- Test-ы: `test/unit/acceptance-view.test.tsx` (группы, View button, ↑ ↓, каждый вид строки Stable copy, Fail без комментария,
  Autopilot, Pass, Sent и Not recorded yet, отказ, Waits for you, окно на Linked machine),
  `test/unit/acceptance-section.test.tsx` (счёт по Project-ам, badge rail, клик), случаи «куда ведёт строка Manual check»
  в `test/unit/palette-manual-check-row.test.tsx`, `test/unit/notification-ticket-click.test.tsx` (клик по уведомлению «is
  waiting for you»), `test/unit/acceptance-linked-build.test.ts` (строка сборки и commit Linked machine);
  `test/e2e/acceptance.spec.ts` (собранное приложение на fake agent: пункт со снимком и клипом, Pass доходит до
  Orchestrator-а, строка, записанная в Ticket, убирает пункт, ↑ ↓, снимки на 1280 и 1600 px в обеих темах),
  `test/e2e/sidebar-rail.spec.ts` (badge на rail и вход в вид в собранном приложении), `test/e2e/linked-acceptance.spec.ts`
  (два собранных worfy: очередь другой Machine, Read only).

## Очередь

### Behaviour

**Что ждёт владельца.**

- Ручной пункт раздела «готово, когда» Ticket-а (пункт с ручной меткой Profile-а, `(manual)` или старой русской), у
  которого нет `[x]` и который не verified. «Verified» — состояние, которое пункту дают его строки Evidence: у ручного
  пункта — строка `owner-check`, `screenshot` или `video` с `pass` на платформе и копии, которые называет его строка
  `needs:`. Пункт, чья последняя строка Evidence — `fail`, всё ещё ждёт.
- Ticket, который сам ждёт владельца: `blocked` с `Waits: owner`. Проверка `Waits: owner` — та же, которой очередь Epic-ов
  Autopilot-а отличает Ticket-ы владельца, одна функция на обоих; Autopilot ещё оставляет владельцу Ticket без статуса, а
  очередь такой Ticket ждущим не показывает. Когда у такого Ticket-а есть и ждущие пункты, своя строка у него есть только с
  `Question:`: `Action:` или один `Blocked reason:` рядом с проверкой чаще всего и есть сама проверка («Open Acceptance and
  pass item 2»).
- Пункт, который не ручной, никогда не ждёт владельца. Он показывается рядом с ручными пунктами своего Ticket-а как то, что
  подготовили агенты и Orchestrator.

**Группы**, в этом порядке; у каждой счёт — число её строк:

| Группа | Что в ней |
|---|---|
| Ready to check | Пункт, который ждёт, и его изменение можно посмотреть: Ticket done в checkout-е (влит), или Ticket сам ждёт владельца (Orchestrator подготовил приёмку). |
| Update first | То же, но изменения ещё нет в Stable copy владельца (см. [Stable copy](#stable-copy) ниже). Stable copy есть только у Project-а, чей репозиторий — репозиторий самого worfy. |
| Waits for you | Ticket, который ждёт владельца и задаёт `Question:` или не имеет ждущего пункта: решение, а не проверка. Строка показывает его вопрос, а без него `Blocked reason:`. Пункты Ticket-а с вопросом стоят рядом, в своих группах. |
| Failed | Ручной пункт, чья последняя строка Evidence — `fail`, в каком бы состоянии ни был его Ticket. |
| In work | Пункт, который ждёт, а его изменение не влито: Ticket open, claimed, заблокирован для кого-то другого или done только в ветке своего worktree. |
| Older | Пункт Ticket-а, закрытого больше 14 дней назад (время его строки `Status:`). Ticket, в Status которого время не читается, в Older не попадает. |

Внутри группы строки идут по Project-у, в порядке списка Project-ов, затем по Epic-у, номеру Ticket-а и номеру пункта.

**Sent.** Решение, которое владелец отправил по пункту (Pass или Fail), помечено на этом пункте «Sent», пока в файле
Ticket-а в checkout-е не появится новая строка `owner-check` с тем же вердиктом; тогда отметка уходит. Старая строка с тем же
вердиктом не считается: Fail, отправленный по пункту, который уже падал, ждёт новой строки fail. Через 24 часа после
отправки без строки отметка пишет «Not recorded yet». Пока она пишет «Sent», main отклоняет второе решение по пункту из
любого окна («The decision on item 2 of shop 07 is already sent (pass): it waits for its line in the Ticket») и ничего
не отправляет; позже или когда у пункта уже другой номер, второе решение заменяет первое. Отметка уходит и тогда,
когда пункт больше не ждёт владельца или ни у одного пункта Ticket-а больше нет его текста. Перезапуск worfy отметки сохраняет.

Решение принимается по тому пункту, который владелец видел. Его сообщение может ждать в очереди Orchestrator-а, пока файл
Ticket-а меняется. Поэтому команда по умолчанию кончается коротким hash-ем текста пункта, и skill `owner-check` отклоняет номер,
у пункта которого к тому времени другой текст, и ничего не пишет. Если другой агент меняет список, пока skill пишет, строка и
галочка идут за текстом на его новый номер; если такого текста больше нет ни у одного пункта или он у нескольких и непонятно,
о каком шла речь, skill отказывает. Если это случилось после строки, но до галочки, он говорит, что строка записана, а галочки
нет. Pass на rework Ticket-е идёт пункту с тем же текстом, а из нескольких — тому, чей последний `owner-check` — fail; если таких
нет или их несколько, skill только говорит, что исходный пункт не записан. Отметка пункта, у которого к тому времени другой номер, переходит туда вместе с ним и говорит, что он изменился. Она остаётся, пока владелец не решит по этому пункту снова, пока пункт не перестанет ждать или пока
строка всё же не придёт (skill мог записать её до изменения). Когда переписан или удалён сам текст, отметка уходит, и ни одна
другая строка ничего не говорит: по пункту, у которого теперь этот номер, владелец ничего не решал. Skill сравнивает hash в ветке
PR с документами дня, поэтому в Full mode он сначала вливает base в эту ветку, а при конфликте ничего не записывает и говорит об
этом. В собственном шаблоне владельца hash-а нет, и решает один номер, как в команде, набранной руками.

### How it works

Очередь считается в main process над моделью workflow каждого Project-а — той же моделью, которую читают Canvas и
уведомления «is waiting for you» ([Notifications](notifications.md)). Модель поддерживается слежением за файлами Ticket-ов,
так что, пока ничего не меняется, ни одна команда Profile-а не запускается; сама очередь запускает gh и git только для
строки Stable copy (ниже). Очередь считается заново, когда меняется модель, список Project-ов или отметка Sent, когда
отметка становится «Not recorded yet», когда приходит ответ для строки Stable copy, и раз в минуту. «Влит» читается из одной
модели: список Ticket-ов читается с главной ветки Project-а
([ADR-0107](../../adr/0107-workflow-read-from-main-branch.md)), поэтому у Ticket-а, done там, изменение влито.

Один ответ покрывает все Project-ы Machine: окно спрашивает один раз, без Project-а в запросе, и после каждого изменения
снова получает всю очередь. Строка несёт всё, что нужно виду: пункт с его строками Evidence, пункты Ticket-а, которые не
ручные, отметку Sent и строку Stable copy у пункта Ready to check или Update first.

Отметки Sent — собственное состояние worfy, в папке данных Project-а
([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)): Project, Epic, номера Ticket-а и пункта, hash текста пункта,
вердикт, время и число строк `owner-check` с этим вердиктом, которые были у пункта тогда; строка пришла, когда их стало
больше. Слов владельца и текста пункта там нет. Main ставит отметку только после того, как текст решения ушёл
Orchestrator-у, поэтому пункт никогда не пишет «Sent» для решения, которое не ушло. Ticket, которого в модели больше нет,
сохраняет свои отметки, а неудачное чтение Ticket-ов ни одной не снимает.

#### On a Linked machine

Linked machine читает очередь Project-ов этой Machine, пока включено «Linked machines can work with my Projects», так же,
как она читает остальное живое состояние Project-ов. Project, который держат только на этой Machine, исключается из ответа и
из каждого изменения, отправленного после него.

### Implementation

- `src/shared/acceptance/queue.ts`: правило (`itemWaitsForOwner` и `ownersOwn` из `src/shared/autopilot/epic-queue.ts`) и
  группы (`acceptanceQueue`), чистые функции над моделями.
- `src/main/acceptance/service.ts`: служба. Она следит за каждым Project-ом списка через workflow hub
  (`src/main/workflow/watch.ts`), держит отметки Sent и снимает те, чья строка пришла.
- `src/main/acceptance/sent-store.ts`: отметки Sent, `acceptance-sent.json` в папке данных Project-а.
- `src/shared/ipc/acceptance.ts` и `src/main/ipc/acceptance.ts`: вызов `acceptance.get` и событие `acceptance.changed`.
  Служба стартует вместе с приложением (`src/main/index.ts`).
- Test-ы: `test/unit/acceptance-queue.test.ts` (правило, группы и их порядок), `test/contract/acceptance-service.test.ts`
  (служба над двумя временными Project-ами: ответ, изменение после правки файла Ticket-а, отметки Sent через новый экземпляр
  службы), `test/contract/acceptance-linked.test.ts` (очередь и решение по связи, сборка из `hello`).

## Stable copy

### Behaviour

Каждый пункт Ready to check и Update first несёт одну строку, которая говорит, есть ли его изменение в Stable copy
владельца — копии worfy, в которой владелец проверяет:

- **In your Stable copy 0.4.N — the change is there since 0.4.M.** Пункт остаётся в Ready to check.
- **Not in your Stable copy yet: it runs 0.4.K, the change is in 0.4.M.** Пункт уходит в Update first. Когда изменение есть
  в Available update, строка предлагает **Update worfy**; иначе она говорит, что `main` ждёт зелёного CI. Копия, которая не
  проверяет обновления (dev-запуск: Update включён только в Stable copy), не может знать ни того, ни другого, и строка так и
  говорит: «This copy does not check for updates: update from your Stable copy».
- **Stable copy not checked**, с причиной: на этой Machine не найдена Stable copy, GitHub не ответил, не найден влитый PR,
  commit-а Stable copy или merge commit-а нет в этом checkout-е (worfy никогда не делает fetch репозитория Project-а ради
  этой строки) или git не ответил. Пункт остаётся в Ready to check, а строка спрашивается снова примерно через 5 минут.

Числа — номера сборок, как worfy показывает свою версию: `0.4.N` — major и minor из `package.json` commit-а и число
commit-ов до него. `0.4.M` — первая сборка с изменением; Ticket из нескольких merge-ей есть в копии, только когда есть все
они, начиная со сборки последнего. У shallow clone честного счёта нет, поэтому там строка называет commit-ы их коротким SHA.

Stable copy есть только у Project-а, чей репозиторий — репозиторий самого worfy (`origin` — `IDSAD-XL/worfy`). Строка любого
другого Project-а говорит только **merged #N** (или **merged** у Ticket-а, done без PR) или **not merged**.

### How it works

- Commit Stable copy: когда это окно — Stable copy, собственный commit этого запуска, прочитанный один раз (не тот, что
  сохранила последняя проверка обновлений: сразу после перезапуска в Update она ещё называет прежнюю копию); иначе, и пока
  этот commit не известен, — тот, что называет файл рядом с копией (`worfy-stable.json`, его пишет установка). Очередь
  называет и этот commit (`stableCommit`): commit решения, которое владелец проверил в Stable copy.
- Merge commit — commit строки `PR:` Ticket-а, иначе влитого PR его ветки (не из чужого fork-а, см.
  [Gate и GitHub](gate-and-github.md)); его спрашивают у gh под GitHub-аккаунтом Project-а. Ticket, который ждёт владельца без своего PR, берёт merge-и своих блокеров, которые done. gh спрашивается один
  раз на влитый PR, только для пунктов Ready to check и Update first, и ответ хранится до конца запуска: merge commit влитого
  PR не меняется. Ответ, который ещё может измениться (не влит, нет в checkout-е, отказ), спрашивается снова примерно через
  5 минут.
- Есть ли изменение: `git merge-base --is-ancestor <merge> <Stable copy commit>` в checkout-е Project-а.
  Ответ да или нет хранится до конца запуска. Да общее для всех worktree репозитория, нет — только для своего
  checkout-а, потому что в shallow clone может не быть истории между двумя commit-ами, которые в нём есть. Checkout-у,
  в котором нет commit-а Stable copy, задаётся только этот вопрос (`git cat-file -e`), а не по вопросу на каждый merge.
  Эти команды git идут не больше трёх одновременно. Номера версий — из
  `git rev-list --count` и `package.json` commit-а, в shallow clone — никаких.
- Есть ли изменение в Available update: по номерам сборок, когда оба известны, иначе через
  `git merge-base --is-ancestor <merge> <its commit>`; Update worfy предлагается, только когда одно из них говорит да. Когда
  этого commit-а нет в checkout-е, строка так и говорит: «The update's commit is not in this checkout: fetch to check».
- Ничего не пишется ни в Project, ни на GitHub, и ничего не ждут: строка, которая ещё не известна, пуста, и очередь
  отправляется снова, когда она приходит.

### Implementation

- `src/main/acceptance/stable-line.ts`: строка Stable copy (`StableLine`), её вопросы к gh и git и сохранённые ответы;
  `src/main/ipc/acceptance.ts` даёт ей gh трекера PR и Available update службы Update.
- Файл рядом со Stable copy: `src/main/update/stable-copy.ts`; текст версии — `src/shared/version-number.ts`.
- `src/main/workflow/git-ancestry.ts`: ответы `merge-base --is-ancestor`, которые хранятся до конца запуска, один вопрос
  на пару за раз и предел в три процесса git.
- Test-ы: `test/unit/acceptance-stable-line.test.ts` (текст строки, версии, merge-и блокеров, один вызов gh на влитый PR,
  ни одного процесса git во втором цикле, не больше трёх одновременно), `test/unit/git-ancestry.test.ts`,
  `test/contract/acceptance-stable-copy.test.ts` (временный репозиторий worfy и Stable copy: в копии, не в ней, commit не в
  checkout-е и нет второго вызова gh для более позднего снимка).

## Sitting

Sitting — один подход владельца к своим проверкам: worfy открывает то, на что смотреть, говорит, куда смотреть, берёт ответ и
открывает следующее. Он работает с пунктами, у которых есть [Check recipe](evidence.md#check-recipes). Нет в очереди ни одного
recipe — нет и полосы, вид такой, как описано выше; любому пункту по-прежнему можно поставить Pass или Fail в панелях.

### Behaviour

**Полоса** стоит над панелями: «6 checks are ready for you» и **Start checking, 6 checks**. Под ней три группы:

- **worfy can open these**: изменение можно смотреть, recipe подходит к тексту пункта, у пункта нет отметки Sent, а последняя
  строка Evidence — не `fail`. «Можно смотреть» шире, чем Ready to check: Ticket влит; или он ждёт владельца; или он open, его никто
  не взял, всё, что его блокирует, done, и каждый его не ручной пункт отмечен. Поэтому Ticket приёмки Epic-а предлагается, когда
  Epic к ней готов. Сами группы очереди прежние;
- **These need more than a screen**, с причиной: «Needs the PC» (или Mac, машина с Linux), «Needs your sign-in», «Needs a
  week», «Needs macOS itself», «Needs a real Session». Здесь же стоят проверки экранов самой worfy, «A screen of worfy»: их worfy
  пока не открывает; и recipe для более новой worfy;
- **Could not be prepared**: recipe сломан или написан для другого текста пункта, или его места нет. **Ask the agent to fix it**
  отправляет Orchestrator-у Project-а пункт, файл, шаг и ошибку. Пока в Project-е идёт Autopilot, кнопка неактивна, как и
  Pass.

**В одном Sitting-е до десяти проверок**, со всех Project-ов, по Project-ам и Epic-ам; внутри Epic-а сначала тексты, потом снимки,
последней — строка о том, что владелец принял Epic.

**Одна проверка.** Слева её место:

- раздел spec-а Epic-а, Ticket-а или ADR. Spec с правкой, которую сделали в worfy и ещё не влили, показан с этой правкой, и
  строка над ним говорит «with an edit that is not in main yet»;
- от одного до четырёх снимков рядом, у каждого тема, под ними commit, на котором они сделаны. Щелчок открывает снимок поверх окна;
- Epic целиком: остальные проверки владельца в этом Epic-е, каждая принята или со словами, чего она ждёт. Пока открыта хоть одна,
  об этом говорит первая строка: «2 other checks of this Epic are still open». Проверка, у которой в этом Sitting-е есть Yes, не
  открыта: её Yes уйдёт раньше.

Справа — **Look here** (что сделать и что должно быть), **Prepared by worfy**, что в этом месте ненастоящее, и всегда «Nobody has
judged the result yet: that is your answer». worfy никогда не говорит, что что-то работает. Затем ответы:

- **Yes, it is right** и **Something is wrong**, неактивны, пока место не показано, и снова, если у проверки тем временем стало
  другое место. Epic целиком не принимает Yes, пока открыта другая его проверка, и говорит, сколько их;
- **Something is wrong** спрашивает «What is wrong?», без слов сохранить нельзя. Можно назвать шаг. Под полем — что уйдёт вместе
  со словами: место, шаг, commit, а в Full mode и то, что слова идут в репозиторий;
- **Skip** активен всегда и ничего не отправляет: проверка остаётся в списке.

Клавиш у ответов нет. После каждого ответа фокус стоит на заголовке следующей проверки, поэтому лишний Enter ничего не отвечает,
как и второй щелчок двойного — на любой кнопке, которая появилась на месте другой. Раздела или снимка нет — проверка уходит в Could not be prepared, и открывается следующая.
Документ, который main не смог прочесть, говорит почему, с кнопкой **Retry**. Проверка, которую сейчас нельзя смотреть, тоже говорит
почему: её Ticket ждёт другого, recipe в этот раз не прочитался, у неё уже есть Pass или Fail.

**Ответ стоит, пока владелец его не сменит.** Открытая снова через **Change**, проверка показывает ответ и его слова. Если её место
больше не открывается, причина стоит рядом с ответом, и владелец оставляет его (**Keep my answer**), меняет слова или пропускает
проверку. Ответы и несохранённые слова принадлежат тексту пункта, а не его номеру: у переехавшего пункта они остаются; пункт с
другими словами говорит «This check changed: look again» и показывает их под старым текстом. Два пункта одного Ticket-а с одинаковым
текстом различает только номер: если один из них переехал, их ответы не уходят; после Skip о них спросит следующий Sitting. Если место пропало, пока
владелец пишет, что не так, поле и слова остаются, а Save ждёт.

**Finish later** возвращает к списку, и там стоит «You stopped at check 4 of 6», **Continue, 3 left** и **Review answers**.
Перезапуск worfy ответов не теряет. Ответ не удалось записать, например диск полон, — появляется toast, а проверка остаётся на
экране вместе со словами. Два окна показывают один Sitting; ответ окна, которое отстало, отклоняется. Проверка, которую открыли из
другого места — уведомлением или через Command palette, — открывает список на своей строке, а набранные слова остаются.

**Итог** перечисляет ответы, у каждого **Change**, и говорит, что они сделают: «After you send: 4 checks are closed, 1 rework
Ticket is made from your words, 1 check stays in the list.» До **Send 5 answers** не уходит ничего. Потом каждый ответ уходит Orchestrator-у
своего Project-а отдельным «Record owner check»: Yes — как Pass со словами `yes (prepared data: <что показано>)`, «Something is
wrong» — как Fail со словами владельца и местом. Ответ, у пункта которого уже другие слова, не уходит: «This check changed: look
again»; не уходит и ответ на пункт, который тем временем получил Pass или Fail в панелях. Yes на Epic целиком уходит последним и не уходит, пока открыта другая проверка Epic-а. Неушедший ответ остаётся в итоге с
причиной и отправленным не считается.

**Пока идёт Autopilot** в Project-е, отвечать и нажимать Send можно. Ответы этого Project-а ждут: «3 answers of <Project> go when
Autopilot stops». Они уходят сами, когда Run кончился, каждый один раз, в том числе если worfy между этим перезапустили; до того **Change**
возвращает ответ. Если worfy остановилась ровно тогда, когда ответ был в пути, и по нему не видно, дошёл ли он, ответ остаётся в
итоге с этими словами, и сама worfy второй раз его не отправляет.

В окне на Linked machine нет ни полосы, ни трёх групп: Sitting и его слова принадлежат той Machine, за которой сидит владелец.

### How it works

Recipe-ы читает main. В Full mode recipe берётся из того же commit-а главной ветки, что и Ticket-ы, поэтому невлитый не говорит ничего;
в Silent mode — с диска. Символическая ссылка не читается. Ответ для commit-а хранится, и очередь несёт его в поле `recipe` строки
пункта; в ответе для Linked machine этого поля нет. Упавший git — не отсутствие файла: recipe читается снова в пределах минуты.
Место, которое не открылось, считается сломанным до следующего commit-а; в Silent mode — пока не изменится recipe либо документ или
снимок, который он называет.

Sitting — собственное состояние worfy: `acceptance-sitting.json` в папке данных каждого Project-а, у которого есть в нём проверка
([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)): текст пункта, ответ, слова, шаг, что было показано и commit. Слова владельца лежат там до
отправки и не дольше; файл читает только сам пользователь, и он удаляется, когда в нём ничего не осталось. Project, убранный из
списка, забирает свои ответы: его файл удаляется. Файл Project-а, который добавили снова, читается раньше первой записи. Файл,
который диск не даёт прочесть, закрывает только свой Project, и полоса об этом говорит. Ответ записывается раньше,
чем окно узнаёт, что он принят. У каждого изменения есть номер, и ответ называет номер, который видел. Слов нет ни в логе, ни в
тексте ошибки, а вызовы Sitting-а закрыты для Assistant-а и для Linked machine.

### Implementation

- `src/shared/acceptance/queue.ts` (`canBeChecked`), `src/shared/acceptance/sitting.ts` (порядок и тексты обеих сторон),
  `src/shared/acceptance/epic-line.ts` (строка о том, что владелец принял Epic).
- `src/main/acceptance/recipes.ts` (чтение recipe-ов), `src/main/acceptance/sitting.ts` (ответы и их путь наружу),
  `src/main/acceptance/sitting-store.ts` (файл).
- `src/renderer/acceptance/Sitting.tsx` (полоса, группы и одна проверка), `CheckPlace.tsx` (место), `SittingSummary.tsx`,
  `useSitting.ts` (Sitting в окне), `sitting.css`.
- Каналы `acceptance.sitting.*` и `acceptance.askToFix` (`src/shared/ipc/acceptance.ts`), все `local`.
- Test-ы: `test/unit/acceptance-queue.test.ts`, `test/unit/acceptance-sitting-rules.test.ts`,
  `test/contract/acceptance-recipes.test.ts` (commit, диск, символическая ссылка), `test/contract/acceptance-sitting.test.ts`
  (перезапуск, ровно один раз, Autopilot), `test/unit/acceptance-sitting.test.tsx` (экраны), `test/e2e/acceptance-sitting.spec.ts` (от Start
  checking до Send в собранной worfy, снимки при 1280 и 700 px в обеих темах).

## Accept by use

### Behaviour

Epic самой worfy, который две недели работал в Stable copy владельца без единой жалобы, можно принять одним щелчком, не
проходя его проверки. Сама worfy не закрывает ничего: она рисует карточку, а отвечает владелец.

**Карточка** стоит над панелями; пока она есть, прокручивается весь вид: он открывается на карточках и переходит к
строке, только когда её выбрал владелец или когда он решил по предыдущей. Видны три карточки, остальные — под **Show N
more**, первым — Epic, который в копии дольше всех. Уведомления о карточке нет, числа на View button-е тоже. На ней:

- «<epic>: in your Stable copy for 16 days, worfy used on 12 of them. No Fail and no open rework Ticket.» С 30 дней —
  «30 days or more»;
- «worfy does not know whether you used this feature itself. It only saw no Fail.»;
- каждая проверка, которую закроет щелчок, с checkbox-ом. Снятая остаётся ждать. Строка «Владелец принял Epic», если она у
  Epic-а есть, идёт последней и только вместе со всеми остальными: снята одна проверка — снята и она;
- **Stay for you**: проверки, которые щелчок не закроет, каждая с причиной, а под ними — «2 checks stay for you, so the
  Epic stays open»;
- **Something is wrong** у каждой проверки: выбирает её в панелях ниже и ставит фокус в её комментарий, где Fail просит
  слова.

**Accept N checks by use** отправляет отмеченные проверки Orchestrator-у Project-а одним сообщением, как «Record owner
check»: Pass, платформа этой Machine, копия `stable` и её commit. Orchestrator записывает их за один ход и одним commit-ом и
отвечает по каждой, записана она или почему нет; отказ по одной не мешает остальным. Слова владельца всегда одни и всегда по-английски: «accepted by use,
not checked: 16 days in the Stable copy, worfy used on 12 of them». Поэтому такую строку не примут за проверку, которую
кто-то сделал. По щелчку main считает карточку заново и отказывает, если условия больше не выполнены, например пришёл Fail.
Перед самой отправкой он считает её ещё раз, потому что Orchestrator может открываться долго: пришёл Fail — не уходит ничего;
проверку, которую за это время изменили или записали или которой теперь нужна другая Machine, сообщение не берёт; появилась ещё одна проверка — не берёт строку «Владелец
принял Epic». Сколько ушло и почему не ушли остальные, говорит toast: сначала — что Epic не принят целиком, потом каждая причина один раз и проверки, к которым она относится. После Accept и **Not yet** фокус переходит на карточку, которая
встала на это место, а когда карточек не осталось — в список. Пока в Project-е работает Autopilot, кнопка неактивна, как и Pass.

**Not yet** убирает карточку на 14 дней, и после перезапуска тоже. Ticket этого Epic-а, влитый за это время, отменяет
отсрочку, и счёт дней начинается заново.

**Epic предлагается**, когда выполнено всё это:

1. Репозиторий Project-а — сама worfy: у других Project-ов нет Stable copy.
2. Все его Ticket-ы сделаны в главной ветке, кроме приёмок: без `PR:` и `Branch:`, никем не взятых (открыты или ждут владельца),
   blocker-ы сделаны, всё подготовленное агентами отмечено. Открытый Ticket доработки — работа, а не приёмка, а
   Ticket с `Question:` к вам сначала ждёт ответа.
3. Нет ручного пункта, у которого последняя строка — `fail`, нет `fail` с датой внутри этих дней и нет `fail` без даты, после
   которого не было `pass`.
4. Весь Epic есть в Stable copy не меньше 14 дней, и worfy пользовались не меньше чем в 7 из них. Первый день не считается ни
   прошедшим, ни днём использования. День засчитан, когда за
   worfy кто-то был: нажал клавишу, щёлкнул, прокрутил, или окно получило фокус. Ночь с Autopilot-ом не считается, и
   фокус, который окно берёт при старте worfy, например после ночного Update, — тоже.
5. Осталась хотя бы одна проверка, которую щелчок может закрыть.
6. Ни одно решение по его проверкам не в пути, и нет действующего «Not yet».

**Эти проверки остаются владельцу.** Правило смотрит на слова, русские и английские, и ошибается в безопасную сторону:
лишнее слово оставит на одну проверку больше.

| Причина на карточке | Как worfy узнаёт |
|---|---|
| needs another machine or another build | строка `needs:` называет другую платформу или копию `dev` или `ci`; либо в тексте Windows, Linux, ПК, Linked machine, другая или вторая машина, dev-сборка |
| asks for your decision | в тексте «подтверди», «утверди», «решение без владельца», «решение по …», «выбрать вариант», ADR |
| is about security or access | в тексте или в заголовке Ticket-а пароль, секрет, токен, ключ, OAuth, Masking, доступ, разрешение, Allow, что-то приватное, аккаунт, вход |
| is about money | в тексте «расход», «стоимость», «цена», «бюджет», «платный», USD, Console |
| needs a set-up by hand | в тексте sandbox или тестовый Project, что-то сломанное нарочно, сделанное руками или в терминале, процесс, который надо убить, Wi-Fi, Mac, который усыпили, третий старт; либо команда в code span (`ps`, `git`, `gh`, `ssh`, `ticket`, `node` и другие); либо комментарии review на GitHub или в черновике |
| may lose data or cannot be undone | в тексте «удалить», «стереть», «очистить», «перезаписать», «потерять», «восстановить», «перенос», «миграция», «откат», merge, push, «закрой PR» |
| does not name the Stable copy | строка `needs:` есть, но копия в ней не `stable`: одно `needs: mac` может быть счётом, отчётом или другим приложением |
| has a line worfy cannot read | строка `needs:` или Evidence этого пункта не читается |

Последний Pass в приёмке закрывает и сам Ticket: skill `owner-check` выполняет для него `ticket done` в том же документном
PR, потому что своего PR, который закрыл бы его при merge, у него нет. С обычным Pass то же самое. Ticket
без строки `Blocked by:`, такой, которому отказал `ticket done`, или такой, на чей `Question:` вы не ответили, остаётся как
был, и skill об этом говорит. Когда вы ответите на `Question:` позже, ваш ответ попросит Orchestrator-а закрыть Ticket. Pass на
строке «Владелец принял Epic» skill отклоняет, пока ждёт другой ручной пункт Epic-а, и называет эти пункты. Другая такая
строка, например в Ticket-е доработки после её Fail, не считается.

#### On a Linked machine

Дни — это дни Stable copy этой Machine, поэтому в окне на Linked machine таких карточек нет, и ни Accept, ни Not yet по
link-у не вызвать.

### How it works

- Дни worfy считает сама, начиная с первой версии с этой Feature: в `stable-builds.json` её папки данных у каждой сборки
  Stable copy записаны местные дни, когда за worfy кто-то был. Пишет только упакованная Stable copy, раз в день на сборку;
  дни старше 90 удаляются, если worfy пользовались в последние 30 дней. Задним числом история не заполняется, поэтому
  первая карточка придёт не раньше чем через две недели после установки этой версии.
- Неверные часы: день, который они записали позже сегодняшнего или не по порядку остальных, остаётся в файле, но, когда часы
  верны, не считается. Один такой день ничего не удаляет. Если часы неверны и на второй день, удаляются дни, которые старше 90 дней
  от их собственной даты: когда они ушли далеко вперёд, счёт начинается заново.
- Есть ли в сборке весь Epic, видно по Ticket-ам в дереве её commit-а: каждый Ticket, который сделан в главной ветке сейчас, сделан
  и там. Документный PR, который пишет `Status: done`, вливается после кода, так что код там уже есть. Отвечает один git, gh
  не вызывается. Обход идёт от сегодняшней сборки назад до первой без этого Epic-а, не дальше 30 дней, поэтому и влитая
  доработка, и откат копии на старую сборку начинают счёт заново. Commit, которого нет в checkout-е, обход заканчивает.
- Обход идёт раз в час на Project, по одному, в фоне, и не запускает git, пока история короче двух недель. Что сказал commit,
  хранится до конца работы worfy.
- Сообщение называет список: `/worfy:owner-check list <файл>`. Файл пишет сама worfy: `owner-checks/<время>-<случайное>.json` в папке
  данных Project-а — проверки с их текстами и общие для всех слова, commit и день щелчка. Поэтому текст проверки не проходит
  через команду, а то же сообщение, отправленное снова, даже в другой день, второй строки не добавляет. Список старше 30 дней
  удаляется, когда пишется следующий.
- Одна проверка уходит в форме с одним пунктом, как Pass. Так же, по сообщению на проверку, уходят все, когда Orchestrator списка
  не знает: он работает на Codex, где стоит своя версия Harness-а, на Machine старый Harness, template «Record owner check» у
  вас свой или в пути папки данных есть `'`. Там отправка, которая не удалась, останавливает остальные.
- Список, который ещё ждёт в очереди, когда Project переходит на Codex, попадает в новую Session Orchestrator-а и придержан, как
  остальные сообщения. Более старый Harness в Codex его не понимает и ни одной проверки не запишет, поэтому чат говорит об этом и
  называет, что нажать до «Send queued»: «Update Harness in Codex» или «Install in Codex», смотря что показывает version popover.
- Ответы «Not yet» — в `acceptance-by-use.json` папки данных Project-а: Epic, день, с которого карточка может вернуться, и номера
  Ticket-ов, сделанных к тому времени ([ADR-0005](../../adr/0005-worfy-own-state-inventory.md)).

### Implementation

- `src/shared/acceptance/by-use.ts`: правило: какой Epic, какие проверки остаются, слова строки. Чистые функции.
  `src/shared/acceptance/epic-line.ts`: строка «Владелец принял Epic».
- `src/main/acceptance/stable-builds.ts`: дни использования (`followUse`: что значит «за worfy кто-то был»).
- `src/main/acceptance/list-file.ts`: список одного щелчка; отправляет его `ownerCheckList` из `src/main/actions/launch.ts`, а
  записывает по пункту, через `record.cjs`, `harness/skills/owner-check/record-list.cjs`.
- `src/main/acceptance/by-use.ts`: обход сборок и щелчок; `src/main/acceptance/not-yet-store.ts`: ответы «Not yet»;
  `src/main/acceptance/service.ts` кладёт карточки в очередь, которую отправляет.
- `acceptance.byUseAccept` и `acceptance.byUseNotYet` (`src/shared/ipc/acceptance.ts`), оба `local`.
- `src/renderer/acceptance/ByUse.tsx`: карточки. `harness/skills/owner-check/record.cjs`: закрывает приёмку.
- Tests: `test/unit/acceptance-by-use.test.ts` (каждое условие и каждая строка таблицы),
  `test/contract/acceptance-by-use.test.ts` (обход на настоящем git-репозитории, Accept, Not yet, Linked machine),
  `test/contract/acceptance-stable-builds.test.ts` (дни), `test/unit/acceptance-by-use-view.test.tsx` (карточки),
  `test/contract/actions-owner-check.test.ts` (сообщение со списком), `harness/bin/tests/owner-check.test.sh` (последний Pass
  и список).
