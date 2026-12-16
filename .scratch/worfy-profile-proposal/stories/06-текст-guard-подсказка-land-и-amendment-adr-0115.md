# Code story — worfy-profile-proposal 06: Отказ guard-а и подсказка `land` называют `profile_propose`; Amendment ADR-0115

Kind: pr · Epic: worfy-profile-proposal · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Hook guard отказывает агенту в `profile-set` полей условия merge и говорит «only the owner changes it, in the Edit
profile form of worfy or in a terminal». Подсказка при ответе `land` «names no workflow.ci_check» давала владельцу
команды `profile-set` для терминала. После Ticket-ов 02–05 у Session в приложении worfy есть tool `profile_propose`
для шести полей, но ни отказ, ни подсказка о нём не говорили. Harness ставится и без приложения, поэтому текст не может
обещать tool, которого у Session нет.

- Требование: [Что происходит](../issues/06-текст-guard-подсказка-land-и-amendment-adr-0115.md#что-происходит)

## 2. Свой список предлагаемых полей в guard-е

Code: `harness/hooks/guard.mjs:1567-1570` · key lines: 1569, 1570

```js
// The merge fields a Session in the worfy app may propose with its worfy-canvas tool profile_propose: the owner accepts
// the proposal in a card, and the app writes it with profile-set. The Harness does not read the app's code, so this list
// is its own copy of PROFILE_PROPOSABLE_FIELDS in src/shared/ipc/profile-edit.ts: a change to one changes the other.
const PROPOSABLE_FIELDS = ["workflow.ci_check", "workflow.merge", "workflow.ci", "workflow.ci_batch_run", "worktree.base", "tickets.root"]
```

- Что делает: шесть полей, на которые отказ может советовать `profile_propose`; это `MERGE_FIELDS` без
  `workflow.pipeline`.
- Почему здесь: Ticket, п. 3 — список в `guard.mjs` свой, потому что Harness не читает код worfy; комментарий называет
  второй список.
- Без него: отказ не отличил бы предлагаемое поле от `workflow.pipeline`, который `profile_propose` не принимает.
- Требование: [Что делаем, п. 3](../issues/06-текст-guard-подсказка-land-и-amendment-adr-0115.md#что-делаем)
- Риски и пробелы test-ов: два списка связаны только комментарием; test, который сравнил бы их, не написан.

## 3. Текст отказа зависит от названных полей

Code: `harness/hooks/guard.mjs:1796-1804` · key lines: 1797, 1798, 1799

```js
            // the worfy app's tool exists only where the app runs, so the refusal names it as a condition, not a promise
            const how = named.every((f) => PROPOSABLE_FIELDS.includes(f))
                ? "only the owner changes it. If this Session has the worfy-canvas tool profile_propose, propose it there (the owner accepts it in a card); otherwise name the change and the reason in your report."
                : "only the owner changes it, in the Edit profile form of worfy or in a terminal. Name the change and the reason in your report."
            if (named.length)
                deny(
                    `profile-set would change ${named.join(", ")}, a field the merge condition depends on (${MERGE_FIELDS.join(", ")}): ${how}`,
                    "profile-set-merge-fields"
                )
```

- Что делает: если каждое поле команды предлагаемое, отказ советует `profile_propose` условно, а без tool-а — отчёт.
  `workflow.pipeline`, целый объект `workflow`/`tickets`/`worktree` или смесь с ними — прежний текст. Id отказа тот же.
- Почему здесь: Ticket, п. 1; условная форма — spec, «Решено при нарезке», «Текст guard-а не обещает tool там, где его
  нет». Почему смесь получает прежний текст — не записано в Ticket-е; это выбор реализации: предложить можно только поле
  из шести.
- Без него: агент в Session приложения не узнал бы, что поле можно предложить, и шёл бы только в отчёт.
- Требование: [Что делаем, п. 1](../issues/06-текст-guard-подсказка-land-и-amendment-adr-0115.md#что-делаем)
- Риски и пробелы test-ов: отказ получает и главная Session; test-ы проверяют текст из Subagent-а, ветка та же.

## 4. Подсказка `land` без команд для терминала

Code: `harness/hooks/guard.mjs:2366-2371` · key lines: 2368, 2369, 2370

```js
        // a profile with no workflow.ci_check: no land merges in this project until the owner names the check
        const fix = /names no workflow\.ci_check/.test(line)
            ? " The project's profile names no workflow.ci_check, so no merge is ready until it does. If this Session has the worfy-canvas tool profile_propose, " +
              "propose workflow.ci_check there (the owner accepts it in a card); otherwise the owner sets it in the Edit profile form of worfy, " +
              "or with `profile-set --field workflow.ci_check` outside an agent Session (the guard refuses it to agents)."
            : ""
```

- Что делает: при Profile без `workflow.ci_check` отказ `merge-outside-land` советует `profile_propose`, а без него —
  форму Edit profile (поле там после Ticket-а 01) или `profile-set` вне Session агента.
- Почему здесь: Ticket, п. 2, называет `guard.mjs:2359-2362`.
- Без него: агент читал команды `--read`/`--expect`, которые guard ему же запретит.
- Требование: [Что делаем, п. 2](../issues/06-текст-guard-подсказка-land-и-amendment-adr-0115.md#что-делаем)
- Риски и пробелы test-ов: текст ловится по строке `land` «names no workflow.ci_check»; если `land` её переформулирует,
  подсказка пропадёт молча.

## 5. Test-ы: новый текст и прежний

Code: `harness/hooks/tests/guard-merge.test.sh:474-485` · key lines: 475, 481, 483

```bash
# A field the worfy app's profile_propose takes: the refusal names it, and the report as the way without it.
rule "profile-set --field workflow.ci_check from a Subagent -> deny naming profile_propose" profile-set-merge-fields \
    "$(bash_ "\"$HARNESS/bin/profile-set\" --field workflow.ci_check --expect x --set '{\"workflow.ci_check\":\"ci-ok\"}'" "$W" "$IMPL")" "profile_propose"
[[ "$got" == *"owner accepts it in a card"* && "$got" == *"in your report"* ]] \
    && ok "workflow.ci_check: the refusal says the owner accepts the proposal, and the report without the tool" || bad "workflow.ci_check refusal: ${got:0:600}"
# The Pipeline and a whole object are not proposable: the refusal stays as it was, with no profile_propose.
for args in "--field workflow.pipeline" "--field workflow" "--field workflow.ci_check --field workflow.pipeline"; do
    rule "profile-set $args from a Subagent -> deny" profile-set-merge-fields \
        "$(bash_ "\"$HARNESS/bin/profile-set\" $args --expect x --set '{}'" "$W" "$IMPL")" "only the owner changes it"
    [[ "$got" != *"profile_propose"* && "$got" == *"Edit profile form"* ]] \
        && ok "profile-set $args: the refusal does not name profile_propose" || bad "profile-set $args refusal: ${got:0:600}"
done
```

- Что делает: держит обе ветки отказа и id `profile-set-merge-fields`. Проверка подсказки `land` на `:155` теперь
  ждёт `profile_propose`, а не `profile-set --field workflow.ci_check` — эту правку старого test-а разрешает п. 4.
- Почему здесь: Ticket, «Тесты», называет `guard-merge.test.sh`.
- Без него: mutant-ы «`workflow.pipeline` в списке» и «`every` → `some`» прошли бы незамеченными.
- Требование: [Готово, когда](../issues/06-текст-guard-подсказка-land-и-amendment-adr-0115.md#готово-когда)
- Риски и пробелы test-ов: появление карточки и запись по Accept — ручной пункт Ticket-а, shell test их не видит.

## 6. Что сознательно не меняли

- ADR-0115: только датированный Amendment, текст решения не тронут.
- Перевод `docs/features/ru/`: по правилам проекта PR с поведением правит только английские страницы (ADR-0088).
- `harness/skills/epic-wave/step-2-dispatch.md:227`: вне trail-а, остался прежним.

## 7. Как проверено

- `bash harness/hooks/tests/guard-merge.test.sh` — exit 1 до правки guard-а (7 красных), exit 0 после (303).
- `bash harness/hooks/tests/guard-marks.test.sh` — exit 0; остальные shell test-ы guard-а — exit 0.
- `node scripts/vitest-electron.mjs` на `guard-deny`, `guard-policy-parity`, `harness-codex-hooks`, `harness-evals`,
  `harness-evals-run`, `gitattributes` — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему отказ говорит «if this Session has … profile_propose», а не просто «use profile_propose»?
   - Ответ: Harness ставится и без приложения worfy; там у Session нет `worfy-canvas`, и обещанного tool-а не было бы.
   - Строки: `harness/hooks/guard.mjs:1796`, `harness/hooks/guard.mjs:1798`
2. Что получит агент на `profile-set --field workflow.ci_check --field workflow.pipeline --set …` и почему?
   - Ответ: прежний текст без `profile_propose`: `every` требует, чтобы каждое названное поле было предлагаемым, а
     `workflow.pipeline` не из шести.
   - Строки: `harness/hooks/guard.mjs:1797`, `harness/hooks/guard.mjs:1799`
3. Почему список полей в guard-е отдельный, а не импорт из `src/shared/ipc/profile-edit.ts`?
   - Ответ: Harness не читает код приложения; связь двух списков держит только комментарий.
   - Строки: `harness/hooks/guard.mjs:1568`, `harness/hooks/guard.mjs:1569`
