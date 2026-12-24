# 362 — Add integration: поиск всегда на виду

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/356
Blocked by: None — can start immediately
Source: сообщение владельца со снимком экрана, 2026-12-24

Кто: агент. Глубина review — `low`.

## Что происходит

Поиск в Add integration есть, но стоит над каталогом и уезжает вверх, как только окно прокручено. Человек у списка «From Claude plugins»
видит сотни строк и ни одного поля поиска. Список к тому же прокручивается сам внутри окна, которое тоже прокручивается.

## Что делаем

- Поле поиска стоит под заголовком окна, над всем остальным, и вместе с заголовком остаётся на месте при прокрутке. Cancel остаётся на месте внизу.
- Прокручивается одна область: всё между поиском и Cancel. Своей прокрутки у «From Claude plugins» больше нет.
- Окно открывается с фокусом в поиске.
- Новый запрос возвращает прокрутку к началу списка. При запросе разделы без совпадений не показывают заголовок; Custom server остаётся.
- Возврат «← Catalogue» сохраняет запрос.

## Готово, когда

- [x] Test: поле поиска и Cancel стоят вне прокручиваемой области, область одна; фокус при открытии в поиске.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/add-integration-dialog.test.tsx` exit 0 · mac - · bfc25f7cdc2e7062ec33edadc250d8c83c9ed809
- [x] Test: запрос, который находит только плагин: виден плагин и Custom server, заголовков пустых разделов нет, прокрутка в начале.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/add-integration-dialog.test.tsx` exit 0 · mac - · bfc25f7cdc2e7062ec33edadc250d8c83c9ed809
- [x] Test: «← Catalogue» возвращает с тем же запросом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/add-integration-dialog.test.tsx` exit 0 · mac - · bfc25f7cdc2e7062ec33edadc250d8c83c9ed809
- [x] `docs/features/integrations.md` говорит то же. Mutant-ы красные.
  - evidence: commit pass · Add integration: the search stays in view, and one area scrolls between it and Cancel · - - · bfc25f7cdc2e7062ec33edadc250d8c83c9ed809
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3352 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/renderer/integrations/AddIntegrationDialog.tsx`, `src/renderer/integrations/integrations.css`

## Итог

**Поиск на виду.** В каталоге окно состоит из заголовка, поиска, одной прокручиваемой области и Cancel. Своей прокрутки у «From Claude plugins»
нет. Высота каталога постоянная, 720 px или высота окна worfy без 32 px: окно стоит по центру, и иначе поиск сдвигался бы при каждой букве.
Другие шаги окна и другие окна с `.w-int-dialog` размер и прокрутку не меняли.

**Запрос.** Новый запрос ставит прокрутку в начало. Раздел без совпадений не показывает заголовок; у «claude.ai only» вместе с ним уходит и строка
об аккаунте. «Already on this Machine» стоял над поиском и не фильтровался; теперь ищется по label и имени сервиса. Custom server остаётся и без
заголовка «worfy».

**Фокус.** Окно открывается с фокусом в поиске, «← Catalogue» возвращает к тому же запросу и тоже ставит фокус в поиск.

Test-ы: `test/unit/add-integration-dialog.test.tsx`. 11 mutant-ов, все красные. Размеры проверены на статической странице с CSS worfy в headless
Chromium при высоте 900 и 600 px: последняя строка и Cancel видны, поиск не двигается. Само приложение и e2e не запускались. gate fast не
запускался: полный run делает CI. Windows не проверялась.
