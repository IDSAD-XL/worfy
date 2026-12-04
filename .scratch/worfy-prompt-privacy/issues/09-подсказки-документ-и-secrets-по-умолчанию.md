# 09 — Подсказки о границах, документ функции и «Secrets» по умолчанию у всех Project-ов

Type: task
Status: open
Blocked by: 06, 07
Source: [spec.md](../spec.md), «Ticket-ы», строка 9; «Решения по реализации» → «Интерфейс» (подсказки о границах,
документ функции), «Таблица и настройки» (последний Ticket включает «Secrets»); решение советника 8; третий раунд
решений владельца (волны переставлены); «Как поймём, что работает»; «Готово, когда» spec-а; истории 2, 27, 28, 29;
«Волны», Wave 5

Кто: агент; ручные пункты — владелец. Глубина ревью — `medium`.

## Что происходит

- После Ticket-ов 01–08 Masking работает, но выключен по умолчанию (Ticket 05): критик (возражение 1) требует, чтобы
  `main` и Stable не маскировали без способа увидеть или открыть значение. Чат (08) и «Send as is» (06) к этой Wave
  готовы.
- Документы функций — `docs/features/` на английском, перевод — `docs/features/ru/` (ADR-0088); список страниц —
  `docs/features/README.md`.

## Что строить

1. **Подсказки о границах:** в меню щита — «Masking does not cover what the agent reads itself» и «Masking can miss
   things»; при картинке в поле ввода — «Images are not checked»; при ссылке на файл через `@` — предупреждение, что
   содержимое агент прочтёт сам, без Masking.
2. **Документ функции** `docs/features/masking.md` и перевод `docs/features/ru/masking.md`: что скрывается, уровни и
   категории, чат и «As the model saw it», Link, чего Masking не закрывает; строка в `docs/features/README.md`.
3. **«Secrets» по умолчанию** у всех Project-ов, новых и уже подключённых: миграция настроек Project-а.

## Где в коде

- `src/renderer/session/composer/Masking.tsx` — подсказки в меню щита
- `src/renderer/session/MessageInput.tsx` — подсказки при картинке и `@`-файле
- `src/shared/projects/action-templates.ts` — умолчание «Secrets»
- `src/main/projects/settings.ts` — миграция подключённых Project-ов
- `docs/features/masking.md` — новый документ функции
- `docs/features/ru/masking.md` — новый перевод
- `docs/features/README.md` — список страниц
- `test/contract/masking-settings.test.ts` — умолчание и миграция

## Готово, когда

- [ ] Contract test: новый Project и Project, подключённый до этого Ticket-а, получают уровень «Secrets»; Project, где
      человек сам выключил Masking, остаётся выключенным.
- [ ] Unit test-ы: подсказки в меню щита есть; картинка в поле ввода показывает «Images are not checked»; `@`-файл
      показывает предупреждение.
- [ ] Документ функции (en и ru) и строка в `docs/features/README.md` влиты.
- [ ] Все Ticket-ы Epic-а закрыты; планка Q4 (Ticket 01) зелёная в CI; Windows verdict хранилища (Ticket 04) получен.
- [ ] (вручную) Сделай: в Stable worfy в Session Claude Code вставь лог с ключом, дамп и письмо клиента, отправь →
      Должно быть: в transcript-е агента нет ни одного настоящего значения (поиск по файлу); чат показывает настоящие
      значения; после перезапуска worfy — тоже.
  - needs: mac stable
- [ ] (вручную) Сделай: то же в Session Codex → Должно быть: в rollout-е Codex нет ни одного настоящего значения; чат
      показывает настоящие значения; после перезапуска worfy — тоже.
  - needs: mac stable
- [ ] (вручную) Владелец принял Epic.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
