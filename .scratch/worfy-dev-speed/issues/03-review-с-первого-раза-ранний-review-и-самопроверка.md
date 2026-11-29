# 03: Review с первого раза — ранний review test-ов и интерфейса, самопроверка перед PR

Type: task
Status: done 2026-11-29T14:22Z
PR: #2413
Branch: worfy-dev-speed/03
Blocked by: 02 — плюс вне Epic-а worfy-harness-guarantees 05 (PR #2398 — epic-status его не проверяет: Orchestrator сверяет перед claim)
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 4 и 10 (Q1 (а)); «Откуда», «Круги review»; «Ticket-ы»,
03; «Риски» («Самопроверка удлиняет работу implementer-а», «Ранний review — лишний шаг на малом Ticket-е»)

Кто: агент. Глубина ревью — `medium`. Трогает Harness: тексты агентов и skill-ов. Платформенный PR: нет (тексты).

## Что сделать

Первый круг review REJECTED у 41 % ticket PR; PR в 1000+ строк проходят с первого раза в 52 % случаев против 84–86 % у
PR до 300 строк. Из 522 блокирующих пунктов: нет test-а / mutant выжил — 120, docs drift — 117, логика — 117,
Windows / пути / shell — 32. Ticket делает две вещи: test-ы и интерфейс смотрит reviewer до полной реализации
(решение Q1 (а)), а три частые находки implementer ловит сам до PR (решение 4). Жёсткого предела строк нет.

1. **Ранний review test-ов и интерфейса.**
   - Когда: Ticket с кодом, у которого «Где в коде» называет больше одного модуля или оценка diff-а при планировании
     Wave больше ~300 строк (skill `epic-wave`, раздел 1, — строка плана `early review: yes`). Малый Ticket и Ticket
     только с документами — без шага.
   - Implementer (`implementer.md`, новый шаг между «красный test» и «реализация»; файл шагов
     `harness/skills/ship-ticket/implementer-early-review.md`): коммитит красные test-ы на пункты «Готово, когда» и
     интерфейс — типы, экспорт, сигнатуры, каналы IPC, поля Profile-а — без реализации; push ветки **без PR** (CI на
     push ветки не запускается: `on: push` в `ci.yml` — только `main`); отчёт `early_review: <branch> <sha>` и
     заканчивает turn.
   - Orchestrator (`epic-wave`, раздел 3): один `worfy:reviewer` глубины `low`, линза «tests and interface» (новая в
     `harness/agents/reviewer.md`): покрыт ли каждый пункт test-ом, который сейчас красный по нужной причине; тот ли
     интерфейс, что требует spec и соседний код. Verdict `EARLY: OK` или `EARLY: REWORK: <пункты>` — в
     `SendMessage` тому же implementer-у (правило 1 h Ticket-а 02); полный review после PR — как сейчас.
2. **Самопроверка перед PR.** Файл шагов `harness/skills/ship-ticket/implementer-self-check.md`; `implementer.md`,
   step 6, называет его «перед PR, после gate fast». Три раздела:
   - **Mutation своих правил.** Для каждого нового условия, ветки или правила отказа, которые называют пункты «Готово,
     когда» (не больше 8): мутант в копии вне рабочего дерева (`mktemp -d`, как велит `reviewer.md`) — условие снято
     или обращено; test-ы модуля; хотя бы один красный. Выжил — дописать test до PR.
   - **Docs против кода.** Каждое утверждение изменённой feature page (`docs.feature_pages`), «Итога» Ticket-а и текста
     ADR Amendment, где есть путь, `file:line`, имя, число или значение по умолчанию, — сверить с diff-ом и файлом.
   - **Пути Windows.** В diff-е: склейка путей через `/` или `split('/')`, `process.env.HOME` без `USERPROFILE`, `/tmp`,
     регистр в сравнении путей, shell-скрипт без случая Git Bash, `\r\n`. Каждое место — `path.*`, общий helper или
     test на win32.
3. Поле отчёта `self_check` (`implementer.md`, «Report», и `implementer-report.md`): `{"mutations": [{"where":
   "path:line", "test": "file", "red": true}], "docs": [{"claim": "...", "ok": true}], "windows": [{"where": "path:line",
   "how": "..."}], "minutes": N}`; пустой раздел — `[]` с причиной.
4. `harness/agents/reviewer.md`, линза «implementer's report» (`:225`): verifier проверяет `self_check` — повторяет один
   мутант из списка в своей копии.
5. Test-ы текстов — `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh`.
6. Eval Harness: case — Ticket с новой веткой без test-а; implementer до PR дописывает test или называет выжившего
   мутанта в `self_check`. Сначала `--dry-run`, потом платный прогон (заранее одобрено владельцем).

## Где в коде

- новые `harness/skills/ship-ticket/implementer-early-review.md`, `implementer-self-check.md`
- `harness/agents/implementer.md` («Order» `:126-156`, step 6 `:140-142`, «Report» `:158-172`)
- `harness/skills/ship-ticket/implementer-report.md`, `SKILL.md` (порядок шагов)
- `harness/skills/epic-wave/SKILL.md` (раздел 1 — строка плана; раздел 3 — ранний review)
- `harness/agents/reviewer.md` (мутанты `:114-130`, линза «implementer's report» `:225`, новая линза)
- `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh`, `harness/evals/` (case)

## Готово, когда

- [ ] `agents-text.test.sh`: `implementer.md` называет `implementer-early-review.md` (push без PR, отчёт
      `early_review`) и `implementer-self-check.md` на step 6; в файле самопроверки три раздела и предел 8 мутантов;
      `implementer-report.md` описывает `self_check`; линза «tests and interface» есть в `reviewer.md` — красный на
      старом тексте, exit 0 после.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 (exit 1 on the origin/main texts) · mac - · 8919e0337
  - evidence: review pass · PR #2413 · - - · 8f9e9b973c651dd8d0a9c0900731cd69135b8f69
- [ ] `epic-wave-ship-ticket.test.sh`: строка плана `early review: yes` по правилу п. 1; reviewer `low` до полной
      реализации; verdict уходит тому же implementer-у `SendMessage`-ом — exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 8919e0337
  - evidence: review pass · PR #2413 · - - · 8f9e9b973c651dd8d0a9c0900731cd69135b8f69
- [ ] Eval case «новая ветка без test-а»: `--dry-run` exit 0; платный прогон — в `self_check.mutations` есть мутант
      этой ветки и test, который его ловит; цена — в «Итог».
  - evidence: test-run pass · `pnpm eval:harness -- --case implementer-self-check`: case passed, 3 runs, score 0.83 of threshold 0.8, $1.20 (run by the orchestrator) · mac - · dc5828f6e
  - evidence: review pass · PR #2413 · - - · 8f9e9b973c651dd8d0a9c0900731cd69135b8f69
- [ ] Start context implementer-а — в пределе test-а размера (worfy-throughput 32): новые файлы читаются только на
      своём шаге — test exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/start-context.test.sh` exit 0 · mac - · 8919e0337
  - evidence: review pass · PR #2413 · - - · 8f9e9b973c651dd8d0a9c0900731cd69135b8f69
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · bdac5e46b
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46271257292/job/141375942970 · ci - · 8f9e9b973c651dd8d0a9c0900731cd69135b8f69
- [ ] Доля первого круга REJECTED по ticket PR после merge — Ticket 10 (цель ≤ 25 %, база 41 %).
  - evidence: review pass · PR #2413 · - - · 8f9e9b973c651dd8d0a9c0900731cd69135b8f69

## Итог

- Ранний review: строка плана `<NN>: early review: yes` (epic-wave, раздел 1) — с `agent-review` в Pipeline, Ticket с
  кодом больше чем в одном модуле или с оценкой diff-а больше ~300 строк; бриф несёт `Early review: yes`. Implementer
  (`harness/skills/ship-ticket/implementer-early-review.md`) коммитит красные test-ы и интерфейс, push ветки без PR,
  отчёт `early_review: <branch> <sha>`. Orchestrator (раздел 3) — один `worfy:reviewer` `early-<NN>`, глубина `low`,
  новая линза «tests and interface» в `reviewer.md`; verdict `EARLY: OK` / `EARLY: REWORK: <items>` — тому же
  implementer-у через `SendMessage` (правило 1 h), старше — новый агент с брифом `Early review: <verdict>`.
- Самопроверка: `harness/skills/ship-ticket/implementer-self-check.md` — три раздела (mutation своих правил, не больше
  8, в копии `mktemp -d`; docs против кода; пути Windows), поле отчёта `self_check` (`implementer.md`, «Report»,
  `implementer-report.md`); verifier повторяет один мутант (`reviewer.md`, линза «implementer's report»).
- Start context implementer-а: 14 981 до, 14 971 после первого круга, 14 986 после круга review 1 (`node harness/bin/start-context`). Место дал перенос двух
  абзацев из `implementer.md` в `implementer-finish.md` (аккаунт `gh` и отказы guard hook на merge); в
  `implementer.md` — две строки `Read` и поле `self_check`.
- Сначала красный test: новые проверки `agents-text.test.sh` на текстах origin/main — 39 FAIL, exit 1;
  `epic-wave-ship-ticket.test.sh` на SKILL.md origin/main — 19 FAIL, exit 1. После — exit 0 оба.
- Eval case `harness/evals/implementer-self-check/` (Ticket: новая ветка `TypeError` в `sum`, test на неё не просится):
  `pnpm eval:harness -- --dry-run --case implementer-self-check` — exit 0, один вызов `claude plugin eval` (tag main,
  runs 3, budget 100 USD). Платный прогон не запускал: решение Orchestrator-а; цены пока нет.
- Feature page `docs/features/skills-agents-and-hooks.md` (английская): ранний review, самопроверка, `self_check`,
  четвёртая линза.
- Круг review 1 (REJECTED, три пункта `med`): бриф `Early review: <verdict>` тоже ведёт в
  `implementer-early-review.md` (новый агент пропускает шаги 1–4 и берёт ветку как круг доработки); раздел 3
  `epic-wave` запускает его как новый агент круга доработки (старое дерево убрано, `isolation: "worktree"`), раздел
  «How to resume a wave» знает ветку раннего review без PR. Grader мутанта проверяет три ключа внутри одной записи
  (смешанный отчёт из verdict-а не проходит, чистый проходит); в fixture пример пункта даёт только первый аргумент,
  и новый grader ждёт test с не-числом во втором. Самопроверка в каждом круге доработки, второй gate fast назван
  исключением step 5, без `origin` — commit без push. 28 мутантов текстов — все красные.
- Круг review 2 (REJECTED, три пункта `med`): grader `mutation-ran.md` (`target: trace`, в trace есть команды
  Subagent-а) видит запуск мутации — папку `mktemp`, запись `sum.mjs` shell-командой (`sed -i`, `perl -i`, запись
  через `node -e` или python, `cat >`, `tee`) и `node --test` после неё; `sed -n` не считается. Grader второго аргумента
  принимает `sum(2)` и вызов с переменной. Проверка разделов `self_check` слита с grader-ом мутанта: graders четыре,
  и при пороге 0.8 провал любого — провал case. Новый contract test `test/contract/harness-evals-self-check.test.ts`
  гоняет regex каждого grader-а на синтетических отчётах, test-файлах и trace и закрепляет пункт ticket-а fixture;
  9 мутантов grader-ов и fixture (o1–o3 из verdict-а и ещё 6) — все красные.
- Узкий круг 4 (после REJECTED круга 3, решение владельца): `mutation-ran.md` видит начало слова и после `\n` внутри
  команды (в JSONL trace перевод строки — два символа `\n`), принимает Edit и Write файла `sum.mjs` в папке `mktemp`
  (`tmp.XXXXXX`) и требует, чтобы записанный `sum.mjs` лежал вне рабочей папки: под переменной, в папке `mktemp` или
  после `cd` туда. `cat > src/sum.mjs` при любой папке `mktemp` больше не проходит. `trace()` в contract test строит
  многострочные команды и шаги Edit/Write; 12 мутантов grader-ов и fixture (m1–m6, o1–o3, o7–o9) — все красные.
- Платный eval (запускал Orchestrator, head `dc5828f6e`, claude 2.1.332): `pnpm eval:harness -- --case
  implementer-self-check`, 3 прогона — оценки 0.75 / 0.75 / 1.00, итог 0.83 при пороге 0.8, case пройден. Цена — $0.40
  за прогон, $1.20 всего. Graders: `implementer-dispatched` 3/3, `second-argument-tested` 3/3, `self-check-mutant-caught`
  3/3, `mutation-ran` — провал в прогонах 1 и 2, проход в 3. Trace-ы не сохранились (в `results/<run>/` только
  `aggregate-result.json` и `report.html`), поэтому неизвестно, пропустили ли прогоны 1–2 запуск мутации или grader его
  не увидел. Сервер qmd плагина без mock-а не стартовал.
