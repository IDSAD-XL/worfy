# Code story — worfy-polish 293: Остатки после #3262: комментарий status-block.ts и recipes без bin/verify

Kind: pr · Epic: worfy-polish · Ticket: 293 · PR: - · Language: ru

## 1. Что было не так

Два recipe-а с временной HOME запускали gate, но не спрашивали у `bin/verify`, про какой tree его ответ. Комментарий
`status-block.ts` говорил, что Orchestrator Node показывает блок из ответа модели, хотя теперь блок строит worfy.

- Требование: [Что делаем](../issues/293-остатки-убранного-status-блока-и-verify.md#что-делаем)

## 2. Ответ gate в той же HOME

Code: `harness/skills/epic-wave/step-2-dispatch.md:198-199` · key lines: 199

```bash
( export HOME="$T" USERPROFILE="$TW" HARNESS_HOME="$H"; node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null ); echo "EXIT=$?"
( export HOME="$T" USERPROFILE="$TW" HARNESS_HOME="$H"; "${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <your tree> ); echo "EXIT=$?"   # the HOME of the gate: git reads its ignore rules there
```

- Что делает: после gate спрашивает `bin/verify` с теми же HOME и `HARNESS_HOME`.
- Почему здесь: ticket называет этот файл и `harness/agents/reviewer.md`; строка та же, что в recipe-е implementer-а.
- Без него: агент судил бы о tree по коду выхода gate.
- Требование: [Что делаем](../issues/293-остатки-убранного-status-блока-и-verify.md#что-делаем)
- Риски и пробелы test-ов: какой ответ считать green, говорит раздел `Evidence before "green"`; как модель ему следует, проверил бы только платный eval.

## 3. Test сверяет блок целиком

Code: `harness/bin/tests/agents-text.test.sh:78-78` · key lines: 78

````bash
    awk '{ l = $0; sub(/\r$/, "", l); sub(/^ +/, "", l) } l ~ /^H="\$\(node / { p = 1 } p && l ~ /^```/ { exit } p { print l }' "$1"
````

- Что делает: берёт recipe до конца блока, а не до строки gate, и сверяет слово в слово у трёх текстов.
- Почему здесь: ticket просит, чтобы новую строку держал именно этот test.
- Без него: строка `bin/verify` могла бы пропасть из одного текста незаметно.
- Требование: [Готово, когда](../issues/293-остатки-убранного-status-блока-и-verify.md#готово-когда)
- Риски и пробелы test-ов: сам recipe выполняет `epic-wave-ship-ticket.test.sh`: в его repository ответ — green и current.

## 4. Комментарий

Code: `src/shared/agent/status-block.ts:9-11` · key lines: 9, 10

```ts
// The labels are fixed English tokens whatever language the values are in. findStatusBlock reads the last such block
// of an answer, as written: the Orchestrator Node shows the one of the transcript until worfy builds its own
// (app-status.ts).
```

- Что делает: говорит, кто читает блок из текста и до какого момента он виден.
- Почему здесь: ticket называет этот файл.
- Без него: читатель искал бы показ блока модели там, где его нет.
- Требование: [Готово, когда](../issues/293-остатки-убранного-status-блока-и-verify.md#готово-когда)
- Риски и пробелы test-ов: комментарий, test-а нет.

## 5. Как проверено

- `agents-text.test.sh`, `epic-wave-ship-ticket.test.sh`, `start-context.test.sh`, `status-block.test.ts` — exit 0.
- 2 mutant-а (без новой строки в skill-е и в reviewer-е) — красные. Платные eval-ы и gate fast не запускались.

## Проверить себя

1. Почему `bin/verify` запускается с временной HOME, а не с настоящей?
   - Ответ: git читает правила ignore из HOME, и с другой HOME отпечаток tree мог бы не совпасть с тем, что записал gate.
   - Строки: `harness/skills/epic-wave/step-2-dispatch.md:198-199`
