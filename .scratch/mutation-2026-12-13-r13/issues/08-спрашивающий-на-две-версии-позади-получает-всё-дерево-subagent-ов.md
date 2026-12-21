# 08 — тот, кто спрашивает с версией на две позади, получает всё дерево Subagent-ов, а не чужой patch

Type: task
Status: done 2026-12-21T02:46Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S21-M7

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `cbfce7c84` transcript index (индекс transcript-ов в worker-е) отдаёт дерево Subagent-ов Session с версией.
`versionedTree` (`src/main/usage/transcript-index/agents.ts:295`) помнит текущую версию дерева и одну предыдущую
(`before`). Спрашивающий называет версию, которая у него есть (`known`): та же — ответ пустой (`:305`); ровно
предыдущая — patch против неё (`:306`–`:307`); любая другая — дерево целиком (`:309`). В main `KnownTrees.get` (`:584`)
применяет patch к своей копии по индексам.

Выживший mutant S21-M7: `before.version === known` → `known !== null` (`:306`). Тот, кто отстал на две версии (дерево
сдвинул другой спрашивающий, или его собственный вопрос потерялся), получает patch против предпоследней версии с
`since` своей версии. `KnownTrees` принимает его и применяет индексы к своей более старой копии, и дерево Subagent-ов
молча держит устаревшие строки. Test-ы `test/contract/subagents-tree-patch.test.ts` спрашивают индекс одним
спрашивающим подряд, а test `KnownTrees` (`:275`) идёт на поддельных ответах, не на индексе.

## Что делаем

Добавить test в `test/contract/subagents-tree-patch.test.ts`, блок «a patch of a tree in main (KnownTrees)» (`:265`), на
настоящем индексе. Helper-ы файла: `longSession` (`:44`), `indexOf` (`:50`), `startSubagent` (`:84`), `endSubagent`
(`:98`).

1. `const session = longSession()`; `const { port } = indexOf(session.claudeHome)`;
   `const ask = (known) => port.subagents(session.transcript, known)`; `const holder = new KnownTrees()`.
2. `await holder.get('k', ask)` — у `holder` версия v1.
3. Изменить transcript одного Subagent-а (`startSubagent(session, …)` или `endSubagent` одного из идущих);
   второй спрашивающий — `await port.subagents(session.transcript, v1)` — получает v2 (patch против v1).
4. Изменить transcript другого Subagent-а; `await holder.get('k', ask)` → дерево `holder`-а равно дереву, которое
   новый индекс (`indexOf(session.claudeHome)`) отдаёт на `subagents(session.transcript, null)`.

С mutant-ом на шаге 4 `holder` получает patch против v2, применённый к v1, и деревья расходятся.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/subagents-tree-patch.test.ts`: с mutant-ом «`before.version === known` → `known !== null`»
      (`src/main/usage/transcript-index/agents.ts:306`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/contract/subagents-tree-patch.test.ts`),
      снимает mutant (`git checkout -- src/main/usage/transcript-index/agents.ts`) и записывает оба exit code как
      evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/subagents-tree-patch.test.ts` exit 1 with mutant S21-M7 (before.version === known -> known !== null), exit 0 without it · mac - · 70dafd6a9cdda00775acd24dff19ff0742310a0b
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/subagents-tree-patch.test.ts` exit 0, 7 passed; no existing test changed · mac - · 70dafd6a9cdda00775acd24dff19ff0742310a0b
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/subagents-tree-patch.test.ts` — критерий 1 (extend: блок «a patch of a tree in main (KnownTrees)», `:265`)

## Где в коде

- `src/main/usage/transcript-index/agents.ts` — `versionedTree` (`:295`, patch на `:306`–`:307`, всё дерево на `:309`), `KnownTrees` (`:581`, `get` на `:584`).
- `test/contract/subagents-tree-patch.test.ts` — `longSession` (`:44`), `indexOf` (`:50`), `startSubagent` (`:84`), `endSubagent` (`:98`), блок KnownTrees (`:265`).

## Итог

- Новый test «gives an asker two versions behind the whole tree from the index, not a patch against the version
  between» в `test/contract/subagents-tree-patch.test.ts` (`:298`), на настоящем индексе в worker-е: `holder`
  (`KnownTrees`) берёт v1, второй спрашивающий сдвигает дерево до v2, после второй записи `holder` спрашивает с v1 и
  должен получить дерево, равное ответу нового индекса, без patch-а.
- Отступление от шагов Ticket-а: обе записи — `appendToSubagent` двух идущих Subagent-ов, а не `startSubagent` или
  `endSubagent`. Новый Subagent или task-notification добавляют строку в `files` или `signals`; patch против v2 тогда
  ссылается на индекс, которого в v1 нет, `patched` его отвергает, `KnownTrees` просит всё дерево — и mutant выживает.
  Запись в transcript Subagent-а сохраняет длину обоих списков, поэтому patch против v2 ложится на v1 без отказа.
- Код верен и сейчас: правки в `src/main/usage/transcript-index/agents.ts` нет. Существующие test-ы не тронуты; файл —
  7 passed, exit 0.
- Mutant S21-M7 (`before.version === known` → `known !== null`, `agents.ts:306`) — exit 1: у `holder`-а у первого
  писавшего Subagent-а остался старый `finalText` вместо `Working 2`. Сверх Ticket-а: mutant
  `known !== null && before.version >= known` — тоже exit 1. Mutant на стороне спрашивающего (`treeOf` принимает patch
  с любым `since`, `agents.ts:603`) новый test не ловит (индекс сам отдаёт всё дерево), его ловит существующий test
  «asks for the whole tree when a patch is against another version…» — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0. Gate по брифу не запускался.
