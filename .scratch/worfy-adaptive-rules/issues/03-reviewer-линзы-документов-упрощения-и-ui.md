# 03: Reviewer — специализации, часть 2: «documentation», «simplification» и проверка UI

Type: task
Status: done 2026-12-19T01:52Z
PR: #3148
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
- [ ] Shell test `agents-text.test.sh`: каждое предложение линзы «simplification» — в новом файле, в прежнем порядке,
      фильтры — пункты 1.–3.; в `reviewer.md` их нет.
- [ ] Shell test: каждый абзац «documentation» и «UI ticket» с main `7d0ffa795` — в своём новом файле, в
      `reviewer.md` их нет; mutant «удалить абзац из копии» — test красный.
- [ ] Shell test: `reviewer.md` называет все три пути; файлы существуют.
- [ ] Прочие проверки `agents-text.test.sh` зелёные.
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

Отклонено экспериментом. Платный прогон Ticket-а 18 (`evals-history/review-variants-2026-12/report.md`) напечатал
`stop: c1`: Reviewer из ядра и файлов линз сохранил 6 из 8 известных ошибок, найденных контролем (0.75, правило
требует 0.9). PR #3148 закрыт без merge 2026-12-19; пункты «Готово, когда» не выполнены и не будут. Правки
Ticket-ов 07, 04 и 08 нарезаны заново в `harness/agents/reviewer.md`.
