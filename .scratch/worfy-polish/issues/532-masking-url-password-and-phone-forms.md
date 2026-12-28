# 532: Masking скрывает пароль с `@` в адресе и обычные записи телефона

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «docs2», head `17d054100`

Кто: агент. Глубина review — `high`: то, что уходит модели. Номера строк — по этому head.

## Что получает человек

Пароль базы данных с символом `@` скрыт целиком. На уровнях с контактами скрыт и телефон, записанный без дефисов.

## Что делаем

1. **[med] Пароль в адресе до последнего `@`** (`src/shared/masking/detectors.ts:873`, `src/shared/masking/command-forms.ts:22`, `src/shared/terminal-ai/redact.ts:71`): конец — последний `@` перед `/`, пробелом или кавычкой, как читает адрес Node.
   Одно правило на все три места. Адрес без пароля и два адреса в одной строке не склеиваются.
2. **[med] Телефон** (`detectors.ts:900-905`): `+` и 10–15 цифр, разделители необязательны, группы от 1 до 8 цифр. Не скрывать лишнего: diff (`+123…` в начале строки), время, версии, номера строк, суммы, offset часового пояса.
3. **[low] `ASIA…` в проверке личных данных** (`harness/lib/privacy.cjs:102`), `authorization: bearer` с маленькой буквы, `xapp-`.
4. **[low] Страница `docs/features/masking.md:71-72`, `:146-157`** говорит, что делает код.
5. **Подозрения, проверить:** номера документов (`detectors.ts:906` и ниже), `password: string*` в одной строке.

## Готово, когда

- [ ] Пункты 1–3: test, красный без исправления; для пункта 2 — набор строк из кода и diff, которые остаются видимыми.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-url-phone.test.ts` and `bash harness/bin/tests/evidence-check.test.sh` exit 0 · mac - · ecc9a30d12e0d1f92e06c61f3fc48951b409caf2
- [ ] Время Masking на длинном тексте не выросло: счёт работы или размер входа, на котором выражение начинает ходить назад.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-engine.test.ts test/unit/terminal-ai-redact.test.ts` exit 0 · mac - · ecc9a30d12e0d1f92e06c61f3fc48951b409caf2
- [ ] CI PR-а зелёный.
- [ ] Пункты 6–10: test, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-own-words.test.ts test/contract/masking-settings.test.ts test/contract/story-ask.test.ts test/contract/stories-handler.test.ts test/unit/terminal-ai-redact.test.ts` exit 0 · mac - · ecc9a30d12e0d1f92e06c61f3fc48951b409caf2

## Где в коде

- `src/shared/masking/`, `src/shared/terminal-ai/redact.ts`, `harness/lib/privacy.cjs`

## Добавлено из области «masking»

6. **[high] Свои слова в другой форме Unicode** (`src/shared/masking/detectors.ts:1005-1013`; образец `src/shared/masking/names.ts:36-43`; то же `placeholders.ts:79-96`, `src/main/agent/session/masking.ts:590-603`): слово в NFC находится в тексте в NFD и наоборот; назад приходит ровно тот текст, что был.
7. **[high] «Always mask» на очень длинном куске останавливает отправку** (`detectors.ts:1005-1013`; образец `MAX_SPELLED`): длинное слово ищется без RegExp; текст ошибки не содержит скрытого значения.
8. **[med] «Always mask» на значении длиннее 200 знаков закрывает список слов** (`src/main/agent/app-registry.ts:142-146`, `src/shared/ipc/projects.ts:245`, `src/renderer/shell/ProjectSettings.tsx:703`): список с длинным словом читается и правится.
9. **[med] Вопрос о строках Code story без Masking** (`src/main/stories/ask.ts:341-346`, `src/main/ipc/stories.ts:311`): вопрос, diff, текст PR и Ticket-а идут через masker Project-а; настройки не читаются — отказ.
10. **[med] Terminal AI** (`src/shared/terminal-ai/redact.ts:39-50`): `DB_PASS=`, `MYSQL_PWD=`, `X-Api-Key:`, `--db-password`, `--access-token`.
11. Пункт 1 также: `/` и `'` в пароле; пункт 2 — номер без `+` только с кодом страны или `8`, не как номер карты.

