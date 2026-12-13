# Code story — worfy-guide-refresh 04: Topic Gate and GitHub: красный main, чипы из PR inbox, GitHub access, Failure records, очередь gate

Kind: pr · Epic: worfy-guide-refresh · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Topic `gate-and-github` был сверен со страницей `docs/features/gate-and-github.md` на `1c9d99c7`, и с тех пор у страницы
29 commit-ов. Topic не знал, что красный main держит merge, знал только часть chip-ов Ticket-а, молчал о chip-ах из PR
inbox, о строке GitHub access, о failure records и об очереди gate между Machine-ами. Поток данных Under the hood ещё
говорил об опросе раз в 10 s, хотя renderer теперь подписан через `checks.watch`.

- Требование: [Что происходит](../issues/04-topic-gate-and-github.md#что-происходит)

## 2. Два новых блока схемы: PR inbox и land

Code: `src/renderer/guide/topics/gate-and-github/spec.ts:34-37` · key lines: 36, 37

```ts
    { id: 'gate', x: 16, y: 290, group: 'harness' },
    { id: 'worktree', x: 16, y: 420, group: 'project' },
    { id: 'land', x: 340, y: 420, group: 'harness' },
    { id: 'prInbox', x: 620, y: 40, group: 'machine', page: page('pr-inbox') },
```

- Что делает: ставит под Canvas блок `land` в группе Gate (`harness`) и в верхний ряд, между Canvas и GitHub, блок PR
  inbox в группе кода worfy (`machine`). PR inbox ведёт на страницу `pr-inbox.md`, пока Topic-а `pull-requests` нет.
- Почему здесь: находка `gate-SC` в map.md просит блок PR inbox и допускает стрелку от `land` к GitHub. Группы — из
  решения Epic-а «группы цветов — по `scene-colours.ts`», новых нет.
- Без него: на схеме не было бы источника chip-ов threads и approvals и того, кто делает merge.
- Требование: [Что делаем, п. 3](../issues/04-topic-gate-and-github.md#что-делаем)
- Риски и пробелы test-ов: что блоки не перекрываются, проверено расчётом по координатам; test-а на перекрытие у этой
  схемы нет (он есть только у Map of worfy). Вид проверяют снимки — пункт «вручную».

## 3. Связи и шаги новых блоков

Code: `src/renderer/guide/topics/gate-and-github/spec.ts:52-57` · key lines: 54, 56, 57

```ts
    { from: 'session', to: 'github', label: 'opensPr', fromSide: 'right', toSide: 'left', toShift: 12 },
    // Into the Ticket's right side, two Edges apart: the PR inbox's from above, gh's from below.
    { from: 'github', to: 'ticket', label: 'prChips', fromSide: 'left', toSide: 'right', fromShift: -12, toShift: 12 },
    { from: 'github', to: 'prInbox', label: 'yourPrs', fromSide: 'top', toSide: 'right' },
    { from: 'prInbox', to: 'ticket', label: 'inboxChips', fromSide: 'left', toSide: 'right', toShift: -14 },
    { from: 'land', to: 'github', label: 'merges', fromSide: 'right', toSide: 'bottom' },
```

- Что делает: данные идут GitHub → PR inbox → Ticket, и `land` → GitHub. Две связи входят в правый бок Ticket-а со
  сдвигами −14 и +12, чтобы не слиться.
- Почему здесь: не записано
- Без него: шаги 5 и 6 подсвечивали бы блоки без связи между ними.
- Требование: [Что делаем, п. 3](../issues/04-topic-gate-and-github.md#что-делаем)
- Риски и пробелы test-ов: что у каждой подписи есть текст в обоих языках, проверено разовым скриптом вне PR; общий test
  `guide-content` сверяет только, что строки EN и RU совпадают по ключам.

## 4. Новые шаги проигрывателя

Code: `src/renderer/guide/topics/gate-and-github/spec.ts:62-66` · key lines: 64, 65, 66

```ts
    { caption: 'step3', blocks: ['gate', 'session'], edges: [] },
    { caption: 'step4', blocks: ['session', 'github', 'ticket'] },
    { caption: 'step5', blocks: ['github', 'prInbox', 'ticket'], edges: ['github->prInbox', 'prInbox->ticket'] },
    { caption: 'step6', blocks: ['gate', 'land', 'github'], edges: ['land->github'] },
    { caption: 'step7', blocks: ['github', 'session', 'gate'], edges: ['session->gate'] },
```

- Что делает: шаг 5 — chip-ы из PR inbox, шаг 6 — merge и красный main (бывший шаг 5), шаг 7 — очередь gate между
  Machine-ами, где Orchestrator в Session запускает Gate full.
- Почему здесь: «Что делаем», п. 1 ticket-а называет шаг про красный main и новый шаг про очередь gate; шаг про PR inbox —
  место находки `gate-H1` («summary, шаг и подпись чипов Ticket-а»).
- Без него: находки `gate-S1`, `gate-H1` и `gate-M3` остались бы без шага.
- Требование: [Что делаем, п. 1](../issues/04-topic-gate-and-github.md#что-делаем)
- Риски и пробелы test-ов: текст шагов сверен со страницей вручную; test-а, который сверяет смысл текста со страницей, нет.

## 5. Что сознательно не меняли

Ключи палитры в `src/shared/guide/registry.ts` и общие файлы Guide не тронуты: решение 5 spec-а Epic-а. Low-находки
`gate-L1` и `gate-L2` не закрыты — они необязательные, и Topic им не противоречит.

## 6. Как проверено

`node scripts/vitest-electron.mjs` на десяти файлах `test/unit/guide-*.test.ts(x)` — exit 0 (196 test-ов). `pnpm lint` —
exit 0, `pnpm typecheck` — exit 0, `node scripts/guide-lag.mjs` — exit 0, `gate-and-github` в выводе нет. Две мутации
красные в `test/unit/guide-content.test.tsx`: удалённая строка RU `inboxChips` и опечатка в пути файла `topic.json`.

## Проверить себя

1. Откуда Ticket берёт chip-ы threads и approvals и почему на схеме они не идут от того же блока, что chip-ы PR и CI?
   - Ответ: из снимка PR inbox, а не из `checks.get`; поэтому у них своя связь PR inbox → Ticket, отдельно от GitHub → Ticket.
   - Строки: `src/renderer/guide/topics/gate-and-github/spec.ts:54-56`
2. Что на шаге 6 подсвечивается, кроме `land`, и какая связь при этом горит?
   - Ответ: Gate и GitHub; горит только связь `land` → GitHub, потому что шаг называет её явно.
   - Строки: `src/renderer/guide/topics/gate-and-github/spec.ts:65`
