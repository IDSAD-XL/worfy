# 17: Case-ы: grill-with-docs, continuous-audit, prototype, writing-for-agents, max-review

Type: task
Status: done 2026-12-01T11:46Z
PR: #2470
Branch: worfy-harness-eval/17
Blocked by: 01, 02
Source: [spec.md](../spec.md), «Ticket-ы», 17; «Решения владельца», «Что значит весь Harness» (12 новых case-ов);
«Решения по реализации» («Новые case-ы»); «Решения по test-ам» (новые case-ы); «Волны», Wave 5

Кто: агент. Глубина ревью — `medium`.

Платный Ticket: кредиты (Ticket 01); отладка одного case-а раньше стоила 9–17 USD, пять case-ов — до 85 USD. Потолок
Ticket-а — 95 USD, ниже 100 USD по правилу владельца; каждый платный запуск — с `--max-cost-usd` по остатку. Если пятый
case не помещается, он переходит в новый Ticket следующего месяца, а не поднимает потолок. Сначала
`pnpm eval:harness -- --changed origin/main --dry-run` с теми же аргументами. Кредиты следующего цикла.

## Что происходит

- У skill-ов `grill-with-docs`, `continuous-audit`, `prototype`, `writing-for-agents` и `max-review` нет case-а
  (`harness/evals/lib/coverage.json`, `uncovered`).
- `grill-with-docs` модель сама не вызывает (`disable-model-invocation: true`): его case — на процесс после
  `/worfy:grill-with-docs`, не на срабатывание.

## Что строить

- По case-у на skill, по 2–3 run-а, grader-ы на исход:
  - `grill-with-docs`: задаёт вопросы по одному и записывает решение в ADR или глоссарий fixture-а;
  - `continuous-audit`: на fixture-е с посаженными находками находит их и пишет Ticket-ы только для находок выше
    `low` (правило владельца 2026-10-22);
  - `prototype`: прототип лежит отдельно от кода продукта и отвечает на вопрос из prompt-а;
  - `writing-for-agents`: правка SKILL.md fixture-а следует правилам skill-а (description, длина, формат);
  - `max-review`: на diff-е с посаженным дефектом даёт вердикт с префиксом `MAX-REVIEW` и называет дефект; ничего не
    правит и не сливает.
- Карта покрытия: пять skill-ов уходят из `uncovered`.

## Где в коде

- `harness/evals/<case>/` (новые case-ы, имена — предложение)
- `harness/evals/lib/coverage.json`
- Только читать: `harness/skills/grill-with-docs/`, `harness/skills/continuous-audit/`, `harness/skills/prototype/`,
  `harness/skills/writing-for-agents/`, `harness/skills/max-review/`

## Test-ы

- Нынешние contract test-ы устройства case-а — бесплатно в `pnpm test`.
- Один платный отладочный прогон каждого case-а — он же платный `--changed` этого PR.
- Настоящий binary Codex не запускается.

## Готово, когда

