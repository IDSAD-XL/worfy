# Code story — worfy-polish 576: Устаревшая запись о лимите не затирает верную

Kind: pr · Epic: worfy-polish · Ticket: 576 · PR: - · Language: ru

## 1. Что было не так

Файл status line мог прийти позже верной записи, а говорить о прошлом окне. `mergeLimits` сравнивал только время получения и ставил его поверх.
Limits bar показывал `unknown`, а Autopilot не видел доли и мог пройти порог.

- Требование: [Что случилось](../issues/576-old-limit-record-does-not-hide-the-right-one.md#что-случилось)

## 2. Какая запись говорит о прошлом

Code: `src/shared/agent/limits.ts:358-363` · key lines: 360, 362

```ts
function ofAnEarlierWindow(known: LimitWindowState, next: LimitWindowState): boolean {
  const live = LIVE_SOURCES.includes(next.source)
  if (!live && !beganSince(known, next) && known.liftedUntil !== undefined && known.liftedUntil > next.receivedAt) return true
  if (known.resetsAt === null || next.resetsAt === null || known.resetsAt * 1000 <= next.receivedAt) return false
  return next.resetsAt * 1000 <= next.receivedAt || (!live && known.resetsAt - next.resetsAt > SAME_WINDOW_RESET_GAP_S)
}
```

- Что делает: отвечает, что запись, хотя и пришла позже, говорит о времени до известной. Для любого источника это сброс, прошедший к моменту получения. Для status line ещё и сброс больше чем на час раньше известного, или любые числа, пока длился бы снятый отказ.
- Почему здесь: Ticket называет `mergeLimits` в этом файле, а он один для всех источников.
- Без него: старая доля или `unknown` встаёт поверх верного числа, и порог не держит.
- Требование: [Что делаем](../issues/576-old-limit-record-does-not-hide-the-right-one.md#что-делаем)
- Риски и пробелы test-ов: если окно сменилось на окно с более ранним сбросом, а отказа не было, верные числа терминала отбрасываются; их приносит только usage request, и старый терминал может снова их затереть.

## 3. До какого времени длился бы снятый отказ

Code: `src/shared/agent/limits.ts:375-379` · key lines: 377

```ts
function keepLift(known: LimitWindowState | undefined, next: LimitWindowState): LimitWindowState {
  if (known === undefined || next.status === 'rejected' || beganSince(known, next)) return next
  const until = known.status === 'rejected' ? refusedUntil(known) : known.liftedUntil
  return until === undefined || until <= next.receivedAt ? next : { ...next, liftedUntil: until }
}
```

- Что делает: у окна, отказ которого сняли раньше срока, запоминает этот срок. Новое окно и новый отказ его стирают.
- Почему здесь: в самой записи терминала нет признака, что её числа старше снятия; срок отказа — единственное, что известно.
- Без него: терминал снова рисует полное окно, и Schedules с Autopilot-ом стоят до старого сброса.
- Требование: [Что получает человек](../issues/576-old-limit-record-does-not-hide-the-right-one.md#что-получает-человек)
- Риски и пробелы test-ов: настоящий терминал с такой записью не проверен.

## 4. Когда окно и правда новое

Code: `src/shared/agent/limits.ts:369-372` · key lines: 371

```ts
function beganSince(known: LimitWindowState, next: LimitWindowState): boolean {
  if (known.resetsAt === null || next.resetsAt === null) return false
  return next.resetsAt - Math.max(known.resetsAt, (known.liftedUntil ?? 0) / 1000) > SAME_WINDOW_RESET_GAP_S
}
```

- Что делает: новым считает окно, сброс которого больше чем на час позже и известного, и того, до которого длился бы снятый отказ.
- Почему здесь: снятие отказа может назвать более ранний сброс, и тогда числа отказа выглядят как следующее окно.
- Без него: старый терминал возвращает «100 %», а с ними ожидание Autopilot-а и пропуск даты Schedule-ом.
- Требование: [Что получает человек](../issues/576-old-limit-record-does-not-hide-the-right-one.md#что-получает-человек)
- Риски и пробелы test-ов: новое окно, сброс которого раньше прежнего, status line не покажет; его приносит usage request.

## 5. Как проверено

- `test/unit/limits.test.ts`, `test/unit/schedule-limits.test.ts`, `test/contract/limits.test.ts`: на прежнем коде 12 failed из 123, с исправлением все passed.
- 262 test-файла, где назван изменённый файл, и правила repository: 10415 passed, 71 skipped, 1 failed, exit 1: flaky `test/contract/agent-turn-read.test.ts` («pushes the turn again as its files grow»), который так же падает на коде main. Проверка типов и eslint изменённых файлов exit 0.
- 12 mutant-ов правила красные.
- Модель, 1500 случайных последовательностей на случай: число завышено 0,59 % времени, если новый сброс позже прежнего, и 0,68 %, если раньше. До Ticket-ов 19,85 % и 19,42 %.
- Не запускались e2e, окно приложения, Windows и gate целиком.

## Проверить себя

### 1. Почему запись с прошедшим сбросом отбрасывается, только пока сброс известного окна впереди?
Ответ: когда и известное окно кончилось, верного числа о нынешнем нет ни там, ни там, и терять нечего.
Строки: `src/shared/agent/limits.ts:358-363`

### 2. Почему после снятого отказа событие SDK меняет долю, а status line нет?
Ответ: событие SDK и usage request говорят о настоящем, а терминал повторяет числа своего последнего ответа, который мог быть до снятия.
Строки: `src/shared/agent/limits.ts:358-363`
