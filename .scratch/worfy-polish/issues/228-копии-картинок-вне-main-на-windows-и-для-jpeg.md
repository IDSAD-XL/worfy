# 228 — Копии картинок для плиток вне main: Windows, Linux и `.jpeg`

Type: task
Status: done 2026-12-07T00:05Z
PR: #2758
Branch: worfy-polish/228
Blocked by: 227
Source: review PR #2749 (worfy-polish 227), 2026-12-06, verdict `2749-r1`: пункт 2 «Готово, когда» Ticket-а 227 выполнен
только для PNG на macOS.

Кто: агент. Глубина review — `medium`.

## Что происходит

- После 227 плитка Results и Library получает копию картинки не шире 480 px (`?width=480`,
  `src/main/images/protocol.ts`). На macOS PNG уменьшает Quick Look (`nativeImage.createThumbnailFromPath`) вне main, на
  приватной копии проверенных байтов.
- На Windows и Linux, и для `.jpg`/`.jpeg` на всех ОС, картинку декодирует и уменьшает `nativeImage` синхронно в main.
  На Windows `createThumbnailFromPath` в Electron 44 тоже работает в main (`IThumbnailCache::GetThumbnail`), а в
  `utilityProcess` `nativeImage` недоступен (`node_modules/electron/electron.d.ts`, раздел utilityProcess).
- Цена: декод снимка 4–7,5 MB, по оценке review — 50–150 ms на Mac, на медленной машине до двух раз больше. Каждая
  новая плитка при прокрутке Library — отдельная блокировка main, и пока она идёт, события колеса до окна не доходят.
- Кодирование копии (`encodeRendition`: `toBitmap` и `toJPEG` картинки 480 px) тоже идёт в main синхронно; его цена не
  измерена.

## Что строить

1. Уменьшение вне main для Windows, Linux и `.jpeg`: декодер самого Chromium в Web Worker-е скрытого renderer-а
   (`createImageBitmap` с `resizeWidth`, `OffscreenCanvas.convertToBlob({type: 'image/jpeg'})`) или другой путь вне main,
   который доступен в Electron из `package.json`. Байты берутся только из `readChecked` (тот же descriptor, по которому
   сверены device и inode): путь к файлу Worker не получает. Скрытый renderer — без сети, без `nodeIntegration`, с
   `sandbox`; один на приложение, создаётся при первой копии.
2. Синхронный путь остаётся запасным: Worker не ответил за отведённое время, упал или вернул пустую картинку. Время
   ответа ограничено, и то же ограничение получает вызов Quick Look на macOS (сейчас его нет).
3. Замер: время уменьшения одного снимка 1600 px, 4–7,5 MB, в main до и после, на macOS и на Windows (CI-job Windows
   или `gate full` на PC) — в «Итог».

## Где в коде

- `src/main/images/protocol.ts` — resizer копий, `readChecked`, `encodeRendition`
- `src/main/` — место скрытого окна (по образцу других скрытых окон main, найти grep-ом `show: false`)
- `test/contract/image-protocol.test.ts`, `test/contract/evidence-image-protocol.test.ts`
- `test/e2e/frame-budget.spec.ts` — часть Library (только чтение: бюджет и ожидания не менять)
- `docs/features/sessions.md` — абзац о копиях картинок

## Готово, когда

- [ ] Contract test: на Windows и Linux и для `.jpeg` копию делает путь вне main; запасной путь — при ошибке, пустой
      картинке и по истечении времени; mutant без времени ожидания красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/image-protocol.test.ts test/contract/copy-renderer.test.ts test/contract/evidence-image-protocol.test.ts` exit 0; mutant without the time limit red · mac - · b597dc0ce27f384454fbc68acb413de3c083b285
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/copy-renderer.test.ts test/contract/image-protocol.test.ts test/contract/evidence-image-protocol.test.ts` exit 0; round 2 · mac - · 3d90845c461d93d57dbdebdb4f31d0056a8a9316
  - evidence: review pass · PR #2758 · - - · d78a8a339b46b7ad4713d6f18fb470bfee2bc307