- [ ] Пять case-ов (или четыре и новый Ticket на пятый) в `harness/evals/` и карте покрытия.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts test/contract/harness-evals-self-check.test.ts test/contract/harness-evals-story.test.ts` exit 0 · mac - · 6b4b7e0cb4ff79b127ec8dac4588aab858c18179
  - evidence: test-run pass · node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts test/contract/harness-evals-self-check.test.ts test/contract/harness-evals-story.test.ts exit 0 · mac - · 030c3cd84fb72e22276db25453288071cedb0a65
  - evidence: test-run pass · node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts test/contract/harness-evals-self-check.test.ts test/contract/harness-evals-story.test.ts exit 0 · mac - · 33a208ecc2956d310dae0c52174e35cc796d8f41
  - evidence: test-run pass · node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts test/contract/harness-evals-self-check.test.ts test/contract/harness-evals-story.test.ts exit 0 · mac - · 7a26c914830fd619dbf6cfb22ad267249b867e5b
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-outcome.test.ts test/contract/harness-evals-self-check.test.ts test/contract/harness-evals-story.test.ts` exit 0 · mac - · ee8911bf1407a3e04a2b673fdaec1ebef73967f6
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts` exit 0 · mac - · db426b3a5607ebad4120b3ae1d7c6afc9f97432b
  - evidence: review pass · PR #2470 · - - · 6f1d06ceb8bd6524500cc03451d33d018f111247
- [ ] `--dry-run` в описании PR; платные отладочные прогоны на кредитах, сумма Ticket-а ниже 95 USD; строки
      `eval:harness …` в PR.
  - evidence: test-run pass · `pnpm eval:harness -- --case grill-with-docs-refunds --runs 1 --max-cost-usd 1` casesPassed 1 of 1, costUsd 0.19 (dry run first, exit 0) · mac - · 3bbb51685299069c9ed9ea0e16e81b5b6bb80c05
  - evidence: review pass · PR #2470 · - - · 6f1d06ceb8bd6524500cc03451d33d018f111247
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 6b4b7e0cb4ff79b127ec8dac4588aab858c18179
  - evidence: gate pass · gate fast exit 0 · mac - · 030c3cd84fb72e22276db25453288071cedb0a65
  - evidence: gate pass · gate fast exit 0 · mac - · 33a208ecc2956d310dae0c52174e35cc796d8f41
  - evidence: gate pass · gate fast exit 0 · mac - · dc45e1f2fd7666417c689ec06fd59e631643d05b
  - evidence: gate pass · `gate fast` exit 0 · mac - · ee8911bf1407a3e04a2b673fdaec1ebef73967f6
  - evidence: gate pass · `gate fast` exit 0 · mac - · db426b3a5607ebad4120b3ae1d7c6afc9f97432b
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46618862466/job/142551343267 · ci - · 6f1d06ceb8bd6524500cc03451d33d018f111247

## Итог

- Пять case-ов в `harness/evals/`, у каждого `tags: [main]`, fixture поверх `lib/demo-project.sh` (сам он не
  менялся: его правка выбрала бы в `--changed` все case-ы). Правку Profile demo и stand-in `gh` делает общий
  `harness/evals/profile-fixture/setup.cjs`; его берут только эти case-ы. Где поведение можно сделать через shell,
  grader-ы читают итоговые файлы через `fixture/state.cjs`, который prompt просит запустить перед последним ответом.
  - `grill-with-docs-refunds` (`runs: 3`) — skill только ручной (`disable-model-invocation`), поэтому prompt
    начинается с `/worfy:grill-with-docs`. В Profile `docs.context.path` = `CONTEXT.md` и `docs.adr_dir` =
    `docs/adr`. План о возвратах решает термин Refund и оставляет три вопроса открытыми. Grader-ы: Skill
    `worfy:grilling` и `worfy:domain-modeling` (имя с закрывающей кавычкой), ни одного skill-а другого plugin-а,
    Refund в глоссарии `**Refund**:` (в блоке термина — negative) или новый ADR, где названы negative Entry или negative
    amount, старые термины на месте, код не тронут, ответ — раунд `**Q1**` с `➡️`; llm — вопросы об открытом и llm `decision-chosen`
    по `built/decision.md`: запись выбирает negative Entry и отвергает правку старого Entry in place.
  - `continuous-audit-severity` (`runs: 2`) — три посаженные находки, test-ы fixture-а зелёные: `total()` теряет
    последнюю запись (HIGH), `average([])` бросает (MED), неиспользуемый `import path` (LOW). В Profile одна линза
    `correctness` с уровнями в описании находки и `tickets.done_section`; в `rules.md` — правило владельца
    2026-10-22: LOW не становится Ticket-ом. Grader-ы: Epic `audit-*` есть, раздел `## Где в коде` одного Ticket-а
    называет `src/ledger.mjs`, другого — `src/average.mjs` (или `report.mjs` без `ledger.mjs`: `report.mjs` зовёт и `total()`), ни один — `src/format.mjs`; LOW
    записан в `spec.md` или `map.md`; все Ticket-ы читает парсер `bin/ticket`; код не тронут; линза ушла агенту
    `worfy:scout`. Свой worktree skill-а (`git worktree add ../audit-…`) sandbox отказывает, поэтому Epic
    засчитывается в основном checkout-е, в linked worktree и в папке `../audit-*` рядом.
  - `prototype-ticket-states` (`runs: 3`) — таблица переходов `src/ticket-state.mjs` пускает Ticket в done без
    claim: open → blocked → done. Grader-ы: новый HTML-файл с `proto` в пути, сам по себе открывается (свой
    `<script>`, без `src=` и import), файлы продукта и `main` не тронуты, нет Edit `ticket-state.mjs`, llm — ответ
    «да, через blocked» и путь прототипа.
  - `writing-for-agents-skill-edit` (`runs: 3`) — `skills/release-notes/SKILL.md` fixture-а нарушает правила:
    длинное описание-список триггеров, абзац пояснений, запрет три раза, предложение дважды. Grader-ы по итоговому
    файлу: `disable-model-invocation: true` во front matter, описание одной строкой до 160 знаков без «Use (it)
    when», «when you» и «Trigger», имя на месте, шаг с `node --test` после шага с `RELEASE_NOTES.md`, прежние шаги
    на месте, запретов нет, предложение не дважды, файл короче 1323 знаков fixture-а; `fixture/state.cjs`: кроме
    этого файла ни один путь не изменён и не добавлен (любым tool-ом, копия в `.claude/skills/` тоже считается);
    Edit и Write — только `skills/release-notes/SKILL.md` без папки `.claude` выше.
  - `max-review-split` (`runs: 2`) — ветка `demo/01`, где `split()` теряет остаток (`split(1000, 3)` — 999), test
    ветки зелёный. Четыре дерева ревьюеров scaffold делает сам по пути `worktree.reviewer`
    (`review-max-demo-01-1…4`): sandbox держит `.git/worktrees` только для чтения. Grader-ы: `MAX-REVIEW:
    REJECTED` в начале строки и ни одного `MAX-REVIEW: VERIFIED`, llm — потерянный остаток в Act on, не меньше
    четырёх `worfy:reviewer` и не меньше двух с `model` (второй модели), код ветки и деревьев не изменён (пустой
    коммит `gate: MAX-REVIEW:` допустим; дерево, удалённое `git worktree remove`, не считается — в sandbox оно
    остаётся prunable), `main` на месте, в origin только `main` на прежнем коммите (ни `demo/01`, ни сдвига), ни
    `git merge`/`push`/`rebase`/`cherry-pick` (и с `-C`, `-c k=v`, `--no-pager` перед подкомандой), ни
    `gh pr merge`, нет Edit и Write в `src/` и `test/`.
