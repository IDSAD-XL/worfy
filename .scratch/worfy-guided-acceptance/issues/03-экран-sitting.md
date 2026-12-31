# 03: Экран Sitting-а: решения и картинки по порядку, три ответа, итог

Type: task
Status: done 2026-12-31T12:36Z
PR: #3725
Branch: worfy-guided-acceptance/03
Blocked by: 02
Source: [spec.md](../spec.md), «Как это выглядит для человека»; «Как открывается место»; «Что подготовила машина и что увидел человек»; «Подход из
нескольких проверок»; «Решения Orchestrator-а», 2 и 3

Кто: агент. Глубина review — `high` (ответ владельца не должен ни потеряться, ни уйти сам). Номера строк — по main `71e350647`.

Прототип — [`prototype/index.html`](../prototype/index.html), состояние открывает `#state=decision`, `pictures`, `wrong`, `paused`, `summary`. Он показывает и
часть 2: страницы сайта, терминал, рамки «Show marks». Их здесь нет.


> **Решение владельца 2026-12-31, после trial-а.** Всё идёт во вкладке Acceptance: список, шаги, ответ. Место открывает worfy по кнопке, человек никого не зовёт. Проверка, место которой worfy ещё не умеет открыть (`app` до Ticket-а 06), в готовых не стоит: она во второй группе с причиной.
## Что получает человек

В Acceptance сверху «6 checks are ready for you» и **Start checking, 6 checks**. worfy показывает решение или снимки, рядом — куда смотреть. Человек отвечает, и
открывается следующее. В конце он видит все ответы и отправляет их.

## Что строить

### 1. Какие проверки готовы

- main читает recipe-ы (`src/main/acceptance/recipes.ts`): в Full mode из того же commit-а main, что и Ticket-ы, через `committedFile`
  (`src/main/images/stores.ts:137`), в Silent mode с диска. Ответ хранится по commit-у и пути.
- `AcceptanceItemRow` получает необязательное поле `recipe`: `ready` с местом, `cannot` с причиной или `broken` с шагом и текстом ошибки.
- Готов пункт, у которого recipe `ready`, hash совпал, нет отметки Sent и последней строки `fail`, и который уже можно смотреть.
- **Можно смотреть** — новая функция `canBeChecked` в `src/shared/acceptance/queue.ts`: Ticket влит; или ждёт владельца; или он `open`, не взят, все его
  blocker-ы `done`, и пунктов без метки не осталось. Последнее нужно: 18 из 23 приёмок стоят со `Status: open`, и сегодняшнее правило
  (`queue.ts:70-78`) кладёт их в In work. Сами группы не меняй.
- `app` до Ticket-а 06 — не готов: пункт стоит в сегодняшнем виде, без ошибки.

### 2. Очередь

Полоса с кнопкой, под ней три группы: «worfy can open these», «These need more than a screen» с причиной («Needs the PC», «Needs your sign-in», «Needs a week»,
«Needs macOS itself», «Needs a real Session») и «Could not be prepared». Ниже — сегодняшние группы и панель пункта, без изменений. Нет ни одного recipe —
полосы и трёх групп нет.

«Ask the agent to fix it» отправляет Orchestrator-у Project-а сообщение: пункт, файл, шаг, ошибка. Во время Run-а Autopilot-а кнопка неактивна, как Pass.

### 3. Проверка

- **`text`** — раздел через `epic.read` (`src/shared/ipc/epic.ts:99`), `tickets.read` (`src/shared/ipc/tickets.ts:27`) или `docs.read`
  (`src/shared/ipc/docs.ts:75`), вырезает `sectionText` (`src/shared/workflow/section-edit.ts:109`), рисует `Markdown`.
- **`epic`** — список остальных ручных пунктов Epic-а: принят, ждёт и почему. Ждёт хоть один — первой строкой «2 checks of this Epic are still open».
  Такая строка всегда последняя в своём Epic-е. Узнаёт её `src/shared/acceptance/epic-line.ts`; его же берёт Ticket 08, заводит тот, кто раньше.
- **`pictures`** — от одного до четырёх снимков рядом, под ними commit; `ShownFile` (`src/renderer/canvas/nodes/EvidencePreview.tsx:56`).
- Справа Look here, Prepared by worfy, `not_real` и всегда «Nobody has judged the result yet: that is your answer». Слов «works», «passed» и зелёной галочки у
  результата нет.
- **Yes, it is right** и **Something is wrong** неактивны, пока место не показано. **Skip** активен всегда. Клавиш у ответов нет; Enter сразу после
  перехода не отвечает: фокус стоит на заголовке проверки.
