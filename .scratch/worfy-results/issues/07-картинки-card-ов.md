# 07: Картинки Card-ов — по итогу spike

Type: task
Status: done 2026-12-07T10:34Z
PR: #2710
Branch: worfy-results/07
Blocked by: 02, 05
Source: [spec.md](../spec.md), «Ticket-ы», 07 и строка под списком («Если spike не удался…»); «Решение», 3;
«Решено советником» («Картинка Card-а и прототипа»); «Решения по реализации» («Модули» → снимки, ответы странице;
«Права»; «Где живёт состояние»; «Скорость»); «Решения по test-ам», Seam 4; решения владельца Q28, Q57, Q58; истории 9–14;
«Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Способ снимка и права страницы выбирает ADR spike-а (Ticket 02), его принимает владелец.
- Если spike не подтвердил ни одного способа, этот Ticket снимает Card, видимую на Canvas или закреплённую в панели;
  тогда его `Blocked by: 02, 05, 09`, а Ticket 08 отпадает. Orchestrator правит `Blocked by:` по итогу Ticket-а 02.
- Картинки отдаёт существующий протокол картинок (`src/main/images/protocol.ts`).

## Что строить

1. Пока плитка Card-а видна и окно на экране, worfy открывает страницу Card-а отдельно от Canvas выбранным способом, в
   размере Node-а, ждёт загрузки и 1,5 с тишины (не дольше 6 с), снимает и убирает страницу. По одной за раз.
2. Права меньше, чем на Canvas (Q58), каким бы способом ни снимали:
   - сети нет, в том числе после перехода внутри самой Card;
   - `data.get` и `workflow.get` отвечают; `data.set` отвечает успехом и ничего не пишет; `ask` отвечает «отменено» без
     диалога;
   - localStorage и IndexedDB свои и живут до конца снимка; Card на Canvas их не видит;
   - фокус и мышь страница не получает; окон, диалогов и загрузок нет.
3. Меню, toast и tooltip над плиткой на картинку не попадают.
4. Переснять: изменились файлы Card-а или её данные, тема worfy. Две неудачи подряд — рисованная плитка до следующего
   изменения файлов.
5. Картинки лежат в папке данных Project-а, уходят вместе с Card-ой и с Project-ом; в репозиторий не попадают. Только
   на своей Machine.

## Где в коде

- `src/main/results/` — снимки (новый файл; имя — предложение)
- `src/main/cards/protocol.ts`, `src/main/cards/data.ts`, `src/main/cards/ask.ts`, `src/main/ipc/card-api.ts`,
  `src/shared/cards/bridge.ts`
- `src/main/browser/cdp.ts`, `src/main/window.ts`, `src/main/browser/attach-policy.ts` — если выбран `<webview>`
- `src/main/images/protocol.ts`, `src/main/images/stores.ts`
- `src/renderer/project-panel/` (новая папка Ticket-а 03 Epic-а `worfy-project-panel`) — плитка Card-а
- `test/e2e/results-card-picture.spec.ts` (новый), `test/e2e/axe.ts`, `test/e2e/snapshots.ts`
- `scripts/e2e-specs.table.json` — строка нового spec-а и путей снимка
- `docs/adr/0012-*.md`, `docs/adr/0078-*.md` — датированные поправки, которые перечисляет ADR-0121 («Поправки других
  ADR»), после его принятия

## Готово, когда

- [ ] e2e снимка: Card, которая пробует сеть (и после перехода внутри себя), `data.set`, `ask`, localStorage,
      IndexedDB, диалоги и бесконечный цикл — на картинке нет следов сети и записи, Card на Canvas не видит хранилища
      снимка, диалогов нет, зависшая убрана за 6 с.
  - evidence: review pass · PR #2710 · - - · 0066e3d3e087ba7175bf80c424b8be841f07f5bd
- [ ] e2e: Card зовёт `focus()` каждые 100 мс (и после щелчка в ней на Canvas), пока в поле разговора набирается текст —
      ни один знак не потерян.
  - evidence: review pass · PR #2710 · - - · 0066e3d3e087ba7175bf80c424b8be841f07f5bd
- [ ] e2e: toast над плиткой на картинку не попадает; снимки двух тем; axe без нарушений.
  - evidence: review pass · PR #2710 · - - · 0066e3d3e087ba7175bf80c424b8be841f07f5bd
