# Code story — worfy-polish 422: Ручная привязка Session к Ticket переживает /clear

Kind: pr · Epic: worfy-polish · Ticket: 422 · PR: - · Language: ru

## 1. Что было не так

Человек привязал Session Node к Ticket-у и набрал `/clear`. Node остался, а id беседы стал новым. Binding хранится под id беседы,
поэтому Node без предупреждения оказывался непривязанным.

- Требование: [Что происходит](../issues/422-manual-binding-survives-clear.md#что-происходит)

## 2. Момент, когда на Node начинается другая беседа

Code: `src/main/agent/node-sessions.ts:927-932` · key lines: 929, 931

```ts
      if (run.sdkSessionId !== event.sdkSessionId) {
        // Before the Node names the new conversation, so it is never seen, or left by a crash, without its Binding.
        if (run.sdkSessionId !== null) this.carryBinding(run, run.sdkSessionId, event.sdkSessionId)
        run.sdkSessionId = event.sdkSessionId
        this.patch(run, { sessionId: event.sdkSessionId })
      }
```

- Что делает: если у Node уже была беседа и её id сменился, сначала переносит Binding, потом пишет новый id в Node.
- Почему здесь: ticket называет `apply` в `node-sessions.ts`: здесь новый id попадает в Node.
- Без него: Binding остаётся только под старым id, и Node не привязан.
- Требование: [Что делаем](../issues/422-manual-binding-survives-clear.md#что-делаем)
- Риски и пробелы test-ов: `/clear` играет fake agent; настоящий Claude Code не запускался.

## 3. Что именно копируется

Code: `src/main/layout/bindings.ts:84-89` · key lines: 85, 87, 88

```ts
  carryManual(projectId: string, from: string, to: string): ManualBindings {
    const manualOf = (sessionId: string) => this.bindings(projectId).find((binding) => sameAgent(binding, { sessionId, agentId: null }) && !isLaunchBinding(binding))
    const manual = manualOf(from)
    if (manual === undefined || manualOf(to) !== undefined) return this.get(projectId)
    return this.set(projectId, { sessionId: to, agentId: null }, manual.target)
  }
```

- Что делает: ищет ручной Binding самой Session, без Subagent-ов и без launch, и записывает его под новым id. Старая запись остаётся. Если у новой беседы уже есть свой ручной Binding, ничего не меняет.
- Почему здесь: ticket называет `bindings.ts`; решение переносить только ручной Binding записано в ticket-е.
- Без него: пришлось бы переносить всё, и Session, занятая другим делом, осталась бы на Ticket-е прежней беседы.
- Требование: [Решение](../issues/422-manual-binding-survives-clear.md#решение-orchestrator-2026-12-25-владелец-может-изменить)
- Риски и пробелы test-ов: каждый `/clear` привязанного Node добавляет запись в `bindings.json`; старые записи никто не чистит, как и раньше.

## 4. Отказ записи не останавливает Session

Code: `src/main/agent/node-sessions.ts:990-997` · key lines: 992, 995

```ts
  private carryBinding(run: Run, from: string, to: string): void {
    try {
      this.deps.bindings?.carryManual(run.projectId, from, to)
    } catch (error) {
      // The Session goes on; only the Node's new conversation is not bound.
      console.warn(`[sessions] could not keep the manual Binding of ${run.nodeId} for its new conversation`, error)
    }
  }
```

- Что делает: ловит ошибку записи `bindings.json` и пишет в log Node и причину, без Ticket-а.
- Почему здесь: ticket требует, чтобы Session работала дальше, а отказ был виден в log-е без содержимого.
- Без него: ошибка прервала бы обработку события, и Node не получил бы id новой беседы.
- Требование: [Что делаем](../issues/422-manual-binding-survives-clear.md#что-делаем)
- Риски и пробелы test-ов: человеку в окне об отказе не сказано, только log.

## 5. Что сознательно не меняли

- Launch Binding не переносится: он говорит, для чего была начата прежняя беседа.
- Orchestrator не тронут: у него та же потеря, вопрос о ней записан в «Итог» ticket-а.
- Правила выбора Binding-а в `src/shared/binding/resolve.ts` прежние.

## 6. Как проверено

- Red test scan-а на базе: exit 1.
- Новые test-ы с `--repeats 9`: exit 0. 78 test-файлов затронутых модулей: exit 0. `pnpm typecheck`, `pnpm lint`: exit 0.
- 7 mutant-ов, все красные. gate fast не запускался: полный run делает CI. Настоящие Claude Code и Codex, e2e и Windows не проверялись.

## Проверить себя

### 1. Человек снял Binding после `/clear` и набрал `/clear` ещё раз. Под самым первым id запись ещё есть. Почему она не вернётся?
Ответ: копия берётся только с беседы, которая была на Node прямо перед этой, а у неё ручного Binding-а уже нет.
Строки: `src/main/agent/node-sessions.ts:927-932`

### 2. Почему Binding копируется до записи нового id в Node, а не после?
Ответ: иначе между двумя записями Node уже назван новой беседой, но не привязан. Падение в этот момент потеряло бы Binding, а читатель Layout увидел бы Node без него.
Строки: `src/main/agent/node-sessions.ts:927-932`

### 3. Session запустил «Ship ticket», и человек набрал `/clear`. К чему привязана новая беседа?
Ответ: пока ни к чему. Launch Binding не копируется, и новую беседу привяжут её собственные действия, например claim или branch.
Строки: `src/main/layout/bindings.ts:84-89`
