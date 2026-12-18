# 03: Reviewer — специализации, часть 2: «documentation», «simplification» и проверка UI

Type: task
Status: claimed 2026-12-18T01:17Z
Blocked by: 02
Source: [spec.md](../spec.md), «Таблица решений», C1; «Решено при нарезке» (файлы специализаций Reviewer; C1 до
merge)

Кто: агент. Глубина review — `medium` (перенос текста без смены смысла).

**`Blocked by: 02` здесь значит «PR Ticket-а 02 получил `VERIFIED`», не «влит».** PR 02 ждёт отчёта Ticket-а 18, поэтому
ветка этого Ticket-а начинается с головы PR 02 (stacked PR, база PR — ветка 02), и Orchestrator запускает Ticket по
имени, не дожидаясь `done` у 02. PR не вливается до отчёта 18: голова этого PR — ref варианта `c1`. Нет `stop: c1` —
вливается сразу после PR 02 (база PR переводится на `main`). Есть `stop: c1` — закрывается без merge.

## Что происходит

Номера строк — по main `7d0ffa795`; после Ticket-а 02 они сдвинутся, ищите по заголовкам.

- В `harness/agents/reviewer.md` после Ticket-а 02 остаются описания «documentation» (`:299-314`) и
  «simplification» (`:315` — до конца) и абзац «UI ticket — screenshots in both themes» (`:126-140`). Абзац про UI
  нужен только Reviewer-у, которому бриф поручил снимки экрана, а читает его каждый.
- Линзу «simplification» держит `harness/bin/tests/agents-text.test.sh:314-387`: заголовок внутри `## Lens
  descriptions`, точный список предложений, нумерация фильтров 1–3.
- В формате ответа есть строка для снимков UI (`reviewer.md:204`): она остаётся в ядре, это часть формата.

## Что делаем

1. **В свои файлы, слово в слово:**
   - `harness/skills/ship-ticket/reviewer-lens-documentation.md` — описание «documentation»;
   - `harness/skills/ship-ticket/reviewer-lens-simplification.md` — описание «simplification»;
   - `harness/skills/ship-ticket/reviewer-ui-checks.md` — абзац «UI ticket — screenshots in both themes».
2. **Строки выбора в `reviewer.md`.** Для двух линз — как в Ticket-е 02. Для UI — одна строка в ядре: «A UI ticket
   (the diff changes what is visible on screen) whose brief gives you the screenshots: read
   `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/reviewer-ui-checks.md` before the build».
3. **Contract test** в `agents-text.test.sh`: проверки «simplification» (`:314-387`) читают новый файл; «inside Lens
   descriptions» становится «`reviewer.md` names the file, the file has the heading». Проверка абзацев — как в
   Ticket-е 02, для трёх новых файлов.

Границы: смысл ни одного правила не меняется. Правило «не смог снять экран — находка `[med]`» переносится как есть:
его меняет Ticket 04.

## Готово, когда

- [ ] `reviewer.md` после Ticket-ов 02 и 03 — меньше 18 000 знаков (`wc -c`; было 28 567).
  - evidence: test-run pass · `wc -c harness/agents/reviewer.md` exit 0: 16131 bytes, 22929 on ticket 02 after its rebase, 28567 on 7d0ffa795 · mac - · f3a68c1f23ed20fd5f386187fa393a315348f649
- [ ] Shell test `agents-text.test.sh`: каждое предложение линзы «simplification» — в новом файле, в прежнем порядке,
      фильтры — пункты 1.–3.; в `reviewer.md` их нет.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0; mutant with the simplification lens file renamed exit 1 · mac - · f3a68c1f23ed20fd5f386187fa393a315348f649
- [ ] Shell test: каждый абзац «documentation» и «UI ticket» с main `7d0ffa795` — в своём новом файле, в
      `reviewer.md` их нет; mutant «удалить абзац из копии» — test красный.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0; mutants: a documentation bullet removed from the copy exit 1, the UI paragraph left in reviewer.md exit 1 · mac - · f3a68c1f23ed20fd5f386187fa393a315348f649