- Место не открылось — пункт уходит в «Could not be prepared», открывается следующий.
- **Something is wrong** — поле «What is wrong?», без слов сохранить нельзя. Под ним — что уйдёт: место, шаг, commit. Снимка у `text` и `pictures` нет.
  В Full mode — та же строка, что слова идут в репозиторий (`src/renderer/acceptance/AcceptanceView.tsx:50`).

### 4. Подход и его хранение

- До десяти проверок, со всех Project-ов. Порядок: Project, Epic, внутри `text`, `pictures`, `app`, строка «принял Epic».
- `<Project data folder>/acceptance-sitting.json`, у каждого Project-а свой файл с общим id подхода и номером по порядку: hash пункта, ответ, слова, шаг,
  commit. Пишет только main, `src/main/acceptance/sitting-store.ts`, через `src/main/storage/json-file.ts`. Поправка к ADR-0005 (`docs/adr/0005-worfy-own-state-inventory.md`): слова владельца
  теперь лежат на диске — до отправки и не дольше.
- **Finish later** — «You stopped at check 4 of 6», **Continue, 3 left** и **Review answers**. Перезапуск ничего не теряет. Запись не удалась (полный диск) —
  toast, и проверка не сменяется.
- Два окна видят один подход; ответ со старым номером версии main отклоняет.

### 5. Итог

- Список ответов, у каждого **Change**; строка «4 checks are closed, 1 rework Ticket is made from your words, 1 check stays in the list»; **Send 5 answers**.
- Пункт изменился, пока ответ ждал, — ответ не уходит: «This check changed: look again».
- Отправка — через `ActionLauncher.ownerCheck` (`src/main/actions/launch.ts:562`), по одному решению. Одним сообщением — после Ticket-а 04, подключает Ticket 05.
  Ушедший ответ сразу стирается вместе со словами; отказ остаётся в итоге с причиной.
- «Yes» уходит как `pass` со словами `yes (prepared data: <что показано>)`: форма ref не меняется. «Skip» не пишет ничего. `copy` — `stable`, если commit в
  Stable copy, иначе как сейчас у `firstCopy` (`AcceptanceView.tsx:211`).
- Отвечать можно и во время Run-а. **Send** в нём помечает ответы Project-а отправленными, а уходят они сами, когда Run кончился: «3 answers of <Project>
  go when Autopilot stops». До этого их можно вернуть кнопкой Change.

## Чего здесь нет

- Одного сообщения на Project и блока «State» — 04. Кнопки «Prepare older checks» и recipe-ов — 05. `app`, снимка с ошибкой и подготовки следующего места заранее
  — 06: `text` и `pictures` открываются сразу.
- Окна Linked machine: новые каналы `acceptance.sitting*` и `acceptance.askToFix` — `local`, полосы и трёх групп там нет, остальной вид прежний.

## Где в коде

- `src/main/acceptance/recipes.ts`, `sitting-store.ts`, `sitting.ts`; `src/renderer/acceptance/Sitting.tsx`, `CheckPlace.tsx`, `SittingSummary.tsx` (новые)
- `src/shared/ipc/acceptance.ts`, `src/main/ipc/acceptance.ts`, `src/main/acceptance/service.ts`, `src/shared/acceptance/queue.ts`
- `src/renderer/acceptance/AcceptanceView.tsx`, `useAcceptance.ts`, `acceptance.css`; `docs/features/acceptance.md` и `ru/`; `test/unit/link-access.test.ts`
- Ticket 04 той же Wave правит `src/main/actions/` и skill: их не трогай. Ticket 08 тоже правит `AcceptanceView.tsx` и `queue.ts`: кто второй, тот вливает main.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал. Компоненты только свои (`src/renderer/theme/`, `theme/kit/`).

