# Code story — mutation-2026-12-13-r12 10: Правило памяти Assistant-а одного Project-а не прячет items другого

Kind: pr · Epic: mutation-2026-12-13-r12 · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Dislike item-а в окне Assistant-а пишет правило памяти duty: эта duty больше не показывает items с тем же Project-ом,
source и kind. Окно выводит такие items под «hidden by rule», и какое правило прячет item, решает `ruleHides`. Ни один
test не держал сравнение Project-а в `ruleHides`: mutation testing нашёл выживший mutant S23-M7, который его убирает.
С ним правило Project-а A выводит под «hidden» items Project-а B той же duty, source и kind, хотя duty их показывает, —
человек видит такой item и среди ждущих, и среди спрятанных. Test dislike брал один Project.

- Требование: [Что происходит](../issues/10-правило-памяти-одного-project-а-не-прячет-items-другого.md#что-происходит)

## 2. Правило, которое охраняет test

Code: `src/main/assistant/window/view.ts:223-223` · key lines: 223

```ts
const ruleHides = (rule: MemoryRule, item: AttentionItem): boolean => rule.duty === item.duty && rule.projectId === item.projectId && rule.source === item.source && rule.kind === item.kind
```

- Что делает: правило прячет item, только когда совпадают duty, Project, source и kind. Код не менялся: новый test на
  нём зелёный.
- Почему здесь: Ticket называет эту строку местом выжившего mutant-а S23-M7; почему правило привязано к Project-у —
  not recorded.
- Без него: dislike в одном Project-е уводит под «hidden» items всех остальных Project-ов той же duty, source и kind,
  хотя duty (`duties.ts:374`) их по-прежнему показывает.
- Требование: [Что происходит](../issues/10-правило-памяти-одного-project-а-не-прячет-items-другого.md#что-происходит)
- Риски и пробелы test-ов: правило без Project-а (`projectId: null`) новый test не трогает; Ticket его не просит.

## 3. Новый test

Code: `test/unit/assistant-window.test.ts:409-422` · key lines: 412, 418, 420, 421

```ts
  it('a dislike rule of one Project hides nothing of another: the same Slack message of another Project still waits, not under hidden (mutation-2026-12-13-r12 ticket 10)', () => {
    w.core.ingest({
      ...slack(),
      id: 'C1/2',
      projectId: MOBILE,
      subject: { kind: 'message', id: 'slack:C1/2', label: 'teammate A' },
      text: 'Teammate A asks you to look at the release notes before 15:00',
    })
    const mobile = byTitle(w.window.view(), 'Teammate A asks you to look at the release notes before 15:00')!.id
    const rule = w.window.rate({ kind: 'item', id }, 'dislike')!
    const view = w.window.view()
    expect(view.hidden.map((each) => [each.item.id, each.rule.id])).toEqual([[id, rule.id]])
    expect(view.items.map((item) => item.id)).toEqual([mobile])
  })
```

- Что делает: рядом с item-ом Slack Project-а `SHOP` из `beforeEach` кладёт тот же event Slack Project-а `MOBILE` со
  своим id; dislike item-а `SHOP`; требует, чтобы под «hidden» был ровно item `SHOP` с его правилом, а ждал ровно item
  `MOBILE`.
- Почему здесь: Ticket просит test в блоке «like and dislike» по образцу test-а dislike; он стоит сразу после него.
- Без него: mutant S23-M7 выживает, и item `MOBILE` попадает в `hidden`, оставаясь в `items`.
- Требование: [Готово, когда](../issues/10-правило-памяти-одного-project-а-не-прячет-items-другого.md#готово-когда)
- Риски и пробелы test-ов: проверены только item-ы окна; строки journal с dislike другого Project-а — нет.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/assistant-window.test.ts` — exit 0, 76 passed.
- Mutant S23-M7 (`&& rule.projectId === item.projectId` убрано на `view.ts:223`): та же команда — exit 1, красный только
  новый test.
- Ещё один mutant: то же сравнение убрано на `duties.ts:374` — exit 1, красный только новый test (item `MOBILE`
  пропадает из `items`).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test требует, чтобы item `MOBILE` был в `items`, а не только отсутствовал в `hidden`?
   Ответ: второе требование ловит mutant в duty: без сравнения Project-а там item `MOBILE` исчезает из ждущих, а
   `hidden` может остаться верным.
   Строки: `test/unit/assistant-window.test.ts:421`
2. С mutant-ом S23-M7 item `MOBILE` остаётся среди ждущих — почему test всё равно красный?
   Ответ: ждущих решает duty, которая Project по-прежнему сравнивает; а `ruleHides` без Project-а добавляет item
   `MOBILE` в `hidden`, и там уже два item-а вместо одного.
   Строки: `src/main/assistant/window/view.ts:223`, `test/unit/assistant-window.test.ts:420`