## Итог

### Что стало

- **Пароль в адресе** скрыт до последнего `@`, одно выражение `URL_PASSWORD` (`src/shared/masking/command-forms.ts`) на Masking, Terminal AI и journal. В Masking это два значения рядом: часть до первого `@` (она скрывалась и раньше, и позднейшие тексты по-прежнему её скрывают) и остаток. Пароль с `/` или `'` — одно значение. Порт с путём (`localhost:8080/@scope`), ссылки на переменные и два адреса в строке остаются как есть.
- **Телефон:** `+` и 10–15 цифр в любых группах и слитно, с `(0)` и неразрывным пробелом; с кодами 1 и 7 — ровно 11 цифр, поэтому время в секундах и миллисекундах видно. Группа может быть длиннее 8 цифр (`+34 612345678`). Без `+` слитно — только Россия (8 и 7), Украина (380) и Беларусь (375).
- **`+123…` в начале строки** видно, когда это строка diff-а (внутри hunk-а или рядом с другими изменёнными строками). Список телефонов по одному на строке — не diff, он скрыт.
- **Проверка личных данных** (`harness/lib/privacy.cjs`): `ASIA…`, `xapp-…`, `bearer` в любом регистре после `authorization:`.
- **Подозрения:** документы с буквами (`AB1234567`) и даты рождения с названием месяца не находились — теперь скрыты. `password: string*` в одной строке скрывает прежний detector; видимой такая запись остаётся только в блоке YAML. Поправлена страница, не код.
- **Свои слова** находятся в любой форме Unicode, назад приходит ровно тот текст, что был. Слово любой длины ищется по частям до 1000 знаков, отправку оно не останавливает.
- **Список своих слов** читается с любым словом. Прежний предел (200 знаков, 1000 слов) остался для того, что человек добавляет в Project settings.
- **Вопрос о строках Code story** идёт через Masking Project-а: story, diff, текст PR, вердикты, Ticket, выделенные строки, вопрос. Ответ получает значения обратно. Настройки не читаются — отказ. Слишком много значений в diff — отказ с названием текста.
- **Terminal AI:** `*_PASS=`, `*_PWD=`, `*PASSPHRASE*=`, заголовки `X-Api-Key:`, `X-Auth-Token:`, `Private-Token:`, опции `--db-password`, `--access-token`, `--client-secret`. `PWD=` и `--no-password` остаются.
- **Journal прогона** (`src/shared/autopilot/journal.ts`) отдельным commit-ом: то же правило для адреса, `ASIA…`, `xapp-`.

### Проверено

- Mutant-ы: 17 правил, все красные (адрес до первого `@`, телефоны, строки diff-а, три правила privacy, Unicode, длинное слово, два предела списка, три места вопроса о story, три правила Terminal AI, journal).
- Время на 1 MB, до и после: код 119 / 125 ms, страницы 125 / 113, адреса 85 / 92, числа 61 / 78 («Secrets»); 158 / 146, 151 / 146, 99 / 100, 87 / 89 («All personal»). Враждебные тексты для новых выражений добавлены в `test/contract/masking-engine.test.ts`.
- 100 000 придуманных текстов против прежнего кода: открылась одна точка между двумя placeholder-ами.

### Цена

- На уровнях с контактами хвост `@host` адреса с паролем скрыт как часть email, как и раньше.
- Файлы, которые агент сам читает при вопросе о story, не маскируются, как и в Session.
- Сборка Code story (`src/main/stories/one-shot.ts`) по-прежнему шлёт diff как есть: story цитирует код дословно. Нужно ли её маскировать, решает владелец.
- `docs/features/ru/masking.md` говорит прежнее: перевод делается отдельно.