- [ ] Test: изменение файлов или данных Card-а и смена темы переснимают; две неудачи — рисованная плитка.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx test/unit/results.test.ts` exit 0 · mac - · 2ef38a3653951347a212f1324861bcced2b4ba06
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx test/unit/results.test.ts` exit 0 (round 1) · mac - · d74aee94f36520c849bead69313e02453ab3a9e9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx` exit 0 (round 2) · mac - · eb3508cd705e894a32f04daa58e5974ca68083fb
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx test/unit/webview-attach-policy.test.ts exit 0 (CI-fix round) · mac - · aeb9fb30a777be4eee11369e97580fa2ca04b30f
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx test/unit/webview-attach-policy.test.ts exit 0 (CI-fix round 3) · mac - · ea0bdb1f56f6a754c8d20caf9d8503bd6d5f5a14
  - evidence: review pass · PR #2710 · - - · 0066e3d3e087ba7175bf80c424b8be841f07f5bd
- [ ] Картинки лежат в папке данных Project-а; в репозиторий ничего не записано (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx test/unit/results.test.ts` exit 0 · mac - · 2ef38a3653951347a212f1324861bcced2b4ba06
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx test/unit/results.test.ts` exit 0 (round 1) · mac - · d74aee94f36520c849bead69313e02453ab3a9e9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/projects.test.ts test/contract/results-list.test.ts test/unit/card-snapshot.test.tsx` exit 0 (round 2) · mac - · eb3508cd705e894a32f04daa58e5974ca68083fb
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/contract/card-pictures.test.ts test/contract/projects.test.ts test/unit/no-rmsync.test.ts exit 0 (CI-fix round) · mac - · aeb9fb30a777be4eee11369e97580fa2ca04b30f
  - evidence: review pass · PR #2710 · - - · 0066e3d3e087ba7175bf80c424b8be841f07f5bd
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47713458334/job/146290815511 · ci - · 0066e3d3e087ba7175bf80c424b8be841f07f5bd

## Итог

Картинка Card-а на плитке Results — способом (г) ADR-0121: временный `<webview>` на partition снимка в памяти, свой
обработчик `worfy-card` этого session-а, CSP снимка, снимок собственной поверхности гостя.

- **Движок снимков** — `src/main/results/card-pictures.ts` (`CardPictures`): по одной странице за раз; ждёт
  `did-stop-loading` и 1,5 с тишины (`did-start-loading` сбрасывает ожидание), за 500 мс до предела 6 с снимает
  принудительно, снимок обязан кончиться к 6 с; пустая картинка — неудача; страницу, которая не ушла через 1 с после
  конца снимка, main убивает (`forcefullyCrashRenderer`). Стены session-а снимка: разрешения — нет, `webRequest`
  пропускает только `worfy-card:`, `data:`, `about:`, загрузки отменены, новые окна — нет, переходы — только внутри той
  же Card, звук выключен.
- **Страница снимка** — `src/main/cards/protocol.ts` (`createSnapshotCardHandler`, `SNAPSHOT_CARD_CSP`,
  `snapshotCardRuntime`): файлы Card-а с CSP без сети и sandbox без загрузок, окон и диалогов; Card API вложен в
  страницу: `data.get` и `workflow.get` отвечают, `data.set` — успех без записи, `ask` — `{sent: false, canceled: true}`.
- **Пускать `<webview>`** — `src/main/browser/attach-policy.ts` (`snapshotAttachRefusal`) и `src/main/window.ts`:
  только partition `worfy-card-snapshot` и только адрес снимка, которого main ждёт сейчас; `disableDialogs`.
- **Окно** — `CardSnapshot.tsx` и `card-snapshots.ts` в `src/renderer/project-panel/`: плитка на экране и окно
  показано → плитка хочет картинку; очередь — одна за раз на окно; страница поверх рисованной плитки, держатель
  `inert` и `aria-hidden`, `<webview>` вне порядка Tab и без мыши.
- **Где лежат** — `<папка данных Project-а>/card-pictures/<cardId>.<stamp>.<light|dark>.png`, store
  `card-pictures-<метка Project-а>` в `src/main/images/stores.ts`, отдаёт `src/main/images/protocol.ts` только окну
  своей Machine.
- **Документы** — поправки ADR-0012 и ADR-0078 от 2026-12-06 (по списку ADR-0121); строка e2e-таблицы
  `scripts/e2e-specs.table.json` и `results-card-picture.spec.ts` в правиле Browser node; абзац о картинках Card-а и
  строка таблицы файлов в `docs/features/sessions.md` (русский перевод — по ADR-0088, не правился).