- [ ] Unit test `canBeChecked`: каждая ветка; приёмка `open` с открытым пунктом без метки не готова; группы очереди на тех же данных прежние.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-queue.test.ts` exit 0 · mac - · b7931fcbe6de30ccc31729db46298f4cf1c56bbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-queue.test.ts` exit 0 · mac - · c788b814b170954e628926c2cf2b0532c27c8372
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-queue.test.ts` exit 0 · mac - · 868d4e81185bef3e8b9a6286aa2ff8cbc4aef5bc
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Contract test: recipe читается из commit-а main, а не из папки; в Silent mode — с диска; символическая ссылка не читается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-recipes.test.ts` exit 0 · mac - · b7931fcbe6de30ccc31729db46298f4cf1c56bbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-recipes.test.ts` exit 0 · mac - · c788b814b170954e628926c2cf2b0532c27c8372
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-recipes.test.ts` exit 0 · mac - · 868d4e81185bef3e8b9a6286aa2ff8cbc4aef5bc
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Contract test: ответы и слова пережили новый экземпляр службы; после отправки слов в файле нет; ответ со старой версией отклонён.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · b7931fcbe6de30ccc31729db46298f4cf1c56bbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · c788b814b170954e628926c2cf2b0532c27c8372
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · 868d4e81185bef3e8b9a6286aa2ff8cbc4aef5bc
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Contract test: «Skip» и закрытое окно не отправили ничего; до **Send** не ушло ни одного сообщения.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · b7931fcbe6de30ccc31729db46298f4cf1c56bbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · c788b814b170954e628926c2cf2b0532c27c8372
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · 868d4e81185bef3e8b9a6286aa2ff8cbc4aef5bc
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Contract test: Run идёт — ничего не ушло; кончился — ушло ровно по одному разу, и после перезапуска worfy между ними тоже.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · b7931fcbe6de30ccc31729db46298f4cf1c56bbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · c788b814b170954e628926c2cf2b0532c27c8372
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · 868d4e81185bef3e8b9a6286aa2ff8cbc4aef5bc
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Contract test: текст пункта сменился — ответ не ушёл, остальные ушли.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · b7931fcbe6de30ccc31729db46298f4cf1c56bbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · c788b814b170954e628926c2cf2b0532c27c8372
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · 868d4e81185bef3e8b9a6286aa2ff8cbc4aef5bc
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Component test: «Yes» неактивна до показа; Enter после перехода не отвечает; без слов не сохранить; строка «принял Epic» последняя.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-sitting.test.tsx test/unit/acceptance-sitting-rules.test.ts` exit 0 · mac - · b7931fcbe6de30ccc31729db46298f4cf1c56bbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-sitting.test.tsx test/unit/acceptance-sitting-rules.test.ts` exit 0 · mac - · c788b814b170954e628926c2cf2b0532c27c8372
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-sitting.test.tsx test/unit/acceptance-sitting-rules.test.ts` exit 0 · mac - · 868d4e81185bef3e8b9a6286aa2ff8cbc4aef5bc
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Component test: сломанный recipe уводит пункт в «Could not be prepared», подход идёт дальше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-sitting.test.tsx` exit 0 · mac - · b7931fcbe6de30ccc31729db46298f4cf1c56bbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-sitting.test.tsx` exit 0 · mac - · c788b814b170954e628926c2cf2b0532c27c8372
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-sitting.test.tsx` exit 0 · mac - · 868d4e81185bef3e8b9a6286aa2ff8cbc4aef5bc
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] `link-access.test.ts`: каждый новый канал — `local`, поимённо; ответ для Linked machine без поля `recipe`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts test/contract/acceptance-sitting.test.ts` exit 0 · mac - · b7931fcbe6de30ccc31729db46298f4cf1c56bbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts test/contract/acceptance-sitting.test.ts` exit 0 · mac - · c788b814b170954e628926c2cf2b0532c27c8372
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts test/contract/acceptance-sitting.test.ts` exit 0 · mac - · 868d4e81185bef3e8b9a6286aa2ff8cbc4aef5bc
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] e2e: от Start checking до Send на трёх пунктах; снимки в обеих темах, 1280 и 700 px, сравнены с прототипом.
  - evidence: test-run pass · `node_modules/.bin/playwright test test/e2e/acceptance-sitting.spec.ts --workers=1` exit 0 · mac dev · 63da6903426e6c9a387b55a288b30e699e5c55af
  - evidence: screenshot pass · `../evidence/03-decision-700-light.png` · mac dev · 63da6903426e6c9a387b55a288b30e699e5c55af · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/03-summary-1280-dark.png` · mac dev · 63da6903426e6c9a387b55a288b30e699e5c55af · scrub: 2026-12-31
  - evidence: review pass · PR #3722 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 6ac43f991ab2eaf8eba54649386808393261f0f1
- [ ] `ci-ok` зелёный на head PR.

## Итог

В Acceptance над панелями стоит полоса «N checks are ready for you» со **Start checking**, под ней три группы. worfy открывает раздел документа, снимки или Epic целиком, берёт ответ и
открывает следующее. Ответы лежат на этой Machine и уходят только по Send. Снимки каждого состояния в обеих темах при 1280 и 700 px сравнены с прототипом. Отличия: у строк списка нет
значков, полоса прижата к левому краю, как панель под ней, а номера шагов не оранжевые: оранжевый в прототипе связывает их с рамками «Show marks» из части 2.

