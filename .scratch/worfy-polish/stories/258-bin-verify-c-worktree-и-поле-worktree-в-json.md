# Code story — worfy-polish 258: `bin/verify -C <worktree>` во всех правилах и поле `worktree` в его JSON

Kind: pr · Epic: worfy-polish · Ticket: 258 · PR: - · Language: ru

## 1. Что было не так

`bin/verify` отвечает про tree текущей папки, а правила Harness-а запускали его без `-C`. Verifier или reviewer в чужой
папке получал правдивый `green`, но про другой worktree, и по JSON этого не было видно. Step 5 implementer-а не запускал
verify вовсе, а `common.md` не говорил, что решает в незарегистрированном проекте.

- Требование: [Что происходит](../issues/258-bin-verify-c-worktree-и-поле-worktree-в-json.md#что-происходит)

## 2. Ответ называет свой tree

Code: `harness/bin/verify:72-88` · key lines: 75, 87

```js
function answer(dir, profile) {
    let root = null
    try {
        root = worktreeRoot(dir)
    } catch {}
    const result = (outcome, reason, verdict = null, current = false) => ({
        outcome,
        current,
        run: typeof verdict?.run === "string" ? verdict.run : null,
        at: verdict?.at ?? null,
        head: verdict?.head ?? null,
        steps: Array.isArray(verdict?.steps) ? verdict.steps : [],
        cached: Array.isArray(verdict?.cached) ? verdict.cached : [],
        reason,
        profile: verdict?.profile ?? null,
        worktree: root,
    })
```

- Что делает: находит корень worktree до первого ответа и кладёт его в каждый ответ; вне git — `null`.
- Почему здесь: `result` собирает все ответы, поэтому поле есть и у `missing` вне git. Файл назван в ticket-е.
- Без него: `green` чужого tree не отличить от своего.
- Требование: [Что делаем](../issues/258-bin-verify-c-worktree-и-поле-worktree-в-json.md#что-делаем)
- Риски и пробелы test-ов: значение — корень от `-C` или текущей папки, а не поле `worktree` verdict-а: verdict с чужим
  tree остаётся `stale`. На Windows проверяют только job-ы CI.

## 3. Implementer: gate и ответ одной строкой

Code: `harness/agents/implementer.md:124-128` · key lines: 126

```md
   each, not the whole `commands.test`; the runs go into the report's `commands`. Before the PR, one
   bare gate fast and, in the same line, its answer about your tree:
   `node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"; "${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <your tree>; echo "EXIT=$?"`. The gate
   runs lint, typecheck and tests itself: no separate `<commands.verify>`, and no second gate run
   after a green one — again only after fixing a red gate. Filter only under `set -o pipefail`.
```

- Что делает: сразу после gate спрашивает `bin/verify` про свой tree.
- Почему здесь: step 5 ветвится по ответу verify, но сам его не запускал (ticket, «Что происходит»).
- Без него: implementer не видит `"outcome": "none"` и не открывает файл кодов.
- Требование: [Что делаем](../issues/258-bin-verify-c-worktree-и-поле-worktree-в-json.md#что-делаем)
- Риски и пробелы test-ов: test проверяет текст; как модель ему следует, проверил бы только платный eval, он не запускался.

## 4. Общее правило и fallback

Code: `harness/hooks/rules/common.md:34-39` · key lines: 35, 36, 38, 39

```md
- The verdict is `node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"`, then
  `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <worktree>; echo "EXIT=$?"`, not the diff: green only
  with `"outcome": "green"`, `"current": true` and that `worktree`; else not green and not done:
  report its `outcome` and `reason`. Exit `127`: node is not on PATH; neither gate nor verify ran.
  Project unregistered (exit `3`) or `"outcome": "none"`: the exit code of `commands.verify`, or of
  its own lint and tests, decides; report that the gate did not run.
```

- Что делает: требует `-C` и тот же `worktree`, а для незарегистрированного проекта и `none` отдаёт решение
  `commands.verify` или собственным lint и test-ам проекта.
- Почему здесь: файл назван в ticket-е; его получает каждая Session и каждый subagent.
- Без него: в проекте без gate правило не называет ни одной проверки.
- Требование: [Что делаем](../issues/258-bin-verify-c-worktree-и-поле-worktree-в-json.md#что-делаем)
- Риски и пробелы test-ов: предел размера файла (3805 bytes) не поднят, поэтому пять соседних фраз стали короче.

## 5. Правило сравнения у verifier-а

Code: `harness/skills/epic-wave/step-3-verification-gate.md:95-98` · key lines: 95, 96, 97

```md
The gate's answer is the JSON of `bin/verify --json -C <implementer worktree>` after it. Its
`worktree` must be that worktree, as `git rev-parse --show-toplevel` prints it there: any other
value, `null` too, is not green, like `stale` — the answer is about another tree. The gate is
green only with `"outcome": "green"` and `"current": true` (exit `0`). `red` (exit `2`) — red.
```

- Что делает: другой `worktree` в ответе — не green, как `stale`.
- Почему здесь: на этом ответе держится `VERIFIED`, от него зависит merge. То же сравнение стоит в остальных местах списка.
- Без него: `-C` на папку, которая уже не worktree, но лежит внутри main checkout, даёт ответ про main checkout.
- Требование: [Что делаем](../issues/258-bin-verify-c-worktree-и-поле-worktree-в-json.md#что-делаем)
- Риски и пробелы test-ов: сравнивает модель, а не код: exit code verify про совпадение ничего не говорит.

## 6. Test: ни одного места без `-C`

Code: `harness/bin/tests/agents-text.test.sh:724-725` · key lines: 724

```bash
bare="$(find "$ROOT/agents" "$ROOT/skills" "$ROOT/hooks/rules" -name '*.md' -exec grep -HnF 'bin/verify" --json' {} + | grep -vF 'bin/verify" --json -C <')"
[ -z "$bare" ] && ok "no rule runs bin/verify --json without -C" || bad "bin/verify --json without -C: $bare"
```

- Что делает: ищет команду без `-C` во всех agents, skills и rules, а не только в списке ticket-а.
- Почему здесь: рядом стоят проверки каждого места списка по отдельности.
- Без него: новое правило с голой командой прошло бы незамеченным.
- Требование: [Готово, когда](../issues/258-bin-verify-c-worktree-и-поле-worktree-в-json.md#готово-когда)
- Риски и пробелы test-ов: находит только запись `bin/verify" --json`; другую запись той же команды не найдёт.

## 7. Что сознательно не меняли

- Правило green (`"outcome": "green"` и `"current": true`) и коды выхода verify: так сказано в ticket-е.
- `step-6-gate-codes.md` и epic-wave: незарегистрированный проект там по-прежнему чинит человек. Это строже fallback-а
  `common.md`, а ship-ticket в таком проекте останавливается ещё на шаге 0.

## 8. Как проверено

- `verify.test.sh`, `agents-text.test.sh`, `epic-wave-ship-ticket.test.sh`, `rules-hooks.test.sh`,
  `start-context.test.sh` — exit 0; первые четыре до правки — exit 1.
- 17 mutant-ов на копии Harness-а — все красные.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: полный прогон делает CI.

## Проверить себя

1. Почему `worktree` берётся из `worktreeRoot(dir)`, а не из файла verdict-а?
   - Ответ: ответ должен назвать tree, про который спросили. Файл verdict-а может отсутствовать или назвать чужой tree.
   - Строки: `harness/bin/verify:72-88`
2. Verify ответил `green` и `current: true`, но `worktree` — main checkout. Что делает verifier?
   - Ответ: не считает это green, как при `stale`: ответ про другой tree.
   - Строки: `harness/skills/epic-wave/step-3-verification-gate.md:95-98`
