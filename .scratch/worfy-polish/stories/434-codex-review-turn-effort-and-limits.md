# Code story — worfy-polish 434: Codex: после `/review` Session живёт дальше, `max` сохраняется, Limits и effort показаны верно

Kind: pr · Epic: worfy-polish · Ticket: 434 · PR: - · Language: ru

## 1. Что было не так

После `/review` Session на Codex оставалась «busy»: `turn/started` называл один ход, `turn/completed` другой, и worfy ждала конца
хода, который не придёт. Выбранный effort `max` стирался при перезапуске, лимит отдельной модели заменял окна Codex, а effort из
`config.toml` заголовок не показывал.

- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)

## 2. Ход внутри review — это сам review

Code: `src/main/vendors/codex/items.ts:367-374` · key lines: 371, 372

```ts
      case 'turn/started': {
        const { id, rootTurnId } = notification.params.turn
        this.startedTurns.add(id)
        if (typeof rootTurnId === 'string' && rootTurnId !== id) {
          this.lastRooted = { id, root: rootTurnId }
          if (rootTurnId === this.review) this.innerTurns.set(id, rootTurnId)
        }
        return [this.init()]
```

- Что делает: пока идёт review, запоминает ход, у которого `rootTurnId` — ход review. `turnOf` потом отвечает за него ходом review. Последний ход с чужим корнем запоминается и тогда, когда review ещё не назван: `reviewStarted` потом признаёт его внутренним.
- Почему здесь: ticket ссылается на живую запись `review.jsonl`: ответ `review/start` и `turn/completed` называют один ход, `turn/started` другой. `items.ts` назван среди файлов ticket-а.
- Без него: Session запоминает внутренний ход, и конец review его не снимает.
- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: порядок событий взят из одной записи Codex 0.166.0. Настоящий Codex не запускался.

## 3. У review один конец, и поздний конец не трогает следующий ход

Code: `src/main/vendors/codex/items.ts:522-528` · key lines: 523, 524, 527

```ts
  private completed(turn: Turn): AgentEvent[] {
    const id = this.turnOf(turn.id)
    if (this.reviewOver(turn.id)) return []
    // The recorded Codex completes the review's own turn, never the inner one. Were the inner one to end first, the
    // review is over with it, and the `turn/completed` of its own turn gives nothing more.
    if (turn.id !== id) this.ended.add(id)
    else if (this.ended.delete(id)) return []
```

- Что делает: `turn/completed` внутреннего хода после конца review ничего не даёт. Если он пришёл раньше, review закончен, и конец самого review уже ничего не добавит.
- Почему здесь: ticket требует, чтобы поздний `turn/completed` прежнего хода не снимал новый.
- Без него: поздний конец дал бы второй `result`, и Session стала бы idle посреди следующего хода.
- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в записи внутренний ход не завершается вовсе, поэтому оба порядка проверены только на составленных событиях.

## 4. Внутренний ход, который начался после конца review

Code: `src/main/vendors/codex/items.ts:294-297` · key lines: 295, 296

```ts
  lateInner({ id, rootTurnId }: Turn): boolean {
    if (typeof rootTurnId !== 'string' || rootTurnId === id || rootTurnId === this.review || !this.reviews.has(rootTurnId)) return false
    this.innerTurns.set(id, rootTurnId)
    return true
```

- Что делает: узнаёт ход, корень которого — законченный review, и запоминает его за этим review. Session такой `turn/started` пропускает, если сама не начинала ход.
- Почему здесь: замечание ревью PR-а: Interrupt сразу после `/review` заканчивает review раньше, чем начнётся внутренний ход.
- Без него: Session ждёт конца хода, которого не будет, а следующее сообщение уходит в `turn/steer` и теряется.
- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: такого порядка в живых записях нет, он составлен в script-е фейка.

## 5. `max` — уровень Codex

Code: `src/main/vendors/codex/capabilities.ts:74-74` · key lines: 74

```ts
const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
```

- Что делает: `codexSettings` больше не превращает `max` в default, а в списке уровней он стоит после `xhigh`.
- Почему здесь: решение записано в ticket-е: Codex сам называет `max` у всех восьми моделей записи `account.jsonl`.
- Без него: сохранённый `max` пропадает при каждом старте Session.
- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: у Orchestrator-а смена Vendor-а по-прежнему сбрасывает любой effort, это отдельное правило.

## 6. Обновление лимитов сливается с последним чтением

Code: `src/main/vendors/codex/limits.ts:85-91` · key lines: 89, 91

```ts
function mergedWindows(known: readonly LimitWindow[], updated: readonly LimitWindow[]): LimitWindow[] {
  return (['primary', 'secondary'] as const).flatMap((id): LimitWindow[] => {
    const before = known.find((window) => window.id === id)
    const now = updated.find((window) => window.id === id)
    if (now === undefined) return before === undefined ? [] : [before]
    const windowMinutes = now.windowMinutes ?? before?.windowMinutes ?? null
    return [{ ...now, windowMinutes, label: codexWindowLabel(windowMinutes, id), resetsAt: now.resetsAt ?? before?.resetsAt ?? null }]
```

