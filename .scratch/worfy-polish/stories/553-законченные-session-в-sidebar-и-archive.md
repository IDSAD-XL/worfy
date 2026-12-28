# Code story — worfy-polish 553: Законченные Session-ы в sidebar и кнопка Archive на строке

Kind: pr · Epic: worfy-polish · Ticket: 553 · PR: - · Language: ru

## 1. Что было не так

Давно законченные Session-ы стояли на Canvas, а sidebar показывал только живые, и человек не находил, чем их убрать. Новая
Session уводила на Canvas, и чат открывался только двойным щелчком по её Node.

- Требование: [Что делаем](../issues/553-законченные-session-в-sidebar-и-archive.md#что-делаем)

## 2. Почему законченные Session-ы не уходили сами

Code: `src/renderer/canvas/history.ts:668-670` · key lines: 670

```ts
    // The undo of a layout command (Tidy up, Arrange by Epic) is no more the user's work with each Node than the command
    // was: marked as it was, it does not start the archive's clock of every Session again (ADR-0076; worfy-polish ticket 553).
    return moves.length === 0 ? undefined : { op: 'moveMany', ...(op.arrange === true ? { arrange: true as const } : {}), moves }
```

- Что делает: ⌘Z после «Tidy up» и «Arrange by Epic» несёт ту же пометку `arrange`, что и сама команда.
- Почему здесь: здесь для операции строится обратная; пункт 5 Ticket-а просит найти, что держит Session-ы дольше порога.
- Без него: main считает отмену работой человека с каждым Node-ом, и 24 ч начинаются заново у всех Session-ов сразу.
- Требование: [Что делаем](../issues/553-законченные-session-в-sidebar-и-archive.md#что-делаем)
- Риски и пробелы test-ов: `test/contract/layout-archive.test.ts` красный без этой строки. Session, которую оборвал перезапуск, по-прежнему ждёт человека без срока: так решено раньше.

## 3. Причина на строке

Code: `src/renderer/session/finished-sessions.ts:47-52` · key lines: 48, 49, 50, 51

```ts
function staysBecause(node: LayoutNode, interrupted: boolean): StaysBecause | null {
  if (node.keep === true) return 'kept'
  if (node.pinned) return 'pinned'
  if (isProductSessionNode(node)) return 'Product Session'
  return interrupted ? 'interrupted' : null
}
```

- Что делает: называет, почему автоматический архив оставляет Session; Keep и закрепление стоят первыми.
- Почему здесь: Keep и закрепление не дают убрать Session и человеку, поэтому именно их должна назвать неактивная кнопка.
- Без него: строка Product Session или оборванной Session выглядела бы как забытая правилом.
- Требование: [Что делаем](../issues/553-законченные-session-в-sidebar-и-archive.md#что-делаем)
- Риски и пробелы test-ов: каждую причину проверяет `test/unit/finished-sessions.test.tsx`. Session, которую держит пауза Project-а, причины не называет: main её не сообщает.

## 4. Кого берёт «Archive all»

Code: `src/main/layout/archive.ts:649-653` · key lines: 651

```ts
    return this.deps.store.get(projectId).layout.nodes.flatMap((node): ArchiveCandidate[] => {
      const sessionId = sessionOf(node)
      if (sessionId === null || !archivedByHand(node, alive) || this.deps.messageWaits?.(projectId, node.id) === true) return []
      return [{ id: node.id, sessionId, rule: 'idle' }]
    })
```

- Что делает: отдаёт всех, кого человек может убрать сам, без порога, кроме Node-а, в очереди которого после перезапуска ждёт сообщение.
- Почему здесь: какие Session-ы живы и чья очередь ждёт, знает main; `src/main/layout/archive.ts` назван в Ticket-е.
- Без него: одно нажатие потеряло бы сообщения, которые человек уже отправил.
- Требование: [Что делаем](../issues/553-законченные-session-в-sidebar-и-archive.md#что-делаем)
- Риски и пробелы test-ов: Keep, закрепление, живые, очередь и сбой списка worktree проверены в `test/contract/layout-archive.test.ts`, связь с очередями настоящего main — в `test/contract/main-archive-wiring.test.ts`. Более старый worfy на Linked machine не знает `all` и ответит по обычному правилу.

## 5. Один шаг и свой Undo

Code: `src/renderer/canvas/archive-now.ts:48-52` · key lines: 49, 52

```ts
  const before = history.latest
  const problem = await applyRecorded(projectId, { op: 'archive', batch, nodes }, channel)
  if (problem !== undefined) return problem
  const step = history.latest
  showArchived({ projectId, batch, count: nodes.length }, () => (step === undefined || step === before ? Promise.resolve(false as const) : history.undoStep(step)))
```

- Что делает: архивирует одной операцией и отдаёт toast-у отмену именно этого шага истории.
- Почему здесь: «Archive finished sessions now» уже отправляет такой шаг из этого файла.
- Без него: Undo в toast-е вернул бы Session-ы, а их шаг остался бы в истории, и следующее ⌘Z ушло бы впустую.
- Требование: [Что делаем](../issues/553-законченные-session-в-sidebar-и-archive.md#что-делаем)
- Риски и пробелы test-ов: если шаг устарел или вытеснен из истории, Undo просит main вернуть партию; проверено для шага, который изменил другой экран. Если в Undo отказано, шаг остаётся для ⌘Z: test в `test/unit/finished-sessions.test.tsx`.

## 6. Новая Session сразу открывается

Code: `src/renderer/session/new-session.ts:21-30` · key lines: 22, 24, 26, 27, 28

```ts
export async function startNewSession({ projectId, vendor, kind }: NewSession): Promise<string | undefined> {
  const from = focusedLayer()
  const result = await invoke('sessions.new', { projectId, ...(vendor === undefined ? {} : { vendor }), ...(kind === undefined ? {} : { kind }) })
  if (!result.ok) return result.error
  const open = projectsNow()
  if ((open !== undefined && open.activeId !== projectId) || isLeaving(projectId)) return undefined
  askFieldFocus(result.value.nodeId, from)
  openSession({ nodeId: result.value.nodeId, projectId })
  return undefined
}
```

- Что делает: отказ возвращает словами и вид не трогает; иначе просит фокус для поля новой Session и показывает её. `from` — слой, из которого её просили: диалог, открытый позже, фокус сохраняет.
- Почему здесь: sidebar и Command palette раньше делали это каждый по-своему, и «New session» уводила на Canvas.
- Без него: до первого сообщения оставался двойной щелчок по карточке.
- Требование: [Что делаем](../issues/553-законченные-session-в-sidebar-и-archive.md#что-делаем)
- Риски и пробелы test-ов: фокус проверен на поле отдельно от всего окна; целый путь смотрит e2e через `toNewSessionNode`, локально он не запускался.

## 7. Только что законченная Session стоит первой

Code: `src/renderer/claude-home/useClaudeHome.ts:293-295` · key lines: 294, 295

```ts
  const running = new Set(result.value.live.map((session) => session.sessionId))
  const ended = entry.live?.some((session) => !running.has(session.sessionId)) === true
  if (fresh.length > 0 || changed.length > 0 || ended) void refreshAll(root)
```

- Что делает: когда Session выходит из списка живых, окно читает историю Project-а ещё раз.
- Почему здесь: здесь окно решает, когда перечитать историю, и это одно место для всех, кто её показывает.
- Без него: Session трёхдневной давности, которую продолжили и закончили, стояла бы последней со словами «3 days ago».
- Требование: [Что делаем](../issues/553-законченные-session-в-sidebar-и-archive.md#что-делаем)
- Риски и пробелы test-ов: Codex не называет живых Session-ов, и их время догоняет до 30 с.

## 8. Как проверено

- `pnpm test` по файлам затронутых модулей и стилей: exit 0; `types.sh` и eslint по изменённым файлам: exit 0.
- Пятнадцать мутантов новых правил красные; один сначала выжил, для него добавлен test с Codex thread-ом.
- Снимки раздела от 220 до 320 px в обеих темах: при 240 px заголовок и кнопки видны целиком; окно Electron и e2e не запускались.

## Проверить себя

1. Почему «Archive all» оставляет Session с ждущим сообщением, а кнопка на её строке убирает?
   - Ответ: кнопка на строке названа именем одной Session, а общее нажатие не говорит человеку, чьё сообщение пропадёт.
   - Строки: `src/main/layout/archive.ts:649-653`
2. Почему ⌘Z одной команды раскладки задерживал архив сразу всех Session-ов?
   - Ответ: отмена двигала каждый Node без пометки `arrange`, и main ставил каждому свежее касание.
   - Строки: `src/renderer/canvas/history.ts:668-670`
