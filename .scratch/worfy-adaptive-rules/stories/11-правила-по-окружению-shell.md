# Code story — worfy-adaptive-rules 11: Правила по окружению — раздел про команды shell с подтверждением только для Claude Code

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Раздел `## Shell commands without a confirmation` (1 804 знака) был последним в `common.md`. Большая его часть — механизм
Claude Code: какие команды он показывает человеку даже в `bypassPermissions`, его отказ в вопросе (`AskUserQuestion`)
в Session без человека, git в isolation worktree. Codex запускает тот же `hooks.json`, получал этот текст и платил за
него на каждом вызове модели.

- Требование: [Что происходит](../issues/11-правила-по-окружению-shell.md#что-происходит)

## 2. Новая часть shell-claude

Code: `harness/hooks/rules/shell-claude.md:17-21` · key lines: 21

```markdown
- With isolation `"worktree"`, git that Claude Code cannot prove stays in the tree: one git command
  per call, literal paths, no `$(…)`, loops or `xargs`; read main by `git show origin/main:<path>`,
  not by `cd` to the shared checkout.

In a session without a human a question is refused too: there, do not call `AskUserQuestion`.
```

- Что делает: файл — механизмы Claude Code из прежнего раздела, слово в слово: заголовок, вступление про
  подтверждение, три пункта (`rm`, `-c`-script, git в isolation worktree) и отказ в вопросе. Своей метки
  `# worfy Harness — … rules` у части нет: hook дописывает её в тот же текст после `common`, и агенты по-прежнему
  называют её «the common rules, section "Shell commands without a confirmation"».
- Почему здесь: Ticket называет `harness/hooks/rules/shell-claude.md` в «Где в коде», п. 1 «Что делаем»; что
  оставить в `common` — review первого круга (REJECTED, пункт med).
- Без него: текст нельзя было бы выбирать по Vendor-у отдельно от `common`.
- Требование: [Что делаем, п. 1](../issues/11-правила-по-окружению-shell.md#что-делаем)
- Риски и пробелы test-ов: без метки часть отличается от остальных; проверка метки в разделе 1 test-а ждёт для неё
  заголовок раздела. Метка стоила бы 38 знаков, а запас test-а экономии Ticket-а 10 теперь 2 знака (1 002 при
  пороге 1 000).

## 3. Что осталось в common: glob и Session без человека

Code: `harness/hooks/rules/common.md:59-67` · key lines: 60, 63, 65

```markdown
- Unbounded output gets filtered before it lands; delegate the run only when no filter does the job.
- Quote a glob argument (`--include='*.ts'`): zsh stops at one that matches nothing.
- Report to the user only what changed and what they need to decide.

## Unattended runs

Decide by the project's rules, recorded decisions and the brief; say so in the report. A choice only
the user can make (money, deleted data, an irreversible step, an unrecorded direction) goes into the
ticket as a question; go on with work it does not block.
```

- Что делает: «Quote a glob argument» — поведение zsh, не Claude Code — стал пунктом Context hygiene. Что решать в
  Session без человека и что нести в Ticket вопросом — новый раздел «Unattended runs». Оба текста — слово в слово
  из прежнего раздела, их получают и Claude Code, и Codex.
- Почему здесь: review первого круга: неприсмотренный Codex-Orchestrator (Autopilot, Full access) иначе терял правило;
  spec, B1, подключает по окружению только механизм, смысл не убирает. Место пункта и имя раздела выбраны по запасу
  знаков: раздел с более длинным именем оставлял экономию Implementer-а меньше 1 000.
- Без него: Codex терял бы правило Session без человека.
- Требование: [Источник: spec, «Claude Code и Codex»](../spec.md#claude-code-и-codex)
- Риски и пробелы test-ов: на Claude Code порядок изменился — эти два текста идут до раздела shell, а не в его конце;
  test раздела 5b держит новый порядок целиком.

## 4. Выбор по Vendor-у в inject-rules

Code: `harness/hooks/inject-rules.mjs:127-130` · key lines: 130

```javascript
    const event = { name: hook?.hook_event_name, cwd: hook?.cwd }
    if (typeof event.name !== "string" || !event.name) fail(`no hook_event_name on stdin; rules part '${part}' not injected`)
    if (part === "orchestrator" && event.name !== PRE_COMPACT && noProfileCovers(event.cwd, here)) text = readPart(here, NO_PROFILE_PART)
    if (part === "common" && !isCodexInput(hook)) text = withPart(text, here, SHELL_PART)
```

- Что делает: для ввода Claude Code дописывает `shell-claude` сразу после `common`, до `writing` (строка ниже);
  получатели Ticket-а 10 не меняются, Implementer и Scout на Claude Code часть получают — они и запускают shell. Ввод
  Codex (`isCodexInput`: `turn_id` или transcript `rollout-*.jsonl`) идёт без неё и файл не читает. `withPart` —
  прежний `withWriting` с именем части параметром: нет файла — `common` идёт без неё, одна строка в stderr.
- Почему здесь: Ticket называет `inject-rules.mjs`, п. 2 «Что делаем»; `isCodexInput` уже решал там PreCompact.
- Без него: Codex по-прежнему платил бы за механизм Claude Code.
- Требование: [Что делаем, п. 2](../issues/11-правила-по-окружению-shell.md#что-делаем)
- Риски и пробелы test-ов: ввод Codex узнаётся по полям записанной версии 0.166.0; если Codex уберёт `turn_id` или
  переименует transcript, он снова получит часть — лишние знаки, не потеря правил.

## 5. Test: Codex без части, но с правилом Session без человека

Code: `harness/hooks/tests/rules-hooks.test.sh:1261-1285` · key lines: 1272, 1275, 1280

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
    # What holds on any vendor reaches Codex: what to decide in a run without a person, and quoting a glob.
    cf="$(printf '%s' "$c" | tr '\n' ' ' | tr -s ' ')"
    missing=""
    for s in "${SHELL_KEPT_SENTENCES[@]}"; do
        [ "$(count_in "$cf" "$s")" = 1 ] || missing="$missing [$s]"
    done
    [ -z "$missing" ] && ok "Codex $who: the unattended-run sentences and the glob rule, once each" \
        || bad "Codex $who: not exactly once:$missing"
done
```

- Что делает: три ввода Codex (SessionStart, SubagentStart, SubagentStart Implementer-а) получают ровно `common` +
  `writing`, без текста `shell-claude.md`, и каждое из трёх оставленных предложений — ровно один раз. Рядом в разделе
  5c: каждое предложение прежнего раздела ровно в одном из двух файлов; `shell-claude.md` целиком — свои предложения по
  порядку; «Unattended runs» — два предложения слово в слово; ввод Claude Code (SessionStart, SubagentStart
  Implementer-а, Scout-а, Reviewer-а) получает часть сразу после `common` и каждое предложение прежнего раздела ровно
  один раз. Без файла — Claude Code получает `common` и `writing` с одной строкой в stderr, Codex — молча.
- Почему здесь: Ticket называет `rules-hooks.test.sh`, раздел «Тесты»; проверка вывода Codex — review первого круга.
- Без него: mutant-ы «`isCodexInput` всегда `false`», «предложений нет в `common.md`» и «они снова в
  `shell-claude.md`» остались бы зелёными.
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
  остальное — правила пользователя, не считаются. На текстах этого PR: implementer 14 504 token-а из 15 000,
  reviewer и verifier 13 540, scout 4 338.
- Почему здесь: в «Где в коде» Ticket-а файла нет; без правки `writing` после `shell-claude` не узнавалась, и обе
  части уходили в несчитаемую долю «rules of the user».
- Без него: около 540 token-ов `shell-claude` (и `writing` у reviewer-а и verifier-а) выпадали бы из порога.
- Требование: не записано
- Риски и пробелы test-ов: `start-context.test.sh` проверяет часть на fixture, не на реальном тексте; mutant
  «`shell-claude` не выделена» не прогонялся.

## 7. Ссылка агентов не обещает раздел на Codex

Code: `harness/agents/implementer.md:68-70` · key lines: 69, 70

```markdown
Deleting files and multi-line `sh -c` scripts: need a clean directory — make a new one with
`mktemp -d`, do not clean an old one. On Claude Code they also follow the common rules, section
"Shell commands without a confirmation".
```

- Что делает: правило про чистую папку идёт без условий; ссылка на раздел — только «On Claude Code». Так же в
  `harness/agents/reviewer.md:122-124`. Эти тексты worfy пишет в агенты Codex как есть, а раздела Codex не получает.
- Почему здесь: review первого круга (REJECTED, пункт low).
- Без него: агент Codex искал бы раздел, которого у него нет.
- Требование: [Что делаем, п. 2](../issues/11-правила-по-окружению-shell.md#что-делаем)
- Риски и пробелы test-ов: `agents-text.test.sh` держит новую ссылку и запрещает прежнюю безусловную; mutant «прежний
  текст `implementer.md`» — 2 проверки красные.

## 8. Как проверено

`bash harness/hooks/tests/rules-hooks.test.sh` — до первого круга exit 1 (58 проверок красные), сейчас exit 0 (568);
`session-hooks.test.sh`, `hook-cost.test.sh`, `start-context.test.sh`, `agents-text.test.sh`,
`plugin-neutral.test.sh` — exit 0; `node scripts/vitest-electron.mjs` с `codex-parity`, `harness-hook-stdin`,
`harness-plugin`, `harness-evals-run`, `project-instructions`, `test-timeout-scale` — exit 0; `pnpm typecheck`,
`pnpm lint` — exit 0. Mutant-ы красные в `rules-hooks.test.sh`: `isCodexInput` всегда `false` (10 проверок),
`shell-claude` после `writing` (30), части нет совсем (36), предложений Session без человека нет в `common.md` (12),
они снова в `shell-claude.md` (9).

## Проверить себя

### 1. Почему «Decide by the project's rules…» не ушло в shell-claude вместе с `AskUserQuestion`?

Ответ: отказ в вопросе — механизм Claude Code, а что решать без человека и что нести в Ticket вопросом — правило для
любого Vendor-а; неприсмотренный Codex-Orchestrator без него терял бы его.

Строки: `harness/hooks/rules/common.md:59-67`

### 2. Что получит Codex-Implementer и прочитает ли hook файл?

Ответ: `common` и `writing`, с разделом «Unattended runs» и правилом glob внутри `common`; имя `worfy-implementer` не в
списке Ticket-а 10. `shell-claude.md` для ввода Codex hook не читает вовсе.

Строки: `harness/hooks/tests/rules-hooks.test.sh:1261-1285`

### 3. Почему ссылка агентов на раздел начинается с «On Claude Code»?

Ответ: из тех же файлов worfy пишет агентов Codex, а Codex раздела не получает; правило про новую папку `mktemp -d`
стоит отдельно и действует везде.

Строки: `harness/agents/implementer.md:68-70`