- Что делает: окно, которого в обновлении нет, остаётся прежним; длина и время сброса, которых нет, тоже.
- Почему здесь: так велит протокол Codex (`AccountRateLimitsUpdatedNotification.ts`), на него ссылается ticket.
- Без него: обновление с одним окном стёрло бы второе из панели Limits.
- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: неполного обновления в живых записях нет, test-ы составлены по описанию протокола.

## 7. Чужой `limitId` не меняет ничего

Code: `src/main/vendors/codex/session.ts:490-491` · key lines: 490

```ts
    const event = codexLimitsEvent(params, Date.now(), this.lastWindows())
    if (event === null) return
```

- Что делает: берёт окна, которые worfy прочла последними, и сливает с ними обновление. Для чужого `limitId` ответ null, и событие не уходит.
- Почему здесь: ticket требует, чтобы чужой `limitId` не менял окна Codex, панель и бюджет Autopilot.
- Без него: лимит отдельной модели с 0 % прятал бы почти исчерпанные окна плана.
- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в живых записях есть только `limitId` `codex`, чужой составлен.

## 8. Окна прежнего аккаунта после выхода

Code: `src/main/vendors/codex/session.ts:479-480` · key lines: 480

```ts
  private lastWindows(): readonly LimitWindow[] {
    return this.knownLimits === undefined ? this.limitWindows : (this.knownLimits() ?? [])
```

- Что делает: берёт окна приложения, а когда приложение их забыло, не берёт никаких. Свои окна Session использует, только если приложение их не даёт вовсе.
- Почему здесь: замечание ревью PR-а: после выхода из Codex старые окна Session относятся к прежнему аккаунту.
- Без него: до следующего опроса панель показывала бы лимиты прежнего аккаунта.
- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: выход из Codex изображён забытыми окнами, настоящий вход и выход не проверялись.

## 9. Effort, который назвал сам thread

Code: `src/main/vendors/codex/session.ts:425-425` · key lines: 425

```ts
    this.threadEffort = resumed && this.opts.settings.effort !== null ? null : (response.reasoningEffort ?? null)
```

- Что делает: запоминает `reasoningEffort` ответа. Его показывает заголовок, пока уровень не выбран, и к нему возвращает «Default», если он есть у модели.
- Почему здесь: ticket называет `attach` местом, где ответ thread-а не читался. Исключение для Resume: ответ может назвать уровень прошлого хода.
- Без него: Codex идёт на `xhigh`, а заголовок пишет уровень модели по умолчанию.
- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в живых записях `reasoningEffort` везде null, значение `xhigh` подставлено в script фейка.

## 10. Уровень берётся, только если он есть у модели

Code: `src/main/vendors/codex/capabilities.ts:170-172` · key lines: 171

```ts
export function codexDefaultLevel(model: Model, threadEffort: string | null): string | null {
  const effort = threadEffort !== null && effortsOf(model).includes(threadEffort) ? threadEffort : model.defaultReasoningEffort
  return typeof effort === 'string' && effort !== '' ? effort : null
```

- Что делает: отвечает уровнем thread-а, если модель его называет, иначе уровнем модели по умолчанию.
- Почему здесь: замечание ревью PR-а: `ultra` из `config.toml` уходил в `turn/start` модели, у которой его нет.
- Без него: ход просит уровень, которого модель не знает.
- Требование: [Что происходит и что делаем](../issues/434-codex-review-turn-effort-and-limits.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: как Codex сам поступает с таким уровнем до первого выбора, не записано.

## 11. Что сознательно не меняли

- `takeVendor` в `src/main/agent/orchestrator.ts`: смена Vendor-а сбрасывает model и effort целиком, так написано в `sessions.md`.
- Отдельный лимит модели нигде не показан: ticket просит только не портить окна Codex.

## 12. Как проверено

- На исходниках базы изменённые test-ы: exit 1, красных 21. С исправлением и `--repeats 9`: exit 0.
- Все test-файлы Codex, Limits и Session view: exit 0. `pnpm typecheck`, `pnpm lint`: exit 0.
- 22 mutant-а первого круга и 11 второго, все красные. gate fast, e2e, Windows и настоящий Codex не запускались.

## Проверить себя

### 1. Review закончен, идёт следующий ход, и тут приходит `turn/completed` внутреннего хода. Что увидит Session?
Ответ: ничего. Внутренний ход принадлежит review, который уже дал `result`, поэтому событие отбрасывается.
Строки: `src/main/vendors/codex/items.ts:522-528`

### 2. Пришло обновление только с 5-часовым окном. Что станет с недельным?
Ответ: останется таким, каким его прочли последним: у обновления нет слова о нём, а не слово, что его нет.
Строки: `src/main/vendors/codex/limits.ts:85-91`

### 3. Session продолжена через Resume с выбранным `high`, thread ответил `high`. Почему «Default» не вернёт к `high`?
Ответ: ответ может быть прежним выбором, а не `config.toml`, поэтому уровень thread-а в этом случае не берётся, и «Default» — уровень модели.
Строки: `src/main/vendors/codex/session.ts:425-425`