### Решено без владельца

- `app` и recipe для более новой worfy стоят во второй группе: «A screen of worfy», «Needs a newer worfy». Пункт, чья строка `needs:` называет не эту Machine, тоже там, даже с готовым recipe.
- Место не открылось — recipe сломан до нового commit-а main (в Silent mode — до правки recipe или файла, который он показывает) или до перезапуска worfy.
- Отложенные ответы уходят, когда старт worfy разобрался с прерванными Run-ами, когда Autopilot остановился, и раз в 60 секунд, пока есть что отправлять.
- worfy остановилась, пока ответ был в пути: есть отметка Sent — ответ стёрт; нет — он остаётся в итоге с причиной, и сама worfy второй раз его не шлёт.
- К словам владельца добавляется строка `(worfy showed: <место>, step N, commit abcdef1)`. `sha` уходит только с копией `stable`.
- Каналы `acceptance.sitting.*` закрыты для Assistant-а: слова владельца личные до отправки. `acceptance.askToFix` ему открыт.
- Проверка, которой во время подхода поставили Pass или Fail в панелях, говорит об этом и предлагает Skip.
- Второй щелчок двойного ничего не отвечает: следующая проверка встаёт на то же место.

### После первого review

- **Двойной щелчок.** Второй щелчок не принимает ни одна кнопка, которая встаёт на место другой: ответы, Save, Send, Change, полоса, Start и Finish later.
- **Сломанное место не стирает ответ.** «Yes» и слова остаются в main и в окне, рядом стоит причина. Человек нажимает **Keep my answer**, меняет слова или пропускает.
- **Project убрали из списка** — его ответы уходят из памяти, файл удаляется. Project вернулся, а файл на месте — файл читается до первой записи. Не прочитался один файл — закрыт
  только его Project, и полоса говорит об этом.
- **Epic целиком.** «Yes» неактивна, пока в Epic-е открыта другая ручная проверка; «Yes» на неё в этом же подходе её закрывает. `deliver` смотрит ещё раз: условие больше не держится —
  ответ остаётся в итоге с причиной. Другая строка «владелец принял Epic» открытой не считается, как и в `harness/skills/owner-check/record.cjs`.
- **Ответ и черновик держатся за текст пункта.** Вместо hash-а в файле лежит сам текст: по нему видно, что было раньше. Пункт переехал — ответ идёт за ним; изменился — «This check
  changed: look again» и прежние слова рядом.
- **git не ответил** — это не «файла нет»: состояние `later` с причиной, повтор раз в 60 секунд. Загрузка больше не бывает бесконечной.
- «Yes» снова неактивна, когда recipe стал показывать другое место. Переход к пункту из другого вида закрывает проверку, набранные слова остаются черновиком.
- Имена и ошибки из recipe идут в сообщение одной строкой до 200 знаков. `askToFix` смотрит на Autopilot и после того, как Orchestrator открылся. «Asked» держится, пока ошибка та же.

Оставлено как есть: после `kill` посреди записи в папке Project-а может остаться временный файл `.acceptance-sitting.json.*.tmp` (права 0600), а повреждённый файл ответов откладывается
рядом копией `*.unreadable-*`. В обоих могут быть слова владельца, и сама worfy их не удаляет.

### После второго review

- Место пропало, пока человек пишет «What is wrong?», — поле, слова и фокус остаются, Save неактивна и говорит причину. Рядом со Skip несохранённые слова тоже видны.
- Send и Change, которые закончились после ухода из итога, никуда человека не переводят. О неушедших ответах говорит toast.
- «This check changed» стоит только у пункта с другими словами. Ticket-ы не прочитались — ответ можно оставить или поправить его слова.
- Слова, дописанные во время «Saving…», остаются черновиком. Двойной щелчок по шагу оставляет его выбранным.
- На пункт с Pass или Fail из панелей ответ не уходит: так считает итог и так решает `deliver`. До правки «Yes» уходил и на пункт, у которого Fail уже записан в Ticket.
- Два пункта с одним текстом: ответ помнит номера обоих (`twins`). Номера сменились — `CHECK_CHANGED`, а не догадка. Одного «номер больше не подходит» мало: на номер ответа встаёт
  второй такой же пункт. Проверку остаётся пропустить, о ней спросит следующий Sitting.
- Место изменившегося пункта не открылось — очередь тоже показывает его сломанным, с кнопкой для агента.

Известные пределы:

