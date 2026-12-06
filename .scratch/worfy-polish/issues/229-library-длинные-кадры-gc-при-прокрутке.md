# 229 — Library: длинные кадры при прокрутке — пауза сборщика мусора, а не отрисовка

Type: task
Status: claimed 2026-12-06T18:58Z
Branch: worfy-polish/229
Blocked by: None
Source: red main 2026-12-06, frame-budget part library: `test/e2e/frame-budget.spec.ts:326`, часть `library`, на
push run-ах `main` после #2734 (824549269, worfy-polish 225) отдельные кадры 220–833 ms при бюджете 200 ms.

Кто: агент. Глубина review — `medium`.

## Что происходит

- По CPU-профилям упавших повторов длинные кадры Library — паузы сборщика мусора renderer-а посреди прокрутки: в кадре
  384 ms — 266 из 387 ms GC. У частей canvas, session и ticket нет ни одного GC дольше 50 ms.
- Плитка Library снимает свою картинку, когда уходит дальше `KEEP_MARGIN`, и ставит её снова, когда возвращается
  (`src/renderer/results/Library.tsx`). Каждый ответ протокола картинок несёт `Cache-Control: no-store`
  (`src/main/images/protocol.ts`, `IMAGE_HEADERS`; копии `?width=` — через `renditionResponse`). Chromium не берёт
  ответ с `no-store` из своего кэша в памяти, даже для того же документа: каждая новая установка — новый запрос и
  новое декодирование копии ~400 KB (555 запросов картинок за один run, каждый файл 2–3 раза), а старые объекты
  картинок остаются сборщику.
- Вторая, меньшая причина: первое холодное синхронное уменьшение картинки один раз заняло main на 290–330 ms. Журнал
  watchdog-а main (worfy-polish 226) записал его как `unknown`: обработчик протокола картинок без метки.

## Что строить

1. Копия `?width=` с заголовком, который разрешает кэш (`Cache-Control: private, max-age=3600`), — только если адрес
   закрепляет байты: копия из commit-а (`?commit=`), или адрес с версией файла `?v=`. Без закрепления и для всех
   остальных ответов — `no-store`, как было. Устаревшая копия не показывается: адрес плитки меняется вместе с файлом
   (commit — у Tickets из main, время файла на диске — у Tickets из папки).
2. Держать декодированную картинку плитки Library при повторной установке — нужно ли, сказать в «Итог»; самое малое
   изменение.
3. Метка обработчика протокола картинок в watchdog-е main: блокировка в нём пишется как `protocol:images`, не
   `unknown`.

## Где в коде

- `src/main/images/protocol.ts` — заголовок копии, разбор `?v=`, метка обработчика
- `src/shared/images.ts` — `pictureAtWidth` с версией, `IMAGE_VERSION_PARAM`
- `src/renderer/project-panel/ResultPicture.tsx` — версия в адресе плитки
- `test/contract/evidence-image-protocol.test.ts` — заголовок копии и разбор `?v=`
- `test/contract/image-protocol.test.ts` — метка протокола картинок в watchdog-е (там есть mock `electron.protocol`)
- `test/unit/project-panel-results.test.tsx` — версия в адресе плитки
- `test/e2e/frame-budget.spec.ts` — только чтение: бюджет и timeout-ы не менять

## Готово, когда

- [ ] Contract test: копия `?width=` с закреплённым адресом несёт `private, max-age=3600`; без `?width=` и без
  закрепления — `no-store`; mutant-ы красные.
- [ ] Адрес плитки меняется, когда меняется файл (test).
- [ ] Блокировка в обработчике протокола картинок пишется с меткой `protocol:images` (test).
- [ ] Бюджет кадров и timeout-ы не подняты (diff).
- [ ] `pnpm lint`, `pnpm typecheck`, test-ы затронутых модулей — exit 0; `ci-ok` зелёный на head PR (часть `library`
  в `frame-budget.spec.ts`).

## Итог
