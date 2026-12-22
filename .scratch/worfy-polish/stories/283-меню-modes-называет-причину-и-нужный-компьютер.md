# Code story — worfy-polish 283: Меню Modes: причина недоступного режима видна в меню и называет нужный компьютер

Kind: pr · Epic: worfy-polish · Ticket: 283 · PR: - · Language: ru

## 1. Что было не так

Почему недоступен Auto-approval, меню говорило текстом, а про Eco mode и Auto-continue — только в tooltip-е. В окне на
Linked machine причина приходит от worfy той Machine, и та пишет о себе «this Machine»: человек читал это про свой
компьютер.

- Требование: [Что происходит](../issues/283-меню-modes-называет-причину-и-нужный-компьютер.md#что-происходит)

## 2. Одна строка причины для всех трёх режимов

Code: `src/renderer/session/composer/Modes.tsx:76-84` · key lines: 78, 80

```tsx
/** Why an item cannot be chosen, as text in the menu; nothing when it can. The items it is about name it by `id`. */
function Reason({ id, text }: { id: string; text: string | null }) {
  if (text === null) return null
  return (
    <span id={id} className="w-kit-menu__note w-modes__reason">
      {text}
    </span>
  )
}
```

- Что делает: рисует причину текстом меню; причины нет — строки нет.
- Почему здесь: Ticket просит ту же строку, что у Auto-approval, поэтому разметка вынесена из его группы и общая.
- Без него: недоступный Eco mode или Auto-continue выглядел бы просто серым.
- Требование: [Готово, когда](../issues/283-меню-modes-называет-причину-и-нужный-компьютер.md#готово-когда)
- Риски и пробелы test-ов: в окне read-only одна и та же причина стоит в меню трижды; вид в собранном приложении не снят.

## 3. Имя вместо «this Machine»

Code: `src/renderer/session/modes/project-machine.ts:8-20` · key lines: 12, 17, 19

```ts
/** The name of the Linked machine this window shows; null in a window on this Machine. */
export function useProjectMachine(): string | null {
  const machine = windowMachine()
  const name = useMachineName(machine)
  return machine === null ? null : (name ?? 'the Machine of the Project')
}

/** `reason` as the worfy of the Project wrote it, naming its Machine `machine` as this window does; null — this Machine. */
export function reasonFrom(reason: string, machine: string | null): string {
  if (machine === null) return reason
  // A function, not a string: a name may hold a `$&`.
  return reason.replace(/\bthis (Machine|Harness)\b/gu, (_, what) => (what === 'Machine' ? machine : `the Harness of ${machine}`))
}
```

- Что делает: берёт имя Linked machine этого окна и подставляет его в причину, написанную её worfy; в обычном окне текст не трогает.
- Почему здесь: причина нужна трём режимам, а знает, чей Project показан, только окно; main той Machine пишет о себе верно.
- Без него: «not a Project of this Machine» указывало бы на компьютер, за которым сидит человек.
- Требование: [Готово, когда](../issues/283-меню-modes-называет-причину-и-нужный-компьютер.md#готово-когда)
- Риски и пробелы test-ов: замена идёт по словам «this Machine» и «this Harness»; причина, сказанная иначе, останется как есть.

## 4. Debugging port на другой Machine

Code: `src/renderer/session/modes/auto-approval.ts:65-69` · key lines: 66

```ts
export function blockedReason(blocked: string, saved: AutoApprovalMode, machine: string | null): string {
  const what = machine === null ? `${blocked}. Restart worfy` : `On ${machine} ${blocked}. Restart worfy there`
  const why = `${what} without it to choose Shadow or On.`
  return saved === 'off' ? why : `${why} The saved mode, ${AUTO_APPROVAL_LABELS[saved]}, applies again then.`
}
```

- Что делает: говорит, на какой Machine открыт port и где перезапустить worfy.
- Почему здесь: Ticket называет `auto-approval.ts`; раньше здесь стояло «the Machine of the Project» без имени.
- Без него: человек с несколькими компьютерами не знал бы, какой worfy перезапускать.
- Требование: [Готово, когда](../issues/283-меню-modes-называет-причину-и-нужный-компьютер.md#готово-когда)
- Риски и пробелы test-ов: пока link не ответил именем, стоит прежнее «the Machine of the Project».

## 5. Что сознательно не меняли

- «gives this Machine read-only access» и debugging port этой Machine: там «this Machine» — действительно компьютер перед человеком.
- Toast-ы о неудачной записи: отказ в них может прийти и от своей Machine, и от той.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/modes-menu.test.tsx --repeats 9` — exit 0.
- Восемь mutant-ов (нет строки, нет `aria-describedby`, имя не подставлено) — каждый красный.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему имя подставляет окно, а не main, который пишет причину?
Ответ: main пишет о своей Machine и для своего окна прав; что Project показан с другого компьютера, знает окно.
Строки: `src/renderer/session/modes/project-machine.ts:8-20`

### 2. Что увидит человек, если имя Machine ещё не пришло?
Ответ: «the Machine of the Project»; когда link ответит, текст сменится на имя.
Строки: `src/renderer/session/modes/project-machine.ts:9-13`
