# Code story — worfy-adaptive-rules 11: Правила по окружению — раздел про команды shell с подтверждением только для Claude Code

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Раздел `## Shell commands without a confirmation` (1 804 знака) был последним в `common.md`. Он описывает, какие
команды Claude Code показывает человеку даже в `bypassPermissions`, и что делать в Session без человека. Codex
запускает тот же `hooks.json`, получал тот же текст и платил за него на каждом вызове модели, хотя механизм не его.

- Требование: [Что происходит](../issues/11-правила-по-окружению-shell.md#что-происходит)

## 2. Новая часть shell-claude

Code: `harness/hooks/rules/shell-claude.md:1-4` · key lines: 1

```markdown
## Shell commands without a confirmation

Claude Code asks a human before the shell commands below, even in `bypassPermissions`, and no allow
rule lets them through. In a session without a human (an unattended run) the request is denied and
```

- Что делает: файл — раздел `common.md` с main `7d0ffa795` слово в слово, от заголовка до конца. Своей метки
  `# worfy Harness — … rules` у части нет: hook дописывает её в тот же текст сразу после `common`, и Claude Code
  получает ровно прежние байты (`common.md` + пустая строка + `shell-claude.md` совпадает с `common.md` main по `cmp`).
  Агенты по-прежнему ссылаются на «the common rules, section "Shell commands without a confirmation"».
- Почему здесь: Ticket называет `harness/hooks/rules/shell-claude.md` в «Где в коде», п. 1 «Что делаем».
- Без него: текст нельзя было бы выбирать по Vendor-у отдельно от `common`.
- Требование: [Что делаем, п. 1](../issues/11-правила-по-окружению-shell.md#что-делаем)
- Риски и пробелы test-ов: без метки часть отличается от остальных; проверка метки в разделе 1 test-а ждёт для неё
  заголовок раздела. С меткой Implementer получал бы на 38 знаков больше, и test экономии Ticket-а 10 (не меньше
  1 000 знаков) стал бы красным: 1 024 − 38 < 1 000.

## 3. common.md без раздела

Code: `harness/hooks/rules/common.md:58-60` · key lines: 60

```markdown
  summary may have dropped or bent a fact; the files have not.
- Unbounded output gets filtered before it lands; delegate the run only when no filter does the job.
- Report to the user only what changed and what they need to decide.
```

- Что делает: `common.md` кончается разделом «Context hygiene»; строки на месте раздела нет.
- Почему здесь: п. 3 «Что делаем» — Codex-у раздел не о чём, Claude Code получает его целиком.
- Без него: Claude Code получал бы раздел дважды.
- Требование: [Что делаем, п. 3](../issues/11-правила-по-окружению-shell.md#что-делаем)
- Риски и пробелы test-ов: нет.

## 4. Выбор по Vendor-у в inject-rules

Code: `harness/hooks/inject-rules.mjs:126-130` · key lines: 129

```javascript
    const event = { name: hook?.hook_event_name, cwd: hook?.cwd }
    if (typeof event.name !== "string" || !event.name) fail(`no hook_event_name on stdin; rules part '${part}' not injected`)
    if (part === "orchestrator" && event.name !== PRE_COMPACT && noProfileCovers(event.cwd, here)) text = readPart(here, NO_PROFILE_PART)
    if (part === "common" && !isCodexInput(hook)) text = withPart(text, here, SHELL_PART)
    if (part === "common" && !WITHOUT_WRITING.includes(hook?.agent_type)) text = withPart(text, here, WRITING_PART)
```

- Что делает: для ввода Claude Code дописывает `shell-claude` сразу после `common`, до `writing`; получатели
  Ticket-а 10 не меняются, Implementer и Scout на Claude Code часть получают — они и запускают shell. Ввод Codex
  (`isCodexInput`: `turn_id` или transcript `rollout-*.jsonl`) идёт без неё и файл не читает. `withPart` — прежний
  `withWriting` с именем части параметром: нет файла — `common` идёт без неё, одна строка в stderr.
- Почему здесь: Ticket называет `inject-rules.mjs`, п. 2 «Что делаем»; `isCodexInput` уже решал там PreCompact.
- Без него: Codex по-прежнему платил бы за раздел.
- Требование: [Что делаем, п. 2](../issues/11-правила-по-окружению-shell.md#что-делаем)
- Риски и пробелы test-ов: ввод Codex узнаётся по полям записанной версии 0.166.0; если Codex уберёт `turn_id` или
  переименует transcript, он снова получит раздел — лишние знаки, не потеря правил.

## 5. Test: Codex без части

Code: `harness/hooks/tests/rules-hooks.test.sh:1229-1245` · key lines: 1231, 1239, 1242

```bash
# A Codex input: no text of shell-claude.md, whatever its agent; common and writing are there (section 5b checks the
# whole text). A Codex SubagentStart of the implementer the installer writes (worfy-implementer) too.
W_CODEX_IMPL="${W_CODEX_SUB/\"agent_type\":\"default\"/\"agent_type\":\"worfy-implementer\"}"
for who in codex-session codex-subagent codex-implementer; do
    case "$who" in
        codex-session) input="$W_CODEX_START" ;;
        codex-subagent) input="$W_CODEX_SUB" ;;
        codex-implementer) input="$W_CODEX_IMPL" ;;
    esac
    run_inject common "$input" CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin HARNESS_HOME="$T/hh-writing-none"
    c="$(ctx)"
    [ "$rc" -eq 0 ] && [ "$c" = "$W_CODEX" ] && [ ! -s "$T/err" ] \
        && ok "Codex $who: common and writing, no shell-claude.md" \
        || bad "Codex $who: rc=$rc, stderr '$(head -c 200 "$T/err")', the output is not common + writing"
    [[ "$c" != *'## Shell commands without a confirmation'* && "$c" != *'AskUserQuestion'* && "$c" != *'bypassPermissions'* ]] \
        && ok "Codex $who: no text of shell-claude.md" || bad "Codex $who: carries text of shell-claude.md"
done
```

- Что делает: три ввода Codex получают ровно `common` + `writing`. Рядом в разделе 5c: каждое предложение раздела с
  `7d0ffa795` есть в `shell-claude.md` и нет в `common.md`, файл целиком равен этим предложениям по порядку; ввод
  Claude Code (SessionStart, SubagentStart Implementer-а, Scout-а, Reviewer-а) получает часть сразу после `common`;
  без файла — Claude Code получает `common` и `writing` с одной строкой в stderr, Codex — молча. Раздел 5b и
  `part_with_root` ждут для Claude Code порядок common, shell-claude, writing; темы раздела из `COMMON_TOPICS`
  проверяются в новой части (`SHELL_TOPICS`), «ровно эти разделы» — у обоих файлов.
- Почему здесь: Ticket называет `rules-hooks.test.sh`, раздел «Тесты».
- Без него: mutant «`isCodexInput` всегда `false`» остался бы зелёным.
- Требование: [Готово, когда](../issues/11-правила-по-окружению-shell.md#готово-когда)
- Риски и пробелы test-ов: вводы Codex — строки с полями записанного ввода, не живой Codex; живой путь держит
  `test/contract/codex-parity.test.ts` на fake app-server (зелёный).

## 6. start-context считает часть

Code: `harness/bin/start-context:186-196` · key lines: 187, 194, 195

```javascript
    // The part `name` when the hook added it next, at the head of `rest` (which then loses it); null otherwise.
    const next = (name) => {
        const text = part(name)
        const asAdded = `\n\n${spellRoot(text, HARNESS)}`
        if (text === "" || !rest.startsWith(asAdded)) return null
        rest = rest.slice(asAdded.length)
        return `\n\n${spellRoot(text, COUNTED_ROOT)}`
    }
    const shell = next("shell-claude")
    const writing = next("writing")
    return { common: spellRoot(common, COUNTED_ROOT), shell, writing, user: rest }
```

- Что делает: после `common` по очереди отделяет `shell-claude` и `writing`, каждую — своей считаемой строкой;
  остальное — правила пользователя, не считаются. На текстах этого PR: implementer 14 487 token-ов из 15 000,
  reviewer и verifier 13 522, scout 4 330 — те же байты, что до разделения.
- Почему здесь: в «Где в коде» Ticket-а файла нет; без правки `writing` после `shell-claude` не узнавалась, и обе
  части уходили в несчитаемую долю «rules of the user».
- Без него: около 670 token-ов `shell-claude` (и `writing` у reviewer-а и verifier-а) выпадали бы из порога.
- Требование: не записано
- Риски и пробелы test-ов: `start-context.test.sh` проверяет часть на fixture, не на реальном тексте; mutant
  «`shell-claude` не выделена» не прогонялся.

## 7. Что сознательно не меняли

- Строка `agents/implementer.md` и `agents/reviewer.md` «follow the common rules, section "Shell commands without a
  confirmation"» осталась: на Claude Code раздел приходит внутри текста `common`. Агенты Codex, которые worfy пишет из
  тех же определений, ссылаются на раздел, которого не получают; правило им и не нужно.
- `test/contract/codex-parity.test.ts`, row 7, меряет `common` вводом без полей Codex, то есть как Claude Code; размер
  тот же, что до Ticket-а.

## 8. Как проверено

`bash harness/hooks/tests/rules-hooks.test.sh` — до правки exit 1 (58 проверок красные), после — exit 0 (558);
`session-hooks.test.sh`, `hook-cost.test.sh`, `start-context.test.sh`, `agents-text.test.sh`,
`plugin-neutral.test.sh` — exit 0; `node scripts/vitest-electron.mjs` с `codex-parity`, `harness-hook-stdin`,
`harness-plugin`, `harness-evals-run`, `harness-evals`, `gitattributes`, `harness-migrate`, `project-instructions`,
`project-instructions-app`, `test-timeout-scale` — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0. Mutant-ы красные в
`rules-hooks.test.sh`: `isCodexInput` всегда `false` (10 проверок), `shell-claude` после `writing` (30), части нет
совсем (36).

## Проверить себя

### 1. Почему у shell-claude.md нет метки `# worfy Harness — … rules`, как у других частей?

Ответ: часть идёт внутри текста `common`; с меткой Claude Code получал бы другой текст, ссылки агентов на раздел
«common rules» вели бы под чужую метку, а Implementer потерял бы 38 знаков экономии Ticket-а 10 — test её ловит.

Строки: `harness/hooks/tests/rules-hooks.test.sh:76-83`

### 2. Почему часть стоит между common и writing, а не после writing?

Ответ: так Claude Code получает байт в байт прежний текст: раздел был последним в `common`, а `writing` шла после
`common`.

Строки: `harness/hooks/inject-rules.mjs:126-130`

### 3. Что получит Codex-Implementer и прочитает ли hook файл?

Ответ: `common` и `writing`: имя `worfy-implementer` не в списке Ticket-а 10. `shell-claude.md` для ввода Codex hook
не читает вовсе, поэтому без этого файла на Codex в stderr ничего не пишется.

Строки: `harness/hooks/tests/rules-hooks.test.sh:1229-1245`
