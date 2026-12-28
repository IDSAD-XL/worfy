# Code story — worfy-polish 534: Дни и числа верны: Work track по часам окна, Limits после сброса, местная дата

Kind: pr · Epic: worfy-polish · Ticket: 534 · PR: - · Language: ru

## 1. Что было не так

Окно присылало только начало периода, а конец и дни Machine считала по своему поясу. Если она стоит в другом поясе, вечер дня пропадал, а в месяце
дни не находили своих чисел. Полоса Limits после сброса держала старые 96 % как текущие. Дата готового Ticket была датой UTC, а числа у границы
читались как `1000K` или `60.0 s`.

- Требование: [Что получает человек](../issues/534-days-and-numbers-right.md#что-получает-человек)

## 2. Окно называет свой пояс

Code: `src/renderer/work-track/store.ts:82-87` · key lines: 86

```ts
export function periodOf(state: Pick<WorkTrackState, 'period' | 'day'>): Period {
  const day = anchorOf(state)
  const date = new Date(day)
  const start = state.period === 'day' ? day : state.period === 'week' ? addDays(day, -6) : new Date(date.getFullYear(), date.getMonth(), 1).getTime()
  return { kind: state.period, start: new Date(start).toISOString(), timeZone: machineTimeZone() }
}
```

- Что делает: кладёт в период пояс окна (IANA) рядом с началом. Так же делают chip-ы Limits на Canvas и Span panel.
- Почему здесь: ticket называет `periodOf`; начало периода считается тут же и по тем же часам.
- Без него: Machine не знает, где у человека полночь, и берёт свою.
- Требование: [Что делаем](../issues/534-days-and-numbers-right.md#что-делаем)
- Риски и пробелы test-ов: старая Machine поле не читает и считает по-своему, как раньше. Настоящий Link между двумя поясами не проверен.

## 3. Полночь в поясе периода

Code: `src/shared/work-track/lanes.ts:108-119` · key lines: 108, 117, 118

```ts
const zoneOf = ({ timeZone }: Period): string | undefined => (timeZone !== undefined && knownTimeZone(timeZone) ? timeZone : undefined)

/** The midnight of `zone` that is `months` and `days` after the day of `time`, through daylight saving changes. */
function midnightAfter(time: number, { months = 0, days = 0 }: { months?: number; days?: number }, zone: string | undefined): number {
  if (zone === undefined) {
    const date = new Date(time)
    return new Date(date.getFullYear(), date.getMonth() + months, date.getDate() + days).getTime()
  }
  // The wall clock of the zone, written as if it were UTC.
  const wall = new Date(time + offsetAt(zone, time))
  return momentOfWall(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() + months, wall.getUTCDate() + days), zone)
}
```

- Что делает: находит следующую полночь по стенным часам пояса, а не прибавлением 24 часов. Без пояса или с незнакомым поясом считает по своим часам.
- Почему здесь: ticket называет этот файл. Конец и дни периода все берут из `periodBounds` и `periodDays`, а они спрашивают эту функцию.
- Без него: конец Day в Киеве на Machine в Лос-Анджелесе приходился бы на 10 утра.
- Требование: [Что делаем](../issues/534-days-and-numbers-right.md#что-делаем)
- Риски и пробелы test-ов: смещения дают функции расписаний `offsetAt` и `momentOfWall`. Проверены 56 пар поясов на 14 периодах, включая перевод часов ровно в полночь.

## 4. Ответы двух поясов не смешиваются

Code: `src/shared/work-track/lanes.ts:128-129` · key lines: 129

```ts
/** What tells one period from another, for what is kept by period: two windows in different zones may start a Day at one moment and end it at two. */
export const periodKey = ({ kind, start, timeZone }: Period): string => [kind, start, timeZone ?? ''].join('\n')
```

- Что делает: различает периоды по виду, началу и поясу. Этим ключом пользуются слежение за периодом, медленные источники и ответы GitHub.
- Почему здесь: ticket называет `service.ts`; прежний ключ из вида и начала перестал быть полным, когда у периода появился пояс.
- Без него: второе окно получало бы период первого, с чужим концом.
- Требование: [Что делаем](../issues/534-days-and-numbers-right.md#что-делаем)
- Риски и пробелы test-ов: окна в разных поясах читают GitHub каждое за себя.

## 5. Полоса после сброса

Code: `src/shared/agent/limits.ts:454-457` · key lines: 454, 457

```ts
const hasReset = (resetsAt: number | null, now: number): boolean => resetsAt !== null && resetsAt * 1000 <= now

/** What is drawn of a window that has reset since: its stored share, status and reset time are of the one before. */
const NOTHING_KNOWN = { utilization: null, usedPercent: null, status: null, state: null, resetsAt: null } as const
```

- Что делает: после `resetsAt` полоса Claude и Codex рисуется как неизвестная: `unknown`, без цвета и времени сброса.
- Почему здесь: ticket называет этот файл; граница та же, что у budget и `limits-gate`.
- Без него: красные 96 % остаются на экране до следующего ответа.
- Требование: [Что делаем](../issues/534-days-and-numbers-right.md#что-делаем)
- Риски и пробелы test-ов: меняется только рисунок, сами данные те же. Два e2e играли прошедшее время сброса и исправлены, но здесь не запускались.

## 6. Одна функция на число токенов

Code: `src/shared/usage/tokens-text.ts:12-16` · key lines: 14, 15

```ts
export function tokensFine(tokens: number): string {
  if (Math.round(tokens) < 1000) return String(Math.round(tokens))
  const thousands = Number((tokens / 1000).toFixed(1))
  return thousands < 1000 ? `${thousands}K` : `${Number((tokens / 1_000_000).toFixed(1))}M`
}
```

- Что делает: сначала округляет, потом выбирает единицу. Рядом `tokensShort`, то же в целых тысячах.
- Почему здесь: ticket просит одну функцию на число токенов; файл в `shared`, потому что её зовут и окно, и события Claude.
- Без него: 999 960 токенов читались бы как `1000K` на одном экране и `1.0M` на другом.
- Требование: [Что делаем](../issues/534-days-and-numbers-right.md#что-делаем)
- Риски и пробелы test-ов: Assistant теперь пишет `K` вместо `k`. `integrations/cost.ts` остался со своей формой.

## 7. Доля Assistant за неделю

Code: `src/shared/assistant/budget.ts:264-272` · key lines: 268

```ts
export function withLedgerShare(shares: readonly LimitsShareEstimate[], calibration: ShareEstimate | NoShareEstimate | null, calls: UsageLedger['calls'], now: number): LimitsShareEstimate[] {
  if (calibration === null || !calibration.estimate) return [...shares]
  const { since } = calibration
  return shares.map((share) => {
    if (share.window !== 'seven_day' || Math.abs(share.since - since) > SAME_WINDOW_RESET_GAP_S * 1000) return share
    const found = shareOf(calibration, windowWeight({ since, until: now }, [], calls))
    return found === null ? share : { ...share, method: 'ledger', share: Math.min(found.share, share.utilization) }
  })
}
```

- Что делает: берёт оценку ledger-а, если начала окон отличаются не больше чем на час.
- Почему здесь: ticket просит проверить это подозрение; источники называют сброс одного окна с небольшой разницей.
- Без него: разница в секунду возвращала прежнюю, более грубую оценку `cost-share`.
- Требование: [Что делаем](../issues/534-days-and-numbers-right.md#что-делаем)
- Риски и пробелы test-ов: допуск взят у окон Limits; своего измерения для этого места нет.

## 8. Что сознательно не меняли

- `mergeLimits` по-прежнему берёт более поздний файл status line с уже кончившимся окном: подтверждено, но функция была за Ticket-ом 528, нужен новый Ticket.
- Часы Linked machine не поправляются: для этого в Link нужно новое сообщение.
- Время ожидания Limits main пишет в текст по поясу Machine; чтобы окно показало своё, нужен момент вместо слов.

## 9. Как проверено

- Все test-файлы, где назван изменённый модуль, и правила repository: exit 0. Проверка типов exit 0, eslint изменённых файлов exit 0.
- Test-ы времени в поясах UTC, America/New_York и Asia/Kolkata: exit 0.
- 22 mutant-а: 19 красные сразу, для трёх дописаны test-ы.
- Не запускались gate целиком, e2e, окно приложения, Windows и настоящий Link между двумя поясами.

## Проверить себя

### 1. Почему следующая полночь ищется по стенным часам, а не прибавлением 24 часов?
Ответ: в день перевода часов сутки длятся 23 или 25 часов. Прибавление суток сдвинуло бы конец дня и все дни после него.
Строки: `src/shared/work-track/lanes.ts:108-119`

### 2. Что случится, если Machine не знает пояс, который прислало окно?
Ответ: ничего не упадёт. Она посчитает период по своему поясу, как делала до этого изменения.
Строки: `src/shared/work-track/lanes.ts:108-119`

### 3. Два окна начинают Day в один момент. Почему у них могут быть разные ответы?
Ответ: конец дня зависит от пояса, а начала могут совпасть. Поэтому пояс входит в ключ, и второе окно не получает чужой период.
Строки: `src/shared/work-track/lanes.ts:128-129`
