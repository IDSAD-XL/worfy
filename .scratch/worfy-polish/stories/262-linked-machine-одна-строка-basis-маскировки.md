# Code story — worfy-polish 262: Linked machine: одна строка basis маскировки вместо копии на каждый Subagent

Kind: pr · Epic: worfy-polish · Ticket: 262 · PR: - · Language: ru

## 1. Что было не так

Для Linked machine worfy хранит замаскированную копию каждого Subagent-а и рядом basis: от чего зависела маскировка.
Basis был JSON всей таблицы маскировки и строился заново на каждое чтение, поэтому длинная Session держала много копий
одной таблицы и сравнивала длинные строки на каждый Subagent.

- Требование: [Что происходит](../issues/262-linked-machine-одна-строка-basis-маскировки.md#что-происходит)

## 2. Basis — короткий hash

Code: `src/main/agent/session/masking.ts:400-402` · key lines: 401

```ts
  get basis(): string {
    return createHash('sha256').update(JSON.stringify([this.before, this.settings, [...this.keep]])).digest('hex')
  }
```

- Что делает: берёт SHA-256 той же строки: таблица, настройки detector-ов, сохраняемый путь.
- Почему здесь: ticket называет `basis` в этом файле и разрешает hash. Он выбран вместо «последней строки»: таблица у
  каждой Session своя, и две Session вытесняли бы строки друг друга.
- Без него: каждая запись cache держит копию таблицы вместе с настоящими значениями.
- Требование: [Что делаем](../issues/262-linked-machine-одна-строка-basis-маскировки.md#что-делаем)
- Риски и пробелы test-ов: выигрыш в памяти не измерен; test проверяет длину строки, а не MB.

## 3. Маскировка не становится слабее

Code: `test/contract/link-subagents-patches.test.ts:260-265` · key lines: 262, 264

```ts
    ownWords = ['Working 21']
    const listed = await read()
    expect(listed.basis).not.toBe(first.basis)
    expect(listed.texts).toBe(first.texts)
    expect(lastTextOf(listed.answer, one)).toBe('‹WORD_1›')
    expect(lastTextOf(listed.answer, two)).toBe('Working 22')
```

- Что делает: слово попадает в список Project-а, и Subagent, который не менялся, маскируется снова.
- Почему здесь: ticket требует test на другую настройку detector-а; ниже в том же test-е так же проверен рост таблицы.
- Без него: hash без настроек отдавал бы Linked machine прежний текст с открытым словом.
- Требование: [Готово, когда](../issues/262-linked-machine-одна-строка-basis-маскировки.md#готово-когда)
- Риски и пробелы test-ов: сохраняемый путь в hash отдельным test-ом не проверен.

## 4. Что сознательно не меняли

`maskEach` и `maskedSubagents` в `src/main/ipc/claude-home.ts`: они хранят и сравнивают то, что дал `basis`, и короткой строки им достаточно.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/contract/link-subagents-patches.test.ts` — exit 0, с `--repeats 9` — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0.
- Временные правки кода: сравнение всегда true, hash без настроек, hash без таблицы, новый hash на каждое чтение —
  каждая exit 1.

## Проверить себя

1. Почему hash, а не одна последняя строка basis?
   - Ответ: в basis входит таблица Session. Две просматриваемые Session вытесняли бы строки друг друга, а hash ничего не
     хранит между чтениями.
   - Строки: `src/main/agent/session/masking.ts:401`
2. Что произойдёт с Subagent-ом, который не менялся, когда в список слов Project-а добавили слово из его ответа?
   - Ответ: настройки входят в hash, basis станет другим, и Subagent замаскируется снова.
   - Строки: `test/contract/link-subagents-patches.test.ts:262`