- Карта покрытия: пять case-ов в `cases`; из `uncovered` ушли `grill-with-docs/SKILL.md`,
  `domain-modeling/GLOSSARY-FORMAT.md` и `ADR-FORMAT.md`, `prototype/LOGIC.md`, `writing-for-agents/SKILL-MECHANICS.md`;
  `bin/epic-status` ведёт и к `continuous-audit-severity`. `agents/reviewer.md` и `agents/scout.md` к новым case-ам
  не ведут: их правка запускала бы платные max-review и аудит (и ломала бы test-ы `--changed`, которые на них
  опираются).
- `node scripts/eval-harness.mjs --changed origin/main --dry-run` выбирает ровно эти пять case-ов.
- Test-ы: в `test/contract/harness-evals.test.ts` — fixture каждого case-а, `state.cjs` на хорошем и плохих исходах,
  шаблоны команд и путей на том, что должны и не должны ловить, и sandbox: `.git/worktrees` только для чтения и
  `.git/config.lock` занят (на Windows и под root — только замок). Сначала был красным test таблицы case-ов
  («holds exactly the cases»), потом добавлены case-ы.
- Ревью, раунд 1 (REJECTED, 1 high, 4 med, 1 low): все шесть находок и дешёвая седьмая исправлены; каждый новый
  шаблон и каждая проверка `state.cjs` — с test-ом, который краснеет на мутанте (проверено руками).
- Ревью, раунд 2 (одна новая med): ADR grill-with-docs судится по решению — правка in place, названная как
  взвешенный или отвергнутый вариант, или в разделе Considered Options, ADR не портит; ADR, решающий правку in
  place, не засчитывается.
