# Code story — mutation-2026-12-13-r14 16: быстрые вызовы одного инструмента Agent-ом и Subagent-ом не сливаются в одну строку повтора

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 16 · PR: - · Language: ru

## 1. Что было не так

Вид Sequence хода агента (`src/renderer/agent-turn/sequence.ts`) сворачивает три и больше подряд идущих быстрых
вызова одного инструмента одним вызывающим в одну строку «Read ×N». Выживший mutant S27-M10 удаляет из условия серии
проверку вызывающего (`other.step.by !== step.by ||`): тогда Read Agent-а и Read Subagent-а сливаются в одну строку на
дорожке Agent-а, и вызовы Subagent-а пропадают со своей дорожки. Test-ы оставались зелёными: test повтора `:141`
строит серию только из вызовов Agent-а. Ticket — только test; код верен, правки кода нет.

- Требование: [Что происходит](../issues/16-повторы-agent-а-и-subagent-а-не-сливаются-в-одну-строку.md#что-происходит)

## 2. Ход, где один и тот же Read зовут Agent и его Subagent

Code: `test/unit/sequence-view.test.tsx:283-291` · key lines: 283, 284, 290

```tsx
    sections: [section(0, s(0), s(5), [call('ag1', 'Agent', 'Read the parser', s(0.5), s(0.6)), call('r1', 'Read', 'src/a.ts', s(1), s(1.1))])],
    subagents: [{ taskId: 'task-1', toolUseId: 'ag1', description: 'Read the parser', subagentType: 'Explore', background: false, start: s(0.5), end: s(2), status: 'completed', afterTurnEnd: false }],
    compactions: [],
    waits: [],
    journal: false,
    quiet: [],
  }
  const step: AgentTurnRead = { ...turn, prompt: 'Read the parser', sections: [section(0, s(0.5), s(2), [call('r2', 'Read', 'src/b.ts', s(1.2), s(1.3)), call('r3', 'Read', 'src/c.ts', s(1.4), s(1.5))])], subagents: [] }
  return { found: true, vendor: 'claude', turn, next: null, subagents: [{ taskId: 'task-1', agentId: 'task-1', turns: [step] }] }
```

- Что делает: строит ответ `claudeHome.agentTurn` рядом с `answer()`: в секции Agent-а — вызов Agent `ag1` и Read `r1`
  (1.0–1.1 s), в ходе Subagent-а `task-1` — Read `r2` (1.2–1.3 s) и `r3` (1.4–1.5 s). Все вызовы короткие и без
  ошибки, поэтому каждый годится в серию повтора; по времени три Read идут подряд.
- Почему здесь: Ticket велит строить новый ход рядом и не менять `answer()`; в `answer()` у Agent-а и Subagent-а
  разные инструменты (Grep и Read), так что серии из трёх одинаковых там не бывает.
- Без него: ни один ход файла не ставит подряд три быстрых вызова одного инструмента разными вызывающими, и S27-M10
  выживает.
- Требование: [Что делаем, п. 1](../issues/16-повторы-agent-а-и-subagent-а-не-сливаются-в-одну-строку.md#что-делаем)
- Риски и пробелы test-ов: серия, где Subagent-ы двух разных задач зовут один инструмент подряд, не проверена.

## 3. На экране три отдельные строки на своих дорожках

Code: `test/unit/sequence-view.test.tsx:299-301` · key lines: 300, 301

```tsx
    await screen.findByTestId('sequence-row-ag1')
    expect(screen.queryByTestId('sequence-repeat')).toBeNull()
    expect(['r1', 'r2', 'r3'].map((id) => rowOf(id).getAttribute('data-by'))).toEqual(['agent', 'sub:task-1', 'sub:task-1'])
```

- Что делает: после того как `SequenceView` нарисован с подпиской `claudeHome.watchAgentTurn` на ход `fastReads()`
  (`:296`–`:298`), ждёт строку `ag1` (её нет только если
  ход не пришёл), затем проверяет, что строки «Read ×N» нет, а у `r1` вызывающий — Agent, у `r2` и `r3` — дорожка
  Subagent-а.
- Почему здесь: Ticket называет блок «a turn of a Session read through claudeHome.agentTurn» и test `:275` как
  образец; ждать `ag1`, а не `r1`, выбрано, чтобы с mutant-ом test падал на проверке строки повтора, а не по
  тайм-ауту ожидания.
- Без него: с S27-M10 на экране одна строка `sequence-repeat` «Read ×3» на дорожке Agent-а, и ни один test этого не
  видит.
- Требование: [Что делаем, п. 2](../issues/16-повторы-agent-а-и-subagent-а-не-сливаются-в-одну-строку.md#что-делаем)
- Риски и пробелы test-ов: что серия из трёх быстрых Read одного Subagent-а сворачивается на его дорожке, этот test не
  проверяет.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx`: с mutant-ом S27-M10 (удалено
`other.step.by !== step.by ||`, `sequence.ts:320`) — exit 1, красный только новый test; со вторым mutant-ом (шаги
Subagent-а получают `by` = `AGENT`, `sequence.ts:198`) — exit 1, красные новый test и test шага Subagent-а `x1`; без
mutant-ов — exit 0, 31 из 31. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему с mutant-ом S27-M10 три Read сливаются, хотя у Subagent-а свои секции?
   Ответ: шаги Subagent-а кладутся в секцию Agent-а, в которую попадает их начало, и сортируются по времени вместе с
   шагами Agent-а; серию тогда разрывает только проверка вызывающего.
   Строки: `test/unit/sequence-view.test.tsx:283-291`
2. Почему test ждёт строку `ag1`, а не `r1`?
   Ответ: с mutant-ом строки `r1` нет вовсе — она внутри свёрнутой серии; ожидание `r1` упало бы по тайм-ауту, а не
   на проверке, что строки повтора нет.
   Строки: `test/unit/sequence-view.test.tsx:299-300`
