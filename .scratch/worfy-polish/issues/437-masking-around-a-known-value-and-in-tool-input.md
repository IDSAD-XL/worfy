# 437 — Masking для Linked machine: пароль с известным словом внутри и секрет в аргументах tool-а

Type: task
Status: claimed 2026-12-25T05:10Z
Branch: worfy-polish/437
Blocked by: 427
Source: глубокий review Masking и Link, 2026-12-25 (Opus, Fable); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `high`: это то, что уходит с Machine.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. В таблице Session уже есть слово `Acme`. Агент выводит `DB_PASSWORD=Acme-2024-prod`, и Linked machine получает `DB_PASSWORD=‹WORD_1›-2024-prod`; `anna.smith@acme.com` уходит как `anna.smith@‹WORD_1›.com`. `src/main/agent/session/masking.ts:572-575` сначала заменяет известные значения, потом ищет detectors по изменённому тексту, а находка, которая задевает placeholder, выбрасывается (`detectors.ts:600-622`). Detectors смотрят исходный текст, перекрытия с известными значениями объединяются, скрывается всё объединение. То же для живых событий, прочих текстов и истории.
2. MCP tool с аргументом-объектом `{ user: "app", password: "…" }`: каждая строка проверяется отдельно, имя ключа до detector-а не доходит, и Linked machine видит значение (`masking.ts:326-330`, `:562-576`, `client-events.ts:64`, `:101-107`, `notify.ts:292`). Строки объекта проверяются вместе с именем ключа, во вложенных объектах и массивах тоже; найденное попадает в таблицу Session. Правило одно, без второй копии в `notify.ts`. Проверь тот же путь на Codex (`items.ts:175`).
3. Прямой путь к модели не меняется, и Masking, выключенный в Project, ничего не прячет.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления; скорость на длинной истории не хуже прежней больше чем на 10 %, число в отчёте.
- [ ] Прежние test-ы Masking и link зелёные, mutant-ы красные. `docs/features/masking.md` говорит то же, что код.
- [ ] Уровень, категория или режим в `masking` файла settings.json, которых эта сборка не знает, — те же настройки, которые не прочитать: тот же отказ и «Send as is», что в 427. Без ключа `masking` действует умолчание (`src/shared/projects/action-templates.ts:429`; добавлено после review 427).
- [ ] Test держит отказ для Habit (`src/main/agent/session.ts`, `habits` в `begin()`): settings.json повреждён, в Habit есть своё слово, и до fake agent не доходит ничего из него; то же с нечитаемым `masking/store.json`.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/session/masking.ts`, `src/shared/masking/detectors.ts`, `src/main/agent/client-events.ts`, `src/main/notify.ts`

## Added by the orchestrator (2026-12-25)

- The own words of Masking in `masking/store.json`: when that file cannot be read it is put aside today, the words are empty and messages go without them. By the owner's answer Q1 of 2026-12-25 (Masking settings that cannot be read: do not send, show the reason with «Send as is») it is refused the same way as ticket 427 refuses the settings. Same words, same button, same Linked machine answer; the page docs/features/masking.md that writes the opposite changes with it.
- The card of a question (`QuestionCard.tsx`) shows the refusal of ticket 427 and has no «Send as is»: add it (428, PR #3433, changed the same file: read it first).
