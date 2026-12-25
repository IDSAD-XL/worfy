# 466 — Health check: Fix не портит config.toml Codex, и строки говорят причину один раз

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/466
Blocked by: None
Source: остатки review 357, 388 и 452, 2026-12-24 и 2026-12-25, перечитаны в коде 053d5a4f8; test-ов ещё нет

Кто: агент. Глубина review — `low`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **Fix пишет ключ второй раз, и Codex не читает config.toml.** `src/main/vendors/account-folders.ts:44-47`: концом верхнего уровня считается первая строка, которая начинается с `[`. Но так может начинаться и строка внутри многострочного значения:

   ```toml
   developer_instructions = """
   [Style] short answers
   """
   mcp_oauth_credentials_store = "keyring"
   ```

   То же с вложенным массивом. Ключ ниже такой строки не найден, и Fix строки «MCP sign-ins shared with other accounts» (`withCodexMcpFileStore`, `:69-77`) ставит второй такой же в начало файла. Повтор ключа в TOML — ошибка: Codex не запустится, пока человек не исправит файл руками. Находить конец верхнего уровня, пропуская многострочные строки (`"""`, `'''`) и незакрытые массивы.
2. **Верный файл назван неверным.** Та же причина в `codexMcpStoreIsFile` (`:56-59`): ключ `"file"` ниже такого значения не виден, и Health check просит Fix, который не нужен.
3. **Проверка перед записью.** `useCodexMcpFileStore` (`:98-120`): если в новом тексте ключ стоит на верхнем уровне дважды или функция не может понять файл, ничего не писать и сказать, какую строку поправить руками. Содержимого файла в тексте отказа и в log-е нет.
4. **«Couldn't check: Couldn't check: …».** `src/renderer/shell/FirstRunChecks.tsx:267` и `src/renderer/shell/Sidebar.tsx:161` добавляют эти слова к причине, которая уже с них начинается (`src/main/first-run/checks.ts:417`, `:581`, `:591`, `:698-700`, `src/main/first-run/vendor-checks.ts:57`). Сказать один раз; одно правило на оба места.
5. **First run открывается по старому ответу.** `src/main/ipc/first-run.ts:416-420`: показывать ли окно на старте, решает `local`, а не `merged`. Harness, установленный, пока шла первая проверка, всё равно открывает окно. Решать по той строке, которую окно покажет. Сетевые строки на старте по-прежнему не ждать.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления. Для 1–3: многострочная строка с `[`, вложенный массив, ключ до и после такого значения, CRLF, BOM, `config.toml` с одними таблицами; результат разбирается как TOML, остальные строки не изменились.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-folders.test.ts test/contract/first-run-checks.test.ts test/unit/health-rail-button.test.tsx test/unit/settings-health.test.tsx --repeats 9` exit 0 · mac - · 8699e8e04f865481bc07bd159a998e3bf31ed280
- [x] Прежние test-ы папок аккаунтов и Health check зелёные, mutant-ы красные. `docs/features/vendors.md` и `docs/features/onboarding.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 55 test files of the touched modules exit 0, 13 mutants red · mac - · 8699e8e04f865481bc07bd159a998e3bf31ed280
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3470 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/main/vendors/account-folders.ts`, `src/main/ipc/first-run.ts`
- `src/renderer/shell/FirstRunChecks.tsx`, `src/renderer/shell/Sidebar.tsx`
- `test/contract/vendor-account-folders.test.ts`, `test/contract/first-run-checks.test.ts`

## Итог

Все пять пунктов подтвердились красными test-ами и исправлены.

- **Fix и `config.toml` (пункты 1–3).** Верхний уровень файла теперь читается значение за значением: `[` внутри строки в несколько строк, массива или комментария таблицу не начинает. Ключ заменяется там, где стоит, или ставится первой строкой; остальные строки, CRLF и BOM не меняются. Верный файл Health check больше не называет неверным. Ключ в кавычках — тот же ключ.
- **Отказ вместо записи.** Когда ключ на верхнем уровне стоит дважды или значение не кончается, ничего не пишется. Текст под строкой: «line N of config.toml sets mcp_oauth_credentials_store once more: correct it by hand; worfy wrote nothing» или «… cannot be read …». Содержимого файла в тексте нет. Проверяется прежний текст, а не новый: Fix добавляет ключ, только когда его нет, и новый текст второй раз его содержать не может.
- **«Couldn't check» (пункт 4).** Одно правило `uncheckedText` в `src/shared/ipc/first-run.ts` для Settings → Health, First run и tooltip-а кнопки Health check. Тексты в main не менялись: скрипт проверок печатает их без этого правила.
- **First run на старте (пункт 5).** Решает отчёт, который окно покажет. Действует в обе стороны: строка, которая за время проверки сломалась, окно открывает. Сетевых строк старт не ждёт.

Что стоит знать:

- TOML-парсера среди зависимостей нет, новый не добавлен. В коде только разбор границ значений, а не весь TOML: некоторые другие ошибки файла он не замечает. Повтора ключа Fix не создаёт и тогда.
- Результат сверен с парсером Python `tomllib` вручную: тексты test-ов и 60 000 случайных файлов. Все 47 648 верных остались верными, изменился только ключ. В CI этой сверки нет, там test-ы сравнивают текст целиком.
- Если файл не читается, строка Health check остаётся прежней («MCP sign-ins shared with other Codex accounts»), причину говорит Fix.

Не проверялись окно Electron, e2e, Windows, настоящий Codex.
