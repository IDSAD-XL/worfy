# Code story — worfy-adaptive-rules 03: Reviewer — специализации, часть 2: «documentation», «simplification» и проверка UI

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

После Ticket-а 02 в `harness/agents/reviewer.md` (22 929 знаков на ветке 02 после её rebase на main) оставались описания линз «documentation» и
«simplification» и абзац о снимках экрана UI-ticket-а. Их читал каждый Reviewer, хотя нужны они только Reviewer-у с
этой линзой или с UI-ticket-ом.

- Требование: [Что происходит](../issues/03-reviewer-линзы-документов-упрощения-и-ui.md#что-происходит)

## 2. Строки выбора двух линз

Code: `harness/agents/reviewer.md:213-215` · key lines: 213, 215

```md
Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/reviewer-lens-documentation.md` when the brief gives you the lens "documentation", before the first check.

Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/reviewer-lens-simplification.md` when the brief gives you the lens "simplification", before the first check.
```

- Что делает: на месте разделов `### Lens: documentation` и `### Lens: simplification` — по строке на линзу, той же
  формы, что строки Ticket-а 02 выше. Текст разделов перенесён без правки в два новых файла skill-а `ship-ticket`
  (сверено `diff` с `reviewer.md` на main `7d0ffa795` и на ветке 02 после rebase: main этих абзацев не менял);
  `reviewer.md` — 16 131 знак.
- Почему здесь: Ticket называет `reviewer.md` и три новых файла в «Где в коде» и задаёт форму строки «как в Ticket-е
  02» («Что делаем», пункт 2). Строка начинается с `Read`, поэтому `skill_text` (`harness/bin/tests/skill-text.sh`)
  подставляет файл на её место, и прежние проверки текста агента видят линзу там, где её прочтёт Reviewer.
- Без него: Reviewer с линзой «simplification» не знает, где её правила, и читает линзу по имени — теряет три фильтра
  и правило комментария `shortcut:`.
- Требование: [Что делаем, пункты 1–2](../issues/03-reviewer-линзы-документов-упрощения-и-ui.md#что-делаем)
- Риски и пробелы test-ов: читает ли модель файл линзы на деле, проверяет только платный eval
  `reviewer-simplification`; его запуск — решение Orchestrator-а.

## 3. Строка выбора для UI-ticket-а — с прежним условием

Code: `harness/agents/reviewer.md:126-126` · key lines: 126

```md
Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/reviewer-ui-checks.md` when you review a UI ticket (its diff changes what is visible on screen) and the brief does not assign the screenshots to another reviewer, before the first check.
```

- Что делает: стоит на месте абзаца «UI ticket — screenshots in both themes», перед «A repeat round»; сам абзац — в
  `reviewer-ui-checks.md` слово в слово. Условие строки повторяет условие абзаца: UI-ticket, и бриф не отдал снимки
  другому Reviewer-у.
- Почему здесь: Ticket предлагал «whose brief gives you the screenshots», но это сузило бы правило: `epic-wave`
  (шаг 3) только называет ticket UI-ticket-ом в брифе verifier-а и не «выдаёт» снимки отдельно. Граница Ticket-а —
  «смысл ни одного правила не меняется»; поэтому условие взято из абзаца. Место — прежнее, чтобы полный текст агента
  сохранил порядок.
- Без него: Reviewer UI-ticket-а, которому бриф не написал про снимки, перестал бы снимать экран, а находка `[med]` за
  отсутствие снимков пропала бы вместе с абзацем.
- Требование: [Что делаем, пункт 2](../issues/03-reviewer-линзы-документов-упрощения-и-ui.md#что-делаем)
- Риски и пробелы test-ов: «(the paragraph above)» и «the rule about manual checks below» в перенесённом абзаце теперь
  указывают на `reviewer.md`, а не на соседний текст файла; слова не правились по условию Ticket-а.

## 4. Test: файл назван, у него заголовок линзы, строка UI на своём месте

Code: `harness/bin/tests/agents-text.test.sh:366-385` · key lines: 368, 371, 377, 383

```bash
for pair in "documentation:$DOC_FILE" "simplification:$SIMP_FILE"; do
    lens="${pair%%:*}" f="${pair#*:}"
    [ -f "$f" ] && [ "$(head -n 1 "$f")" = "# reviewer: lens \"$lens\"" ] \
        && ok "reviewer: ${f##*/} has the heading of the lens \"$lens\"" \
        || bad "reviewer: ${f##*/} does not start with the heading '# reviewer: lens \"$lens\"'"
    grep -qxF -- 'Read `'"$SKILL_PREFIX${f##*/}"'` when the brief gives you the lens "'"$lens"'", before the first check.' "$RAW_RV" \
        && ok "reviewer: the Read line of ${f##*/} names the lens \"$lens\"" \
        || bad "reviewer: no Read line of ${f##*/} for the lens \"$lens\""
done
# The UI paragraph is read only by a reviewer who takes the screenshots: one Read line in the core, where the
# paragraph stood (before the repeat round), so the agent's full text keeps its order.
UI_LINE='Read `'"$SKILL_PREFIX"'reviewer-ui-checks.md` when you review a UI ticket (its diff changes what is visible on screen) and the brief does not assign the screenshots to another reviewer, before the first check.'
[ -f "$UI_FILE" ] && ok "reviewer: the file ${UI_FILE##*/} exists" || bad "reviewer: no file $UI_FILE"
[ -f "$UI_FILE" ] && [ "$(head -n 1 "$UI_FILE")" = '# reviewer: a UI ticket — screenshots in both themes' ] \
    && ok "reviewer: ${UI_FILE##*/} has its heading" || bad "reviewer: ${UI_FILE##*/} does not start with '# reviewer: a UI ticket — screenshots in both themes'"
ui_at="$(grep -nxF -- "$UI_LINE" "$RAW_RV" | head -n 1 | cut -d: -f1)"
repeat_at="$(grep -nF -- '**A repeat round.**' "$RAW_RV" | head -n 1 | cut -d: -f1)"
[ -n "$ui_at" ] && [ -n "$repeat_at" ] && [ "$ui_at" -lt "$repeat_at" ] \
    && ok "reviewer: the Read line of ${UI_FILE##*/} stands before the repeat round" \
    || bad "reviewer: no line '$UI_LINE' before '**A repeat round.**' (lines: [$ui_at] [$repeat_at])"
```

- Что делает: прежняя проверка «`### Lens: simplification` внутри `## Lens descriptions`» (и такая же для
  «documentation») заменена: `reviewer.md` как есть (`RAW_RV`) называет файл строкой `Read` с именем линзы, а первая
  строка файла — заголовок этой линзы. Для UI — точная строка выбора и её место перед «A repeat round». Цикл выше
  этого фрагмента проверяет, что файлы есть и что раздел `## Lens descriptions` их называет.
- Почему здесь: Ticket, «Что делаем», пункт 3: «inside Lens descriptions» становится «`reviewer.md` names the file, the
  file has the heading».
- Без него: файл, переименованный без правки строки `Read`, или строка с именем другой линзы прошли бы молча —
  `skill_text` просто оставил бы строку как есть.
- Требование: [Готово, когда, пункт 4](../issues/03-reviewer-линзы-документов-упрощения-и-ui.md#готово-когда)
- Риски и пробелы test-ов: test не проверяет, что модель открывает файл; это вопрос eval-а.

## 5. Test: каждый абзац перенесён целиком, в прежнем порядке, и не остался в reviewer.md

Code: `harness/bin/tests/agents-text.test.sh:388-406` · key lines: 395, 399, 403, 404

```bash
    || bad "reviewer: 'Lens descriptions' does not say how to read CLAUDE_PLUGIN_ROOT in a lens file"
# moved FILE LENS: every paragraph on stdin ("label :: paragraph", the text of reviewer.md on main
# 7d0ffa795 with the later edits of main up to the move — worfy-adaptive-rules 09 added the refactoring
# exception —, line breaks folded into spaces) is in FILE, word for word, and none is left in reviewer.md.
# With a third argument `whole`, the paragraphs in their order, joined by spaces, are also all of FILE.
moved() {
    local line text rv_text all=""
    text="$(lens_file "$1")" rv_text="$(cat "$RAW_RV")"
    while IFS= read -r line; do
        if in_text "$text" "${line#* :: }"; then ok "reviewer, lens $2, moved: ${line%% :: *}"
        else bad "reviewer, lens $2, moved: ${line%% :: *} — not in ${1##*/}"; fi
        if in_text "$rv_text" "${line#* :: }"; then bad "reviewer, lens $2: '${line%% :: *}' is still in reviewer.md"
        else ok "reviewer, lens $2: '${line%% :: *}' is not in reviewer.md"; fi
        all="${all:+$all }${line#* :: }"
    done
    [ "${3:-}" = whole ] || return 0
    [ "$(printf '%s\n' "$text" | tr '\n' ' ' | tr -s ' ' | sed 's/^ //; s/ $//')" = "$all" ] \
        && ok "reviewer, lens $2, moved: ${1##*/} is these paragraphs in their order and nothing else" \
        || bad "reviewer, lens $2, moved: ${1##*/} is not exactly these paragraphs in this order"
```

- Что делает: helper `moved` Ticket-а 02 получил третий аргумент `whole`: кроме «каждый абзац есть в файле и его нет в
  `reviewer.md`», он сверяет весь файл с абзацами в их порядке. Три новых вызова — «documentation» (5 абзацев),
  «simplification» (17: вопрос, 10 пунктов, вступление фильтров, фильтры 1–3, правило scope, источники) и UI (1) — идут
  с `whole`. Прежние проверки «simplification» (каждое предложение, фильтры 1.–3., последний абзац) и «documentation»
  (все предложения, ни слова о проекте и языке) теперь читают файлы линз.
- Почему здесь: Ticket, «Готово, когда», пункты 2–3; эталон — текст `reviewer.md` на main `7d0ffa795`, как в Ticket-е 02.
- Без него: абзац, потерянный при переносе, переставленный или оставленный вторым экземпляром в `reviewer.md`, прошёл
  бы молча.
- Требование: [Готово, когда, пункты 2–3](../issues/03-reviewer-линзы-документов-упрощения-и-ui.md#готово-когда)
- Риски и пробелы test-ов: эталонные абзацы — копия в test-е, а не чтение из git: test гоняется и на копиях Harness без
  истории (`AGENTS_DIR`).

## 6. Ранний Reviewer получает примеры строки `EARLY:` в своём файле

Code: `harness/skills/ship-ticket/reviewer-lens-tests-and-interface.md:17-24` · key lines: 19, 21, 23

```md
No mutation testing: there is no code to break. The first line of the answer is the verdict, `EARLY:
OK` or `EARLY: REWORK: <items>`, each item with its done-section number or `file:line`; nothing comes
before it.

Right: `EARLY: REWORK: 2 — the test of item 2 is red on a missing import, not on the missing code`.
Wrong: `**EARLY: REWORK** — item 2` (bold around the verdict, a dash in place of the colon).
Wrong: `Verdict: EARLY: OK` (a label in front of the verdict).
Wrong: a sentence about what you ran or checked on a line above the verdict.
```

- Что делает: вместо «as under the lens "implementer's report"» — примеры верной и неверной первой строки прямо в файле
  линзы. `agents-text.test.sh` закрепляет четыре строки целиком и проверяет, что ссылки на другую линзу больше нет.
- Почему здесь: находка review Ticket-а 02, переданная Orchestrator-ом: Reviewer раннего review не читает файл линзы
  «implementer's report», поэтому ссылка вела в текст, которого у него нет. Файла нет в «Где в коде» этого Ticket-а;
  причина записана в «Итог».
- Без него: ранний Reviewer не видит, какие формы первой строки неверны (bold, метка `Verdict:`), и Orchestrator не
  находит verdict.
- Требование: не записано
- Риски и пробелы test-ов: соблюдает ли модель форму, проверил бы eval раннего review; такого case нет
  (`coverage.json`, `uncovered`).

## 7. Что сознательно не меняли

- Слова перенесённого текста не правились, в том числе «above» и «below», которые теперь указывают на `reviewer.md`.
- Строка формата ответа «for a UI ticket — a line per screenshot» осталась в ядре: Ticket называет её частью формата.
- Файлы вне «Где в коде» (причины — в «Итог»): `harness/evals/lib/coverage.json` (без него красный
  `test/contract/harness-evals-run.test.ts`), описания eval-ов `reviewer-verdict` и `reviewer-simplification` и строка
  `harness/skills/max-review/SKILL.md` — они называли разделы `reviewer.md`, которых больше нет.

## 8. Как проверено

- `bash harness/bin/tests/agents-text.test.sh` — до правки `reviewer.md` exit 1 (28 проверок: абзацы ещё в
  `reviewer.md`, нет строк `Read`), после — exit 0 (после rebase на новую ветку 02 — 789 проверок).
- Мутанты на копиях Harness через `AGENTS_DIR`: без пункта «Behaviour no page describes» в файле «documentation» —
  exit 1; файл «simplification» переименован — exit 1; абзац UI оставлен и в `reviewer.md` — exit 1.
- `epic-wave-ship-ticket`, `skill-blocks`, `plugin-neutral`, `start-context` (Reviewer — 8 801 токен), `rules-hooks`,
  `review-depth`, `max-review`, `wave-brief`, `silent-mode`, `land-story`, `decision-log` — exit 0.
- `node scripts/vitest-electron.mjs` на `harness-evals-run`, `harness-evals`, `harness-plugin`, `codex-parity`,
  `harness-evals-story`, `harness-migrate`, `harness-human-review-setup` — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: бриф запрещает его на этом Mac.

## Проверить себя

1. Почему строка UI не взяла формулировку Ticket-а «whose brief gives you the screenshots»?
   - Строки: `harness/agents/reviewer.md:126-126`
   - Ответ: она изменила бы правило: раньше Reviewer UI-ticket-а снимал экран, если бриф не отдал снимки другому;
     строка сохраняет это условие, а Ticket запрещает менять смысл правил.
2. Что поймает test, если перенести абзацы в файл в другом порядке?
   - Строки: `harness/bin/tests/agents-text.test.sh:403-406`
   - Ответ: с `whole` `moved` сравнивает весь файл с эталонными абзацами, склеенными по порядку; перестановка даёт
     `FAIL … is not exactly these paragraphs in this order`.
