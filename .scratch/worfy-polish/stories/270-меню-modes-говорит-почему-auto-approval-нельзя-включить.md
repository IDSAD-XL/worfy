# Code story — worfy-polish 270: Меню Modes само говорит, почему Auto-approval нельзя включить

Kind: pr · Epic: worfy-polish · Ticket: 270 · PR: - · Language: ru

## 1. Что было не так

С открытым debugging port-ом main держит Auto-approval в Off, и меню Modes показывало три недоступные строки с обычными
подписями. Причина была только в tooltip-е; владелец её не увидел.

- Требование: [Что происходит](../issues/270-меню-modes-говорит-почему-auto-approval-нельзя-включить.md#что-происходит)

## 2. Короткий текст: что мешает и что сделать

Code: `src/renderer/session/modes/auto-approval.ts:61-65` · key lines: 62, 63, 64

```ts
export function blockedReason(blocked: string, saved: AutoApprovalMode, elsewhere: boolean): string {
  const what = elsewhere ? `On the Machine of the Project ${blocked}. Restart worfy there` : `${blocked}. Restart worfy`
  const why = `${what} without it to choose Shadow or On.`
  return saved === 'off' ? why : `${why} The saved mode, ${AUTO_APPROVAL_LABELS[saved]}, applies again then.`
}
```

- Что делает: берёт причину, которую назвал main, добавляет «Restart worfy without it…» и сохранённый режим, если он не
  Off. Для Project-а на Linked machine говорит, что перезапускать надо worfy на той Machine.
- Почему здесь: ticket называет этот файл в «Где в коде» рядом с `blockedTitle`; tooltip остаётся прежним, поэтому текст
  меню — отдельная функция.
- Без него: в меню нечего показать, кроме длинного tooltip-а, который не говорит, что делать.
- Требование: [Что делаем](../issues/270-меню-modes-говорит-почему-auto-approval-нельзя-включить.md#что-делаем)
- Риски и пробелы test-ов: причина приходит от main готовой английской строкой; test берёт два её варианта из трёх (port
  и inspector), вариант pipe не проверен.

## 3. Какая причина попадает в меню

Code: `src/renderer/session/modes/auto-approval.ts:158-165` · key lines: 159, 162

```ts
  const reason =
    readOnly !== null || state === null
      ? unavailable
      : state.blocked !== null
        ? blockedReason(state.blocked, state.saved, elsewhere)
        : blockedHere !== null
          ? blockedHereReason(blockedHere)
          : null
```

- Что делает: read-only доступ, ошибка чтения и само чтение идут в меню тем же текстом, что в tooltip-е; для debugging
  port-а берётся короткий текст. Причины нет — `null`.
- Почему здесь: порядок причин тот же, что у `unavailable` строкой выше, чтобы текст и tooltip называли одну причину.
- Без него: меню и tooltip могли бы назвать разное или строка осталась бы после того, как причина ушла.
- Требование: [Что делаем](../issues/270-меню-modes-говорит-почему-auto-approval-нельзя-включить.md#что-делаем)
- Риски и пробелы test-ов: пока режим читается, в меню коротко стоит «Reading the Auto-approval mode…».

## 4. Строка в меню и её связь с позициями

Code: `src/renderer/session/composer/Modes.tsx:134-138` · key lines: 135

```tsx
        {auto.reason === null ? null : (
          <span id={reasonId} className="w-kit-menu__note w-modes__reason">
            {auto.reason}
          </span>
        )}
```

- Что делает: ставит причину текстом под заголовком группы. Каждая позиция ссылается на неё через `aria-describedby`.
- Почему здесь: ticket просит текст «под заголовком Auto-approval». Фокус в меню стоит на позициях, поэтому screen reader
  получает причину как их описание.
- Без него: причина снова видна только при наведении.
- Требование: [Что делаем](../issues/270-меню-modes-говорит-почему-auto-approval-нельзя-включить.md#что-делаем)
- Риски и пробелы test-ов: настоящий screen reader не запускался; test проверяет ссылку `aria-describedby`.

## 5. Длинный текст переносится

Code: `src/renderer/session/session.css:2912-2916` · key lines: 2915

```css
.w-modes__reason {
  flex: none;
  padding: 0 var(--space-2) var(--space-1);
  overflow-wrap: anywhere;
}
```

- Что делает: добавляет к note kit-а отступы заголовка и перенос длинного слова. Ширину меню держит сам note
  (`contain: inline-size` в `src/renderer/theme/kit/menu.css`).
- Почему здесь: остальные стили меню Modes лежат в этом же файле; note kit-а уже есть, новый стиль не нужен.
- Без него: длинный путь в ошибке чтения выходил бы за край меню.
- Требование: [Что делаем](../issues/270-меню-modes-говорит-почему-auto-approval-нельзя-включить.md#что-делаем)
- Риски и пробелы test-ов: jsdom раскладку не считает. Перенос проверяет `test/e2e/auto-approve.spec.ts` в собранном
  приложении; локально e2e не запускался, его гоняет CI.

## 6. Что сознательно не меняли

- Правило main «debugging port открыт — режим Off» и отказ в Shadow и On.
- Eco mode и Auto-continue: их причина по-прежнему только в tooltip-е.
- Tooltip-ы позиций: текст прежний.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/modes-menu.test.tsx --repeats 9` — exit 0; до правки 9 test-ов были красные.
- `pnpm lint`, `pnpm typecheck` — exit 0.
- gate fast не запускался: полный прогон делает CI.

## Проверить себя

1. Почему текст в меню для Linked machine отличается от текста для своей Machine?
   - Ответ: debugging port открыт у worfy на Machine Project-а, перезапуск worfy здесь ничего не изменит.
   - Строки: `src/renderer/session/modes/auto-approval.ts:62`
2. Почему после ухода причины строка не остаётся в открытом меню?
   - Ответ: причина вычисляется из текущего состояния при каждом render-е, а без причины получается `null`.
   - Строки: `src/renderer/session/modes/auto-approval.ts:158-165`
