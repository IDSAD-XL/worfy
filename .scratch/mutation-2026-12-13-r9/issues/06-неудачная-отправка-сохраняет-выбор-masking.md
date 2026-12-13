# 06 — неудачная отправка сообщения сохраняет выбор Masking для повтора

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `a0102fac3` поле сообщения Session (`src/renderer/session/MessageInput.tsx`) отправляет сообщение в `send`
(`:437`). Выбор Masking для этого сообщения — уровень shield или placeholder-ы, отмеченные «Send as is» (отдать агенту
значение как есть), — уходит с сообщением (`masking.choice()`, `:452`; вызов `onSend`, `:453`). После ответа:
`if (failure === null) masking.reset()` (`:457`). Отправилось — следующее сообщение снова идёт по Masking Project-а
(`reset`, `src/renderer/session/composer/masking-input.ts:215`). Не отправилось — текст возвращается в поле (`:460`), и
выбор остаётся с ним.

Выживший mutant: `if (failure === null) masking.reset()` → `masking.reset()`. Test-ы остаются зелёными: test «Send as is»
(`test/unit/masking-input-field.test.tsx:181`) и test уровня shield (`:154`) отправляют один раз, и `onSend` в `mount`
(`:110`) всегда отвечает `null`. С mutant-ом после неудачной отправки текст возвращается, а выбор Masking стёрт:
повтор уходит по Masking Project-а, а не по выбору, который человек сделал. Placeholder, отмеченный «Send as is», агент
получит закрытым.

## Что делаем

Добавить test в `test/unit/masking-input-field.test.tsx`, блок «a masked piece and a selection» (`:180`). `onSend`
первый раз отвечает `'failed'`, потом `null`: своя опция `mount` (`:100`) по умолчанию с прежним поведением или свой
render рядом; существующие test-ы не меняются. Действия — через то, что видит человек, как в test-е на `:181`:

1. Paste `LOG` → в поле `‹API_KEY_1›`; клик по placeholder-у → `masked-piece-menu` → `masked-piece-as-is`.
2. Enter → первая отправка ушла с `masking` `{ reveal: ['‹API_KEY_1›'] }` и не удалась; текст вернулся в поле.
3. Enter ещё раз → у второй отправки `masking` тоже `{ reveal: ['‹API_KEY_1›'] }`.

С mutant-ом у второй отправки поля `masking` нет.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/masking-input-field.test.tsx`: с mutant-ом «`if (failure === null) masking.reset()` →
      `masking.reset()`» (`src/renderer/session/MessageInput.tsx:457`) красный, без mutant-а — зелёный. Исполнитель
      ставит mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx`),
      снимает mutant (`git checkout -- src/renderer/session/MessageInput.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx` exit 1 with the mutant (if (failure === null) masking.reset() -> masking.reset()), exit 0 without it · mac - · 71b5eebc9053bae60a462a733def7cbc691c19f7
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input-field.test.tsx` exit 0, 13 passed; diff under test/ only adds a test and a default-off mount option · mac - · 71b5eebc9053bae60a462a733def7cbc691c19f7
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/masking-input-field.test.tsx` — критерий 1 (extend: блок «a masked piece and a selection», `:180`; `mount`, `:100`)

## Где в коде

- `src/renderer/session/MessageInput.tsx` — `send` (`:437`), `masking.choice()` (`:452`), `onSend` (`:453`), `reset` только после отправки (`:457`), текст обратно (`:460`).
- `src/renderer/session/composer/masking-input.ts` — `choice` (`:214`), `reset` (`:215`).
- `test/unit/masking-input-field.test.tsx` — `mount` (`:100`, `onSend` на `:110`), test уровня shield (`:154`), test «Send as is» (`:181`).

## Итог

- Новый test «a send that fails keeps Send as is with the text: the retry carries the same choice»
  (`test/unit/masking-input-field.test.tsx:212`) в блоке «a masked piece and a selection»: paste ключа, клик по
  placeholder-у, «Send as is», Enter — первая отправка не удалась, текст вернулся в поле, второй Enter уходит с тем же
  `masking` `{ reveal: [‹API_KEY_1›] }`.
- `mount` получил необязательный список ответов `onSend` (`:102`, `:114`); по умолчанию он пуст, и все прежние test-ы
  идут как раньше: файл — 13 passed, ни один существующий test не изменён.
- Код верен и сейчас: правки в `src/renderer/session/MessageInput.tsx` нет.
- Mutant M4 (`if (failure === null) masking.reset()` → `masking.reset()`, `MessageInput.tsx:457`) — exit 1, красный
  только новый test (у второй отправки `masking` нет). Второй mutant (`failure === null` → `failure !== null`) — exit 1,
  красные новый test и test уровня shield. Без mutant-а — exit 0.
