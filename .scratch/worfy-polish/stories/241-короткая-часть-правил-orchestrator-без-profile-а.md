# Code story — worfy-polish 241: Короткая часть правил orchestrator-а в папке без profile-а: plugin добавляет ~7 тысяч token-ов к каждому вызову модели

Kind: pr · Epic: worfy-polish · Ticket: 241 · PR: - · Language: ru

## 1. Что было не так

Hook `SessionStart` отдавал главной Session-и полную часть `orchestrator.md` (сейчас 9 519 знаков) в любой папке.
Почти вся она — эпики, Wave-ы, Ticket-ы, `qmd`, `land`, Quota — требует profile-а, а Session платит за этот текст на
каждом вызове модели. В пилоте это часть разницы цены с Claude Code без plugin-а. Пилот шёл на машине без реестра
Harness, где `bin/profile` выходит с кодом 1 (ENOENT), а не 3.

- Требование: [Что происходит](../issues/241-короткая-часть-правил-orchestrator-без-profile-а.md#что-происходит)

## 2. Одна проверка «реестра нет совсем»

Code: `harness/hooks/gate-paths.mjs:41-49` · key lines: 42, 44, 47

```js
export function noGateRegistry(env = process.env, cwd) {
    if (env.CLAUDE_GATE_CONFIG) return false
    try {
        fs.lstatSync(gateConfigFile(env, cwd))
        return false
    } catch (e) {
        return e?.code === "ENOENT"
    }
}
```

- Что делает: «реестра нет» только при отсутствии `CLAUDE_GATE_CONFIG` и ошибке `ENOENT` от `lstat` по пути, который
  даёт `gateConfigFile`. Битая символическая ссылка (у неё `lstat` успешен) и папка `gate/` без права поиска
  (`EACCES`) — реестр, который нельзя прочитать.
- Почему здесь: бриф Orchestrator-а велит держать проверку в одном общем модуле под `harness/` для `guard.mjs` и
  `inject-rules.mjs` и считать отсутствием только `ENOENT`; `gateConfigFile` уже лежит в этом модуле.
- Без него: `fs.existsSync` в прежней копии guard-а считал оба нечитаемых случая «реестра нет», и раздел 6 молчал.
- Требование: [Что строить, пункт 1](../issues/241-короткая-часть-правил-orchestrator-без-profile-а.md#что-строить)
- Риски и пробелы test-ов: Harness home, который сам является битой ссылкой, даёт `ENOENT` и читается как «реестра
  нет». Случаи ссылки и прав на Windows и под root пропускаются test-ами со строкой `skip`.

## 3. Hook выбирает форму части по папке

Code: `harness/hooks/inject-rules.mjs:155-168` · key lines: 162, 163, 167

```js
function noProfileCovers(cwd, here) {
    let dir
    try {
        dir = folderOf(cwd)
    } catch {
        return false
    }
    const run = runProfile(dir, here)
    if (run.error) {
        process.stderr.write(`inject-rules: bin/profile did not answer (${run.error.code || run.error.message}); the whole orchestrator part goes\n`)
        return false
    }
    return run.status === 3 || (run.status !== 0 && noGateRegistry(process.env, dir))
}
```

- Что делает: один вызов `bin/profile -C <папка> --json` с ожиданием 5 s. Код 3 или неуспех без реестра — короткая
  часть; код 0, сломанный profile или реестр, `bin/profile` без ответа — полная. Вызывает её строка 111 `main` только
  для части `orchestrator` и не на `PreCompact`.
- Почему здесь: тикет называет `harness/hooks/inject-rules.mjs` в «Где в коде»; вызов `bin/profile` с тем же
  ожиданием уже был у части `common`, он вынесен в `runProfile`.
- Без него: Session в папке без profile-а получает 9 519 знаков вместо 1 469.
- Требование: [Что строить, пункт 1](../issues/241-короткая-часть-правил-orchestrator-без-profile-а.md#что-строить)
- Риски и пробелы test-ов: при любом сомнении остаётся полная часть — сбой стоит денег, а не правил. Время hook-а с
  зависшим `bin/profile` проверено (меньше 10 s), с медленным, но живым — нет.

## 4. Полная часть называет оба условия

Code: `harness/hooks/rules/orchestrator.md:103-107` · key lines: 103, 104, 105

```markdown
- **No profile — no reviewer by default.** When `profile` exits `3`, or `1` with no Harness
  registry, run no `worfy:reviewer` agent unless the user asks for a review; a ticket naming a
  review depth counts as asking. Run the project's tests yourself and say in one line of the report
  that no subagent reviewed the change, and why. In a project with a profile, the two rules that
  follow decide.
```

- Что делает: исключение Phase 2 срабатывает и при коде 1 без реестра; Ticket с названной глубиной review — просьба
  о review. Те же слова стоят в короткой части `orchestrator-no-profile.md`.
- Почему здесь: бриф Orchestrator-а по находкам review PR #2903 (Ticket 240), пункты 2–4, и по коду 1 без реестра.
- Без него: в пилотной среде (код 1) полная часть сама себе противоречит — исключение только для кода 3.
- Требование: [Что строить, пункт 1](../issues/241-короткая-часть-правил-orchestrator-без-profile-а.md#что-строить)
- Риски и пробелы test-ов: полная часть с длинным корнем plugin-а — 9 939 из 10 000 знаков; правки текста пришлось
  сократить, запас мал.

## 5. Test-ы: какая форма где

Code: `harness/hooks/tests/rules-hooks.test.sh:292-307` · key lines: 293, 295, 298, 303, 307

```bash
run_inject orchestrator "{\"hook_event_name\":\"SessionStart\",\"cwd\":\"$PLAIN\"}" CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${IN_PROJECT[@]}"
expect_part "a folder the registry does not cover (profile exit 3)" orchestrator-no-profile
run_inject orchestrator "{\"hook_event_name\":\"SessionStart\",\"cwd\":\"$REGD\"}" CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${IN_PROJECT[@]}"
expect_part "a registered project (profile exit 0)" orchestrator
started=$SECONDS
run_inject orchestrator "{\"hook_event_name\":\"SessionStart\",\"cwd\":\"$REGD\"}" CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${NO_REG[@]}"
expect_part "a git repository on a machine with no Harness registry at all (profile exit 1, ENOENT)" orchestrator-no-profile
[ $((SECONDS - started)) -lt 10 ] && ok "no registry: the hook ends inside its 10 s timeout" || bad "no registry: the hook took $((SECONDS - started)) s"
run_inject orchestrator "{\"hook_event_name\":\"SessionStart\",\"cwd\":\"$PLAIN\"}" CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${NO_REG[@]}"
expect_part "a plain folder on a machine with no Harness registry at all" orchestrator-no-profile
run_inject orchestrator "{\"hook_event_name\":\"SessionStart\",\"cwd\":\"$PLAIN\"}" CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${NO_REG[@]}" HARNESS_HOME="$T/hh-broken"
expect_part "a registry that cannot be read (profile exit 1)" orchestrator
run_inject orchestrator "{\"hook_event_name\":\"SessionStart\",\"cwd\":\"$PLAIN\"}" CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${NO_REG[@]}" HOME="$T/home-legacy" USERPROFILE="$T/home-legacy"
expect_part "a broken registry in the old place only" orchestrator
run_inject orchestrator "{\"hook_event_name\":\"SessionStart\",\"cwd\":\"$PLAIN\"}" CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${NO_REG[@]}" CLAUDE_GATE_CONFIG="$T/hh-none/gone.json"
expect_part "CLAUDE_GATE_CONFIG names a registry that is not there" orchestrator
```

- Что делает: папка вне реестра и машина без реестра дают короткую часть; зарегистрированный проект и сломанные
  реестры — полную. Ниже в файле — битая ссылка, `gate/` без права поиска, зависший `bin/profile`, размер короткой
  части ≤ 1 500 знаков и одинаковое правило review в обеих формах.
- Почему здесь: тикет называет `harness/hooks/tests/rules-hooks.test.sh`.
- Без него: короткая часть в проекте с profile-ом или полная без него не ловится.
- Требование: [Готово, когда](../issues/241-короткая-часть-правил-orchestrator-без-profile-а.md#готово-когда)
- Риски и пробелы test-ов: прежние проверки полной части теперь передают hook-у свой реестр (`IN_PROJECT`), иначе
  папка `/tmp` дала бы короткую часть; `HOME` и `USERPROFILE` подменены, чтобы реестр владельца в старом месте не
  мешал.

## 6. Что сознательно не меняли

- Часть `common` (пункт 2 «Что строить»).
- Из полной части в короткую перешёл только четырёхстрочный блок статуса, сверх перечня тикета: worfy читает его для
  Node Orchestrator-а, а Project в worfy бывает без profile-а (review r1 PR #2922).
- Повтор пилота на подписке — решение Orchestrator-а.

## 7. Как проверено

- `bash harness/hooks/tests/rules-hooks.test.sh`: до правки exit 1 (новые проверки красные); после — exit 0,
  `passed: 441, failed: 0`. Проверка четырёх меток блока статуса была красной до его возврата в короткую часть.
- `bash harness/hooks/tests/guard-merge.test.sh`: до правки exit 1, `passed 286, failed 2` (битая ссылка и `gate/`
  без права поиска); после — exit 0, `passed 288, failed 0`.
- Mutant-ы: `existsSync` вместо `lstat` — красные по 2 в обоих файлах; без условия «нет реестра» — 2; без кода 3 —
  1; лишнее предложение в строке кода 1/2 — 1; лишнее предложение в пункте Phase 2 — 1.
- `start-context`, `plugin-neutral`, `agents-text`, `harness-home` — exit 0; vitest на 12 файлах, которые читают
  `orchestrator.md` или запускают `inject-rules.mjs` и `guard.mjs`, — exit 0 (часть `harness-plugin.test.ts` с
  Claude Code не запускалась).
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему битая ссылка на месте реестра даёт полную часть, а не короткую?
   Ответ: отсутствием считается только `ENOENT` от `lstat`, а `lstat` битой ссылки успешен — это реестр, который
   нельзя прочитать, и для него полная часть велит сообщить о поломке.
   Строки: `harness/hooks/gate-paths.mjs:44-47`
2. Что получит Session, если `bin/profile` не ответил за 5 s?
   Ответ: полную часть и одну строку в stderr: при сомнении hook не урезает правила.
   Строки: `harness/hooks/inject-rules.mjs:163-166`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 2 of ticket worfy-polish 241 (head cb11ee133). The round-1 finding is fixed: `harness/hooks/rules/orchestrator-no-profile.md` has «Phase 3 — status block» again — the four fixed English labels `— Stage:` / `— Now:` / `— Next:` / `— Waiting:`, Stage as one plain phrase, only verified state, skipped on purely conversational turns. The part is 1,469 characters, under the 1,500 limit. `rules-hooks.test.sh` section 2c now checks each label line and the five phrases of the rule (red before the fix, 9 FAIL, per the implementer). «Итог» names the ENOTDIR case (round-1 low 2) and the recounted saving. The delta touches only the short part, its test, the docs page, the ticket and the story.
>
> Commands (Orchestrator, on the head): bash harness/hooks/tests/rules-hooks.test.sh 441 passed exit 0; bash harness/bin/tests/plugin-neutral.test.sh exit 0. Implementer: guard-merge 288, start-context 167, agents-text 661, 11 vitest files (946 passed), pnpm lint, pnpm typecheck — exit 0.
> Left as noted (low, round 1): the 10,000-character limit of the full part is held only by tests.
>
> Review depth: medium — ticket worfy-polish 241, narrow round 2 (Orchestrator)
> Review tokens: not measured
