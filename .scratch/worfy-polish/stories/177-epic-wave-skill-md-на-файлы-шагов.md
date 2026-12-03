# Code story — worfy-polish 177: `epic-wave/SKILL.md` (163 KB) — на файлы шагов, как `ship-ticket`, без изменения поведения

Kind: pr · Epic: worfy-polish · Ticket: 177 · PR: - · Language: ru

## 1. Что было не так

`harness/skills/epic-wave/SKILL.md` — один файл в 181 071 байт. SkillEvaluator предупреждал (`CX-SHELL-READ`): если модель читает
его через shell, Codex оставляет только начало и конец вывода сверх 10K tokens.

- Требование: [Что происходит](../issues/177-epic-wave-skill-md-на-файлы-шагов.md#что-происходит)

## 2. Тело раздела заменяет строка `Read`

Code: `harness/skills/epic-wave/SKILL.md:141-147` · key lines: 143, 147

```markdown
## 1. Preflight

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-1-preflight.md` at this step and follow it: the step is all there.

## 2. Dispatch

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-2-dispatch.md` once the preflight answers `GO`, before any agent this skill starts (the scout of section 1 too; in a resumed wave an early reviewer, a verifier or a rework round), and follow it at this step: the step is all there, with "Model and effort" of every agent, the questions and stops for the owner, and the manual items that do not block a close.
```

- Что делает: оставляет в `SKILL.md` заголовок раздела, путь к файлу, где лежит его текст слово в слово, и самый ранний момент,
  когда этот текст нужен. Раздел 2 нужен раньше своего шага: «Model and effort» касается и scout-а раздела 1.
- Почему здесь: ticket называет `SKILL.md` индексом по образцу `ship-ticket`; заголовки остаются, потому что на них ссылаются другие
  файлы, test-ы и grader-ы.
- Без него: агент читает все 181 071 байт сразу, а Codex через shell — только начало и конец.
- Требование: [Что строить](../issues/177-epic-wave-skill-md-на-файлы-шагов.md#что-строить)
- Риски и пробелы test-ов: слова о моменте и порядок строк закреплены в `epic-wave-ship-ticket.test.sh`; откроет ли модель файл
  вовремя, проверит только платный eval; здесь его не было.

## 3. Предел размера сторожит test

Code: `harness/bin/tests/epic-wave-ship-ticket.test.sh:37-42` · key lines: 38, 41

```bash
EW_LIMIT=40000
for f in "$EW_SRC" "$(dirname "$EW_SRC")"/step-*.md; do
    [ -f "$f" ] || continue
    size="$(wc -c <"$f" | tr -d ' ')"
    check "epic-wave: $(basename "$f") is at most $EW_LIMIT bytes ($size)" test "$size" -le "$EW_LIMIT"
done
```

- Что делает: красный, если `SKILL.md` или файл шага больше 40 000 байт; рядом — проверки строк `Read`, заголовков и лишних файлов.
- Почему здесь: файл test-а назван в ticket-е; 40 000 байт — совет SkillEvaluator.
- Без него: файл снова вырастет незаметно, как вырос с 162 984 до 181 071 байт, пока ticket ждал.
- Требование: [Test-ы](../issues/177-epic-wave-skill-md-на-файлы-шагов.md#test-ы)
- Риски и пробелы test-ов: предел считает байты, а не tokens.

## 4. Test-ы читают собранный текст

Code: `harness/bin/tests/agents-text.test.sh:70-75` · key lines: 74, 75

```bash
EW_REF="${EPIC_WAVE_SKILL_FILE:-$ROOT/skills/epic-wave/SKILL.md}"
# The skill as an agent reads it in full: SKILL.md with its step files in place (skill-text.sh). Every check of
# epic-wave below reads this text.
mkdir -p "$T/epic-wave"
skill_text "$EW_REF" "$T/epic-wave/SKILL.md" || bad "cannot assemble $EW_REF"
EW_REF="$T/epic-wave/SKILL.md"
```

- Что делает: ставит файлы шагов на место строк `Read`, и все прежние проверки идут по полному тексту.
- Почему здесь: файл test-а назван в ticket-е; `skill_text` уже так собирал `ship-ticket`.
- Без него: проверки «этого текста нет» стали бы зелёными сами собой — на индексе этого текста и правда нет.
- Требование: [Что строить](../issues/177-epic-wave-skill-md-на-файлы-шагов.md#что-строить)
- Риски и пробелы test-ов: `skill_text` смотрит только на строки `Read` самого `SKILL.md`; вложенные он не раскрывает.

## 5. Что сознательно не меняли

Ни одного слова текста skill-а: собранный текст равен старому байт в байт. Ссылки на раздел целиком. Комментарии в `src/`,
`harness/bin/land`, `harness/lib/verdict.cjs` и русские страницы.

## 6. Как проверено

- `cmp` собранного текста со старым `SKILL.md` — exit 0; новая проверка на старом `SKILL.md` — exit 1, 2 failed.
- 24 shell test-а по одному — exit 0; 18 файлов vitest — exit 0; `pnpm typecheck` и `pnpm lint` — exit 0; 13 мутантов красные.
- После ревью: 12 строк `Read` переписаны, 14 новых проверок момента и порядка (12 красные до правки), ещё 22 мутанта красные.
- `harness-check` SkillEvaluator 1.2.0 — exit 0, без `CX-SHELL-READ`. Платный eval не запускался.

## Проверить себя

1. Почему заголовки разделов не ушли в файлы шагов?
   - Ответ: на «section 4» ссылаются другие skill-ы, test-ы и grader-ы; ссылка находит заголовок, а под ним путь к файлу.
   - Строки: `harness/skills/epic-wave/SKILL.md:141-147`
2. Что случилось бы с проверкой «этого текста нет», если бы она читала только `SKILL.md`?
   - Ответ: осталась бы зелёной при любом тексте файла шага; поэтому test читает собранный текст.
   - Строки: `harness/bin/tests/agents-text.test.sh:74-75`
