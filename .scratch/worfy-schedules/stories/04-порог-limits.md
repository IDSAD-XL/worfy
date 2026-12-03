# Code story — worfy-schedules 04: Порог Limits для scheduled run-ов — глобальный и свой у Schedule

Kind: pr · Epic: worfy-schedules · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Проверка Limits перед автоматическим вызовом (`src/main/agent/limits-gate.ts`) знает один порог, 80 % 5-часового окна, и
он не настраивается. Scheduled run-у нужен порог из Settings или свой у Schedule, у Claude и у Codex.

- Требование: [Что происходит](../issues/04-порог-limits.md#что-происходит)

## 2. Какой порог у какого окна

Code: `src/main/schedules/limits.ts:39-43` · key lines: 40, 41

```ts
function thresholdOf(window: LimitWindow, { fiveHour, week }: ScheduleThresholds): number | null {
  if (window.vendor === STORED_LIMITS_VENDOR && !(LIMIT_WINDOWS as readonly string[]).includes(window.id)) return null
  const long = window.windowMinutes === null ? window.id === 'secondary' : window.windowMinutes >= DAY_MINUTES
  return long ? week : fiveHour
}
```

- Что делает: даёт окну 5-часовой или недельный порог. У Claude под порогом только `five_hour` и `seven_day`. Окно Codex
  различает длина: от суток — недельный порог; длина неизвестна — место, primary или secondary.
- Почему здесь: файл назван в Ticket-е; окна по Vendor-у — из Ticket-а. Длину вместо места spec не называет: план Codex
  с одним недельным окном шлёт его как primary (`src/shared/autopilot/budget-window.ts`).
- Без него: у такого плана неделя Codex попала бы под 5-часовой порог 80 %, хотя недельный выключен.
- Требование: [Что строить](../issues/04-порог-limits.md#что-строить)
- Риски и пробелы test-ов: месячное и годовое окно Codex тоже идут под недельный порог; отдельного test-а на них нет.

## 3. Доля на пороге или выше — нельзя

Code: `src/main/schedules/limits.ts:46-51` · key lines: 48, 49

```ts
function reached(window: LimitWindow, thresholds: ScheduleThresholds): { share: number; threshold: number } | null {
  const threshold = thresholdOf(window, thresholds)
  if (window.state === 'reached') return { share: Math.max(window.usedPercent ?? 0, 100), threshold: threshold ?? 100 }
  if (threshold === null || window.usedPercent === null || window.usedPercent < threshold) return null
  return { share: window.usedPercent, threshold }
}
```

- Что делает: отвечает долей и порогом, если окно держит run. Окно, в котором Vendor отказал, считается использованным
  целиком и держит run при любом пороге, и выключенном. Нет доли — не держит.
- Почему здесь: файл назван в Ticket-е. Отказ держит run, потому что spec ставит проверку поверх `limits-gate`, а там
  отказ держит любой вызов.
- Без него: run стартовал бы в окно, где Vendor уже отказал, и сразу стал бы Needs you.
- Требование: [Limits](../spec.md#limits-q14-q18)
- Риски и пробелы test-ов: доля сравнивается округлённой до сотых процента, поэтому 79,996 % — уже порог 80 %.

## 4. Порог Schedule, иначе глобальный; из нескольких окон — то, что держит дольше

Code: `src/main/schedules/limits.ts:57-71` · key lines: 59, 60, 65

```ts
export function mayStart(schedule: Pick<Schedule, 'vendor' | 'limits'>, known: KnownLimits = appKnownLimits()): MayStart {
  const { vendor } = schedule
  const thresholds = schedule.limits === 'global' ? scheduleThresholdsOf(known.settings) : schedule.limits
  const windows = listsWindows(vendor) ? (known.limits.windowsOf(vendor) ?? []) : limitWindows(vendor, known.limits.snapshot())
  let answer: MayStart = { ok: true }
  let longest = known.now
  for (const window of windows) {
    const until = countedUntil(window)
    const held = until > longest ? reached(window, thresholds) : null
    if (held === null) continue
    answer = { ok: false, window: window.label, ...held }
    longest = until
  }
  return answer
}
```

- Что делает: берёт порог Schedule целиком или глобальный, окна его Vendor-а и называет окно, которое держит run дольше.
  Окно, время сброса которого прошло, не считается; без окон run можно начинать.
- Почему здесь: файл назван в Ticket-е; «нет данных — как `limits-gate` для `automatic`» — оттуда же, как и выбор окна.
- Без него: run-у нечего спросить перед стартом.
- Требование: [Что строить](../issues/04-порог-limits.md#что-строить)
- Риски и пробелы test-ов: `mayStart` пока никто не зовёт, это Ticket-ы 05 и 06; вызов из приложения проверен на
  `limits.json` и `app-settings.json` временной папки.

## 5. Выключенная неделя — тоже выбор

Code: `src/main/settings/store.ts:284-289` · key lines: 286

```ts
function thresholdsChoice(current: ThresholdsChoice, patch?: ThresholdsChoice): Pick<AppSettings, 'scheduleLimits'> {
  const fiveHour = patch?.fiveHour ?? current?.fiveHour
  const week = patch?.week === undefined ? current?.week : patch.week
  if (fiveHour === undefined && week === undefined) return {}
  return { scheduleLimits: { ...(fiveHour === undefined ? {} : { fiveHour }), ...(week === undefined ? {} : { week }) } }
}
```

- Что делает: хранит только выбранное; `null` у недели — выбранное «выключено», а не пропущенное поле.
- Почему здесь: Ticket велит хранить поле в app settings; файл store в «Где в коде» не назван, но поле читает и пишет он.
- Без него: недельный порог, однажды включённый, нельзя было бы выключить.
- Требование: [Что строить](../issues/04-порог-limits.md#что-строить)
- Риски и пробелы test-ов: прежняя сборка worfy (Roll back) поля не знает и сотрёт его первой своей записью, как любое
  новое поле `app-settings.json`.

## 6. Что сознательно не меняли

- `src/main/agent/limits-gate.ts`: Terminal AI и Assistant остаются на своих 80 %.
- Предупреждение Vendor-а (`allowed_warning`) run не держит: у него нет порога, а недельный порог по умолчанию выключен.
- Схема Schedule из Ticket-а 03; поле в редакторе — Ticket 08.

## 7. Как проверено

- `pnpm test test/unit/schedule-limits.test.ts test/unit/settings-schedules.test.tsx test/contract/app-settings.test.ts
  test/unit/settings-dialog.test.tsx` — сначала красные, потом exit 0.
- 17 мутантов своего кода — все красные.
- `gate fast` — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0.
- Снимков экрана нет: приложение не запускалось.

## Проверить себя

1. Почему порог окна Codex выбирает его длина, а не имя?
   - Ответ: план с одним недельным окном шлёт его как primary; по имени неделя попала бы под 5-часовой порог.
   - Строки: `src/main/schedules/limits.ts:39-43`
2. Что будет с run-ом, если недельный порог выключен, а Claude отказал в 7-дневном окне?
   - Ответ: run не начнётся: отказанное окно — 100 %, порог в ответе — 100.
   - Строки: `src/main/schedules/limits.ts:46-51`
3. Почему `week` в store не берётся через `??`, как `fiveHour`?
   - Ответ: `null` — выбор «выключено»; `??` вернул бы прежнее значение.
   - Строки: `src/main/settings/store.ts:284-289`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Head addff8f60. Correctness and tests + boundaries both VERIFIED, no high or med.
>
> Choices where the spec is silent, kept for the owner's confirmation: a Vendor's `allowed_warning` does not hold a run (it differs from the `automatic` kind of limits-gate and follows Q18: the weekly warning would hold runs while the weekly threshold is off); a Vendor's refusal of any window holds it; a weekly share of one model is not under the threshold; a Codex window is chosen by its length (a day and longer is weekly); 50-100 % in steps of 5.
>
> Noted (low, no ticket): a five_hour window with `allowed_warning` and no share answers ok; no test with a Codex window of exactly a day (the code is right); on a refusal the answer says 100 % though a lower share is known; the settings schema takes its thresholds by position in a union. For ticket 05: Codex windows live in memory, so a catch-up right after a start has no data yet.
> Not verified: the section on a screen (no local e2e); nobody calls mayStart yet (tickets 05 and 06).
>
> Review depth: medium — the ticket's line
> Review tokens: 317566