- **Tests** — `test/contract/card-pictures.test.ts` (21), `test/contract/card-snapshot-protocol.test.ts` (9),
  `test/contract/web-policy.test.ts` (+3), `test/contract/results-list.test.ts` (+3), `test/unit/card-snapshot.test.tsx`
  (11), `test/unit/webview-attach-policy.test.ts` (+describe), `test/unit/results.test.ts` (+1); e2e
  `test/e2e/results-card-picture.spec.ts` — только в CI, локально не запускался. Код main написан раньше своих
  test-ов; сначала красными были: `card-pictures` (fixture без файла данных, session одного test-а чистился другим),
  `card-snapshot.test.tsx` (запрос `img` и настоящая ошибка — очередь снова брала только что снятый ключ).
- **Mutant-ы** (8), все красные: `webRequest` пропускает https; CSP снимка `connect-src https:`; `ask` отвечает
  «отправлено»; `<webview>` пускают без сверки адреса; `disableDialogs = false`; хранилище не стирается после снимка;
  `<webview>` в порядке Tab; три неудачи вместо двух.

Выборы, где Ticket молчит:

- Один partition `worfy-card-snapshot` на все снимки, а не свой на каждый: объект session живёт до выхода из app;
  хранилище стирается до и после каждого снимка.
- Версия картинки (`stamp`) — 8 hex sha256 времени изменения файлов Card-а и 8 hex — её данных. Неудачи считаются в
  памяти по части файлов: изменение одних данных их не сбрасывает, перезапуск worfy сбрасывает (ещё две попытки).
- Не неудача: страница ушла (плитка ушла с экрана) или страница не пришла за предел.
- Тема: окно сообщает свою (`prefers-color-scheme`), main сверяет с `nativeTheme.shouldUseDarkColors` и при расхождении
  отвечает `skip`; у каждой темы своя картинка, старые картинки той же Card и темы удаляются.
- «Окно на экране»: main — `isVisible() && !isMinimized()`; окно — IntersectionObserver и `document.visibilityState`.
- Размер страницы — размер Node Card-а из Layout, без Node — 360×280 (`CARD_SIZE`).
- `workflow.get` страницы снимка — снимок workflow без данных проверок; workflow ещё не прочитан — снимок-ошибка.
- Строки In work по-прежнему показывают только картинки Evidence, не картинки Card-ов.
- Картинки Card-ов, которых больше нет в списке, удаляются при следующей сборке списка.
- e2e: окно открывается на разговоре Orchestrator-а (`WORFY_OPEN_ON: 'orchestrator'`); диалоги через CDP считаются и
  пишутся в лог, но не проверяются (страницы `<webview>` в контексте Playwright могут не появиться); у зависшей Card
  проверяется только уход страницы за предел — две неудачи и рисованная плитка проверяет contract test.
- Вне списка файлов Ticket-а пришлось менять общий контракт и IPC: `src/shared/images.ts`, `src/shared/results/result.ts`,
  `src/shared/results/rules.ts`, `src/shared/ipc/results.ts`, `src/main/ipc/results.ts`; и stub `matchMedia` в
  `test/unit/project-panel-results.test.tsx` (плитка теперь слушает смену темы).

Круг 1 (ревью REJECTED: Card, которая часто пишет данные, не получала картинки; предел 6 с не держал ни один test):

- **Изменение одних данных не прерывает снимок.** Очередь окна (`card-snapshots.ts`) ведёт слоты: Card, часть версии
  её файлов и тема; версия целиком — отдельно. Изменение данных сохраняет слот, и страница снимка остаётся; ключ плитки
  (`pictureKey`) больше не содержит версию. Пока новая картинка не снята, плитка показывает последнюю картинку тех же
  файлов (`images()` main отдаёт её). Повторный снимок из-за одних данных — не чаще раза в 30 с (`PICTURE_RETAKE_MS`):
  раньше main отвечает `later` с `afterMs`, и окно спрашивает снова через это время. Выбор 30 с — мой, в Ticket-е числа
  нет. Изменение файлов снимает сразу, как раньше.
- **Пределы закреплены.** `SNAPSHOT_TIMING` — время движка в app; contract test проверяет 1500, 6000, 500 и 30 000 мс.
  В e2e зависшая Card крутит цикл до загрузки: её страница должна уйти не позже 6,5 с после появления, дважды, потом
  плитка остаётся рисованной и третьей страницы нет.
