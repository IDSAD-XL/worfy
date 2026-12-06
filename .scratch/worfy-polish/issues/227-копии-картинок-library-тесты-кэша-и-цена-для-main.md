# 227 — Копии картинок для плиток Library: test-ы кэша и сверки файла, уменьшение без блокировки main

Type: task
Status: done 2026-12-06T22:31Z
PR: #2749
Branch: worfy-polish/227
Blocked by: 225
Source: review раунда 4 PR #2734 (worfy-polish 225), 2026-12-06, verdict `2734-r4`: три выживших mutant-а в
`src/main/images/protocol.ts` и оценка цены синхронного уменьшения картинки в main.

Кто: агент. Глубина review — `medium`.

## Что происходит

- После 225 плитка Results и Library просит у протокола картинок копию не шире 480 px (`?width=480`). Main делает её
  через `nativeImage` один раз на файл и держит копии в памяти, всего до 48 MB (`src/main/images/protocol.ts`).
- Код верен, но три его свойства не защищены test-ами: mutant каждого остаётся зелёным в
  `test/contract/evidence-image-protocol.test.ts` и `test/contract/image-protocol.test.ts`.
  - Предел 48 MB (`protocol.ts:446`): mutant `if (true) break` отключает вытеснение, и копии копятся без предела.
  - Ключ файла на диске (`protocol.ts:576`): mutant без размера и времени изменения не ловится. Test подменяет файл
    через `renameSync`, это новый inode. Обычная запись на месте (`writeFile`) inode сохраняет, и без этих полей
    плитка до перезапуска показывала бы старую копию.
  - Сверка device и inode в `readChecked` (`protocol.ts:501`): защита от подмены файла symlink-ом между проверкой пути
    и `open`. Для пути с `?width=` test-а подмены нет (сейчас он есть только без параметра, около строки 327
    `evidence-image-protocol.test.ts`).
- Цена для main: декод PNG, `resize` и `toPNG` идут в main синхронно, один раз на файл. Оценка reviewer-а — 50–150 ms
  на снимок 4–7,5 MB на Mac, на медленной машине до двух раз больше. В e2e 300 плиток ссылаются всего на 6 файлов, и
  CI эту цену почти не видит. У Project-а с сотнями разных снимков каждая новая плитка при прокрутке — отдельная
  блокировка main, и пока она идёт, события колеса до окна не доходят.
- Копия делается только для расширений из `IMAGE_CONTENT_TYPES` (`protocol.ts:541`): Evidence с `.jpeg` (есть в
  `EVIDENCE_CONTENT_TYPES`) отдаётся целиком.

## Что строить

1. Три contract test-а, сначала красные на mutant-ах из «Что происходит»: resizer отдаёт копии по ~1 MB, запрос 60
   разных файлов, первый файл уменьшается снова; файл перезаписан на месте через `writeFileSync`, приходит новая копия;
   подмена файла symlink-ом для пути с `?width=` отказывает так же, как без параметра.
2. Уменьшение без блокировки main для файлов на диске: `nativeImage.createThumbnailFromPath` (асинхронно на macOS и
   Windows) или работа вне main thread; синхронный путь остаётся только для байтов из commit-а и для Linux, с
   замером в «Итог». Копию кодировать дешевле, чем PNG (`toJPEG`, качество в «Итог»): альфа снимкам не нужна.
3. `.jpeg` (и другие расширения Evidence-картинок) тоже получают копию.
4. Замер: время уменьшения одного снимка 1600 px, 4–7,5 MB, до и после — в «Итог»; журнал watchdog-а main
   (worfy-polish 226) не показывает блокировок дольше 200 ms с меткой протокола картинок во время прокрутки Library в
   e2e.

## Где в коде

- `src/main/images/protocol.ts` (`:82` resize, `:446` вытеснение, `:501` `readChecked`, `:541` выбор расширений, `:576`
  ключ кэша)