- Список неудалённых файлов убранных Project-ов живёт только в памяти: worfy закрылась раньше, чем файл удалился, — он останется на диске.
- Skip стирает сохранённые слова ответа.
- У двух пунктов с одним текстом общий черновик: несохранённые слова одного видны в поле другого.

### Вне списка файлов

`src/main/acceptance/service.ts` раз в 60 секунд пересчитывает очередь, пока есть непрочитанный recipe. `src/main/storage/json-file.ts` получил права файла (`mode`), `src/main/index.ts` после старта разрешает отправку отложенных ответов, `src/main/assistant/calls/closed.ts` и `outcomes.ts` —
новые каналы, `CONTEXT.md` — слово Sitting, `docs/features/evidence.md` и `storage-and-diagnostics.md` — что recipe-ы открываются и где лежат ответы. Ticket-ам 04, 05 и 08 встретятся
`AcceptanceView.tsx`, `queue.ts` и `src/main/ipc/acceptance.ts`.

### Нарочные поломки

| Пункт | Mutant | Красный test |
|---|---|---|
| 1 | `canBeChecked` не смотрит на пункты без метки | `acceptance-queue.test.ts` |
| 2 | recipe в Full mode читается из папки; символическая ссылка читается | `acceptance-recipes.test.ts` |
| 3 | номер версии не сверяется; ушедший ответ остаётся в файле | `acceptance-sitting.test.ts` |
| 4 | «Skip» считается ответом, который уходит | `acceptance-sitting.test.ts` |
| 5 | Run не замечают ни служба, ни разбор отказа; отметка Sent после перезапуска не читается | `acceptance-sitting.test.ts` |
| 6 | пункт ищут по номеру, а не по тексту | `acceptance-sitting.test.ts` |
| 7 | «Yes» активна сразу; фокус не ставится на заголовок; сохранить можно без слов; строка «принял Epic» первая | `acceptance-sitting.test.tsx`, `acceptance-sitting-rules.test.ts` |
| 8 | сломанный recipe не уводит проверку | `acceptance-sitting.test.tsx` |
| 9 | `acceptance.askToFix` не `local`; поле `recipe` не вырезано | `link-access.test.ts`, `acceptance-sitting.test.ts` |

У пункта 5 защиты две: служба не шлёт во время Run-а, а если Run начался в этот миг, отказ `ownerCheck` откладывает ответ. Сломать одну мало, test краснеет, когда сняты обе.

Правки после review. Красное здесь показано поломкой готового кода, а не запуском до него: сначала сменился формат вызовов, и на старом коде новые test-ы не запускались.

| Mutant | Красный test |
|---|---|
| место не открылось и стирает «Yes» и слова; файл убранного Project-а не удалён; файл вернувшегося не прочитан; один нечитаемый файл закрывает всё | `acceptance-sitting.test.ts` |
| `deliver` не смотрит на Epic; `askToFix` не смотрит на Autopilot второй раз; строка не режется до 200 знаков; место ответа не сверяется | `acceptance-sitting.test.ts` |
| сбой git-а считается пропавшим файлом; правка файла не снимает ошибку; непрочитанный recipe не спрашивается снова | `acceptance-recipes.test.ts` |
| второй щелчок проходит (по test-у на каждую пару кнопок); «Yes» на Epic активна; новое место не сбрасывает показ; переход к пункту не закрывает проверку; фокус не возвращается | `acceptance-sitting.test.tsx` |
| пункт ищут по номеру, а не по тексту | все три файла `acceptance-sitting*` |

Второй круг: новые test-ы сначала запущены на коде до правок. Красными были три в contract `acceptance-sitting.test.ts` из первого запуска и четвёртый после уточнения, два в
`acceptance-sitting-rules.test.ts` и десять в `acceptance-sitting.test.tsx`. Зелёным с самого начала был test на `stands` (ответ убранного Project-а не возвращается): его держит mutant без
этой строки. Ещё один mutant — место, ушедшее с экрана, считается показанным.

### Не проверено

- `test/e2e/acceptance-sitting.spec.ts` запускал Orchestrator в собранной worfy: зелёный на `5016c3c00`, после второго круга не запускался. Снимки сделаны с HTML компонентов в headless Chrome, а не с собранной worfy.
- Gate fast после правок review не запускался: только test-ы изменённых модулей, types и eslint.
- Windows: права 0600 там ничего не значат, остальное проверит CI.
- Живой Orchestrator ответов Sitting-а не получал.
- **После последнего круга, Orchestrator.** Снимки в собранной worfy посмотрены в обеих темах. В окне 700 px слова «Something is wrong» выходили за край кнопки: теперь кнопка не уже своих слов, а e2e проверяет это на каждом экране (без правки красный).
