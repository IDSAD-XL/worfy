# 02: Spike — картинка Card-а и прототипа, два способа; первая проверка — фокус

Type: task
Status: done 2026-12-05T21:53Z
PR: #2622
Branch: worfy-results/02
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 02; «Решение», 3; «Решено советником» («Картинка Card-а и прототипа», таблица
двух способов, «Что уже известно (2026-12-03)»); «Решения по реализации» («Два ADR» — второй пишет spike); решения
владельца Q57, Q58; истории 10–14; «Риски» («Страница забирает фокус», «Spike не подтвердил ни одного из двух
способов»); «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Картинку страницы в worfy снимает только Browser, через CDP (`src/main/browser/cdp.ts:682-687`); так же снимает
  Browser, когда засыпает (`src/main/browser/sleep.ts`).
- `<webview>` сейчас пускают только на partition Browser profile-а (`src/main/window.ts`, `will-attach-webview`;
  `src/main/browser/attach-policy.ts`); схемы `worfy-card` там нет.
- В worfy Card под слоем Focus mode, которая звала `focus()` каждые 100 мс, забирала клавиатуру
  (`.scratch/worfy-browser/issues/17-в-focus-mode-browser-страница-не-видна.md`, PR #831). Защита Focus mode
  (`src/renderer/focus/cover.ts`) возвращает фокус уже после ухода, знаки между ними теряются.
- Замер в headless Chromium (spec, «Что уже известно») — не Electron и не схема `worfy-card`.
- Скрытого окна нет (Q57).

## Что строить

Spike — короткий эксперимент в коде; код spike-а выбрасывается, остаются ADR и замеры. Срок — три дня, в собранном
worfy.

1. **Первая проверка — фокус.** Card зовёт `focus()` каждые 100 мс; в неё раньше щёлкали на Canvas и не щёлкали;
   владелец печатает в поле разговора и не теряет ни знака. Пока эта проверка не прошла, код картинок Card-ов не
   пишется.
2. Два способа на одних и тех же 20 Card-ах и 5 прототипах этого Project-а:
   - (г) временный `<webview>` со своим хранилищем в памяти и снимком через CDP, как у Browser-а; spike либо меняет
     правило `will-attach-webview`, либо отказывается от способа;
   - (а) iframe в плитке: свой host страницы, свой CSP, снимок окна.
3. Критерии каждого способа (Q58 и spec, «Картинка Card-а и прототипа»):
   - картинка похожа на Card на Canvas;
   - сеть закрыта, в том числе после перехода внутри самой Card;
   - `data.get` и `workflow.get` отвечают; `data.set` отвечает успехом и ничего не пишет; `ask` отвечает «отменено» без
     диалога;
   - localStorage и IndexedDB свои и живут до конца снимка; Card на Canvas их не видит;
   - окон, диалогов и загрузок нет; фокус и мышь страница не получает;
   - меню, toast и tooltip над плиткой на картинку не попадают;
   - зависшая Card убирается за 6 с и не задерживает кадры окна;
   - macOS и Windows, масштаб окна 1 и 2, quiet mode e2e;
   - память и время одной и четырёх картинок записаны.
4. Итог — ADR с выбором способа и правами страницы, с Amendment-ом ADR-0012 и, если выбран `<webview>`, ADR-0078.
   Номер — свободный при заведении. ADR принимает владелец.
5. Если ни один способ не прошёл, ADR так и говорит: Ticket 07 снимает Card, видимую на Canvas или закреплённую в
   панели (тогда у него `Blocked by: 02, 05, 09`), Ticket 08 отпадает.

## Где в коде

- `src/main/browser/cdp.ts`, `src/main/browser/sleep.ts`, `src/main/browser/attach-policy.ts`, `src/main/window.ts`
- `src/main/cards/protocol.ts`, `src/main/schemes.ts`, `src/main/ipc/card-api.ts`, `src/shared/cards/bridge.ts`
- `src/renderer/canvas/nodes/CardNode.tsx`, `src/renderer/canvas/overlays/CardBridge.tsx`
- `src/renderer/focus/cover.ts`
- `docs/adr/` — новый ADR; `docs/adr/0012-card-origin-worfy-card-scheme.md`, `docs/adr/0078-browser-node.md`
- `scripts/e2e-specs.table.json` — строка card-snapshot-spike.spec.ts в правиле Browser node; verification path, клик владельца получен

## Готово, когда

- [ ] Проверка фокуса в собранном worfy: Card зовёт `focus()` каждые 100 мс, со щелчком в неё на Canvas и без; текст,
      набранный в поле разговора, дошёл целиком. Итог — в «Итог» и в ADR.
  - evidence: test-run pass · `playwright test test/e2e/card-snapshot-spike.spec.ts` (job macos-e2e, CI run 47423571149) exit 0; focus-row lines: webview way 0 of 54 lost, iframe way 53-54 · mac - · 9e2bf7767fcbc1890968bfa82540e56d7009f372
  - evidence: test-run pass · `playwright test test/e2e/card-snapshot-spike.spec.ts` (job windows-e2e 8/8, CI run 47423571149) exit 0; focus-row lines: webview way 0 of 54 lost, iframe way 53-54 · windows - · 9e2bf7767fcbc1890968bfa82540e56d7009f372
  - evidence: review pass · PR #2622 · - - · ddda11c43649bb0dc0a338612cd00955fc583fd5
- [ ] Оба способа проверены на 20 Card-ах и 5 прототипах по каждому критерию «Что строить», 3; таблица итогов — в ADR.
  - evidence: test-run pass · `playwright test test/e2e/card-snapshot-spike.spec.ts` (jobs macos-e2e and windows-e2e 8/8, CI run 47423571149) exit 0; 20 Cards and 5 prototypes both ways, criteria table in ADR-0121 · mac - · 9e2bf7767fcbc1890968bfa82540e56d7009f372
  - evidence: review pass · PR #2622 · - - · ddda11c43649bb0dc0a338612cd00955fc583fd5
- [ ] Замеры памяти и времени одной и четырёх картинок записаны в ADR.
  - evidence: test-run pass · `playwright test test/e2e/card-snapshot-spike.spec.ts` (jobs macos-e2e and windows-e2e 8/8, CI run 47423571149) exit 0; prototypes-costs lines, memory and time table in ADR-0121 · mac - · 9e2bf7767fcbc1890968bfa82540e56d7009f372
  - evidence: review pass · PR #2622 · - - · ddda11c43649bb0dc0a338612cd00955fc583fd5
- [ ] (вручную) Сделай: в собранном worfy на ПК пройди проверку фокуса и снимок обоими способами при масштабе окна 1 и
      2 → Должно быть: ни одного потерянного знака, картинки похожи на Card-ы.
  - needs: windows
  - check: ../checks/02-4.json
- [x] (вручную) Владелец принял ADR с выбором способа (или с отказом от обоих).
  - needs: mac
  - evidence: owner-check pass · 2026-12-05: ADR-0121 принят, способ (г), временный webview · mac dev · 3bf1360d1545a5fc4331e149ffa4e4f8ee42bc7d
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm typecheck` exit 0, `pnpm lint` exit 0, `node scripts/vitest-electron.mjs test/unit/e2e-card-snapshot-spike.test.ts` exit 0; pnpm test and ci-ok not run here · mac - · 5c8fd6e78d408c84a210bbbe78950e8e6acf709d
  - evidence: test-run pass · pnpm typecheck exit 0, pnpm lint exit 0, node scripts/vitest-electron.mjs test/unit/e2e-card-snapshot-spike.test.ts exit 0; pnpm test and ci-ok not run here · mac - · 6f85ab1b28e1bcf2815a409576f6d16937b9d2eb
  - evidence: test-run pass · `pnpm typecheck` exit 0, `pnpm lint` exit 0, `node scripts/vitest-electron.mjs test/unit/e2e-card-snapshot-spike.test.ts` exit 0 (22 tests); pnpm test and ci-ok not run here · mac - · d85892f58ff2f2185b8cc88bf4736d4fdd11a7db
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47506139374/job/145633501334 · ci - · ddda11c43649bb0dc0a338612cd00955fc583fd5

## Итог

Первый круг spike-а: способ измерения и ADR, цифр ещё нет. Electron локально не запускался (на Mac шёл eval, brief
запрещает старт приложения): все замеры, которым нужно настоящее приложение, — в e2e spec, его гоняет CI этого PR на macOS и
Windows в quiet mode. Цифры из log-ов CI вносятся в ADR следующим кругом, когда Orchestrator пришлёт результаты.

- **e2e spec** — `test/e2e/card-snapshot-spike.spec.ts`: первая проверка (фокус: контроль без страницы, (г) и (а), без щелчка
  и после щелчка в Card на Canvas) и по два test-а на способ — 20 Card-ов по всем критериям; 5 прототипов, память и время
  одной и четырёх картинок, зависшая Card. Результаты — строки `[card-snapshot-spike] <json>` в log-е job-а и файлы в
  `test-results/e2e/snapshots/card-snapshot-spike/`. Критерии spec не проверяет `expect`-ом: непройденный критерий — это
  результат, а не красный test (со второго круга и сломанное измерение — тоже строка, а не красный test).
- **Чистая часть** — `test/e2e/card-snapshot-spike.ts` (fixtures, runtime страницы (г), CSP снимка, доля цвета, паузы
  кадров, потерянные знаки, вердикты и сводка критериев) и её unit test `test/unit/e2e-card-snapshot-spike.test.ts`. Лежит в
  `test/e2e`: `ci-workflow.test.ts` требует, чтобы всё, что импортируют e2e test-ы, было путём приложения; поэтому этот PR
  гоняет в CI все e2e spec-и (`scripts/ci-scope.mjs`).
- **ADR-0121** — `docs/adr/0121-card-and-prototype-picture.md`, статус «предложен»: как построен каждый способ, права
  страницы снимка, таблицы фокуса, критериев и памяти с пустыми ячейками «ждёт CI», предварительный выбор — (г) — и
  поправки ADR-0012 и ADR-0078, которые внесутся после принятия. Номер: последний в `docs/adr/` на `origin/main` — 0119,
  0120 берёт Ticket 01 (PR #2621), в остальных открытых PR файлов ADR нет.

Решено по ходу, где Ticket и spec молчат:

- 20 Card-ов и 5 прототипов — fixtures в пропорциях замера 2026-12-03, а не настоящие Card-ы Project-а: brief разрешает
  только fixtures. На настоящих смотрит владелец в ручном пункте.
- Код spike-а живёт только в test-ах: правило `will-attach-webview` для partition-ов `spike-snap-*` и обёртку обработчика
  `worfy-card://` spec ставит в main через `app.evaluate`, `src/` не меняется: в `main` не попадает код, который потом
  выбрасывать.
- «1,5 с тишины» spike заменяет на «страница сказала «готова», потом 1,5 с, не дольше 6 с»: у Card-ов с таймером тишины
  не бывает.
- Масштаб 2 в CI не проверяется: у runner-ов масштаб 1, а флаг масштаба запуска `launchApp` не принимает (правка helper-а
  запустила бы все e2e spec-и). Масштаб 2 — в ручном пункте на ПК.
- Поправки ADR-0012 и ADR-0078 не внесены в их файлы: выбор способа не сделан, текст поправок — в ADR-0121.
- После принятия ADR spec и helper не удаляются сразу: решением Orchestrator-а они остаются до Ticket-а 07 и выключены переменной окружения (см. «Четвёртый круг»).

Открыто: spec зовёт `<webview>`, и `test/contract/ci-scope-e2e.test.ts` требует его в правиле Browser-а таблицы
`scripts/e2e-specs.table.json`. Это путь проверки, следа этого Ticket-а в нём нет: guard отказал в правке. Пока строку
`test/e2e/card-snapshot-spike.spec.ts` в `specs` этого правила не добавит Orchestrator (или след Ticket-а не назовёт файл),
этот contract test красный, и `ci-ok` вместе с ним.

4+ mutant-а своего кода — все красные на `test/unit/e2e-card-snapshot-spike.test.ts`: допуск цвета `<=` → `<`; в потерянных
знаках без `Math.max`; toast до 0,05 считается «нет»; сеть без проверки перехода; `ask` отвечает `{sent: true}`; CSP с
`connect-src https:`; хранилище без проверки чужого localStorage.

### Второй круг — цифры первого CI run и исправления spike-а

CI run на head `577c703ac` (macOS и Windows, масштаб окна 1 на обоих) дал цифры. Они внесены в ADR-0121, таблицы
критериев и памяти.

- **Способ (г), временный `<webview>`.** Card-ы `c01`–`c08` прошли все критерии на обеих ОС. Доля цвета Card-а на
  картинке — 0,94–0,95 при 0,91–0,92 на Canvas. `data.get`, `data.set` и `ask` ответили как надо, файл данных не
  изменился. Хранилище `c06` своё и пустое при втором снимке. `alert` вернулся за 2–20 мс без диалога. `fetch` закрыт.
  toast на картинке нет. Зависшая Card не задержала кадры окна: самая длинная пауза 36 мс на macOS и 16 мс на Windows.
  Страница убрана через 0,1–0,16 с после предела 6 с. Одна картинка — 1,7 с на Windows и 2,2 с на macOS, около 100 МБ
  на время снимка. Четыре подряд — 7,0 и 9,6 с, память не копится.
- **Чего в (г) не хватило.** Card-ы `c09`–`c20` не сняты: test упал на `c09` (см. ниже). Прототипы: доля 0,36 при
  пороге 0,5, а фон прототипа — всего около 0,4 страницы, поэтому порог прототипа теперь 0,3. Ещё прототипу было доступно
  хранилище; теперь CSP прототипа — с `sandbox allow-scripts`.
- **Способ (а), iframe в плитке, не проходит по замеру.** Зависшая Card остановила окно целиком: вызов в окно не
  вернулся за 3 минуты на обеих ОС. iframe `worfy-card://` живёт в процессе окна. toast попал на все 20 картинок,
  0,12 площади. Остальные чтения (а) пустые из-за ошибки spike-а, см. ниже.
- **Первая проверка — фокус — не измерена.** Test упал, не дойдя до печати. Ждёт CI run этого круга.
- **Предварительный выбор — (г).** Он окончательный, если CI run второго круга даст ноль потерянных знаков.

Почему spec ронял CI и что исправлено:

- `lint-typecheck`: `check-personal` принял имя поля хранилища (`storageAfter`, точка, `local`) за имя хоста в домене `local`. Поле переименовано в `kept`.
- `macos-e2e`, `windows-e2e` — три test-а spike-а упали на ошибках самого spike-а, а не по критериям:
  - Node отвечает `"null"` на `new URL('worfy-card://…').origin`. Фрейм плитки (а) не находился, и test фокуса упал на
    ожидании готовности. Теперь origin режется из адреса (`originOf`), в мосте окна — так же.
  - Playwright сам закрывал `alert`, о котором ему сообщил CDP, хотя Electron его уже погасил. Это уронило test (г) на
    `c09`. Теперь у spec-а свой обработчик диалогов, он их только считает (`dialogsSeen`).
  - Зависшая Card в (а) остановила окно, и test ждал его до своего предела. Теперь, если окно не ответило за 5 с,
    строка `<способ>-hang` говорит `windowBlocked: true`, и страница не трогается. Вызовы в окно ограничены 10 с.
  - Ни одного `expect` по критериям: каждый test завёрнут в `measure`. Шаг, который бросил ошибку, печатается строкой
    `<test>-error`, приложение закрывается как зависшее. Card-ы, которые не успевают до предела test-а, перечислены в
    `skipped`, а не снимаются.
- `linux-tests` 4/4, `windows (3/3)`: красный только `test/contract/ci-scope-e2e.test.ts` — строки spec-а нет в
  `scripts/e2e-specs.table.json`. Добавляет её владелец, см. «Открыто» выше.
- `ci-ok` — итог этих job-ов.

Ещё 2 mutant-а нового кода — оба красные на unit test: `originOf` ищет `/` от начала схемы; прототип с порогом Card-а 0,5.

### Третий круг — цифры второго CI run, выбор способа

CI run 47423571149 на head `9e2bf7767`: все пять test-ов spike-а зелёные в `macos-e2e` и `windows-e2e`, строк
`-error` нет, все 20 Card-ов и 5 прототипов сняты обоими способами, масштаб окна 1. Цифры — в ADR-0121, во всех
таблицах; ячеек «не измерено» там больше нет.

- **Первая проверка — фокус (пункт 1).** Card зовёт `focus()` каждые 100 мс, в поле разговора набирается 54 знака.
  Без страницы снимка потеряно 0 знаков. Способ (г): **0 потерянных знаков** на macOS и Windows, со щелчком в Card на
  Canvas и без; в страницу не попало ни одного знака. Способ (а): **53–54 знака из 54 ушли в страницу снимка**, в поле
  дошло 0–1 знака, со щелчком и без. Страница в `<webview>` — отдельный WebContents, её `focus()` не трогает фокус окна;
  iframe — фрейм документа окна, и его `focus()` забирает клавиатуру.
- **Способ (г), все 20 Card-ов.** Прошли все критерии, кроме одного: доля цвета 0,94–0,99 при 0,91–0,97 на Canvas;
  сеть закрыта, и после перехода внутри Card (`c09`), картинка по https не загрузилась (`c16`); `workflow.get`
  ответил (`c12`); `data`, `ask`, хранилище, диалоги, мышь — как надо; toast на картинке нет; одна картинка —
  1,7–1,8 с на Windows и 1,8–2,9 с на macOS. **Не прошёл `c10`:** загрузка файла началась и была отменена в
  `will-download` — файла нет, но по строгому счёту «загрузок нет» не выполнено. Лечение — CSP страницы снимка Card-а с
  `sandbox allow-scripts allow-same-origin` (без `allow-downloads`); в ADR, не измерено — его проверит Ticket 07.
- **Способ (г), прототипы.** 5/5 по всем измеренным критериям (мышь и фокус у прототипа не измерены, см. «Четвёртый круг»): доля 0,36 при пороге 0,3, хранилище закрыто (`SecurityError`),
  API нет.
- **Способ (г), память и время.** Одна картинка — 1,6 с на Windows и 2,9 с на macOS, пик +96…+102 МиБ; четыре подряд —
  6,7 и 8,2 с, пик +98…+128 МиБ, память через 2 с возвращается к исходной. Зависшая Card: окно рисовало кадры (пауза не
  дольше 35 мс на macOS, 16 мс на Windows), страница убрана через 38–259 мс после предела 6 с.
- **Способ (а).** Чтения после исправления origin: сеть 3/3, API 10/10, хранилище 2/2, окон и загрузок нет 20/20, время
  1,6–2,5 с. Не проходит три критерия по устройству: фокус (выше), зависшая Card (окно не дало ни одного кадра за 5 с на
  обеих ОС) и toast (на всех 20 Card-ах и 5 прототипах, 0,12 площади; поэтому и картинка прототипа 0/5).
- **Выбор — способ (г)**, по замерам подтверждён. ADR-0121 остаётся «предложен», принимает владелец (пункт 5).

Не измерено и остаётся владельцу: масштаб окна 2 (у runner-ов CI масштаб 1), набор с настоящей клавиатуры системы
(Playwright шлёт клавиши через CDP) и настоящие Card-ы Project-а вместо fixtures — всё это ручной пункт 4 на ПК.
`sandbox` в CSP Card-а против загрузки — test Ticket-а 07.

Красные проверки CI run 47423571149: `linux-tests (4/4)`, `windows (3/3) / full-suite` — в каждом ровно один
красный test, `test/contract/ci-scope-e2e.test.ts:319` (строки spec-а нет в `scripts/e2e-specs.table.json`, её добавляет
владелец); `ci-ok` — их итог. Остальные проверки зелёные.

### Четвёртый круг — ревью REJECTED, исправления

- **Память (а) в ADR-0121.** Было «пик почти не растёт» — это неверно: на macOS одна картинка способом (а) дала +108 МиБ,
  больше, чем (г) на той же ОС (+96 МиБ). Теперь ADR говорит: пик (а) не вырос только на Windows и в ряду из четырёх
  картинок. Исходная память test-а (а) выше, чем у (г), на 210–509 МиБ, поэтому сравнивать способы по памяти этот
  замер не позволяет. Цена (г) в «Решении» записана так же. Приросты памяти теперь подписаны в МиБ (1 МиБ = 1024 КБ).
- **Spec выключен переменной окружения** (решение Orchestrator-а). Spec ничего не проверяет, а занимал около 4,6 мин
  job-а `macos-e2e`; ещё и `start()` стоит вне `measure` и мог покрасить CI. Теперь все test-ы и hook-и spec-а лежат в
  одном `describe`, первым в нём стоит `test.skip`: без `WORFY_CARD_SNAPSHOT_SPIKE=1` ничего не запускается, приложение
  не стартует. Файлы остаются до Ticket-а 07, ссылки ADR на них верны.
- **Как запустить снова:** на macOS и Linux — `WORFY_CARD_SNAPSHOT_SPIKE=1 pnpm test:e2e test/e2e/card-snapshot-spike.spec.ts`,
  в PowerShell на Windows — `$env:WORFY_CARD_SNAPSHOT_SPIKE='1'; pnpm test:e2e test/e2e/card-snapshot-spike.spec.ts`.
  Результаты — строки `[card-snapshot-spike] <json>` в выводе. В CI переменной нет: чтобы spec прошёл в CI, её ставят в
  job-е e2e на время одного PR.
- **Unit test выключения.** `spikeEnabled` пускает spec только при значении ровно `1`. Второй test читает текст spec-а:
  `describe` один, `test.skip` в нём первая строка, вне его нет ни test-а, ни hook-а. Playwright в unit test не
  запускается: настоящий пропуск видно только по выводу Playwright, это и есть цена дешёвой проверки.
- **Мышь и фокус у прототипов.** Страница прототипа не считает ни мышь, ни клавиши, поэтому вердикт был «пройдено» без
  чтения (5/5 во втором CI run). Теперь он «n/a», и ADR говорит, что этот критерий у прототипов не измерен.
- Мелочи ADR: первый CI run дал «тот же порядок», а не «те же цифры».

3 новых mutant-а — все красные на `test/unit/e2e-card-snapshot-spike.test.ts`: строка `test.skip` заменена hook-ом;
прототип снова получает «пройдено» по мыши и фокусу; spec включается при любом значении переменной.

### 2026-12-05 — решения владельца

- **ADR-0121 принят владельцем 2026-12-05, способ (г) — временный `<webview>`.** В ADR изменена только строка статуса;
  остальной текст, включая поправки ADR-0012 и ADR-0078, не тронут. Ручной пункт «Владелец принял ADR» закрывает
  отметка владельца.
- **Строка spec-а в правиле Browser-а таблицы `scripts/e2e-specs.table.json`.** Владелец разрешил эту правку пути
  проверки. В этом круге guard снова отказал: ветка круга `r02-owner` не названа по Ticket-у, а ветку
  `worfy-results/02` держит другой worktree. Строку `test/e2e/card-snapshot-spike.spec.ts` рядом с
  `test/e2e/browser-focus.spec.ts` вносит Orchestrator; до неё `test/contract/ci-scope-e2e.test.ts` красный (exit 1,
  проверено в этом круге), и `ci-ok` вместе с ним.
