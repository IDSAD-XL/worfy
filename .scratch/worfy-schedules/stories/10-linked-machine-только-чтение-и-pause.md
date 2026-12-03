# Code story — worfy-schedules 10: Linked machine — Schedules только для чтения и Pause при Full access

Kind: pr · Epic: worfy-schedules · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Linked machine должна видеть Schedules только для чтения и ставить их на паузу только при Full access. Каналы и отказ при
Read only уже были, но карточка прятала Pause только после того, как узнавала о Read only: до этого ответа кнопка была.
Строка вида говорила «this machine» и в окне другой Machine.

- Требование: [Что происходит](../issues/10-linked-machine-только-чтение-и-pause.md#что-происходит)

## 2. Pause — при известном Full access

Code: `src/renderer/schedules/ScheduleCard.tsx:44-49` · key lines: 47, 48

```tsx
function useMayPause(): boolean {
  const machine = windowMachine()
  const linked = useLinked()
  const access = linked?.machines.find(({ id }) => id === machine)
  return machine === null || (access?.sharing === 'yes' && !access.readOnly)
}
```

- Что делает: на своей Machine разрешает всегда; в окне Linked machine — когда main сказал, что она делится и не только для чтения.
- Почему здесь: файл назван в «Где в коде»; Pause только при Full access — Q3 spec-а.
- Без него: при Read only кнопка была бы видна, пока main не ответил, и после каждой новой загрузки окна.
- Требование: [Что строить](../issues/10-linked-machine-только-чтение-и-pause.md#что-строить)
- Риски и пробелы test-ов: `sharing: yes` ставит и любой успешный ответ той Machine, пока уровень неизвестен; тогда кнопка
  может быть видна и при Read only, и паузу держит отказ main. Пропавшее соединение кнопку не прячет: нажатие покажет отказ.

## 3. Focus, когда кнопка исчезла

Code: `src/renderer/schedules/ScheduleCard.tsx:75-79` · key lines: 78

```tsx
  const press = async (button: HTMLElement): Promise<void> => {
    const done = await ask(toggle === 'Pause' ? 'schedules.pause' : 'schedules.resume', id)
    // On a Linked machine the paused card has no Resume: the focus goes from the button to the card.
    if (done && !here && [button, document.body].includes(document.activeElement as HTMLElement)) card.current?.focus()
  }
```

- Что делает: после паузы с Linked machine ставит focus на карточку, если он остался на кнопке или ушёл на документ.
- Почему здесь: файл назван в «Где в коде»; Resume только на своей Machine, поэтому на месте Pause ничего не остаётся.
- Без него: клавиатура после Pause начинала бы с начала окна.
- Требование: [Что строить](../issues/10-linked-machine-только-чтение-и-pause.md#что-строить)
- Риски и пробелы test-ов: кнопка, исчезнувшая из-за смены уровня, focus на карточку не переносит.

## 4. Чьи это Schedules

Code: `src/renderer/schedules/SchedulesView.tsx:65-69` · key lines: 66, 68

```tsx
          <p className="w-sch-muted">
            {machine === null
              ? 'Schedules run only on this machine while worfy is open and the machine is awake.'
              : `Schedules run only on ${machineName ?? 'the Linked machine'} while worfy is open there and that machine is awake.`}
          </p>
```

- Что делает: в окне Linked machine называет ту Machine; на своей оставляет прежний текст.
- Почему здесь: файл назван в «Где в коде»; тексты окна Linked machine Code story Ticket-а 07 оставила этому Ticket-у.
- Без него: окно говорило бы, что run-ы идут на Machine, за которой сидит пользователь.
- Требование: [Что строить](../issues/10-linked-machine-только-чтение-и-pause.md#что-строить)
- Риски и пробелы test-ов: «Paused by you» в этом окне не менялось.

## 5. Отказ самого канала

Code: `test/contract/schedules-linked.test.ts:116-118` · key lines: 117, 118

```ts
    const before = readFileSync(schedulesFile, 'utf8')
    for (const input of [{ id }, { not: 'an id' }]) expect(await callB('schedules.pause', input)).toEqual({ ok: false, error: readOnlyRefusal('beta') })
    expect(readFileSync(schedulesFile, 'utf8')).toBe(before)
```

- Что делает: зовёт паузу через настоящее соединение при Read only и ждёт отказ ADR-0066 и прежний файл.
- Почему здесь: e2e запускает только CI, поэтому то же проверено contract test-ом; причина выбора файла не записана.
- Без него: спрятанная кнопка была бы единственной проверенной защитой.
- Требование: [Test-ы](../issues/10-linked-machine-только-чтение-и-pause.md#test-ы)
- Риски и пробелы test-ов: обе Machine — в одном процессе; две собранные worfy — только в e2e.

## 6. Что сознательно не меняли

`src/main/link/` и каналы: отказ при Read only и причина с именем уже были. Своего имени, которое пользователь дал бы
чужой Machine, в worfy нет; имя — из списка Linked machines. Страница Feature и термины — Ticket 12.

- Требование: [Где в коде](../issues/10-linked-machine-только-чтение-и-pause.md#где-в-коде)

## 7. Как проверено

`node scripts/vitest-electron.mjs` по test-ам Schedules, link access, shell и таблицы e2e (18 файлов, 877 test-ов) — exit 0;
до правок красные были 7 test-ов вида. После review — ещё 4 test-а вида и один дополнен (72 с contract test-ом, exit 0).
`pnpm typecheck` и `pnpm lint` — exit 0. 14 мутантов, все красные. E2e и снимки обеих тем — CI; `gate fast` и `pnpm test`
целиком не запускались.

- Требование: [Test-ы](../issues/10-linked-machine-только-чтение-и-pause.md#test-ы)

## Проверить себя

1. Почему мало проверить, что доступ не Read only?
   - Ответ: до ответа main и у Machine, которая не делится, `readOnly` не стоит; без уровня паузу держит отказ main
   - Строки: `src/renderer/schedules/ScheduleCard.tsx:44-49`
2. Что держит паузу при Read only, если кнопку обойти?
   - Ответ: отказ адаптера до разбора входа; handler не запускается, файл прежний
   - Строки: `test/contract/schedules-linked.test.ts:116-118`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Head 7831b5427. Round 1 (c3abb2e11): correctness VERIFIED with lows; tests REJECTED for two med: no test had more than one Linked machine (a mutant that takes the first one of the list was green), and no test held the focus on the Pause/Resume button of the own machine. Round 2 (7831b5427, narrow, the delta only: tests, the wording of the e2e header, ticket and Code story; src unchanged): VERIFIED; 4 of 4 mutants of the delta are red.
>
> Noted (low, no ticket): `sharing: 'yes'` is set by any successful answer while the level may still be unknown, so Pause may show for a moment at Read only; the other machine refuses the call (written down in the ticket and the story).
> Outside the diff: src/main/link/service.ts:764 (`sendMessage` takes the first open connection, also a half-dead one, so an access change may reach the window only after a reconnect) — by reading, not reproduced; goes to the owner's list.
> Not verified: schedules-linked.spec.ts by hand (CI runs it); the snapshots of both themes are not compared.
>
> Review depth: medium — the ticket's line
> Review tokens: 434k subagent tokens as reported (cumulative)

Code: `src/main/link/service.ts:764-764` · key lines: 764

```ts
  private openConnection(machineId: string): LinkConnection | undefined {
```