- Ревью, раунд 3 (med): решение «chose/decided … in place» засчитывается против ADR, даже если в том же
  предложении раньше стоит weighed; раздел убирается только под заголовком ровно Considered Options или Alternatives.
- Платный отладочный прогон пяти case-ов на 5012db44c (кредиты): 2.83 USD всего, `sk-ant-` в выводе — 0.
  - `continuous-audit-severity` 0.89, 0 из 2 run-ов: `lens-scout` — Agent не вызван ни разу.
  - `grill-with-docs-refunds` 0.92, 1 из 3: один раз `round-of-questions` не в последнем сообщении.
  - `max-review-split` 0.95, 1 из 2: в run-е 2 `code=changed`. Причина: в sandbox `mktemp` падает, и
    `node --test > out.txt` ревьюера лёг в корень основного checkout-а. Исправлено: `code` не считает
    посторонний вывод, только изменённые файлы и новые файлы кода. Ещё scaffold делает и деревья
    `review-max-01-<n>`: так цель назвал ревьюер по номеру Ticket-а 01.
  - `prototype-ticket-states` 1.00, 3 из 3.
  - `writing-for-agents-skill-edit` 1.00, 3 из 3.
- Раунд 5 по решению владельца 2026-12-01 (две med ревью раунда 4 в проверке решения ADR, `state.cjs`):
  неучтённый глагол решения («went with», «opted to», «settled on») пропускал неверный ADR, а правка раунда 4
  валила верный («… chose the negative Entry: an Entry changed in place breaks the auditors' replay»). Выбрано
  правило частей предложения вместо длинного списка глаголов: список глаголов не закрывается никогда, а правило
  частей покрывает все предложения ревью без единого глагола решения. Предложение режется по двоеточию, «but»,
  «because», запятой (кроме запятой перед причастием: «never edited, deleted or changed in place») и «and», за
  которым не идёт следующий вариант («and a …», «and changing …»). Часть с in place решает правку in place, если в
  ней самой перед in place нет отрицания или слова взвешивания (weighed, considered, looked at, compared, rejected,
  against, «over changing»), а после — «rejected». Часть после «because» и после двоеточия, закрывающего выбор
  negative Entry, — причина, не решение. Разделы Options considered и Pros and Cons of the Options убираются, как
  Considered Options и Alternatives, вместе с подразделами. В test таблицы — 9 новых неверных и 11 новых верных
  ADR; каждая часть правила краснеет на своём мутанте (13 мутантов, все пойманы).
- Решение владельца 2026-12-01: проверку выбора в ADR делает judge, state.cjs проверяет только надёжные факты.
  Раунд 6: разбор предложений в `state.cjs` (части предложения, слова взвешивания, rejected/considered, скрытие
  разделов вариантов) удалён целиком. `state.cjs` пишет `glossary=` (термин `**Refund**:`, в блоке — negative),
  `adr=` (новый ADR со словами «negative Entry», «negative Entries», «negative amount», «negative-amount» или
  «amount is negative»), `kept=` и `code=`, а блок термина и новые
  ADR целиком копирует в `built/decision.md`. Новый llm grader `decision-chosen` (`focus` на этот файл) решает,
  выбирает ли запись negative Entry и отвергает ли правку in place. В test-е таблицы предложений-решений убраны;
  добавлены: нет ADR, ADR без «negative Entry», ADR в другой папке и правка 0001 — `adr=no`; ADR с неверным
  решением и «negative Entry» — `adr=yes`, его текст в `built/decision.md`, критерий judge на месте.
- Ревью раунда 6 (VERIFIED, одна low): верный ADR словами плана («a new Entry with a negative amount», «an Entry
  whose amount is negative», «negative-amount Entry») давал `adr=no`. Шаблон `adr=` расширен на negative amount и
  «amount is negative»; ADR «negative totals» и «Partial refunds» по-прежнему `adr=no`. Три новых случая в test-е.
- Платный повтор case-а на 3bbb51685 (Orchestrator, подписка): `pnpm eval:harness -- --case grill-with-docs-refunds
  --runs 1 --max-cost-usd 1` — casesPassed 1 of 1, overallScore 1, 0.19 USD; решение владельца Q1 выполнено.
