# 12: Просмотр прототипа внутри worfy

Type: task
Status: done 2026-12-07T13:37Z
PR: #2776
Branch: worfy-results/12
Blocked by: 08
Source: владелец 2026-12-06, скриншот Results в Work panel; [ADR-0120](../../../docs/adr/0120-results-and-library.md),
Amendment 2026-12-06 (решение владельца) — прототип открывается внутри worfy; [ADR-0121](../../../docs/adr/0121-card-and-prototype-picture.md),
«Права страницы снимка»; spec.md, «Не в этом Epic-е» (строка о показе прототипа, отменена Amendment-ом)

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Прототип из Results и Library открывается в программе по умолчанию, после вопроса main: `open-result.tsx:49-51`
  (`src/renderer/project-panel/`) → `openPrototype`, `src/renderer/project-panel/results-actions.ts:57-61` →
  `shell.openInEditor` → `src/main/ipc/shell.ts:304-321`. `.html` не документ (`shell.ts:174-177`), поэтому main
  спрашивает (`askToOpen`, `shell.ts:311`), потом `shell.openPath` (`shell.ts:319`).
- Владелец 2026-12-06 решил: прототип открывается внутри worfy, «в программе по умолчанию» остаётся второй кнопкой.
- Ticket 08 добавляет схему прототипа: только `.html` папки темы, без сети, API и хранилища; CSP `sandbox allow-scripts`
  (`PROTOTYPE_CSP`, ADR-0121, строка ~203; сейчас константа живёт в `test/e2e/card-snapshot-spike.ts:55`).
- PR #2710 (ветка `origin/worfy-results/07`, Ticket 07) добавляет второй вид `<webview>` — страницу снимка Card-а:
  partition в памяти `SNAPSHOT_PARTITION`, правило `snapshotAttachRefusal` (стены Browser-а, без `allowpopups`, только
  адрес, которого ждёт main) в `src/main/browser/attach-policy.ts`, ветку в `installWebPolicy` (`src/main/window.ts`,
  `will-attach-webview` и `web-contents-created`), сам `<webview>` — `src/renderer/project-panel/CardSnapshot.tsx`.
  На `origin/main` этого ещё нет: `src/main/browser/attach-policy.ts` пускает `<webview>` только на partition Browser-а.
- Library — модальный Dialog kit-а (`src/renderer/theme/kit/Dialog.tsx`; `src/renderer/results/Library.tsx:172`),
  Esc его закрывает. Детали Card-а и картинка открываются поверх Library (`Library.tsx:164`, `openDetail`,
  `showOverlay`).
- 18 прототипов в `docs/product/*/` не грузят ничего с `https:` и не зовут `fetch` (grep 2026-12-06).

## Что строить

1. **Просмотрщик.** Прототип открывается в Dialog-е worfy поверх окна, как Library (из Results, из Library, из детали
   Card-а — откуда его открывали раньше). Заголовок — имя прототипа и тема Product Session; Esc и кнопка Close
   закрывают. Фокус внутри страницы прототипа — Esc всё равно закрывает: guest — отдельный WebContents, клавиша до
   окна не доходит; main ловит её в `before-input-event` guest-а и говорит окну закрыть просмотрщик.
