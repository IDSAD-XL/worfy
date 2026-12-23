# Code story — worfy-polish 341: Неактивный Accept у Schedule выглядит активным и молчит

Kind: pr · Epic: worfy-polish · Ticket: 341 · PR: - · Language: ru

## 1. Что было не так

Assistant предлагал Schedule для Project-а без git. Accept на карточке был неактивен, но выглядел как активный, а нажатие молчало.
Причина стояла далеко, под полем Project.

- Требование: [Что происходит](../issues/341-неактивный-accept-schedule-молчит.md#что-происходит)

## 2. Одна проверка и одна причина

Code: `src/shared/schedules/acceptance.ts:50-59` · key lines: 51, 54, 58

```ts
export function scheduleRefusal(candidate: ScheduleCandidate, project: AcceptProject | undefined, { accepts, ruleChanged }: ScheduleClick): string | null {
  const place = accepts ? projectRefusal(project) : null
  if (place !== null) return place
  const empty = emptyFields(candidate)
  if (empty !== null) return empty
  const { next, limits } = candidate
  if (next !== null && !next.ok) return next.error
  if (limits === null) return NOT_A_SHARE
  return (accepts || ruleChanged) && next !== null && next.dates.length === 0 ? NO_DATES_LEFT : null
}
```

- Что делает: возвращает первую причину, по которой нажатие не пройдёт, или `null`. Project проверяется только для Accept, прошедшие даты — для Accept и для нового правила.
- Почему здесь: Ticket: «Проверка одна на карточку, редактор и tool: ticket 343 меняет её в одном месте». Файл новый; почему он в `src/shared` — его зовут и окно, и main.
- Без него: карточка, редактор и tool разошлись бы в том, что можно принять.
- Требование: [Что делаем](../issues/341-неактивный-accept-schedule-молчит.md#что-делаем)
- Риски и пробелы test-ов: причина показывается одна за раз: следующая видна после исправления первой. Пока main считает даты, кнопка неактивна без строки.

## 3. Карточка «before → after» спрашивает то же

Code: `src/renderer/assistant/ScheduleProposalCard.tsx:137-147` · key lines: 137, 145, 147

```tsx
  const after = schedule !== undefined && (consent.length > 0 || newRule !== null) ? fieldsAfter(schedule, fields) : null
  const next = useNextRuns(after?.rule ?? null)
  const accepts = consent.length > 0
  const refusal =
    after === null
      ? null
      : accepts && projects === undefined
        ? READING_PROJECTS
        : scheduleRefusal({ ...after, next }, projects?.projects.find(({ id }) => id === after.projectId), { accepts, ruleChanged: newRule !== null })
  const whyId = useId()
  const ready = !pending && refusal === null && (after === null || next !== null)
```

- Что делает: если Accept даёт согласие или меняет правило, проверяет Schedule таким, каким он станет; иначе проверки нет.
- Почему здесь: `src/renderer/assistant/ScheduleProposalCard.tsx` назван в «Где в коде».
- Без него: перенос в Project без git принимался бы с карточки, хотя редактор его не пускает.
- Требование: [Что делаем](../issues/341-неактивный-accept-schedule-молчит.md#что-делаем)
- Риски и пробелы test-ов: Schedule в Needs Accept карточка только сохраняет, поэтому Project она там не проверяет: это делает Review and Accept.

## 4. Tool отказывает раньше карточки

Code: `src/main/mcp/app-server.ts:474-478` · key lines: 475, 477

```ts
  const refuseUnacceptable = async (fields: ScheduleFields, click: ScheduleClick): Promise<void> => {
    const project = click.accepts ? await schedulesHere().projectOf(fields.projectId) : undefined
    const reason = scheduleRefusal({ ...fields, next: { ok: true, dates: nextOccurrences(fields.rule, deps.now(), 1) } }, project, click)
    if (reason !== null) throw new ToolError(`The user could not accept this schedule: ${reason} Nothing was proposed; tell the user why.`)
  }
```

- Что делает: считает даты часами main, читает ветку Project-а и отвечает Assistant-у той же причиной, что стояла бы у кнопки.
- Почему здесь: `src/main/mcp/app-server.ts` назван в «Где в коде»; Ticket: «tool отклоняет и называет причину, чтобы Assistant сказал её человеку».
- Без него: человек снова получал бы карточку, которую нельзя принять.
- Требование: [Что делаем](../issues/341-неактивный-accept-schedule-молчит.md#что-делаем)
- Риски и пробелы test-ов: что модель действительно перескажет причину, test-ы не проверяют. Git мог пропасть после предложения: тогда причину скажет карточка.

## 5. Неактивная кнопка выглядит неактивной

Code: `src/renderer/assistant/assistant.css:388-394` · key lines: 389, 391, 392

```css
.w-asst-button:disabled,
.w-asst-button[aria-disabled='true'] {
  border-color: var(--border);
  background: transparent;
  color: var(--text-muted);
  font-weight: 400;
}
```

- Что делает: убирает заливку и цвет Assistant-а, оставляет рамку и приглушённый текст.
- Почему здесь: `src/renderer/assistant/assistant.css` назван в «Где в коде»; вид взят у кнопок действий F-SPEC.
- Без него: Accept с `aria-disabled` остался бы с яркой заливкой.
- Требование: [Что делаем](../issues/341-неактивный-accept-schedule-молчит.md#что-делаем)
- Риски и пробелы test-ов: test читает текст CSS, а не картинку; снимков нет.

## 6. Что сознательно не меняли

- Main не проверяет git и прошедшие даты на `schedules.create` и `schedules.accept`: `src/main/schedules/` в этой Wave у другого ticket-а.
- Строки под полями остались: они стоят у того поля, которое надо исправить.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/schedule-editor.test.tsx test/unit/assistant-schedule-card.test.tsx test/unit/assistant-schedule-tools.test.ts --repeats 9` — exit 0. На коде до правки 19 из этих test-ов красные.
- 17 mutant-ов, каждый красный.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: полный прогон делает CI.

## Проверить себя

### 1. Почему переименовать Finished Schedule можно, а сменить ему модель нельзя, хотя прошедшие даты у обоих одни?
Ответ: имя только сохраняется, правило прежнее, поэтому даты не важны. Новая модель требует Accept, а согласие на Schedule без будущих дат ничего бы не запустило.
Строки: `src/shared/schedules/acceptance.ts:58-58`

### 2. Проверка есть у tool-а. Зачем она ещё и на карточке?
Ответ: между предложением и нажатием проходит время, и человек правит поля: дата может пройти, а Project — оказаться без git.
Строки: `src/renderer/assistant/ScheduleProposalCard.tsx:137-147`
