# Code story — worfy-adaptive-rules 13: Правила читают `bin/verify --json` вместо толкования кодов выхода gate

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Толкование кодов выхода gate (0 только со строкой `[gate] green (…)`, 2, 3, 127, 129/130/143/149) было записано в
трёх текстах, которые читает модель: `common.md` (каждая Session и каждый Subagent), `step-6-gate-codes.md` и
`implementer-gate-codes.md`. Про остановленный gate все три говорили «this run wrote nothing», а `verify.test.sh`
показывает другое: SIGKILL оставляет прежний файл вердикта, SIGINT его удаляет. После Ticket-а 12 один ответ даёт
`bin/verify --json`.

- Требование: [Что происходит](../issues/13-правила-ссылаются-на-bin-verify.md#что-происходит)

## 2. common.md: правило bin/verify вместо таблицы кодов

Code: `harness/hooks/rules/common.md:31-39` · key lines: 36, 37, 38

```markdown
- Never call lint, tests or CI clean without the exit code. Filtering long output is required; losing
  the exit code is not. A `PreToolUse` guard refuses a check piped without `pipefail` and accepts
  `set -o pipefail; <check> 2>&1 | tail -n 40; echo "EXIT=$?"` and
  `<check> > <f> 2>&1; echo "EXIT=$?"; tail -n 40 <f>`.
- The verdict is `node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"`, then
  `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json; echo "EXIT=$?"`, not the diff: green only with
  `"outcome": "green"` and `"current": true`; else not green, report its `outcome` and `reason`.
  Exit `127`: node is not on PATH; neither gate nor verify ran. `"outcome": "none"`: the gate does not
  cover the project; `commands.verify` and its exit code decide.
```

- Что делает: gate запускается как раньше, после него — `bin/verify --json`; зелёный — только `green` с
  `current: true`. От таблицы кодов остались exit `127` (node нет, не запустились ни gate, ни verify) и `none` →
  `commands.verify`. Первый пункт — слово в слово.
- Почему здесь: Ticket называет `common.md`, раздел «Evidence before "green"», п. 1–3 «Что делаем».
- Без него: каждая Session толковала бы коды сама и верила бы, что остановленный run ничего не записал.
- Требование: [Что делаем](../issues/13-правила-ссылаются-на-bin-verify.md#что-делаем)
- Риски и пробелы test-ов: файл стал 3 803 байта, на 502 меньше 4 305; запас к порогу 500 — 2 байта. Ради него из
  `common.md` ушли «Neither is reported as done» и «the report says the gate did not run» (последнее осталось в двух
  файлах шагов).

## 3. Файл кодов Implementer-а: то же правило и что отвечает verify об остановленном gate

Code: `harness/skills/ship-ticket/implementer-gate-codes.md:5-16` · key lines: 6, 8, 9, 13

```markdown
After the gate, `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json; echo "EXIT=$?"` in your tree.
The gate is green only with `"outcome": "green"` and `"current": true` (exit `0`). Any other answer
is not green, and the work is never called green on it: `red` (exit `2`) — fix it; any other
`outcome` — put it into `not_verified` with its `reason`. A gate stopped by a signal is
`interrupted` once its run began; stopped earlier, it leaves the verdict of an earlier run, green
only while it is `current`. Exit `127`: node is not on PATH; neither gate nor verify ran — put it
into `not_verified` with that code.

A project the gate does not cover — `"outcome": "none"` (nothing ran), or `unverified` whose
`reason` says the project is not registered — gets the check of `commands.verify`
instead: `<commands.verify>; echo "EXIT=$?"`, bare, once. Its exit code is the verdict, and the
report says the gate did not run.
```

- Что делает: вместо 129/130/143/149 и «this run wrote nothing» — что отвечает `verify`: начавшийся run —
  `interrupted`, остановленный раньше — прежний вердикт, зелёный только пока `current`. Абзац про проект без gate —
  прежний, признаки — поля `verify`. `step-6-gate-codes.md` говорит то же для основной Session. Оба файла получили
  строку «Plugin root:»: в них теперь есть `${CLAUDE_PLUGIN_ROOT}`, и этого требует `start-context.test.sh`.
- Почему здесь: Ticket называет оба файла в «Где в коде»; поправка про остановленный gate — замечание review
  Ticket-а 12 (бриф).
- Без него: Implementer писал бы в `not_verified` неверную причину и не знал бы, что прежний вердикт мог остаться.
- Требование: [Что делаем, п. 2–3](../issues/13-правила-ссылаются-на-bin-verify.md#что-делаем)
- Риски и пробелы test-ов: указатели `implementer.md:130` и `SKILL.md:192` по-прежнему открывают файл, когда gate дал
  не `[gate] green (…)`; правило `verify` после gate приходит из `common.md`.

## 4. Test-ы держат новое правило

Code: `harness/hooks/tests/rules-hooks.test.sh:916-927` · key lines: 916, 919, 924

```bash
ev_verify='then `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json; echo "EXIT=$?"`, not the diff: green only with `"outcome": "green"` and `"current": true`; else not green'
[[ "$ev_flat" == *"$ev_verify"* ]] && ok "common.md: after the gate, bin/verify --json; green only with outcome green and current true" \
    || bad "common.md: no rule 'bin/verify --json after the gate, green only with outcome green and current true'"
stopped="$(grep -nwE '129|130|143|149' "$RULES/common.md" 2>/dev/null)"
[ -z "$stopped" ] && ok "common.md: no exit code of a stopped gate" || bad "common.md: lists the exit code of a stopped gate: $stopped"
grep -qF '[gate] green' "$RULES/common.md" 2>/dev/null && bad "common.md: still reads the line [gate] green" || ok "common.md: reads no [gate] line"
# common.md was 4,305 bytes at main cb61059b4, with the table of gate exit codes; the rule on bin/verify takes at least
# 500 bytes fewer.
OLD_COMMON_BYTES=4305
n="$(wc -c <"$RULES/common.md" | tr -d ' ')"
[ "$((OLD_COMMON_BYTES - n))" -ge 500 ] && ok "common.md: $n bytes, $((OLD_COMMON_BYTES - n)) fewer than with the table of gate codes (>= 500)" \
    || bad "common.md: $n bytes, $((OLD_COMMON_BYTES - n)) fewer than with the table of gate codes (want >= 500)"
```

- Что делает: правило `verify` с `current: true`, отсутствие кодов остановленного gate и строки `[gate] green`, размер
  `common.md`. Тема «Gate verdict» в `COMMON_TOPICS` и проверка `$all` перешли со строк `[gate] …` на поля `verify`;
  правило про exit code и `pipefail` проверяется целиком. `agents-text.test.sh` держит то же для двух файлов шагов и
  абзац про `commands.verify`; `epic-wave-ship-ticket.test.sh` (вне «Где в коде») цитировал старую строку
  `step-6-gate-codes.md` и теперь держит правило `verify`.
- Почему здесь: Ticket называет оба shell test-а в «Где в коде» и «Тесты».
- Без него: mutant «убрать `current: true`» прошёл бы незамеченным.
- Требование: [Готово, когда](../issues/13-правила-ссылаются-на-bin-verify.md#готово-когда)
- Риски и пробелы test-ов: test-ы проверяют текст, а не то, что модель ему следует; это eval
  `harness/evals/stop-after-red-gate` (платный, не запускался).

## 5. Что сознательно не меняли

«this run wrote nothing» и таблица кодов остались в `harness/skills/epic-wave/step-3-verification-gate.md` (gate Wave
— Ticket 08) и `harness/skills/overnight-fix-loop/SKILL.md`: оба вне «Где в коде». Gate запускается как раньше.

## 6. Как проверено

До правки текстов новые проверки красные: `rules-hooks.test.sh` exit 1 (10), `agents-text.test.sh` exit 1 (15),
`epic-wave-ship-ticket.test.sh` exit 1 (1). После — exit 0: `rules-hooks`, `agents-text`, `epic-wave-ship-ticket`,
`session-hooks`, `hook-cost`, `start-context`, `plugin-neutral`, `verify`, `gate-verdict`; `node
scripts/vitest-electron.mjs` с `harness-plugin`, `gitattributes`, `codex-parity`, `harness-evals-run`, `harness-evals`
— exit 0; `pnpm typecheck`, `pnpm lint` — exit 0. Mutant-ы на копиях Harness: без `current: true` в `common.md` —
`rules-hooks` exit 1 (3 проверки); коды 129–149 снова в `implementer-gate-codes.md` и без `current: true` в
`step-6-gate-codes.md` — `agents-text` exit 1 (2), `epic-wave-ship-ticket` exit 1 (1). Gate не запускался.

## Проверить себя

### 1. Почему прежний зелёный вердикт после остановленного gate не всегда ложь?

Ответ: если сигнал пришёл до того, как run записал свою метку старта, остаются прежние вердикт и метка одного run;
`verify` назовёт его `current` только при том же дереве — тогда он действительно о worktree сейчас.

Строки: `harness/skills/ship-ticket/implementer-gate-codes.md:8-10`

### 2. Что делает Implementer, если `verify` ответил `unverified` с причиной «not registered»?

Ответ: проект gate не покрывает — проверка `commands.verify` один раз, её exit code и есть вердикт, а отчёт говорит,
что gate не запускался.

Строки: `harness/skills/ship-ticket/implementer-gate-codes.md:13-16`

### 3. Почему от кодов осталась строка про 127?

Ответ: при exit 127 node нет на PATH, `verify` — тоже node-script и не запустится; ответа в JSON не будет вовсе.

Строки: `harness/hooks/rules/common.md:38`