- `test/contract/evidence-image-protocol.test.ts`, `test/contract/image-protocol.test.ts`
- `test/e2e/frame-budget.spec.ts` — часть Library (только чтение: бюджет и ожидания не менять)
- `docs/features/sessions.md` и `docs/features/ru/sessions.md` — абзац о копиях картинок

## Готово, когда

- [ ] Три contract test-а из пункта 1 красные на mutant-ах и зелёные на коде.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/evidence-image-protocol.test.ts test/contract/image-protocol.test.ts` exit 0; mutants A (no eviction), B (key without size and mtime), C (no dev/ino check in readChecked) each red · mac - · 5dda961604f86a10a56242ef6e80193ee0b731b9
  - evidence: review pass · PR #2749 · - - · c5eff68ed3894b26d1700d3318068a0d66430a85
- [ ] Уменьшение снимка с диска не блокирует main на macOS и Windows; время до и после — в «Итог».
  - evidence: review pass · PR #2749 · - - · c5eff68ed3894b26d1700d3318068a0d66430a85
- [ ] Evidence `.jpeg` отдаётся плитке копией; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/evidence-image-protocol.test.ts` exit 0 (makes a copy of an Evidence .jpeg and .jpg) · mac - · 5dda961604f86a10a56242ef6e80193ee0b731b9
  - evidence: review pass · PR #2749 · - - · c5eff68ed3894b26d1700d3318068a0d66430a85
- [ ] Бюджет кадров и timeout-ы не подняты (diff).
  - evidence: commit pass · worfy-polish/227: tile picture copies: cache and file-check tests, JPEG, QuickLook off main on macOS · - - · 5dda961604f86a10a56242ef6e80193ee0b731b9
  - evidence: review pass · PR #2749 · - - · c5eff68ed3894b26d1700d3318068a0d66430a85
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47708317379/job/146274392017 · ci - · c5eff68ed3894b26d1700d3318068a0d66430a85

## Итог

**Пункт 1 — три contract test-а** (`test/contract/evidence-image-protocol.test.ts`, describe тикета 225, тесты с
пометкой «worfy-polish 227»). Каждый сначала прогнан на коде (зелёный), затем на mutant-е в `src/main/images/protocol.ts`:

- mutant A — в цикле вытеснения `if (keptBytes <= RENDITIONS_KEPT_BYTES) break` заменено на `if (true) break`. Красный
  test «keeps the copies up to RENDITIONS_KEPT_BYTES…»: `AssertionError: expected [ 48, 49, 50, 51, 52, 53, 54, …(53) ] to
  have a length of 61 but got 60` (первый файл не был вытеснен и не уменьшен снова).
- mutant B — ключ кэша файла на диске без размера и времени изменения (`${named.dev}\0${named.ino}\0${width}`). Красный
  test «makes a new copy of a file written again in place…»: `AssertionError: expected 'small:480:48' to be
  'small:480:55'` (после `writeFileSync` на месте отдалась старая копия).
- mutant C — в `readChecked` убрана сверка device и inode. Красный test «refuses a file put in place by a symlink…»:
  `AssertionError: expected [ 404, 200 ] to deeply equal [ 404, 404 ]` (без `?width=` отказ, с `?width=` — содержимое
  symlink-а).

**Пункт 2 — уменьшение без блокировки main.** Что показал исходный код Electron 44.10.2 (`shell/common/api/
electron_api_native_image_{mac.mm,win.cc}`):

- macOS: `createThumbnailFromPath` асинхронный — QuickLook (`QLThumbnailGenerator`) делает картинку в своём процессе, ответ
  приходит в main задачей. Но он открывает файл по пути сам и идёт по symlink-ам, а `NSImage` результата получает размер
  запрошенной рамки, а не пропорции картинки. Поэтому путь хранилища ему не отдаётся: байты, прочитанные из проверенного
  дескриптора (`readChecked`, сверка device/inode остаётся), пишутся в свою временную папку (`mkdtemp` в `os.tmpdir()`,
  0700, файл 0600) и удаляются после; рамка — 480 × высота в пропорциях из заголовка PNG. Так проверка и чтение
  остаются одним дескриптором, разрыва между проверкой и чтением нет. QuickLook получает только PNG; JPEG, GIF, WebP и
  PNG, на котором QuickLook упал или вернул пустую картинку, идут синхронным путём.
