# 08 — Link закрывает соединение Machine, которая в `hello` называет чужой id

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r3/08
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M5

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `76a5016f1` связанная Machine (другой компьютер, связанный с этим через Link) после соединения присылает
кадр `hello` со своим id, именем и портом. `onHello` (`src/main/link/service.ts:1075`) сверяет id:

- `:1076` — если `hello.id` не совпадает с id Machine, за которой записано соединение, в log идёт предупреждение, и все
  соединения этой Machine закрываются с причиной `wrong machine` (`:1078`).
- `:1081` — иначе имя и порт Machine обновляются в хранилище.

Выживший mutant: `hello.id !== machineId` → `false`. Test-ы остаются зелёными: test-ы шлют `hello` только со своим id
(например, `test/unit/link-notify.test.ts:577`). С таким кодом Machine, которая назвалась чужим id, остаётся на связи,
и её имя записывается поверх имени связанной Machine: человек видит под знакомым именем другой компьютер.

## Что делаем

Добавить test в `test/contract/link-connections.test.ts`, рядом с test-ом отозванной Machine (`:126`): две связанные
Machine, B после соединения шлёт кадр `hello` с чужим id (кадр вручную, как в `test/unit/link-notify.test.ts:577`).
Ожидается: соединение у A закрыто с причиной `wrong machine`, имя Machine в хранилище A не изменилось.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/link-connections.test.ts`: с mutant-ом «`hello.id !== machineId` → `false`»
      (`src/main/link/service.ts:1076`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/link-connections.test.ts`), снимает
      mutant (`git checkout`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-connections.test.ts` exit 1 with mutant hello.id !== machineId -> false (service.ts:1076), exit 0 without it · mac - · f4858d735f035e6dc44e976094b1db6c5951a4e8
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-connections.test.ts` exit 0, 28 passed; diff adds one test only · mac - · f4858d735f035e6dc44e976094b1db6c5951a4e8
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/link-connections.test.ts` — критерии 1 и 2 (extend: рядом с test-ом отозванной Machine, `:126`)

## Где в коде

- `src/main/link/service.ts` — `onHello` (`:1075`), сверка id (`:1076`), закрытие `wrong machine` (`:1078`), запись имени (`:1081`).
- `test/contract/link-connections.test.ts` — test отозванной Machine (`:126`).
- `test/unit/link-notify.test.ts` — образец кадра `hello` вручную (`:577`).

## Итог

- Новый test «a Linked machine whose hello names another id is cut off as unlinked, with a warning, and its record keeps
  the old name and port» (`test/contract/link-connections.test.ts:149`): A и B связаны, A держит соединение; B шлёт
  вручную кадр `hello` с чужим id, именем `Someone else` и портом 1. Ожидается: соединение у A закрыто, событие
  `disconnected` у A — «closed by this Machine, code 4004» (`CLOSE_UNLINKED`), в log строка «introduced itself as
  <чужой id>; the connection is closed», запись B в хранилище A (имя, порт, адрес) не изменилась.
- Причина `wrong machine` из ticket-а — это только reason close-кадра WebSocket; принимающая сторона читает лишь код
  (`src/main/link/connection.ts:104`), поэтому test проверяет код 4004 и строку предупреждения, которую пишет только
  эта ветка `onHello`.
- Код верен и сейчас: правки в `src/main/link/service.ts` нет. Существующие test-ы не тронуты.
- Mutant-ы в своём worktree (каждый снят `git checkout`): `hello.id !== machineId` → `false` (`:1076`) — exit 1,
  новый test красный; `CLOSE_UNLINKED` → `CLOSE_REVOKED` (`:1078`) — exit 1; `return` после закрытия убран (`:1079`)
  — exit 1, запись B меняется. Без mutant-а — exit 0, 28 test-ов.