2. **Страница — `<webview>` на своём partition в памяти** (без `persist:`; имя — предложение, например
   `worfy-prototype-viewer`), с правилами страницы снимка (#2710):
   - без Node, без preload, `contextIsolation` и `sandbox` включены — стены `wallRefusal`;
   - без `allowpopups`; `window.open` — `deny`;
   - переход прочь с адреса прототипа запрещён (`will-navigate`, `will-redirect`); якорь внутри страницы — можно;
   - загрузки отменяются (`will-download`), все запросы прав (`setPermissionRequestHandler`,
     `setPermissionCheckHandler`) — отказ; `disableDialogs`;
   - правило attach: только этот partition, только адрес прототипа, который окно сейчас открывает (как
     `snapshotAttachRefusal` с `expectedSrc`). Новая функция рядом, в `src/main/browser/attach-policy.ts`.
3. **CSP просмотрщика** (записать константой рядом со схемой Ticket-а 08):
   `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;
   font-src 'self' data:; connect-src https:; frame-src 'none'; form-action 'none'; object-src 'none';
   base-uri 'none'; sandbox allow-scripts`. Отличие от `PROTOTYPE_CSP` снимка — только `connect-src https:`, как у
   Card-а на Canvas (`CARD_CSP`, `src/main/cards/protocol.ts:59`): живой прототип может звать API по https, снимок —
   нет. `sandbox allow-scripts` без `allow-same-origin` — opaque origin: ни хранилища, ни API worfy. `webRequest`
   session-а пускает схему прототипа, `data:`, `about:` и `https:`; остальное — отмена.
4. **Тема.** `prefers-color-scheme` страницы совпадает с темой worfy, и смена темы worfy при открытом просмотрщике её
   меняет. Прототип без тёмной темы показывается как есть.
5. **Вторая кнопка «Open in the default program»** в шапке просмотрщика — сегодняшний путь (`openPrototype`, тот же
   вопрос main). Других способов открыть прототип снаружи нет.
6. В окне Linked machine прототип ведёт себя как сейчас (toast «File is on <Machine>», `open-result.tsx:50`) — это
   меняет Ticket 13.

## Где в коде

- `src/renderer/project-panel/open-result.tsx:49-51` — `case 'file'` открывает просмотрщик
- `src/renderer/project-panel/results-actions.ts:57-61` — `openPrototype` остаётся для второй кнопки
- `src/renderer/results/PrototypeViewer.tsx` (новый; имя — предложение) — Dialog с `<webview>`; образец — `Library.tsx`
  и `CardSnapshot.tsx` из #2710
- `src/renderer/results/Library.tsx:164`, `src/renderer/project-panel/Results.tsx:105-114` — контекст открытия
- `src/main/browser/attach-policy.ts` — правило attach просмотрщика (после #2710 там `snapshotAttachRefusal`,
  `wallRefusal`)
- `src/main/window.ts` — `installWebPolicy`: ветка partition-а просмотрщика в `will-attach-webview` и в
  `web-contents-created` (на `origin/main` — строка 371, `will-attach-webview` — 373, guest `webview` — 383)
- `src/main/schemes.ts` и файл схемы прототипа Ticket-а 08 — CSP просмотрщика
- `src/main/ipc/shell.ts:304-321` — не меняется (вторая кнопка)
- `test/unit/webview-attach-policy.test.ts`, `test/contract/web-policy.test.ts` — новые случаи
- `test/contract/prototype-scheme.test.ts` (Ticket 08) — случаи CSP просмотрщика
- `test/e2e/results-prototype-viewer.spec.ts` (новый), `test/e2e/axe.ts`, `test/e2e/snapshots.ts`
- `scripts/e2e-specs.table.json` — строка нового spec-а (путь проверок: PR ждёт отметку `owner`)
- `docs/features/sessions.md` — абзац о Results и Library (строки ~483-500): как открывается прототип

## Готово, когда

- [ ] Contract test правила attach: просмотрщик пускается только на своём partition и только с адресом открытого
      прототипа; с preload, `nodeintegration`, `allowpopups`, чужим partition-ом или другим адресом — отказ; Browser и
      снимок Card-а не могут взять partition просмотрщика.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/webview-attach-policy.test.ts test/contract/web-policy.test.ts test/contract/prototype-viewer.test.ts` exit 0 · mac - · fd24f07909e313d33f7eaa4c502057c0ae8ea4bd
  - evidence: review pass · PR #2776 · - - · 71709cdeae3e00ae861770c5000eb32190293a48
- [ ] Contract test схемы: страница просмотрщика получает CSP из пункта 3; путь вне папки темы, не `.html` — отказ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/prototype-scheme.test.ts test/contract/prototype-viewer.test.ts` exit 0 · mac - · fd24f07909e313d33f7eaa4c502057c0ae8ea4bd
  - evidence: review pass · PR #2776 · - - · 71709cdeae3e00ae861770c5000eb32190293a48
- [ ] e2e: прототип fixture-а открывается из Results и из Library в просмотрщике; ни нового окна, ни нового процесса
      кроме guest-а `<webview>`; сеть — только запросы fixture-а; переход прочь, `window.open`, загрузка, запрос права —
      отказ; Esc с фокусом внутри страницы закрывает; «Open in the default program» даёт тот же вопрос main.
  - evidence: review pass · PR #2776 · - - · 71709cdeae3e00ae861770c5000eb32190293a48
- [ ] e2e: снимки двух тем; axe без нарушений.
  - evidence: review pass · PR #2776 · - - · 71709cdeae3e00ae861770c5000eb32190293a48
- [ ] `docs/features/sessions.md` говорит, что прототип открывается внутри worfy и вторая кнопка — в программе по
      умолчанию.
  - evidence: commit pass · worfy-results/12: open a prototype inside worfy, in a viewer with its own in-memory webview partition · - - · fd24f07909e313d33f7eaa4c502057c0ae8ea4bd
  - evidence: review pass · PR #2776 · - - · 71709cdeae3e00ae861770c5000eb32190293a48
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47828562287/job/146672520450 · ci - · 71709cdeae3e00ae861770c5000eb32190293a48
- [x] (вручную) Сделай: в Stable worfy открой прототип из Results и из Library, переключи тему, нажми Esc → Должно
      быть: прототип внутри worfy, тема меняется, Esc закрывает; «Open in the default program» спрашивает, как раньше.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8

## Итог

Прототип из Results и Library открывается внутри worfy, в просмотрщике поверх окна; «Open in the default program» —
вторая кнопка его шапки, прежним путём (`openPrototype` → `shell.openInEditor`, тот же вопрос main). Путь Ticket-ов 07 и
08 переиспользован: та же схема `worfy-prototype` и её обработчик, тот же `drawIn` для темы, те же стены `wallRefusal`;
второго пути снимка нет.

- **Правило attach** — `viewerAttachRefusal` в `src/main/browser/attach-policy.ts`, рядом с `snapshotAttachRefusal`:
  стены страницы Browser-а, только partition `worfy-prototype-viewer` (в памяти, без `persist:`), без `allowpopups`,
  только адрес прототипа, который открывает именно это окно (`expectedSrc(id окна, адрес)`). Ветка в `installWebPolicy`
  (`src/main/window.ts`): `disableDialogs`, `attaching(id окна, адрес)`; guest на session-е просмотрщика — не Browser,
  его берёт `PrototypeViewers.guestCreated`, чужой guest останавливается.
- **Main** — `src/main/results/prototype-viewer.ts` (`PrototypeViewers`): `show` проверяет, что файл — прототип папки
  темы (`resolvePrototypeFile`), и даёт окну token, partition и адрес; просмотрщики — записи по token-у, в окне их может
  быть несколько. Session: права — отказ,
  `webRequest` пускает только схему прототипа, `data:`, `about:`, `https:`; загрузки отменяются; обработчик отдаёт только
  открытый в каком-то окне файл с `PROTOTYPE_VIEWER_CSP`. Guest: `window.open` — `deny`, переход только на свой адрес
  (якорь можно), WebRTC только через прокси, Esc без модификаторов — `before-input-event`, событие окну
  `results.prototype.escape`; тема — `drawIn` при создании, на `dom-ready` и на `nativeTheme` `updated`.
- **CSP** — `PROTOTYPE_VIEWER_CSP` в `src/main/results/prototype-pages.ts`; `createPrototypeHandler` получил параметр
  `csp` и поиск страницы по адресу (снимок по-прежнему отвечает по теме снимка, который идёт).
- **IPC** — `results.prototype.open`, `results.prototype.close`, событие `results.prototype.escape`, все `local`
  (`src/shared/ipc/results.ts`, `src/main/ipc/results.ts`).
- **Окно** — `src/renderer/results/PrototypeViewer.tsx` (Dialog kit-а: заголовок — имя прототипа и тема, «Open in the
  default program», Close; Esc; ошибка main — текстом в Dialog-е), `prototype-viewer.css`;
  `src/renderer/project-panel/ResultOverlay.tsx` рисует слой поверх окна для Results и Library; `open-result.tsx`,
  `case 'file'` — прототип открывает просмотрщик, окно Linked machine — как раньше, toast.
- **Документы** — абзац о Results в `docs/features/sessions.md` и строка таблицы файлов (русский перевод — по ADR-0088,
  не правился); строка e2e-таблицы `scripts/e2e-specs.table.json` и spec в правиле Browser node.
- **Tests** — `test/contract/prototype-viewer.test.ts` (11, новый), `test/contract/prototype-scheme.test.ts` (+2),
  `test/contract/web-policy.test.ts` (+4), `test/unit/webview-attach-policy.test.ts` (+6),
  `test/unit/project-panel-results.test.tsx` (прежний «в программе по умолчанию» заменён, +3),
  `test/unit/library-view.test.tsx` (+1); e2e `test/e2e/results-prototype-viewer.spec.ts` (2) — только в CI, локально не
  запускался. `test/e2e/axe.ts` получил `exclude`: `<webview>` — чужой WebContents, axe его не видит.
- Код написан раньше test-ов; что test-ы ловят, показывают mutant-ы (8), все красные: фильтр пропускает `http:`; CSP
  просмотрщика с `http:`; attach без сверки адреса; переход на другой прототип темы; тема не перекрашивается при смене;
  `disableDialogs = false`; Esc от main не закрывает окно; плитка прототипа открывает программу по умолчанию.

Выборы, где Ticket молчит:

- Просмотрщиков в окне может быть несколько (раунд 2, см. ниже). Обработчик отдаёт только файл, открытый в каком-то
  окне, а не любой `.html` темы: переход на другой прототип и так запрещён.
- Guest достаётся просмотрщику, чей `<webview>` main пустил последним (`attaching`), если окно guest-а
  (`hostWebContents`) то же; что Electron задаёт `hostWebContents` до `web-contents-created`, проверит e2e.
- Тема страницы — тема worfy (`nativeTheme.shouldUseDarkColors`) через собственный debugger main, как у снимка, а не
  системная: закрепление схемы Playwright-а дошло бы до guest-а (урок Ticket-а 07).
- e2e проверяет Esc через `sendInputEvent` guest-а из main после клика в страницу: клавиши Playwright-а до guest-а
  `<webview>` не доходят (`orchestrator-start.spec.ts`). Процессы сравниваются по `getAppMetrics` типа `Tab`.
- Вне списка файлов Ticket-а: `src/renderer/project-panel/ResultOverlay.tsx` (новый — lint `react-refresh` не даёт
  держать компонент рядом с `openResult`), `src/renderer/results/prototype-viewer.css`, `src/shared/ipc/results.ts`,
  `src/main/ipc/results.ts`, `src/main/results/card-pictures.ts` (экспорт `drawIn`), `src/renderer/results/Library.tsx` и
  `results-actions.ts` (комментарии), test-ы `project-panel-results.test.tsx` и `library-view.test.tsx` (прежний test
  закреплял открытие в программе по умолчанию), новый `test/contract/prototype-viewer.test.ts`.
- ADR-0078, пункт 3, знает два вида `<webview>` (Browser и снимок); третий — просмотрщик — нужно дописать поправкой
  (это делает orchestrator).

Раунд 2 (ревью correctness и security, PR #2776). В раунде 1 main держал один просмотрщик на окно, а окно может
показать два: над Results и над Library (⇧⌘L поверх открытого прототипа). Второй вытеснял первый — Esc в первом
больше не закрывал его, смена темы до него не доходила; и ответ `show` первого, пришедший позже второго, затирал
запись второго — второй оставался пустым. Выбран ключ по token-у: у каждого просмотрщика своя запись, `close`
удаляет только свой token, поздний `show` создаёт свою запись и чужую не трогает. Guest теперь берёт тот просмотрщик,
чей `<webview>` main пустил последним (`attaching(id окна, адрес)` в `installWebPolicy`). e2e вместо паузы 1,5 с ждёт
события перехода guest-а в main с отказом (раунд 3 поправил, какого). Test-ов в `prototype-viewer.test.ts` теперь 12: «два просмотрщика
в одном окне» и «поздний `show` не заменяет более новый»; в `web-policy.test.ts` — проверка вызова `attaching`.
Mutant-ы, все красные: `show` удаляет другие просмотрщики окна (поведение раунда 1); `close` удаляет все просмотрщики
окна; `installWebPolicy` без `attaching`. Необязательное (e2e `window.open` и загрузка не ловят правила main, их
раньше останавливает CSP sandbox-а) оставлено как было.

Раунд 3 (CI красный: macos-e2e и windows-e2e, ожидание события `will-navigate` в e2e не дождалось 5 с). Причина —
порядок событий Electron 44 (`shell/browser/electron_navigation_throttle.cc`, `WillStartRequest`): сначала
`will-frame-navigate`, и только если никто его не отменил — `will-navigate`. Main отменяет переход уже на
`will-frame-navigate`, поэтому `will-navigate` не приходит никогда — ни main, ни test-у; страница при этом остаётся на
своём адресе (в раунде 1 это и проверялось). e2e теперь слушает `will-frame-navigate` главного frame-а guest-а после
main и ждёт запись `{ url: 'https://example.com/', refused: true }`; затем — адрес прототипа и тот же документ. Это
событие приходит на каждую попытку, так что без правила main запись будет `refused: false` и test упадёт. Слушатель
`will-navigate` в `guestCreated` оставлен: он нужен, если Electron поменяет порядок, и его ловит contract test.
Локально e2e не запускался — только в CI.

Раунд 4 (CI красный: macos-e2e и windows-e2e, `locator.click` по странице просмотрщика ждал 30 с). Проверка перехода
прошла; после `location.hash = 'section'` Electron переписывает атрибут `src` у `<webview>` на адрес с `#section`, и
locator с точным `[src="…board.html"]` больше не находил элемент. Locator теперь сравнивает начало адреса (`[src^=…]`):
он по-прежнему находит только страницу этого прототипа. Правка одной строки test-а; локально e2e не запускался.
