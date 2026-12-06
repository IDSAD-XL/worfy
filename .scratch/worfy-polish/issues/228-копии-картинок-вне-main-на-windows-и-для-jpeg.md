# 228 — Копии картинок для плиток вне main: Windows, Linux и `.jpeg`

Type: task
Status: claimed 2026-12-06T22:32Z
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
- [ ] Worker получает только проверенные байты, не путь (test с подменой файла symlink-ом).
- [ ] Время уменьшения в main до и после, на macOS и на Windows, — в «Итог».
- [ ] Бюджет кадров и timeout-ы не подняты (diff).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог
