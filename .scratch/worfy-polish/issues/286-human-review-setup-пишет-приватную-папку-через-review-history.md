# 286 — human-review-setup пишет приватную папку через review-history, а не сам

Type: task
Status: claimed 2026-12-22T13:49Z
Branch: worfy-polish/286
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
  - evidence: test-run pass · `bash harness/bin/tests/review-history.test.sh` exit 0 · mac - · 94abdbb020a9ba731b7db6292c7a4f9eb86ccce0
- [ ] Test: текст skill-а не велит писать в приватную папку иначе, чем этой командой (поиск по файлам skill-а).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-human-review-setup.test.ts` exit 0 · mac - · 94abdbb020a9ba731b7db6292c7a4f9eb86ccce0
- [ ] Test: guard пропускает эту команду в Session без человека.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-private-folder.test.sh` exit 0 · mac - · 94abdbb020a9ba731b7db6292c7a4f9eb86ccce0
- [ ] Case `human-review-setup-full` проходит порог 0.8 двумя прогонами подряд.
- [ ] `docs/features/` о review skill-е называет команду; CI PR-а зелёный.

## Где в коде

- `harness/bin/review-history`, `harness/bin/tests/review-history.test.sh`
- `harness/skills/human-review-setup/`
- `harness/evals/human-review-setup-full/`

## Итог

Состояние на 2026-12-22: бесплатная часть сделана. Пункт про два платных run-а открыт, их делает Orchestrator.

**Команда.** `review-history put <имя> [--from <файл>]` пишет один файл приватной папки, текст берёт из stdin или из файла.
Имена — закрытый список `PUT_NAMES`: имена из этого Ticket-а и остальные файлы, которые создают шаги (`raw/skill/`,
`raw/check/`, `raw/refresh/`, `check/<PR>.md`). Имя вне списка, `..` и абсолютный путь — exit 2, symlink на любом уровне от
`state/` вниз — exit 1; на диске в обоих случаях ничего не появляется. Пустой текст и неверный JSON тоже отказ, поэтому
упавшая первая половина pipe-а не затирает файл. После `clean` в `raw/` записать нельзя.

**Что добавлено сверх текста Ticket-а и почему.**

- `put meta.json` принимает объект только с ключами skill-а (`held_out`, `check`, `kept_at`, `decision`, `analysed_through`,
  `analysed_pull_requests`) и остальные ключи не трогает: без этого шаги 2, 6 и 7 писали бы в папку сами.
- `review-history install [--refresh]` ставит черновик из `raw/skill/` на место и сохраняет прежние файлы в `previous/`. Одним
  `put` это не сделать: при обновлении старая папка `check/` должна уйти целиком, а `put` ничего не убирает.

**Тексты.** Правило «Writing there» стоит в шаге 1 `SKILL.md`, на него ссылаются `analyse.md`, `write.md`, `check.md` и
`refresh.md`. Brief-ы Subagent-ов несут команду целиком. Удаление папки в ответе «Refuse» осталось командой `rm -rf`: guard
спрашивает о ней человека.

**Что ещё могло остановить run и исправлено в текстах.** Черновик skill-а правился на месте: теперь template заполняет script,
а файл кладётся целиком. Script-ы анализа писали файлы сами: теперь они приходят через stdin и печатают файл. Счётчики
обновления печатаются ещё и в stderr, иначе Session пришлось бы открыть файл в `raw/`, а это запрещено до ответа «yes».

**Не изменены:** guard, `harness/lib/protected-areas.cjs`, approval policy, порог и число run-ов.

**Проверки.** Все команды, выписанные в текстах, прошли через настоящий guard при `WORFY_UNATTENDED=1`. Основная цепочка от
`fetch` до `install` выполнена на fixture case-а `full` в zsh и в bash, без модели. 13 mutant-ов script-а, текстов и guard-а
красные; прежние grader-ы на вызове через переменную тоже красные.
