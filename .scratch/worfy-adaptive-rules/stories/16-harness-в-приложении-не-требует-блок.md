# Code story — worfy-adaptive-rules 16: Harness не требует блок статуса у Orchestrator-а worfy; остальные Session-и и standalone — как сейчас

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 16 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 15 приложение строит блок статуса Orchestrator-а само и ставит его запуску `WORFY_STATUS_BY_APP=1`.
Правила Harness всё равно требовали от модели четыре строки Stage / Now / Next / Waiting в каждом рабочем ходе: модель
платила за текст правила и писала блок, который приложение не читает.

- Требование: [Что происходит](../issues/16-harness-в-приложении-не-требует-блок.md#что-происходит)

## 2. Метки вокруг правила блока

Code: `harness/hooks/rules/orchestrator.md:121-149` · key lines: 123, 146, 148

```markdown
## Phase 3 — state, then report

<!-- status-block -->
**Every turn that does work ends with a four-line status block**, in the language of reports,
after the prose.

**The Stage line is a line of `epic-status`** when the project keeps tickets (`tickets.path`): a
hook hands this turn's lines in with the prompt. Copy the line of the epic of the work at hand. When
it is not among them, or a ticket status changed this turn, run
`${CLAUDE_PLUGIN_ROOT}/bin/epic-status <epic>` and copy its line; only then write the block. With
no tickets it is one plain phrase naming the stage.

The four labels are fixed English tokens whatever the language of reports — worfy parses them;
only the text after each label follows that language:

    — Stage: <this turn's epic-status line; a phrase only with no tickets>
    — Now: <what is true right now>
    — Next: <the single next step>
    — Waiting: <what is needed from the user, or "nothing" in the language of reports>

Rules that keep it honest:

- Only verified state goes in.
- Skip it on purely conversational turns — there it is noise, not signal.
- It is a status line, not a second summary. Four lines, no prose.
<!-- /status-block -->

**In the report, "done" comes after a green run**, not after the last edit lands. Failing tests
are reported as failing.
```

- Что делает: правило блока — от «Every turn that does work» до «Four lines, no prose.» — стоит между двумя строками
  меток; заголовок Phase 3 и правила про `bin/ticket`, state file и ADR — снаружи. Так же размечен раздел «Phase 3 —
  status block» короткой формы (`orchestrator-no-profile.md:26-36`). Предложения про «done» после зелёного прогона
  вынесены из пункта блока в отдельный абзац после метки.
- Почему здесь: Ticket называет оба файла в «Где в коде», п. 1 «Что делаем»; вынос «done» — урок review Ticket-а 11 из
  брифа: убирая правило у части Session-ов, оставлять предложения, смысл которых им ещё нужен.
- Без него: hook не знал бы, где кончается правило блока; Orchestrator в worfy терял бы правило «done только после
  зелёного прогона» вместе с блоком.
- Требование: [Что делаем, п. 1](../issues/16-harness-в-приложении-не-требует-блок.md#что-делаем)
- Риски и пробелы test-ов: короткая форма с метками упиралась в предел test-а 1 500 знаков; предел не поднят, из
  строки `— Waiting:` убран повтор «in the language of reports» (1 493 знака). Платный eval `status-block` на новом
  тексте не запускался.

## 3. Выбор текста в inject-rules

Code: `harness/hooks/inject-rules.mjs:168-173` · key lines: 171, 172

```javascript
// `text` with the rule of the status block as this Session gets it (see the head of this file): replaced by one line
// where worfy builds the block (WORFY_STATUS_BY_APP=1), kept without its marker lines anywhere else.
function withStatusRule(text) {
    if (process.env[STATUS_BY_APP_VARIABLE] === "1") text = text.replace(STATUS_BLOCK, STATUS_BY_APP_LINE)
    return text.replace(STATUS_MARKER, "")
}
```

- Что делает: при `WORFY_STATUS_BY_APP=1` текст между метками (вместе с ними) заменяется одной строкой «worfy builds
  this Session's status block … do not write one, even where a skill asks for it.»; затем в любом случае вырезаются оставшиеся строки меток. Вызов —
  сразу после выбора формы `orchestrator` (`:144`), для любой части: ни одна часть не уходит со строкой метки.
  Значение, кроме `1`, — как без переменной.
- Почему здесь: Ticket называет `inject-rules.mjs`, п. 2–3 «Что делаем»; hook уже выбирает текст по окружению
  (`WORFY_SESSION_KIND`). «even where a skill asks for it» — review первого круга: блок просят и skills отчёта Wave,
  `continuous-audit` и `overnight-fix-loop`, а их текст один для всех Session-ов.
- Без него: метки дошли бы до модели, а Orchestrator в worfy по-прежнему получал бы требование блока — от правил или
  от skill-а, по которому заканчивает Wave.
- Требование: [Что делаем, п. 2](../issues/16-harness-в-приложении-не-требует-блок.md#что-делаем)
- Риски и пробелы test-ов: регулярное выражение принимает `\r\n`, но test гоняет только LF (`.gitattributes` держит
  `harness/` в LF). Живой Orchestrator в worfy с переменной не запускался — ручной пункт Ticket-а.

## 4. Test: обе формы, с переменной и без

Code: `harness/hooks/tests/rules-hooks.test.sh:460-475` · key lines: 464, 467, 472

```bash
for form in orchestrator orchestrator-no-profile; do
    dir="$REGD"
    [ "$form" = orchestrator-no-profile ] && dir="$PLAIN"
    in="{\"hook_event_name\":\"SessionStart\",\"cwd\":\"$dir\"}"
    run_inject orchestrator "$in" -u WORFY_STATUS_BY_APP CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${IN_PROJECT[@]}"
    expect_status "no WORFY_STATUS_BY_APP, $form" "$form" "$(with_root "$form")"
    expect_block "no WORFY_STATUS_BY_APP, $form"
    for value in 0 true ''; do
        run_inject orchestrator "$in" WORFY_STATUS_BY_APP="$value" CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${IN_PROJECT[@]}"
        expect_status "WORFY_STATUS_BY_APP='$value', $form: as without it" "$form" "$(with_root "$form")"
        expect_block "WORFY_STATUS_BY_APP='$value', $form"
    done
    run_inject orchestrator "$in" WORFY_STATUS_BY_APP=1 CLAUDE_PLUGIN_ROOT=/opt/worfy-plugin "${IN_PROJECT[@]}"
    expect_status "WORFY_STATUS_BY_APP=1, $form" "$form" "$(by_app "$form")"
    expect_no_block "WORFY_STATUS_BY_APP=1, $form" "$form"
done
```

- Что делает: полная форма — в зарегистрированном проекте, короткая — в папке без профиля. Без переменной и со
  значениями `0`, `true`, пустым вывод равен файлу без строк меток, четыре метки и «four-line status block» на месте.
  С `1` вывод равен файлу с заменой, меток блока и «four-line status block» нет, строка-замена — ровно одна,
  «Ticket status moves through» (полная) или заголовок Phase 3 (короткая) — на месте. Рядом: одна пара меток в каждом
  файле под заголовком Phase 3, «done» после зелёного прогона остаётся с переменной, Product Session и `common` с
  переменной не меняются. Ранние проверки (`with_root`, `part_with_root`) сравнивают с файлом без строк меток.
- Почему здесь: Ticket называет `rules-hooks.test.sh`, раздел «Тесты».
- Без него: mutant-ы «проверка переменной всегда истинна» (33 проверки красные), «метки не вырезаются» (34), «любое
  непустое значение» (проверки `0` и `true` красные) остались бы зелёными.
- Требование: [Готово, когда](../issues/16-harness-в-приложении-не-требует-блок.md#готово-когда)
- Риски и пробелы test-ов: hook запускается отдельным процессом с переменной в окружении, не из живого Claude Code.

## 5. Что сознательно не меняли

Hook `stage-lines.mjs` по-прежнему подаёт строки Stage и Orchestrator-у worfy — это Ticket 17. Обычная Session на
Session Node, запуск по расписанию и Claude Code в терминале переменной не получают и пишут блок, как раньше.

## 6. Как проверено

`bash harness/hooks/tests/rules-hooks.test.sh` — exit 0 (607); `session-hooks.test.sh`, `hook-cost.test.sh`,
`start-context.test.sh`, `agents-text.test.sh`, `plugin-neutral.test.sh` — exit 0; `node scripts/vitest-electron.mjs`
с `codex-parity`, `harness-hook-stdin`, `harness-evals`, `harness-evals-run`, `harness-plugin`, `test-timeout-scale`,
`project-instructions`, `project-instructions-app` и test-ами feature pages — exit 0; `pnpm typecheck`, `pnpm lint` —
exit 0. Gate fast не запускался (бриф: на этом Mac он зависает).

## Проверить себя

### 1. Что получит Orchestrator, если приложение поставит `WORFY_STATUS_BY_APP=true`?

Ответ: полное правило блока, как без переменной: hook сравнивает значение строго с `"1"`, остальные значения только
снимают строки меток.

Строки: `harness/hooks/inject-rules.mjs:168-173`

### 2. Почему фраза про «done» после зелёного прогона стоит после закрывающей метки, а не в списке правил блока?

Ответ: всё между метками у Orchestrator-а worfy заменяется одной строкой; отчёт он пишет и без блока, и правило
честного «done» ему по-прежнему нужно.

Строки: `harness/hooks/rules/orchestrator.md:121-149`
