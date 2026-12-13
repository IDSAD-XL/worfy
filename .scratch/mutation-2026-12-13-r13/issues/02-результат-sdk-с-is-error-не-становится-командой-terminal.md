# 02 — результат SDK с `is_error` не становится командой в строке Terminal

Type: task
Status: claimed 2026-12-13T12:35Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S21-M6

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `cbfce7c84` Terminal AI (Suggestion, Fix, Next command и `# request` в Terminal-е) спрашивает Claude через
SDK и читает поток сообщений в `src/main/terminal-ai/assist.ts:506`–`:520`. Сообщение `result` даёт ответ, только если
он успешный и не помечен ошибкой: `if (m.subtype === 'success' && m.is_error !== true) result = …` (`:517`); иначе его
текст идёт в `error` (`:518`), и запрос кончается `{ kind: 'failed', … }` (`:533`), а не командой (`:534`).

Выживший mutant S21-M6: `&& m.is_error !== true` удалено. SDK отдаёт ошибку API, перегрузку или текст про вход как
`result` с `subtype: 'success'` и `is_error: true`; с mutant-ом этот текст принимается за команду, и Fix или
`# request` вставляет «API Error: …» в строку Terminal-а — человек может нажать Enter и запустить её. Test-ы файла дают
`is_error: true` только с `subtype` ошибки (`test/contract/terminal-ai-assist.test.ts:539`).

## Что делаем

Добавить test в `test/contract/terminal-ai-assist.test.ts`, блок «a request in flight» (`:429`). Stand-in SDK и
helper-ы файла: `world()` (`:205`), `start(service, feature, over)` (`:225`), query stand-in с `push()` и `end()`
(`:59`, `:76`); образцы — `:314` (ответ команды) и `:534` (ответ ошибкой).

1. `const { service, sdk } = world()`; `const { answer } = await start(service, 'request', { request: 'status' })`.
2. `sdk.claimedSpare.query?.push({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 529 Overloaded' })`,
   затем `sdk.claimedSpare.query?.end()`.
3. `await answer` → `toMatchObject({ ok: false, reason: 'failed' })`, и в ответе нет `command`.

С mutant-ом ответ — `{ ok: true, command: 'API Error: 529 Overloaded', … }`. Если ответ ждёт claim запасного процесса
(`:522`), test доводит claim так же, как соседние test-ы.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/terminal-ai-assist.test.ts`: с mutant-ом «`m.subtype === 'success' && m.is_error !== true`
      → `m.subtype === 'success'`» (`src/main/terminal-ai/assist.ts:517`) красный, без mutant-а — зелёный. Исполнитель
      ставит mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/terminal-ai-assist.test.ts`),
      снимает mutant (`git checkout -- src/main/terminal-ai/assist.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/terminal-ai-assist.test.ts` — критерий 1 (extend: блок «a request in flight», `:429`; образцы `:314`, `:534`)

## Где в коде

- `src/main/terminal-ai/assist.ts` — чтение потока (`:506`–`:520`, проверка на `:517`), ответ ошибкой (`:533`), ответ командой (`:534`).
- `test/contract/terminal-ai-assist.test.ts` — query stand-in (`:59`), `world` (`:205`), `start` (`:225`), блок «a request in flight» (`:429`).
