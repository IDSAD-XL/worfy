# 227 — Копии картинок для плиток Library: test-ы кэша и сверки файла, уменьшение без блокировки main

Type: task
Status: claimed 2026-12-06T16:28Z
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
- [ ] Уменьшение снимка с диска не блокирует main на macOS и Windows; время до и после — в «Итог».
- [ ] Evidence `.jpeg` отдаётся плитке копией; test.
- [ ] Бюджет кадров и timeout-ы не подняты (diff).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог
