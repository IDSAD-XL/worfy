# 20 — Настройки приложения не затираются defaults-ами, когда файл временно не читается

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-20
Blocked by: —
Source: [spec.md](../spec.md), раздел «Хранение», находка storage-1

Кто: агент. Глубина review — `low`. Важность: LOW (перекрёстная проверка снизила с MED).

## Что происходит

- `src/main/settings/store.ts:573-579` — при ошибке ввода-вывода, отличной от ENOENT (EBUSY, EPERM — на Windows файл
  держит антивирус или индексатор), `console.warn(… the app settings start from the defaults …)`, и `:583` кэширует
  defaults. Следующий `set()` пишет defaults плюс одно изменение поверх настоящего файла: настройки владельца потеряны.
- Test `test/contract/app-settings.test.ts:910-925` закрепляет defaults при ошибке ввода-вывода.
- Файл, который не разбирается, откладывается (`docs/features/app-shell.md:788-791`); это правило не меняется.

## Что делаем

1. При ошибке ввода-вывода (не ENOENT и не ошибка разбора) defaults отдаются, но не кэшируются: следующий `get`
   читает файл снова.
2. `set()`, пока файл не читается, бросает с понятным сообщением и файл не пишет.
3. `docs/features/app-shell.md` — одна фраза об этом.

## Готово, когда

- [ ] Contract test: чтение бросает EBUSY — `get` отдаёт defaults; `set()` бросает, файл на диске не изменён.
      До исправления — файл перезаписан defaults (записано в PR).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-settings.test.ts` exit 0; with the store of main: set does not throw and the file holds the defaults plus the change · mac - · e917d037fa1d2353eab5fbcd523a5188aada89f4
  - evidence: review pass · PR #3232 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Contract test: после того как чтение снова проходит, `get` отдаёт настройки из файла.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-settings.test.ts` exit 0 · mac - · e917d037fa1d2353eab5fbcd523a5188aada89f4
  - evidence: review pass · PR #3232 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Ожидание test-а на `:910-925` изменено (названо в PR); gate fast зелёный.

## Тесты

- `test/contract/app-settings.test.ts` — пункты 1, 2 (extend; меняется ожидание на `:910-925`).

## Где в коде

- `src/main/settings/store.ts` — чтение настроек, кэш, `set`
- `test/contract/app-settings.test.ts` — test-ы настроек
- `docs/features/app-shell.md` — раздел о файле настроек

## Итог

- `src/main/settings/store.ts`: чтение (`load`) отделено от ответа. Пока файл есть, но не читается, `get` отдаёт
  defaults и ничего не запоминает: следующий вопрос читает файл снова. В журнале одно предупреждение, а не по одному на
  вопрос.
- `set`, `setAutoApproval` и `setAutoContinue` в это время бросают «app-settings.json could not be read (EBUSY), so the
  change was not saved. Try again in a moment.» и файл не пишут. Пути к файлу в сообщении нет.
- До исправления (проверено на store из `main`, файл без права на чтение): `set({ interfaceScale: 1.2 })` не бросал,
  а в файле вместо `interfaceScale: 1.3`, свёрнутой секции и `revision: 7` оставались defaults, 1.2 и `revision: 1`.
- Test «a write that fails changes nothing in memory and announces nothing» изменён: раньше папка на месте файла
  мешала и чтению, и записи, и предупреждение ждали одно. Теперь папка появляется после чтения, то есть test проверяет
  отказ именно записи; отказ чтения проверяют новые test-ы.
- Не делалось: событие `changed`, когда файл снова читается. Окно, которое успело получить defaults, показывает их до
  следующей смены настройки или перезагрузки; main отвечает уже настройками файла.
