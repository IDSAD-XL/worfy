# 08 — тот, кто спрашивает с версией на две позади, получает всё дерево Subagent-ов, а не чужой patch

Type: task
Status: claimed 2026-12-13T12:39Z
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
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/subagents-tree-patch.test.ts` — критерий 1 (extend: блок «a patch of a tree in main (KnownTrees)», `:265`)

## Где в коде

- `src/main/usage/transcript-index/agents.ts` — `versionedTree` (`:295`, patch на `:306`–`:307`, всё дерево на `:309`), `KnownTrees` (`:581`, `get` на `:584`).
- `test/contract/subagents-tree-patch.test.ts` — `longSession` (`:44`), `indexOf` (`:50`), `startSubagent` (`:84`), `endSubagent` (`:98`), блок KnownTrees (`:265`).