- Windows: `createThumbnailFromPath` в Electron 44 синхронный — `IThumbnailCache::GetThumbnail` вызывается в main до
  resolve промиса, к тому же он масштабирует по длинной стороне и увеличивает маленькие картинки (`WTS_SCALEUP`). Выгоды
  нет, поэтому на Windows, как и на Linux, остаётся синхронный `nativeImage` в main. Пункт «не блокирует main на
  Windows» не выполнен: worker thread с `nativeImage` Electron не поддерживает, а декодера картинок вне Electron в
  зависимостях нет.
- Байты из commit-а на macOS идут тем же путём, что и файл с диска (через копию во временной папке), — отдельный
  синхронный путь для них не понадобился.
- Копия кодируется в JPEG, качество 80 (`RENDITION_JPEG_QUALITY`); PNG — когда у уменьшенной картинки есть хоть один не
  полностью непрозрачный пиксель (альфа из `toBitmap()`): у JPEG нет альфы, и такой пиксель стал бы чёрным на плитке.
  Проверка по альфе уменьшенной копии, а не по заголовку: RGBA PNG с полностью непрозрачной альфой по заголовку остался
  бы PNG.

**Пункт 3.** Копию получает любая картинка, которую отдаёт хранилище (`typesOf(store)`, тип `image/*`), в том числе
Evidence `.jpeg`; test «makes a copy of an Evidence .jpeg and .jpg…» (mutant D — прежнее условие по
`IMAGE_CONTENT_TYPES` — красный: `.jpeg` отдался целиком).

**Пункт 4 — замер.** `nativeImage` под `ELECTRON_RUN_AS_NODE` не работает: `nativeImage.createEmpty()` завершает процесс с
SIGSEGV, а запуск Electron-приложения бриф запрещает. Поэтому время самого `nativeImage` (до: декод, `resize`, `toPNG` в
main) локально не измерено — оценка reviewer-а 50–150 ms остаётся непроверенной. Harness (vitest, `test-results/`, не в
репозитории) на снимке 1600 × 1205, 5,52 MB (`noisePng` из `test/e2e/frame-budget.ts`), медиана из 7:

- до, нижняя граница: один только inflate данных PNG — 1,3 ms (несжатый, как в e2e) и 1,7 ms (сжатый уровнем 6);
- после, macOS, QuickLook заменён stub-ом с ответом через 50 ms: самая длинная блокировка event loop — 2,0 ms (максимум
  2,2 ms) на `mkdtemp`, запись 5,5 MB, удаление; проверка альфы копии 480 px — 0,05 ms. `toJPEG` копии 480 px в main не
  измерен (тот же запрет).

Журнал watchdog-а main в e2e `frame-budget` проверяет CI на head PR, локально e2e не запускался.

Ещё mutant E — временная папка не удаляется — красный в двух test-ах `thumbnailResizer` (`expected [ 'worfy-thumbnail-…' ]
to deeply equal []`).

2026-12-07: в ветку влит `main` с 225 и 229 (#2751: закреплённые адреса `?v=`, `Cache-Control` копий
`PICTURE_COPY_CACHE`, метка watchdog-а `protocol:images`). В `protocol.ts` слияние прошло без конфликта: остались оба
поведения — асинхронный resizer 227 с типом копии и `renditionResponse(…, pinned)` из 229. Конфликты были только в
импортах `evidence-image-protocol.test.ts` и в соседних describe в конце `image-protocol.test.ts`; оставлены оба. Resizer
в test-ах кэша 229 переведён на форму `{ bytes, type }`. Unit- и contract-тесты затронутых модулей (8 файлов, 206
test-ов), `pnpm typecheck` и `pnpm lint` — exit 0.
