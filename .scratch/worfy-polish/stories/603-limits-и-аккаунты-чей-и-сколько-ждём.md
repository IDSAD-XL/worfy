# Code story — worfy-polish 603: Limits и аккаунты: чей аккаунт спрашиваем и сколько ждём

Kind: pr · Epic: worfy-polish · Ticket: 603 · PR: - · Language: ru

## 1. Что было не так

После отказа без точного окна run мог днями ждать недели Opus, хотя его Session работает на Sonnet. А когда ни одно окно не числилось отказавшим, он сутки повторял попытки и останавливался, хотя сброс был известен.
Кроме того, пробуждение Orchestrator-а смотрело Limits аккаунта Project-а, время ожидания с Linked machine шло в её поясе, а два окна могли записать новый аккаунт до конца старых Session-ов.

- Требование: [Что строить](../issues/603-limits-и-аккаунты-чей-и-сколько-ждём.md#что-строить)

## 2. Какие окна касаются Session

Code: `src/shared/agent/limits.ts:151-155` · key lines: 154

```ts
export function usesWindow(id: string, model: string | null): boolean {
  const family = familyIn(id)
  const running = model === null ? null : familyIn(model)
  return family === null || running === null || family === running
}
```

- Что делает: отвечает, расходует ли Session на этой модели данное окно. Неделя Opus не касается Session на Sonnet; окно без имени модели и неизвестная модель считаются всегда.
- Почему здесь: Ticket называет `src/shared/agent/limits.ts` среди файлов и запрещает ждать окно модели, на которой Session не работает.
- Без него: ожидание идёт до сброса чужой недели, иногда несколько дней.
- Требование: [Что строить](../issues/603-limits-и-аккаунты-чей-и-сколько-ждём.md#что-строить)
- Риски и пробелы test-ов: семейства моделей перечислены словами; новое семейство без строки в списке считается неизвестным, и его неделя ждётся как раньше. Subagent на другой модели не учитывается.

## 3. Ближайший сброс, когда отказавшее окно не известно

Code: `src/shared/autopilot/resume-at.ts:164-172` · key lines: 168

```ts
function nextUnsureReset(limits: LimitsState, now: number, refusedAt: number): KnownReset | null {
  let next: KnownReset | null = null
  for (const [window, state] of Object.entries(limits.windows)) {
    const { resetsAt } = state
    if (resetsAt === null || toMs(resetsAt) <= now || !mayRefuse(state, refusedAt)) continue
    if (next === null || toMs(resetsAt) < next.resetsAt) next = { resetsAt: toMs(resetsAt), window }
  }
  return next
}
```

- Что делает: находит ближайший сброс среди окон, которые ещё могут отказывать (`mayRefuse`): статуса нет, а доля получена до отказа или нарисована status line. Окно, о месте в котором после отказа сообщил сам агент или запрос usage, не берётся.
- Почему здесь: Ticket называет этот файл и просит решить оба случая одной функцией; её вызывает `resumeAt`.
- Без него: попытки каждые 30 минут до 24 часов, хотя сброс 5-часового окна известен.
- Требование: [Что строить](../issues/603-limits-и-аккаунты-чей-и-сколько-ждём.md#что-строить)
- Риски и пробелы test-ов: доля из status line считается сомнительной всегда, даже свежая: терминал рисует числа своего последнего ответа.

## 4. Сколько ждать при сомнении

Code: `src/shared/autopilot/resume-at.ts:194-198` · key lines: 197

```ts
  if (known === null && again) {
    // Past the deadline only once the tries until then were refused: they may go through, and that reset may be days away.
    const unsure = nextUnsureReset(limits, now, triedAt)
    if (unsure !== null && (now >= deadline || unsure.resetsAt + RESUME_MARGIN_MS <= deadline)) known = unsure
  }
```

- Что делает: после попытки ждёт такого сброса, если он в пределах 24 часов от первого отказа. Дальний сброс берётся, только когда попытки до этого срока отклонены.
- Почему здесь: Ticket требует, чтобы работа не стояла днями; `resumeAt` уже держит срок в 24 часа.
- Без него: доля недельного окна, полученная до отказа, остановила бы работу на дни сразу после первой попытки.
- Требование: [Что строить](../issues/603-limits-и-аккаунты-чей-и-сколько-ждём.md#что-строить)
- Риски и пробелы test-ов: без Auto-continue дальнего сброса run не ждёт и останавливается, как раньше. Настоящий отказ Claude Code не проверен.

## 5. Окна Claude не говорят об отказе Codex

Code: `src/main/autopilot/limits-wait.ts:368-371` · key lines: 369

```ts
  private waitingState(): LimitsState {
    if (listsWindows(this.vendor())) return emptyLimits()
    return this.deps.waiting?.(this.projectId).snapshot() ?? this.deps.state(this.projectId)
  }
```

- Что делает: отдаёт ожиданию окна, по которым его считать. В хранилище лежат окна одного Claude, поэтому для Session другого Vendor-а здесь пусто: ожидание идёт по тому, что назвал сам отказ, а без этого — попытки каждые 30 минут.
- Почему здесь: через это место читают Limits все три ожидания: run Autopilot-а, Auto-continue Orchestrator-а и Session на Canvas.
- Без него: исчерпанная неделя Claude останавливает run на Codex сразу или держит его до своего сброса.
- Требование: [Что строить](../issues/603-limits-и-аккаунты-чей-и-сколько-ждём.md#что-строить)
- Риски и пробелы test-ов: проверено на fake Codex; настоящий отказ Codex не проверен.

## 6. Чьи Limits решают пробуждение

Code: `src/main/assistant/actions/closed-list.ts:208-213` · key lines: 210

```ts
    if (request.action === 'wake-orchestrator') {
      if (session.backgroundTasks().length > 0 || this.deps.continuing?.(item.projectId) === true) return refuse('busy')
      if (!limitsCheck(this.deps.limits(item.subject.id), 'on-demand', now).ok) return refuse('limits')
      if (request.by !== 'user' && this.wakesWithinDay(item.subject.id, now) >= WAKES_PER_DAY) return refuse('cap')
      return verdict
    }
```

- Что делает: спрашивает Limits по Session, а не по Project-у; приложение отдаёт окна аккаунта, под которым она запущена.
- Почему здесь: Ticket называет это место.
- Без него: после смены аккаунта Orchestrator не будят из-за чужого окна или будят при исчерпанном своём.
- Требование: [Что строить](../issues/603-limits-и-аккаунты-чей-и-сколько-ждём.md#что-строить)
- Риски и пробелы test-ов: у Orchestrator-а на Codex проверяются по-прежнему Limits Claude. Отказавшая неделя любой модели по-прежнему держит пробуждение.

## 7. Время в notice по часам окна

Code: `src/shared/agent/quoting-notices.ts:44-48` · key lines: 47

```ts
export function shownNotice({ text, quotes, time, at }: Pick<Notice, 'text' | 'quotes' | 'time' | 'at'>): string {
  if (quotes === true) return visible(text)
  const from = time === undefined ? 0 : text.lastIndexOf(time.words)
  return time === undefined || from <= 0 ? text : text.slice(0, from) + clockText(time.at, at ?? time.at) + text.slice(from + time.words.length)
}
```

- Что делает: ставит на место слов о времени тот же момент по часам этого окна. Без числа или без этих слов в тексте показывает текст как есть.
- Почему здесь: Ticket просит передавать время числом и форматировать в окне; через эту функцию уже идут строка transcript-а, find и поиск по Canvas.
- Без него: в окне на другом компьютере время ожидания стоит в поясе Linked machine.
- Требование: [Что строить](../issues/603-limits-и-аккаунты-чей-и-сколько-ждём.md#что-строить)
- Риски и пробелы test-ов: старая сборка показывает прежнюю строку. Настоящий Link между двумя поясами не проверен.

## 8. Два окна меняют аккаунт одновременно

Code: `src/main/projects/accounts.ts:192-195` · key lines: 193

```ts
    do {
      await this.ending.get(project.id)
      if (await this.deps.autopilotRuns(project.id)) return { status: 'autopilot' }
    } while (this.ending.has(project.id))
```

- Что делает: перед записью ждёт Session-ы, которые остановило другое окно, и после ожидания снова спрашивает про run.
- Почему здесь: Ticket называет этот файл; ниже идёт сама запись.
- Без него: второе окно видит пустой список Session-ов и пишет аккаунт, пока старые ещё завершаются.
- Требование: [Что строить](../issues/603-limits-и-аккаунты-чей-и-сколько-ждём.md#что-строить)
- Риски и пробелы test-ов: если окна выбрали разные аккаунты, остаётся записанный последним.

## 9. Что сознательно не меняли

Пороги Project-а, budget и Schedules эти правила не читают и не меняют. Время строкой осталось в ответе Assistant-а об отказе и в Terminal AI: Ticket их не называет.

## 10. Как проверено

- Новые test-ы красные на прежнем коде: 14 failed, 204 passed; test-ы после review — 19 failed, 460 passed.
- 18 mutant-ов первого раунда и 22 после review, каждый красный.
- Test-ы, которые импортируют изменённые модули, и все contract test-ы про Autopilot: exit 0.
- Проверка типов и eslint изменённых файлов: exit 0.
- Не запускались e2e, окно приложения, Windows, настоящий отказ Claude Code и gate целиком.

## Проверить себя

### 1. Почему сброс недельного окна без статуса не ждут сразу после первой попытки?
Ответ: его доля могла быть получена до отказа, а сброс бывает через дни; попытки до 24 часов дают работе продолжиться раньше.
Строки: `src/shared/autopilot/resume-at.ts:194-198`

### 2. Что увидит в строке ожидания Linked machine со старой сборкой?
Ответ: прежнюю строку со временем того компьютера, где идёт Session: число такая сборка отбрасывает и показывает текст.
Строки: `src/shared/agent/quoting-notices.ts:44-48`

### 3. Почему ждать завершающихся Session-ов нужно ещё раз, прямо перед записью аккаунта?
Ответ: первое ожидание оба окна проходят, пока ничего не завершается; Session-ы одно из них закрывает позже, и второе видит пустой список.
Строки: `src/main/projects/accounts.ts:192-195`