- [ ] Shell test: `reviewer.md` называет все три пути; файлы существуют.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0; mutant with a lens file renamed exit 1 · mac - · f3a68c1f23ed20fd5f386187fa393a315348f649
- [ ] Прочие проверки `agents-text.test.sh` зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 (789 passed, 0 failed) · mac - · f3a68c1f23ed20fd5f386187fa393a315348f649
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/agents-text.test.sh` — критерии 2–4 (extend: `:314-387`).
- Брифу — как в Ticket-е 02: `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh`,
  `harness/bin/tests/skill-blocks.test.sh`, `harness/bin/tests/plugin-neutral.test.sh`,
  `test/contract/harness-plugin.test.ts`, `test/contract/harness-evals.test.ts`.
- Eval `harness/evals/reviewer-simplification` — платный; запуск решает Orchestrator по `rules-merge.md`.

## Где в коде

- `harness/agents/reviewer.md` — описания двух линз и абзац UI
- `harness/skills/ship-ticket/reviewer-lens-documentation.md` (новый)
- `harness/skills/ship-ticket/reviewer-lens-simplification.md` (новый)
- `harness/skills/ship-ticket/reviewer-ui-checks.md` (новый)
- `harness/bin/tests/agents-text.test.sh`

## Итог

Линзы «documentation» и «simplification» и абзац «UI ticket — screenshots in both themes» перенесены слово в слово в
`harness/skills/ship-ticket/reviewer-lens-documentation.md`, `reviewer-lens-simplification.md` и `reviewer-ui-checks.md`
(сверено `diff` с `reviewer.md` на main `7d0ffa795` и на ветке 02 после её rebase на main: эти абзацы main не менял).
`reviewer.md` — 16 131 знак (на ветке 02 после rebase — 22 929, на
`7d0ffa795` — 28 567). Code story — [stories/03-reviewer-линзы-документов-упрощения-и-ui.md](../stories/03-reviewer-линзы-документов-упрощения-и-ui.md).

Отличия от буквы Ticket-а:

- **Строка выбора для UI начинается с `Read`** и сохраняет прежнее условие: «Read `…/reviewer-ui-checks.md` when you
  review a UI ticket (its diff changes what is visible on screen) and the brief does not assign the screenshots to
  another reviewer, before the first check.» Формулировка Ticket-а «whose brief gives you the screenshots» сузила бы
  правило: раньше Reviewer UI-ticket-а снимал экран всегда, кроме случая, когда бриф отдал снимки другому, а
  `epic-wave` (шаг 3) не «выдаёт» снимки, а только называет ticket UI-ticket-ом. Это нарушило бы границу Ticket-а
  «смысл ни одного правила не меняется». Начало `Read` — чтобы `skill_text` подставлял файл, как в Ticket-е 02.
- **Строка UI стоит там, где стоял абзац** (перед «A repeat round»): полный текст агента сохраняет порядок; test
  проверяет и место.
- **Проверка «inside Lens descriptions»** для двух линз заменена: `reviewer.md` называет файл строкой `Read` с именем
  линзы, первая строка файла — `# reviewer: lens "<имя>"`. Прежние проверки предложений и фильтров 1.–3. читают файл.

Файлы вне «Где в коде», с причиной:

- `harness/skills/ship-ticket/reviewer-lens-tests-and-interface.md` и `harness/evals/reviewer-verdict/prompt.md` — по
  находкам review Ticket-а 02 (сообщение Orchestrator-а): ранний Reviewer не читает линзу «implementer's report», поэтому
  ссылка «as under the lens "implementer's report"» заменена примерами строки `EARLY:` (Right/Wrong: без bold, без
  метки перед verdict-ом) прямо в файле; описание eval-а называет файл линзы, а не раздел `reviewer.md`. Примеры
  закреплены в `agents-text.test.sh`.
- `harness/evals/reviewer-simplification/prompt.md` и `harness/skills/max-review/SKILL.md` — та же причина: оба называли
  заголовок «Lens: simplification», которого в `reviewer.md` больше нет; теперь — файл линзы.
- `harness/evals/lib/coverage.json` — без него красный `test/contract/harness-evals-run.test.ts`: файл линзы
  «simplification» добавлен в case `reviewer-simplification`, «documentation» и UI — в `uncovered` с причиной.

Заметка для review: в перенесённом тексте «above» и «below» («the scope rule above», «(the paragraph above)», «the rule
about manual checks below») теперь указывают на `reviewer.md`; слова не правились по условию Ticket-а.

PR stacked на PR Ticket-а 02 (#3146), база — ветка `worfy-adaptive-rules/02`; вливается после него. Gate fast не
запускался (бриф запрещает на этом Mac); eval `reviewer-simplification` не запускался — он платный. Токены не известны.

Rebase на ветку 02 после её rebase на main (head `5884ad9b6`): один конфликт — комментарий над `moved` в
`agents-text.test.sh`; оставлены обе части (поправка main про исключение refactoring из Ticket-а 09 и строка о
`whole`). Файл «tests and interface» слился сам: исключение `Test strategy: refactoring` из main и примеры строки
`EARLY:` стоят вместе.
