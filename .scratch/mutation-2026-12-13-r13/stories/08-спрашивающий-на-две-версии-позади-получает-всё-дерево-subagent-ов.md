# Code story — mutation-2026-12-13-r13 08: тот, кто спрашивает с версией на две позади, получает всё дерево Subagent-ов, а не чужой patch

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Transcript index (индекс transcript-ов в worker-е) отдаёт дерево Subagent-ов Session с версией. Он помнит текущую
версию и одну предыдущую: спрашивающему с предыдущей версией уходит patch — индексы строк его копии плюс новые строки,
остальным — всё дерево. Выживший mutant S21-M7 заменял условие «спрашивающий назвал ровно предыдущую версию» на «назвал
хоть какую-то». Тот, кто отстал на две версии, получал patch против предпоследней версии с `since` своей версии;
`KnownTrees` в main принимал его, накладывал индексы на свою более старую копию, и дерево молча держало устаревшие
строки. Test-ы файла спрашивали индекс одним спрашивающим подряд, а test `KnownTrees` шёл на поддельных ответах.

- Требование: [Что происходит](../issues/08-спрашивающий-на-две-версии-позади-получает-всё-дерево-subagent-ов.md#что-происходит)

## 2. Условие, которое охраняет test

Code: `src/main/usage/transcript-index/agents.ts:304-309` · key lines: 306, 309

```ts
    const { version, tree, before } = kept
    if (version === known) return { version, answer: null }
    if (before !== null && before.version === known) {
      return { version, answer: null, patch: { since: known, signals: patchOf(before.tree.signals, tree.signals), files: patchOf(before.tree.files, tree.files) } }
    }
    return { version, answer: tree }
```

- Что делает: та же версия — пустой ответ; ровно предыдущая (`before.version === known`) — patch против неё; любая
  другая, в том числе отставшая на две, — дерево целиком. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку 306 местом выжившего mutant-а S21-M7; почему индекс помнит только одну
  предыдущую версию — not recorded.
- Без него: спрашивающий, чей вопрос потерялся или чьё дерево сдвинул другой спрашивающий, показывает устаревшие строки
  Subagent-ов, и ничто не просит всё дерево заново.
- Требование: [Что происходит](../issues/08-спрашивающий-на-две-версии-позади-получает-всё-дерево-subagent-ов.md#что-происходит)
- Риски и пробелы test-ов: `KnownTrees` сам проверяет только `since` patch-а; patch с честным `since`, но против другой
  копии он отличить не может — его защищает только это условие индекса.

## 3. Новый test на настоящем индексе

Code: `test/contract/subagents-tree-patch.test.ts:312-321` · key lines: 314, 315, 316, 318

```ts
    // Another one writes; the holder, still at v1, asks. Both writes keep every index of v1, so a patch against v2
    // taken on v1 would be refused by nothing — the holder must get the whole tree.
    await appendToSubagent(session, second, 3)
    const tree = await holder.get('k', ask)
    expect(tree.files.find((file) => file.agentId === first)?.finalText).toBe('Working 2')
    expect(tree.files.find((file) => file.agentId === second)?.finalText).toBe('Working 3')
    expect(tree).toEqual((await indexOf(session.claudeHome).port.subagents(session.transcript, null)).answer)
    expect(replies.at(-1)!.patch).toBeUndefined()
  })
})
```

- Что делает: `holder` (`KnownTrees`) берёт v1; второй спрашивающий после записи первого Subagent-а получает v2 (patch
  против v1); после записи второго Subagent-а `holder` спрашивает с v1. Его дерево должно нести новые строки обоих
  Subagent-ов и совпасть с деревом, которое отдаёт новый индекс на вопрос без версии.
- Почему здесь: Ticket просит test в блоке «a patch of a tree in main (KnownTrees)» этого файла, на настоящем индексе.
  Обе записи — `appendToSubagent`, а не `startSubagent` или `endSubagent`, как предлагает Ticket: новый Subagent или
  task-notification добавляют строку, patch против v2 ссылается на индекс, которого в v1 нет, `patched` его отвергает,
  `KnownTrees` просит всё дерево, и mutant выживает. Запись в transcript Subagent-а длину списков не меняет.
- Без него: S21-M7 и любое другое ослабление условия на строке 306 проходят незамеченными.
- Требование: [Готово, когда](../issues/08-спрашивающий-на-две-версии-позади-получает-всё-дерево-subagent-ов.md#готово-когда)
- Риски и пробелы test-ов: отставание на три и больше версий отдельно не проверено; логика та же — не предыдущая версия.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/contract/subagents-tree-patch.test.ts` — exit 0, 7 passed.
- Mutant S21-M7 (`before.version === known` → `known !== null`): та же команда — exit 1, у первого Subagent-а в дереве
  `holder`-а старый `finalText` вместо `Working 2`.
- Mutant `known !== null && before.version >= known` — exit 1. Mutant в `treeOf` (patch с любым `since`) новый test
  не ловит, его ловит существующий test «asks for the whole tree…» — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test двигает дерево записями в transcript Subagent-ов, а не запуском нового Subagent-а?
   Ответ: новая строка даёт patch с индексом, которого нет в копии v1; `KnownTrees` такой patch отвергает и сам просит
   всё дерево, так что mutant выжил бы. Запись в существующий Subagent сохраняет все индексы v1.
   Строки: `test/contract/subagents-tree-patch.test.ts:312-315`
2. Какую строку дерева `holder` показал бы неверно с mutant-ом и почему?
   Ответ: строку первого писавшего Subagent-а: patch против v2 называет её индексом как неизменную, и `holder` берёт её
   из своей копии v1, где её последнего текста ещё нет.
   Строки: `src/main/usage/transcript-index/agents.ts:306-307`, `test/contract/subagents-tree-patch.test.ts:316`
