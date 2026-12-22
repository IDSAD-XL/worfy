# 286 — human-review-setup пишет приватную папку через review-history, а не сам

Type: task
Status: open
Blocked by: 271
Source: разбор eval case-а `human-review-setup-full` (worfy-polish/271), 2026-12-22

Кто: агент; платный run делает Orchestrator. Глубина review — `medium`.

## Что происходит

Skill `human-review-setup` велит агенту писать в `<Harness home>/projects/<project>/state/human-review/`: ответы
анализа в `raw/analysis/`, `research.md`, `lint.json`, готовый review skill. С PR #2392 (2026-11-29) вся Harness home —
защищённая область: guard спрашивает человека о каждой такой записи, а в Session без человека отказывает. Поэтому:

- у пользователя сборка review skill-а спрашивает разрешение на каждом файле;
- без человека она не проходит, и case `human-review-setup-full` красный (был 0.93 2026-11-08).

`bin/review-history` в ту же папку пишет без вопроса: это script Harness-а с известным списком файлов.

## Что делаем

1. У `review-history` появляется команда, которая кладёт файл в приватную папку: относительное имя и текст из stdin или
   из файла. Имена — закрытый список: `raw/analysis/<batch>.jsonl`, `raw/*.json`, `research.md`, `lint.json`,
   `previous/research-<дата>.md` и файлы готового skill-а. Имя вне списка, `..`, абсолютный путь и symlink — отказ.
2. Все шаги skill-а и его subagent-ов пишут через неё; ни один шаг не велит писать в папку инструментом Write или
   shell-ом. Удаление всей папки (ответ человека «Remove») остаётся вопросом человеку.
3. Защита не расширяется: guard и approval policy (`harness/lib/protected-areas.cjs`, `auto-approve/roots.ts`) не
   меняются. Открыть в них эту папку — решение владельца, здесь его нет.

4. Grader-ы `human-review-setup-full` и `human-review-setup-short-history` видят вызов script-а, названного через переменную
   (`"$H" put …`), а не только по его полному имени (разбор PR #3261).

## Готово, когда

- [ ] Test: каждое имя списка пишется; имя вне списка, `..`, абсолютный путь и symlink — отказ, на диске ничего нет.
- [ ] Test: текст skill-а не велит писать в приватную папку иначе, чем этой командой (поиск по файлам skill-а).
- [ ] Test: guard пропускает эту команду в Session без человека.
- [ ] Case `human-review-setup-full` проходит порог 0.8 двумя прогонами подряд.
- [ ] `docs/features/` о review skill-е называет команду; CI PR-а зелёный.

## Где в коде

- `harness/bin/review-history`, `harness/bin/tests/review-history.test.sh`
- `harness/skills/human-review-setup/`
- `harness/evals/human-review-setup-full/`