- [ ] Worker получает только проверенные байты, не путь (test с подменой файла symlink-ом).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/image-protocol.test.ts test/contract/copy-renderer.test.ts` exit 0 · mac - · b597dc0ce27f384454fbc68acb413de3c083b285
  - evidence: review pass · PR #2758 · - - · d78a8a339b46b7ad4713d6f18fb470bfee2bc307
- [ ] Время уменьшения в main до и после, на macOS и на Windows, — в «Итог».
  - evidence: review pass · PR #2758 · - - · d78a8a339b46b7ad4713d6f18fb470bfee2bc307
- [ ] Бюджет кадров и timeout-ы не подняты (diff).
  - evidence: commit pass · worfy-polish/228: picture copies outside main on every system, with a time limit · - - · b597dc0ce27f384454fbc68acb413de3c083b285
  - evidence: review pass · PR #2758 · - - · d78a8a339b46b7ad4713d6f18fb470bfee2bc307
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47718483592/job/146304828829 · ci - · d78a8a339b46b7ad4713d6f18fb470bfee2bc307

## Итог

Что сделано:

- Копию для плитки (`?width=`) теперь делает Chromium в скрытом renderer-е (`src/main/images/copy-renderer.ts`): на
  Windows и Linux — для любой картинки, на macOS — для всего, кроме PNG (PNG по-прежнему уменьшает Quick Look). Main
  только кладёт байты в IPC-сообщение. Renderer получает байты, прочитанные `readChecked` из сверенного descriptor-а, и
  ширину — путь к файлу никогда. Страница — `data:` URL с одним скриптом и CSP `default-src 'none'`; уменьшение идёт
  на главном потоке скрытой страницы (`createImageBitmap` + `OffscreenCanvas.convertToBlob`), без отдельного Web Worker-а:
  процесс renderer-а и так вне main, а Worker из opaque origin `data:` добавил бы риск без выигрыша.
- Отступление от брифа: это `WebContentsView`, который никогда не кладётся в окно, а не `BrowserWindow` с `show: false`.
  Скрытое окно считалось бы окном приложения: на Windows и Linux `window-all-closed` не пришёл бы, и закрытие последнего
  окна worfy больше не завершало бы приложение; на macOS клик по Dock не открыл бы окно, `notify.ts` и второй запуск
  могли бы выбрать скрытое окно (`appWindows(BrowserWindow.getAllWindows())`). Остальное по брифу: один на приложение,
  создаётся при первой копии, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, своя in-memory
  session (`worfy-picture-copies`), где `webRequest` отменяет всё, кроме самой `data:` страницы, а разрешения
  отклоняются; закрывается на `will-quit`; упавший процесс renderer-а отклоняет свои задания и создаётся заново при
  следующей копии. У страницы preload приложения (единственный мост sandbox-страницы к main); IPC-обработчики
  приложения её отклоняют (`isTrustedSender` принимает только страницу приложения), ответ идёт по каналу, который
  слушает только `webContents.ipc` этого view.
- Время ожидания: `PICTURE_COPY_TIME_LIMIT_MS = 2000` (`src/main/images/protocol.ts`) — и для скрытого renderer-а, и
  для вызова Quick Look. Истекло, ошибка или пустая копия — копию делает `nativeImage` в main синхронно, как раньше;
  renderer узнаёт об этом по `AbortSignal` и забывает задание.
- Заголовки `?width=` не менялись: `PICTURE_COPY_CACHE` только для закреплённого адреса, иначе `no-store`. Новый test
  читает Content-Type `.jpeg`, отданного своей же копией, и при создании, и из кэша main (пробел review #2749).

Замер (пункт 3):

- После, macOS (этот Mac): часть main для одной копии — сериализация сообщения со снимком 7,5 MB V8-сериализатором (им
  Electron IPC сериализует сообщение в main): 0,6 ms (`test/contract/copy-renderer.test.ts`, последний test, строка
  `[picture-copies] darwin: … 0.6 ms`).
- После, Windows: тот же test печатает строку `[picture-copies] win32: …` в выводе Windows-job-а CI; число здесь не
  записано — CI не ожидался (правило брифа).
- До (синхронный `nativeImage` в main), macOS и Windows: не измерено. `nativeImage` есть только в Electron в режиме
  приложения; vitest идёт под `ELECTRON_RUN_AS_NODE=1`, где модуля `electron` нет, а запуск Electron-приложения
  бриф запрещает. Остаётся оценка review #2749: 50–150 ms на Mac на декод снимка 4–7,5 MB.

Что доказывают только CI и настоящее приложение: что Chromium в скрытой странице действительно декодирует и уменьшает
(в тестах Electron и Chromium подменены), что preload и IPC доходят до страницы на `data:` URL, и время декода в
renderer-е. Если путь вне main не работает, копию делает запасной путь в main — плитки не ломаются, но и выигрыша нет.

Mutant-ы (каждый красный): `withinTimeLimit` без таймера (два test-а времени ожидания), запасной путь без проверки
пустой копии, Windows и Linux снова через main, сообщение с целым буфером вместо своих байтов, `webRequest`, который
пропускает сеть, `type: 'image/png'` у копии, которой стала сама картинка (новый test `.jpeg`).

Gate fast на этом Mac: lint и typecheck зелёные, test красный только из-за `test/contract/getting-started-state.test.ts`:
его worker 27 минут стоял в системном вызове `open` внутри `fs.watch` (по `sample`) и был остановлен. Тот же файл
отдельно виснет и с `protocol.ts` базового commit-а, то есть не из-за этого изменения; остальные 1146 файлов зелёные.

Русская страница `docs/features/ru/sessions.md` абзаца о копиях картинок не содержит — правлена только английская.

Раунд 2 (укрепление перед land):

- Страница говорит «готова» (`picture-copies.ready`), когда её мост слушает задания. До этого копия сразу уходит в
  main (`CopyNotReady`), без ожидания 2 s. Страница, не готовая за `COPY_RENDERER_READY_LIMIT_MS` (10 s) или не
  загрузившаяся, заданий больше не получает. Новый renderer создаётся только после `render-process-gone` или `destroyed`.
- Каждый запасной путь пишет в лог main одну строку `console.warn` с причиной: `not-ready`, `timeout`, `error` или
  `empty` — не чаще одной строки на причину в минуту (`copyOutcomes`, `COPY_FALLBACK_LOG_INTERVAL_MS`).
- В `open` хранится сам `WebContentsView`, а не только его `webContents`.
- Ответ больше исходных байтов отклоняется и уходит в запасной путь. Session получает `setPermissionCheckHandler(() => false)`
  тем же способом, что `guardBrowserSession`. Саму функцию из `src/main/window.ts` не импортировал: `window.ts`
  импортирует `ipc/index` со всеми обработчиками, а значит и `images/protocol.ts` — получился бы цикл импорта.
- `pending()` считает задания, которые ждут ответа. Test проверяет, что после abort задание удалено; mutant без
  `jobs.delete(id)` — красный.
- Настоящий путь проверяет e2e `test/e2e/picture-copies.spec.ts`. `windows-e2e` CI запускает его на этом PR:
  `scripts/e2e-specs.table.json` не сужает `src/main/images/protocol.ts`, поэтому идут все spec-файлы. На Linux e2e в CI
  нет. Test просит две копии PNG через `net.fetch`: первую делает main (`not-ready`), следующую новую — скрытый
  renderer (счётчик `globalThis.worfyPictureCopies`, только при `WORFY_AGENT=fake`); копия — JPEG шириной 480 px.
  На macOS test пропускается: PNG там делает Quick Look. Локально e2e не запускался (бриф).
