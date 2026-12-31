# 09 — Подсказки о границах, документ функции и «Secrets» по умолчанию у всех Project-ов

Type: task
Status: done 2026-12-05T09:14Z
PR: #2666
Branch: worfy-prompt-privacy/09
Blocked by: 06, 07
Source: [spec.md](../spec.md), «Ticket-ы», строка 9; «Решения по реализации» → «Интерфейс» (подсказки о границах,
документ функции), «Таблица и настройки» (последний Ticket включает «Secrets»); решение советника 8; третий раунд
решений владельца (волны переставлены); «Как поймём, что работает»; «Готово, когда» spec-а; истории 2, 27, 28, 29;
«Волны», Wave 6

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

- [ ] Contract test: новый Project и каждый Project, подключённый до этого Ticket-а, получают уровень «Secrets».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts` exit 0 · mac - · ee0fdb2cebaa04f80f4a98c22acc1c0c87abd9c9
  - evidence: review pass · PR #2666 · - - · fee931824d473174207eb1cfa3a53539e99f549c
- [ ] Unit test-ы: подсказки в меню щита есть; картинка в поле ввода показывает «Images are not checked»; `@`-файл
      показывает предупреждение.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx test/unit/project-settings-masking.test.tsx` exit 0 · mac - · ee0fdb2cebaa04f80f4a98c22acc1c0c87abd9c9
  - evidence: review pass · PR #2666 · - - · fee931824d473174207eb1cfa3a53539e99f549c
- [ ] Документ функции (en и ru) и строка в `docs/features/README.md` влиты.
  - evidence: commit pass · worfy-prompt-privacy/09: Secrets by default, boundary hints and the Masking feature page · - - · ee0fdb2cebaa04f80f4a98c22acc1c0c87abd9c9
  - evidence: review pass · PR #2666 · - - · fee931824d473174207eb1cfa3a53539e99f549c
- [ ] Все Ticket-ы Epic-а закрыты; планка Q4 (Ticket 01) зелёная в CI; Windows verdict хранилища (Ticket 04) получен.
  - evidence: review pass · PR #2666 · - - · fee931824d473174207eb1cfa3a53539e99f549c
- [ ] (вручную) Сделай: в Stable worfy в Session Claude Code вставь лог с ключом, дамп и письмо клиента, отправь →
      Должно быть: в transcript-е агента нет ни одного настоящего значения (поиск по файлу); чат показывает настоящие
      значения; после перезапуска worfy — тоже.
  - needs: mac stable
  - check: ../checks/09-5.json
- [ ] (вручную) Сделай: то же в Session Codex → Должно быть: в rollout-е Codex нет ни одного настоящего значения; чат
      показывает настоящие значения; после перезапуска worfy — тоже.
  - needs: mac stable
  - check: ../checks/09-6.json
- [ ] (вручную) Владелец принял Epic.
  - needs: mac stable
  - check: ../checks/09-7.json
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47492869379/job/145593696180 · ci - · fee931824d473174207eb1cfa3a53539e99f549c

## Итог

Каждый Project, который не выбирал Masking, — новый и подключённый до этого Ticket-а — идёт по «Secrets» в режиме Mask.
Меню щита заканчивается двумя строками о границах, поле ввода показывает подсказку о картинке и об `@`-файле. Документ
функции — `docs/features/masking.md` и перевод `docs/features/ru/masking.md`.

- `src/shared/projects/action-templates.ts` — `DEFAULT_MASKING` теперь `{ level: 'secrets', mode: 'mask' }`; поле
  `masking`, которое эта версия не читает, тоже читается как «Secrets».
- `src/main/projects/settings.ts` — только комментарий: миграция — это чтение умолчания, файл не переписывается.
- `src/renderer/session/composer/Masking.tsx` — строки «Masking does not cover what the agent reads itself» и «Masking
  can miss things» в конце меню щита; `MaskingBoundary` — подсказки поля: «Images are not checked: Masking reads the
  text of a message only» при картинке среди вложений и «The agent reads @… itself, without Masking» при `@`-файле.
  `composer/masking.css` — два правила для этих блоков.
- `src/renderer/session/MessageInput.tsx` — `MaskingBoundary` под вложениями, в обычном поле и в поле Product Session.
- `src/renderer/shell/ProjectSettings.tsx` — два комментария «off» → «Secrets», кода нет.
- Документы: новые `docs/features/masking.md` и `docs/features/ru/masking.md` (`same-pr`), строка в
  `docs/features/README.md` и в `docs/features/ru/README.md`; в `docs/features/projects.md` умолчание «Secrets» вместо
  «off» и убрана устаревшая фраза «Nothing masks a message yet»; в `docs/features/sessions.md` — строки меню щита и
  подсказки поля (английские страницы, по правилу документов; их переводы не правились).
- Test-ы: `test/contract/masking-settings.test.ts` (новый Project — «Secrets»; Project с файлом настроек сборки до
  поля и Project, который не выбирал, — «Secrets», файл на диске не меняется, сохранение другого поля его не трогает;
  выбранный Off и выбранный All personal остаются; нечитаемое поле — «Secrets»), `test/unit/masking-input-field.test.tsx`
  (строки меню щита; картинка показывает «Images are not checked», без картинки подсказка уходит; `@`-файл показывает
  предупреждение, email, `@anna.` и `@team` — нет; при Masking off подсказок нет), `test/unit/project-settings-masking.test.tsx`
  (Project без поля показывает «Secrets»), `test/e2e/masking.spec.ts` (Project без настроек идёт по «Secrets», меню
  показывает строку о границах; уровень щита сравнивается с «Secrets»; запускается только в CI).

Решено по ходу, где Ticket молчит:

- **Миграция — чтением, а не переписью файлов.** Поле `masking` пишется, только когда человек менял Masking (Ticket
  05), поэтому Project без поля — это Project, который не выбирал. Смена умолчания даёт ему «Secrets» без записи на
  диск. Сохранённый выбор остаётся, и Off тоже: человек, который выключил Masking, выбрал это сам. Перепись файлов
  тронула бы и такие выборы, а дала бы то же самое.
- **Нечитаемое поле `masking` — «Secrets», а не Off.** Это прежнее правило «читается как не выбранное»; не выбранное
  теперь — «Secrets».
- **`@`-файл — слово после `@` с `/` или расширением.** В worfy нет выбора файла через `@`, поэтому подсказка читает
  текст: слово после пробела или начала строки, `@` и `/` или точка с буквой или цифрой; знаки в конце предложения
  отбрасываются. Email (нет пробела перед `@`) и голое `@name` подсказки не дают. Папка без точки и `/` (`@src`)
  подсказки тоже не даёт.
- **Подсказки поля видны, только пока Masking сообщения включает хотя бы одну категорию.** При Off ничего не
  проверяется, и подсказка о том, чего Masking не проверяет, была бы шумом.
- **Подсказки в поле Session Node на Canvas нет.** У того поля нет щита Masking; след Ticket-а называет только
  `MessageInput.tsx`.
- **Пункт «Все Ticket-ы Epic-а закрыты»** этот Ticket не закрывает: Ticket 10 открыт, Windows verdict хранилища и
  планка Q4 в CI — у Orchestrator-а.
