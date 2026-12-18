# Code story — worfy-adaptive-rules 17: `stage-lines.mjs` молчит у Orchestrator-а, чей блок статуса строит приложение

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 16 Orchestrator в приложении (только он получает `WORFY_STATUS_BY_APP=1`, Ticket 15) блок статуса не
пишет. Hook `UserPromptSubmit` `stage-lines.mjs` всё равно подавал ему строки Stage на каждый prompt: модель платила за
текст, который ей не нужен, а prompt ждал `epic-status` до 2,5 с.

- Требование: [Что происходит](../issues/17-stage-lines-молчит-в-приложении.md#что-происходит)

## 2. Проверка переменной в hook-е

Code: `harness/hooks/stage-lines.mjs:176-180` · key lines: 179

```javascript
async function main() {
    const input = await readStdin(firstByteWait(FIRST_BYTE_MS["stage-lines.mjs"], "CLAUDE_HOOK_STDIN_WAIT_MS"))
    if (process.env.WORFY_SESSION_KIND === "product") return
    if (process.env.WORFY_STATUS_BY_APP === "1") return
    if (!input.trim()) return
```

- Что делает: при значении ровно `"1"` hook выходит до разбора входа: ни stdout, ни stderr, exit 0, ни `bin/profile`,
  ни `epic-status` не запускаются. Любое другое значение (`0`, `true`, пустое) — как без переменной, строки прежние.
- Почему здесь: Ticket велит поставить проверку рядом с проверкой Product Session, тем же способом; строгое
  сравнение с `"1"` — как в `inject-rules.mjs` Ticket-а 16, чтобы правило и hook решали одинаково. Stdin читается до
  проверки, как и для Product Session; почему именно так — not recorded.
- Без него: Orchestrator в приложении получал бы на каждый prompt строки для блока, который ему запрещено писать.
- Требование: [Что делаем, п. 1–2](../issues/17-stage-lines-молчит-в-приложении.md#что-делаем)
- Риски и пробелы test-ов: Codex запускает тот же `hooks.json` и тот же процесс hook-а; test подаёт вход в форме Codex
  (`turn_id`, rollout-транскрипт), но живой Codex с переменной не запускался.

## 3. after-compact спрашивает Epic без переменной

Code: `harness/hooks/after-compact.mjs:191-198` · key lines: 196, 197, 198

```javascript
/**
 * The Epic of the first Stage line stage-lines.mjs gives for `cwd`, or "". Asked without WORFY_STATUS_BY_APP: that
 * variable keeps the hook silent where worfy builds the status block, and the Epic in play is wanted there too.
 */
async function firstInPlay(cwd) {
    const env = { ...process.env }
    delete env.WORFY_STATUS_BY_APP
    const r = await node(path.join(here, "stage-lines.mjs"), [], cwd, { ms: STAGE_MS, input: JSON.stringify({ hook_event_name: "UserPromptSubmit", cwd }), env })
```

- Что делает: hook после compaction запускает `stage-lines.mjs` дочерним процессом, чтобы узнать первый Epic в
  работе; теперь этот процесс стартует без `WORFY_STATUS_BY_APP`. `run` принимает `env` (по умолчанию —
  `process.env`, как было).
- Почему здесь: файла нет в «Где в коде» Ticket-а; его требует diff — проверка из шага 2 иначе отключила бы и этот
  вызов. Orchestrator, которого открыл человек, `WORFY_EPIC` не получает (шапка
  `test/contract/orchestrator-wave-epic.test.ts`), а `WORFY_STATUS_BY_APP=1` получает.
- Без него: такой Orchestrator на `main` после compaction остался бы без `wave-brief` своего Epic-а.
- Требование: [Что делаем, п. 2](../issues/17-stage-lines-молчит-в-приложении.md#что-делаем) — вне этой Session
  поведение прежнее.
- Риски и пробелы test-ов: test запускает `after-compact.mjs` с переменной и ждёт `wave-brief` Epic-а `ep1`; mutant без
  `delete` красный.

## 4. Test раздела stage-lines

Code: `harness/hooks/tests/session-hooks.test.sh:591-606` · key lines: 593, 595, 602, 603

```bash
# The Session whose status block worfy builds (WORFY_STATUS_BY_APP=1, exactly "1"): nothing on stdout or stderr, exit 0,
# and no epic-status run, under Claude Code and under Codex alike. Any other value counts as no variable.
for value in 0 true ''; do
    e0="$(sl_runs epic-status)"
    sl_prompt WORFY_STATUS_BY_APP="$value"
    [ "$sl_rc" = 0 ] && [ "$(ctx <"$SL/out")" = "$first" ] && [ "$(sl_runs epic-status)" = "$((e0 + 1))" ] \
        && ok "stage-lines: WORFY_STATUS_BY_APP='$value' counts as no variable: the same lines, one epic-status" \
        || bad "stage-lines: WORFY_STATUS_BY_APP='$value': rc=$sl_rc epic-status $e0 -> $(sl_runs epic-status) out [$(cat "$SL/out")] err [$(cat "$SL/err")]"
done
for codex in '' 1; do
    e0="$(sl_runs epic-status)"; p0="$(sl_runs profile)"
    SL_CODEX="$codex" sl_prompt WORFY_STATUS_BY_APP=1
    [ "$sl_rc" = 0 ] && [ ! -s "$SL/out" ] && [ ! -s "$SL/err" ] && [ "$(sl_runs epic-status)" = "$e0" ] && [ "$(sl_runs profile)" = "$p0" ] \
        && ok "stage-lines: WORFY_STATUS_BY_APP=1 ($([ -n "$codex" ] && echo Codex || echo Claude Code) input): nothing, exit 0, no epic-status or bin/profile run" \
        || bad "stage-lines: WORFY_STATUS_BY_APP=1 (codex '$codex'): rc=$sl_rc epic-status $e0 -> $(sl_runs epic-status), profile $p0 -> $(sl_runs profile), out [$(cat "$SL/out")] err [$(cat "$SL/err")]"
done
```

- Что делает: настоящие `bin/profile` и `epic-status` идут через stand-in-ы, которые пишут каждый запуск в лог; test
  сравнивает вывод с первым prompt-ом и считает запуски. `sl_prompt` по умолчанию снимает `WORFY_STATUS_BY_APP`, так
  что прежние проверки раздела не зависят от окружения, в котором идёт прогон.
- Почему здесь: Ticket называет раздел stage-lines этого файла в «Где в коде» и в «Тесты».
- Без него: проверку переменной можно убрать или ослабить до «любое непустое значение» без красного test-а.
- Требование: [Готово, когда](../issues/17-stage-lines-молчит-в-приложении.md#готово-когда)
- Риски и пробелы test-ов: mutants на копиях `harness/` (`HOOKS_DIR=<копия>`): проверка убрана — 2 FAIL; «любое
  непустое значение» — 2 FAIL; `stage-lines.mjs` из `origin/main` — 2 FAIL.

## 5. Как проверено

`bash harness/hooks/tests/session-hooks.test.sh` — exit 0 (81); `rules-hooks.test.sh` — exit 0 (607);
`hook-cost.test.sh`, `guard-cache.test.sh`, `plugin-neutral.test.sh` — exit 0; `node scripts/vitest-electron.mjs` с
`harness-hook-stdin`, `orchestrator-wave-epic`, `codex-parity`, `harness-evals-run` — exit 0; `pnpm typecheck`,
`pnpm lint` — exit 0. Gate fast не запускался (бриф: на этом Mac он зависает).

## Проверить себя

### 1. Что получит Orchestrator, если приложение поставит `WORFY_STATUS_BY_APP=true`?

Ответ: прежние строки Stage: hook сравнивает значение строго с `"1"`, как `inject-rules.mjs`, который при `true` тоже
оставляет правило блока.

Строки: `harness/hooks/stage-lines.mjs:176-180`

### 2. Зачем `after-compact.mjs` снимает переменную, если hook должен молчать у Orchestrator-а приложения?

Ответ: молчать должен ответ модели на prompt, а после compaction `after-compact.mjs` спрашивает у того же скрипта только
Epic в работе для `wave-brief`; с переменной ответ был бы пустым, и Orchestrator без `WORFY_EPIC` остался бы без
состояния работы.

Строки: `harness/hooks/after-compact.mjs:191-198`
