# Code story — worfy-adaptive-rules 02: Reviewer — ядро и специализации, часть 1: линзы «implementer's report» и «tests and interface»

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

`harness/agents/reviewer.md` — 28 807 знаков на main перед переносом, и каждый Reviewer читает его целиком, какую бы линзу ему ни дали. Две
линзы — «implementer's report» (её получает verifier Wave) и «tests and interface» (ранний review) — занимали около
6 000 знаков, которые нужны только Reviewer-у с этой линзой.

- Требование: [Что происходит](../issues/02-reviewer-ядро-и-линзы-отчёта-и-test-ов.md#что-происходит)

## 2. Строка выбора вместо двух описаний

Code: `harness/agents/reviewer.md:219-225` · key lines: 219, 223, 225

```md
Some descriptions live in files of skill `ship-ticket`, each named on a line that starts with `Read`:
read that file only when the brief gives you its lens, and in it read every `CLAUDE_PLUGIN_ROOT`
placeholder as `${CLAUDE_PLUGIN_ROOT}`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/reviewer-lens-implementer-report.md` when the brief gives you the lens "implementer's report", before the first check.

Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/reviewer-lens-tests-and-interface.md` when the brief gives you the lens "tests and interface", before the first check.
```

- Что делает: в разделе `## Lens descriptions` на месте двух описаний — по строке на линзу, которая называет файл и
  когда его читать. Вступление раздела осталось как было. Описания «documentation» и «simplification» стоят ниже, как
  раньше (их переносит Ticket 03).
- Почему здесь: Ticket называет `## Lens descriptions` в «Где в коде» и задаёт строку выбора в «Что делаем», пункт 2.
  Строка начинается с `Read`, как строки Implementer-а (`harness/agents/implementer.md`): так `skill_text`
  (`harness/bin/tests/skill-text.sh`) подставляет файл на место строки, и прежние проверки текста агента видят линзу
  там, где её читает Reviewer. Фраза о `CLAUDE_PLUGIN_ROOT` повторяет строку Implementer-а: Claude Code подставляет
  путь plugin-а только в определение агента, а не в файлы skill-а.
- Без него: Reviewer не знает, где описание линзы, и читает её по имени — теряет правила verdict-а и проверки отчёта.
- Требование: [Что делаем, пункты 1–3](../issues/02-reviewer-ядро-и-линзы-отчёта-и-test-ов.md#что-делаем)
- Риски и пробелы test-ов: читает ли модель файл линзы на деле, проверяет только платный eval `reviewer-verdict`;
  его запуск — решение Orchestrator-а.

## 3. Файлы линз — текст слово в слово

Code: `harness/skills/ship-ticket/reviewer-lens-implementer-report.md:1-3` · key lines: 1, 3

```md
# reviewer: lens "implementer's report"

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/ship-ticket/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.
```

- Что делает: после заголовка и строки «Plugin root:» идёт текст `reviewer.md:221-279` с main `7d0ffa795` без правки;
  во втором файле, `reviewer-lens-tests-and-interface.md`, — текст `:283-299` с main перед переносом (с исключением
  `Test strategy: refactoring` из Ticket-а 09) под заголовком `# reviewer: lens "tests and interface"`.
- Почему здесь: место файлов — решение spec-а («Решено при нарезке», файлы специализаций Reviewer): рядом с
  `implementer-*.md`; в `harness/agents/` Claude Code читал бы каждый `.md` как определение агента. Строка
  «Plugin root:» — требование `harness/bin/tests/start-context.test.sh`: каждый файл skill-а, где есть
  `${CLAUDE_PLUGIN_ROOT}`, говорит третьей строкой, что это за папка.
- Без него: без строки «Plugin root:» команды `"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence` и `story-check` линзы
  уходят в пустой путь, когда Bash не знает переменной.
- Требование: [Что делаем, пункт 1](../issues/02-reviewer-ядро-и-линзы-отчёта-и-test-ов.md#что-делаем)
- Риски и пробелы test-ов: слова «above» в линзе («the mutation rules above», «(above)» у временного HOME, «the format
  above») теперь указывают на `reviewer.md`, а не на текст выше в том же файле; Ticket запрещает править слова.

## 4. Test: каждый абзац перенесён и не остался в reviewer.md

Code: `harness/bin/tests/agents-text.test.sh:354-382` · key lines: 360, 363, 373, 377, 379

```bash
RAW_RV="$ROOT/agents/reviewer.md"
REPORT_FILE="$ROOT/skills/ship-ticket/reviewer-lens-implementer-report.md"
TI_FILE="$ROOT/skills/ship-ticket/reviewer-lens-tests-and-interface.md"
lens_file() { [ -f "$1" ] && sed '1,2d' "$1" | awk 'NR == 1 && /^Plugin root: / { skip = 1; next } skip && NR == 2 && $0 == "" { next } { print }'; }
raw_descriptions="$(awk '$0 == "## Lens descriptions" { s = 1; next } s && /^##* / { exit } s' "$RAW_RV")"
SKILL_PREFIX='${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/'
for f in "$REPORT_FILE" "$TI_FILE"; do
    name="${f##*/}"
    [ -f "$f" ] && ok "reviewer: the lens file $name exists" || bad "reviewer: no lens file $f"
    printf '%s\n' "$raw_descriptions" | grep -qF -- 'Read `'"$SKILL_PREFIX$name"'` when the brief gives you the lens ' \
        && ok "reviewer: 'Lens descriptions' names $name on a Read line" \
        || bad "reviewer: no line 'Read \`$SKILL_PREFIX$name\` when the brief gives you the lens …' in 'Lens descriptions'"
done
in_text "$raw_descriptions" 'in it read every `CLAUDE_PLUGIN_ROOT` placeholder as `${CLAUDE_PLUGIN_ROOT}`.' \
    && ok "reviewer: a lens file is read with the plugin root spelled out" \
    || bad "reviewer: 'Lens descriptions' does not say how to read CLAUDE_PLUGIN_ROOT in a lens file"
# moved FILE LENS: every paragraph on stdin ("label :: paragraph", the text of reviewer.md on main
# 7d0ffa795 with the later edits of main up to the move — worfy-adaptive-rules 09 added the refactoring
# exception —, line breaks folded into spaces) is in FILE, word for word, and none is left in reviewer.md.
moved() {
    local line text rv_text
    text="$(lens_file "$1")" rv_text="$(cat "$RAW_RV")"
    while IFS= read -r line; do
        if in_text "$text" "${line#* :: }"; then ok "reviewer, lens $2, moved: ${line%% :: *}"
        else bad "reviewer, lens $2, moved: ${line%% :: *} — not in ${1##*/}"; fi
        if in_text "$rv_text" "${line#* :: }"; then bad "reviewer, lens $2: '${line%% :: *}' is still in reviewer.md"
        else ok "reviewer, lens $2: '${line%% :: *}' is not in reviewer.md"; fi
    done
}
```

- Что делает: `reviewer.md` читается как есть (`RAW_RV`, без подстановки файлов), файлы линз — как их подставляет
  `skill_text`. Для каждого файла: он есть, и раздел `## Lens descriptions` называет его строкой `Read`. Затем
  `moved` берёт абзацы двух описаний с main `7d0ffa795` и поправкой Ticket-а 09, записанные в test-е
  (17 абзацев), и проверяет по
  нормализованным строкам, что каждый есть в своём файле и ни одного нет в `reviewer.md`. Прежние проверки двух линз
  (каждое предложение, «nothing but these sentences», абзац verdict-а, «Read `not_verified` first») теперь читают
  файлы линз.
- Почему здесь: Ticket называет `agents-text.test.sh` в «Где в коде» и в «Тесты»; сравнение по нормализованным строкам
  — как у проверки «nothing but these sentences» того же файла.
- Без него: абзац, потерянный при переносе или оставленный вторым экземпляром в `reviewer.md`, прошёл бы молча.
- Требование: [Готово, когда, пункты 2–4](../issues/02-reviewer-ядро-и-линзы-отчёта-и-test-ов.md#готово-когда)
- Риски и пробелы test-ов: эталонные абзацы — копия в test-е, а не чтение из git: test гоняется и на копиях Harness
  без истории (`AGENTS_DIR`).

## 5. Что сознательно не меняли

- Описания «documentation» и «simplification» остались в `reviewer.md` — их переносит Ticket 03.
- Новые файлы попали в `harness/evals/lib/coverage.json` (файла нет в «Где в коде»): без этого
  `test/contract/harness-evals-run.test.ts` красный — карта eval-ов должна назвать каждый файл правил. Линза
  «implementer's report» добавлена в case `reviewer-verdict`, «tests and interface» — в `uncovered` с причиной.

## 6. Как проверено

- `bash harness/bin/tests/agents-text.test.sh` — до правки `reviewer.md` exit 1 (20 проверок: абзацы ещё в
  `reviewer.md`, нет строк `Read`), после — exit 0 (725 проверок после rebase на main).
- Мутанты на копии Harness через `AGENTS_DIR`: без абзаца «The Evidence lines» в файле линзы — exit 1; файл
  «tests and interface» переименован — exit 1.
- `epic-wave-ship-ticket`, `skill-blocks`, `plugin-neutral`, `start-context`, `land-story`, `review-depth`,
  `wave-brief`, `silent-mode`, `decision-log` (shell test-ы Harness) — exit 0.
- `node scripts/vitest-electron.mjs` на `harness-evals-run`, `harness-evals`, `harness-plugin`, `codex-parity`,
  `harness-evals-story`, `harness-human-review-setup` — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: в брифе он запрещён на этом Mac.

## Проверить себя

1. Почему строка выбора начинается со слова `Read`, а не с названия линзы?
   - Строки: `harness/agents/reviewer.md:223-225`
   - Ответ: так строку узнаёт `skill_text` и подставляет файл линзы на её место; прежние проверки текста Reviewer-а
     видят линзу там, где её прочтёт агент, а пропавший файл оставляет строку как есть, и проверки краснеют.
2. Что поймает test, если абзац линзы скопировать в новый файл, но забыть удалить из `reviewer.md`?
   - Строки: `harness/bin/tests/agents-text.test.sh:379-380`
   - Ответ: `moved` ищет каждый эталонный абзац в `reviewer.md` как есть, без подстановки, и находка — `FAIL … is still
     in reviewer.md`.
