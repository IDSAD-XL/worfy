# Code story — worfy-polish 423: Ручная привязка Orchestrator-а к Ticket переживает /clear, а меню снимает привязку той беседы, что на Node сейчас

Kind: pr · Epic: worfy-polish · Ticket: 423 · PR: - · Language: ru

## 1. Что было не так

Binding хранится под id беседы. `/clear` в Orchestrator-е начинал другую беседу на том же Node, и ручной Binding терялся. А меню
Node помнило id с момента открытия, поэтому «Remove binding» после `/clear` снимал Binding прежней беседы.

- Требование: [Что происходит](../issues/423-orchestrator-binding-survives-clear.md#что-происходит)

## 2. Чем `/clear` отличается от Session, начатой заново

Code: `src/main/agent/orchestrator.ts:1002-1008` · key lines: 1002, 1005, 1007

```ts
        if (event.sdkSessionId !== entry.savedSessionId) {
          // `/clear`: a Session started anew has no saved id, or took the branch above. Before the Node names the new
          // conversation, so it is never seen, or left by a crash, without its Binding.
          if (entry.savedSessionId !== null) this.carryBinding(entry, entry.savedSessionId, event.sdkSessionId)
          entry.savedSessionId = event.sdkSessionId
          this.patch(entry, { sessionId: event.sdkSessionId, ...this.accountRecord(entry) })
        } else {
```

- Что делает: если у Node была сохранённая беседа и Session сообщила другой id, сначала копирует ручной Binding, потом пишет id в Node.
- Почему здесь: ticket называет `apply` в `orchestrator.ts` и просит обойтись без нового флага. «New Orchestrator Session» и смена Vendor-а или аккаунта уже забыли сохранённый id, а первый init следующей Wave уходит в ветку выше по `run.fresh`.
- Без него: Binding остаётся только под старым id, и Node не привязан.
- Требование: [Решение](../issues/423-orchestrator-binding-survives-clear.md#решение-orchestrator-2026-12-25-владелец-может-изменить)
- Риски и пробелы test-ов: `/clear` играет fake agent; настоящие Claude Code и Codex не запускались.

## 3. Отказ записи не останавливает Orchestrator

Code: `src/main/agent/orchestrator.ts:1271-1278` · key lines: 1273, 1276

```ts
  private carryBinding(entry: Entry, from: string, to: string): void {
    try {
      this.deps.bindings?.carryManual(entry.projectId, from, to)
    } catch (error) {
      // The Session goes on; only the Node's new conversation is not bound.
      console.warn(`[orchestrator] could not keep the manual Binding of ${entry.nodeId} for its new conversation`, error)
    }
  }
```

- Что делает: зовёт `carryManual` ticket-а 422, ловит ошибку записи и пишет в log Node и причину, без Ticket-а.
- Почему здесь: ticket требует тот же `carryManual` и строку в log-е без Ticket-а при отказе.
- Без него: ошибка прервала бы обработку события, и Node не получил бы id новой беседы.
- Требование: [Что делаем](../issues/423-orchestrator-binding-survives-clear.md#что-делаем)
- Риски и пробелы test-ов: человеку в окне об отказе не сказано, только log.

## 4. Меню берёт беседу из Node в момент клика

Code: `src/renderer/canvas/overlays/BindingDrop.tsx:193-197` · key lines: 193, 195, 197

```tsx
            const node = flow.getNode(menu.nodeId)
            // A Node that has left the Canvas names no other conversation.
            const agent = node ? agentOfNode(node)?.agent : menu.agent
            setMenu(null)
            if (agent === undefined) return
```

- Что делает: спрашивает у Canvas, какую беседу Node показывает сейчас. Node без беседы — не снимает ничего. Node ушёл с Canvas — берёт беседу, для которой меню открыли.
- Почему здесь: ticket называет `BindingDrop.tsx` и момент клика.
- Без него: после `/clear` снималась бы запись прежней беседы, а Node оставался бы привязан.
- Требование: [Что делаем](../issues/423-orchestrator-binding-survives-clear.md#что-делаем)
- Риски и пробелы test-ов: test меняет данные Node сам; в окне приложения с настоящим `/clear` не проверялось.

## 5. Что сознательно не меняли

- Launch Binding и Binding-и Subagent-ов не переносятся, как в ticket-е 422.
- Беседа, которую нельзя продолжить (transcript удалён), заменяется новой Session без Binding-а, как и раньше.

## 6. Как проверено

- Новые test-ы без исправления: exit 1; с ним и с `--repeats 9`: exit 0.
- 148 test-файлов, которые грузят изменённые модули: exit 0. `pnpm typecheck`, `pnpm lint`: exit 0.
- 9 mutant-ов, все красные. gate fast красный (exit 2) на двух test-ах вне этой правки: `harness/bin/tests/plugin-neutral.test.sh` красный и отдельно, из-за номера ticket-а в комментарии `harness/hooks/tests/rules-hooks.test.sh:1645`, который пришёл с базой (371); `test/unit/e2e-no-spawn-on-load.test.ts` не уложился в 60 s под нагрузкой, отдельно exit 0. Настоящие Claude Code и Codex, e2e и Windows не проверялись.

## Проверить себя

### 1. Autopilot начал следующую Wave. Сохранённый id прежней беседы ещё не забыт. Почему её Binding не перейдёт к новой?
Ответ: первый init такой Session идёт в другую ветку, по `run.fresh`, а копия делается только там, где Session уже шла.
Строки: `src/main/agent/orchestrator.ts:1002-1008`

### 2. Почему Binding копируется до записи нового id в Node, а не после?
Ответ: иначе между двумя записями Node уже назван новой беседой, но не привязан, и падение в этот момент потеряло бы Binding.
Строки: `src/main/agent/orchestrator.ts:1002-1008`

### 3. Меню открыто на Node Subagent-а, Subagent закончился, и Node исчез. Что снимет «Remove binding»?
Ответ: Binding того агента, для которого меню открыли: исчезнувший Node не называет другой беседы.
Строки: `src/renderer/canvas/overlays/BindingDrop.tsx:193-197`