- ~~Project и картинки: они следуют за папкой данных~~ — отменено в круге 2: ADR-0120, пункт 7, требует, чтобы
  картинки уходили с Project-ом.
- **Необязательное, сделано:** гостю снимка — `setWebRTCIPHandlingPolicy('disable_non_proxied_udp')`, session-у снимка —
  прокси `direct` (WebRTC не видят ни CSP, ни фильтр запросов); `skip` забывается, когда окно снова показано; e2e-проба
  пробует ещё `prompt` и `print`. Не сделано: `<link rel=dns-prefetch>` — DNS-запрос без ответа странице, исключение не
  записано в ADR-0121 (ADR правит только orchestrator).
- Mutant-ы круга (10), все красные: `SNAPSHOT_LIMIT_MS = 8500`; `SNAPSHOT_SETTLE_MS = 2000`; `limitMs: 8500` в
  `SNAPSHOT_TIMING`; без ответа `later`; картинка любых файлов показывается; слот с полной версией; ключ плитки с версией;
  `skip` не забывается; `later` как `skip`; без политики WebRTC.

Круг 2 (ревью REJECTED: картинки оставались после удаления Project-а, а ADR-0120, пункт 7, велит им уходить):

- **Картинки уходят с Project-ом.** `ProjectStore.remove` (`src/main/projects/store.ts`) после удаления из списка
  стирает `<папка данных Project-а>/card-pictures`; остальная папка данных остаётся, как раньше. Через него идут и
  «Remove from list», и «Remove project…». Файл вне списка Ticket-а — правка по брифу круга 2. Имя папки
  (`CARD_PICTURES_DIR`) перенесено в `src/shared/images.ts`, чтобы `src/main/projects/` не тянул `src/main/results/`.
  Если Windows держит файл открытым, Project всё равно уходит из списка, а не удалённая картинка пишется в log.
  Test: `test/contract/projects.test.ts`, mutant без `rmSync` — красный.
- **Необязательное, сделаны все три:** прокси session-а снимка — `socks5://127.0.0.1:9` с `<-loopback>` (TURN по TCP и
  preconnect не доходят ни до какого хоста, loopback тоже); `start` сравнивает только часть версии с файлами и снимает
  версию, которую main видит сейчас; перед сохранением тема worfy проверяется снова: сменилась — снимок не сохраняется
  и неудачей не считается. dns-prefetch оставлен — его записывает orchestrator в ADR-0121.
- Mutant-ы круга (4), все красные: без `rmSync` в `ProjectStore.remove`; сравнение всей версии в `start`; без проверки
  темы при снимке; `proxyBypassRules: '<local>'`.

Круг CI-fix (CI run 47582237509 на `d92c34d7a` красный; run круга 1 на `c073ecf16` упал так же — значит, причина не в
правках круга 2 и не в main):

- **`test/unit/no-rmsync.test.ts`.** `ProjectStore.remove` стирал `card-pictures` через `rmSync`; в `src/main` удаление
  идёт только через `src/main/storage/remove.ts`. Теперь — `removeTree`.
- **Ни одна картинка не снималась (e2e focus и themed).** `snapshotAttachRefusal`
  (`src/main/browser/attach-policy.ts`) отказывал каждой странице снимка: Electron (`WebViewImpl.buildParams`) кладёт в
  параметры `will-attach-webview` все атрибуты `<webview>`, и отсутствующий `allowpopups` приходит как `false`, а
  проверка требовала `undefined`. Без гостя снимок кончался по пределу 6 с без неудачи, и окно после трёх попыток
  больше не спрашивало. Trace CI это подтверждает: `<webview>` жил дольше 2,8 с, а снимок должен был прийти через
  1,5 с после загрузки. Теперь отказ — только при `allowpopups`, отличном от `false`. Test
  `test/unit/webview-attach-policy.test.ts` подаёт параметры в виде Electron-а; до правки он красный («a snapshot page
  may not have allowpopups»). Unit-test-ы этого не ловили: в них параметры были без булевых атрибутов.
- **e2e сети и зависшей Card: окно не отвечало.** Fixture `HANG` крутил цикл и на Canvas, а там Card — фрейм документа
  окна, и цикл останавливал всё окно: в trace после загрузки `hang` на Canvas ни один вызов Playwright-а не закончился.
  Теперь цикл — только там, где страница сама себе top, то есть в странице снимка; до загрузки, как и раньше. То, что
  Card с бесконечным циклом на Canvas останавливает окно, — вне этого Ticket-а.
- e2e проверяет только CI: локально e2e и Electron не запускались (правило владельца).

Круг CI-fix 2 (CI run 47612240943 на `04f2e9565`: картинки уже снимаются, focus зелёный, красные два места e2e). Обе
причины — в самом e2e, код main и окна ведёт себя по Ticket-у; contract test-ы этого (неудача по пределу, отказ после двух
неудач) уже есть и зелёные:

- **«page 2 of the hung Card» не появлялась.** Trace: первая «страница» прожила 11,6 с — это две страницы подряд
  (5,5 с до предела, около 1 с на освобождение зависшего гостя, ещё 5,5 с). Опрос locator-а Playwright-а раз в секунду
  пропустил миг между ними, обе неудачи ушли на «страницу 1», после второй main сдался — третьей страницы нет, как и
  должно быть. Теперь окно записывает каждую страницу снимка (MutationObserver: когда пришла и ушла). Test ждёт, пока
  main сдастся (на плитке нет страницы снимка, она рисованная), и проверяет: страниц не меньше двух, каждая ушла не позже
  предела + 500 мс, за 2 с после этого новой нет. Страница, которую окно убрало, когда test уходил на Canvas, — не
  неудача, поэтому «не меньше двух», а не «ровно две». Проверка строже прежней: меряется каждая страница.
- **Нет тёмной картинки.** Playwright закрепляет за страницей окна светлую схему; `nativeTheme.themeSource = 'dark'`
  перевёл main в тёмную тему, а окно осталось светлым (снимок экрана при падении — светлый), и окно не просило тёмную
  картинку. Теперь test сначала снимает закрепление (`emulateMedia({ colorScheme: null })`), как `theme.spec.ts`.
- e2e проверяет только CI.

Круг CI-fix 3 (CI run 47625534658 на `428c97892`: зависшая Card зелёная; тёмная картинка есть, но нарисована светлой).
Причина в продукте: страница снимка брала схему у системы и у любого DevTools-клиента над ней, а не у темы картинки, —
закрепление светлой схемы Playwright-а дошло и до неё. Теперь `drawIn` (`src/main/results/card-pictures.ts`) ставит
странице `prefers-color-scheme` темы картинки через собственный debugger main (`Emulation.setEmulatedMedia`): при
создании гостя и ещё раз на `dom-ready`, чтобы чужая эмуляция при старте страницы не пережила её. Contract test
сначала красный (debugger не подключён). Применяет ли Chromium схему, видно только в e2e — в CI.

Круг CI-fix 4 (CI run 47636063515 на `2a172c270`: тёмная картинка синяя; axe — `label-content-name-mismatch`
[serious] у плитки Results). Имя плитки было «Card, Themed, just now», а плитка показывает «Themed» и «Card · just
now»; рисованная плитка и «+N» добавляли текст, которого в имени нет. Теперь имя — заголовок, вид, время (в Library —
затем откуда, затем остальные снимки экрана); рамка картинки и «·» скрыты от screen reader-а (`aria-hidden`). Так же —
плитки и строки Code story в Library. Component test-ы (`test/unit/project-panel-results.test.tsx`,
`test/unit/library-view.test.tsx`) сверяют имя с видимым текстом — с картинкой, рисованной, с «+N», с другой Machine;
до правки оба красные. Правка в файлах Ticket-ов `worfy-project-panel` и `worfy-results` (плитки и Library) — по брифу.

Круг CI-fix 5 (CI run 47673604952 на `9169af4c8`: axe — снова `label-content-name-mismatch` у плитки Results). axe
читает текст по разметке, а не по CSS: текст соседних `span` идёт подряд без пробела, и подпись читалась как «ThemedCard
just now» — в имени «Themed, Card, just now» её нет. Теперь между частями подписи стоит пробел (плитка Results, плитка
и строка Code story в Library); flex-контейнер его не рисует. Помощник test-ов (`test/unit/accessible-name.tsx`) читает
текст так же, как axe; оба component test-а имени до правки красные, mutant (без пробела в плитке Results) — красный.

Слияние с main после возврата worfy-polish 225 вместе с 227 и 229 (адреса копий с `?v=`, кэш копий): Library — снова
устройство 225 (memo, скрытое имя через `aria-labelledby`) с порядком имени этого Ticket-а и пробелами в подписи.
Картинка Card-а остаётся целым файлом без `?width=` и без `?v=`: её снимают в размере Node-а, версия Card-а уже в имени
файла, ответ — `no-store` (contract test `test/contract/card-pictures.test.ts` это проверяет).
