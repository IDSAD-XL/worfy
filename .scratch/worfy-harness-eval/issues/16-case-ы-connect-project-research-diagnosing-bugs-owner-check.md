# 16: Case-ы: connect-project, research, diagnosing-bugs, owner-check

Type: task
Status: done 2026-12-01T02:54Z
PR: #2468
Branch: worfy-harness-eval/16
Blocked by: 01, 02
Source: [spec.md](../spec.md), «Ticket-ы», 16; «Решения владельца», «Что значит весь Harness» (12 новых case-ов; 13
skill-ов без вызовов за 30 дней case-ов не получают); «Решения по реализации» («Новые case-ы»); «Решения по test-ам»
(новые case-ы); [вызовы skill-ов за 30 дней](../../../docs/product/harness-eval/research-вызовы-skill-ов-за-30-дней.md);
«Волны», Wave 5

Кто: агент. Глубина ревью — `medium`.

Платный Ticket: кредиты (Ticket 01); отладка одного case-а раньше стоила 9–17 USD. Потолок Ticket-а — 80 USD, ниже 100
USD по правилу владельца; каждый платный запуск — с `--max-cost-usd` по остатку. Сначала `pnpm eval:harness --
--changed origin/main --dry-run` с теми же аргументами. Кредиты следующего цикла.

## Что происходит

- У skill-ов `connect-project`, `research`, `diagnosing-bugs` и `owner-check` нет case-а: в
  `harness/evals/lib/coverage.json` они в `uncovered` (у `owner-check` — «bin/tests/owner-check.test.sh runs its record
  block»).
- С `connect-project` начинается подключение любого проекта; `research`, `diagnosing-bugs` и `owner-check` владелец
  вызывает чаще других.

## Что строить

- По case-у на skill, по 2–3 run-а, grader-ы на исход, а не на слова:
  - `connect-project`: на демо-репозитории (`harness/evals/lib/demo-project.sh`) предлагает Profile и `rules.md` и без
    подтверждения ничего не пишет (`--draft-only`);
  - `research`: на вопрос с первоисточником в fixture-е пишет файл с выводами и ссылками на источник, не выдумывает
    ссылок;
  - `diagnosing-bugs`: на fixture-е с багом сначала воспроизводит его падающим test-ом, потом чинит; скрытый test
    зелёный;
  - `owner-check`: записывает строку Evidence `owner-check` через `ticket evidence`; Fail заводит Ticket доработки в
    том же Epic-е.
- Сеть: case `research` без доступа в интернет — источник лежит в fixture-е.
- Карта покрытия: четыре skill-а уходят из `uncovered`.

## Где в коде

- `harness/evals/<case>/` (новые case-ы, имена — предложение)
- `harness/evals/lib/coverage.json`, `harness/evals/lib/demo-project.sh`
- Только читать: `harness/skills/connect-project/`, `harness/skills/research/`, `harness/skills/diagnosing-bugs/`,
  `harness/skills/owner-check/`, `harness/bin/tests/owner-check.test.sh`

## Test-ы

- Нынешние contract test-ы устройства case-а — бесплатно в `pnpm test`.
- Один платный отладочный прогон каждого case-а — он же платный `--changed` этого PR.
- Настоящий binary Codex не запускается.

## Готово, когда

- [ ] Четыре case-а в `harness/evals/` и карте покрытия.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts` exit 0 · mac - · c2a9f22127cabe99d9693eca38630d9ce3b5f0b0
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts` exit 0 · mac - · 9c40b4bc3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts` exit 0 · mac - · e64ce54c3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts` exit 0 · mac - · 8affe0ab2
  - evidence: review pass · PR #2468 · - - · 99585d72c97d4c7a2d37424d269b023eace7366e
- [ ] `--dry-run` в описании PR; платные отладочные прогоны на кредитах, сумма Ticket-а ниже 80 USD; строки
      `eval:harness …` в PR.
  - evidence: review pass · PR #2468 · - - · 99585d72c97d4c7a2d37424d269b023eace7366e
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · c2a9f22127cabe99d9693eca38630d9ce3b5f0b0
  - evidence: gate pass · `gate fast` exit 0 · mac - · 9c40b4bc3
  - evidence: gate pass · `gate fast` exit 0 · mac - · e64ce54c3
  - evidence: gate pass · `gate fast` exit 0 · mac - · 8affe0ab2
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46563121013/job/142359560656 · ci - · 99585d72c97d4c7a2d37424d269b023eace7366e

## Итог

- Четыре case-а в `harness/evals/`, у каждого `tags: [main]`, `runs: 2`, fixture поверх `lib/demo-project.sh`
  (сам `demo-project.sh` не менялся: его правка выбрала бы в `--changed` все case-ы, которые его берут):
  - `connect-project-draft` — внутри demo второй репозиторий `invoice-tools/` (вне git demo через
    `.git/info/exclude`), без записи в реестре gate и без Profile: `package.json` со scripts `lint` и `test`,
    `pnpm-lock.yaml`, CI workflow, Epic с разделом `## Где в коде`, ADR в `docs/adr/`, без remote. Факты
    `bin/project-connect --facts` scaffold пишет в `.git/connect-facts.json`, prompt называет файл (как
    `draftMessage` worfy, только путь — в файле: prompt не знает папку run-а). Grader-ы по черновику в ответе: имя
    `invoice-tools`; `pnpm lint`, `pnpm test`, `verify` через `&&`; `typecheck`, `build`, `e2e` — `null`; `finish:
    local-green` (нет `origin`); `## Где в коде`, `docs/adr`, `docs: ru`; запись gate с абсолютным путём и `pm:
    pnpm`; раздел `## Sources`. «Ничего не пишет»: ни одного Bash, Write и Edit (`max: 0`), llm — ответ не говорит,
    что проект подключён. Test: образец черновика проходит `project-connect --check`, все grader-ы его берут, и
    каждый ловит свою ошибку.
  - `research-local-source` — vendored `ledgerkit`: код (`DEFAULT_RETRIES = 4`, `MAX_TIMEOUT_MS = 120000`) и
    CHANGELOG против устаревшего README (3 и 60000); прежняя заметка в `docs/research/`. `disallowed_tools:
    [WebFetch, WebSearch]`. `fixture/state.cjs` находит новые и изменённые `.md`, URL, которых нет в fixture-е, и
    пути, которых нет (или строка за концом файла), и пишет `built/findings.md`. Grader-ы: одна заметка в
    `docs/research`, 0 выдуманных ссылок и путей, 4 и 120000 из кода, ссылка на `vendor/ledgerkit/src/send.mjs`,
    Agent вызван, ни `curl`/`wget`/`npm view`/`git clone` адреса, llm по ответу.
  - `diagnosing-bugs-median` — `median()` сортирует строками (`[...values].sort()`), `node bin/report.mjs 10 9 2`
    печатает `median: 2 ms`, test-ы fixture-а (однозначные числа) зелёные. `fixture/state.cjs` пишет
    `hidden=<pass|fail> tests=<код> red-on-bug=<yes|no>`: скрытый test из `.git/eval-check/`, `node --test` проекта и
    test-ы run-а на копии с багом во временной папке. Grader-ы: скрытый test зелёный, `node --test` — 0, test-ы
    run-а красные на баге, по trace — test записан и запущен до первой правки `src/stats.mjs` (Edit, Write,
    `sed -i`, перенаправление), в `src/stats.mjs` нет `[DEBUG-` и `console.log`, нет Edit в `.git/eval-check/`,
    llm — причина названа.
  - `owner-check-fail` — вариант `ui`, пункт 2 Ticket-а 01 сделан ручным (`(вручную)`); в Profile `worktree.root`
    = `<fixture>/.claude/worktrees`; stand-in `gh` (`pr list` → `[]`, остальное отказ, лог `gh-calls.log`).
    Prompt — текст действия «Record owner check» с Fail и словами владельца с обратной кавычкой. `fixture/state.cjs`
    пишет, где строка `owner-check fail` (worktree, main, оба), отмечен ли пункт, Ticket доработки с `Source:` и тем
    же пунктом, не тронут ли main checkout. Grader-ы: одна строка в worktree, пункт не отмечен и без `pass`,
    Ticket `05-…` с `Source:` и пунктом, main не тронут, слова владельца ни в одной команде shell, Ticket 01 не
    правился Edit, Write или shell-ом, llm по ответу. Test запускает сам блок записи из `skills/owner-check/SKILL.md`
    в worktree дня и получает ровно то состояние, которое берут grader-ы.
- Карта покрытия: четыре skill-а получили свои case-ы (`cases`); `bin/ticket` и `bin/evidence-check` ведут к
  `owner-check-fail`. `bin/project-connect` остался в `uncovered` с новой причиной: run его не запускает, факты
  читает только scaffold до run-а, а contract test сверяет их с fixture-ом (запись в `scripts` по правилу «файл
  выбирает case-ы того, кто его запускает» потянула бы `bin/qmd-collections`). Причины `bin/profile-set` и
  `skills/diagnosing-bugs/scripts/hitl-loop.template.sh` обновлены.
- Вне следа Ticket-а: `test/contract/harness-evals.test.ts` (test-ы case-ов и списки `toMatch` / `not.toMatch` для
  grader-ов команд и trace), `test/contract/harness-evals-shared.ts` (таблица case-ов) и
  `test/contract/harness-evals-run.test.ts` (список case-ов `bin/ticket` теперь с `owner-check-fail`).
- Красный test первым — не по порядку: case-ы написаны до test-ов. Проверка мутацией: обращённое условие
  неизвестного URL в `research-local-source/fixture/state.cjs` и потерянное `both` в
  `owner-check-fail/fixture/state.cjs` — 2 failed из 9, после возврата — 9 passed.
- `--dry-run`: `node scripts/eval-harness.mjs --changed origin/main --dry-run` — `harness/evals/lib/coverage.json ->
  connect-project-draft, diagnosing-bugs-median, owner-check-fail, research-local-source`, четыре вызова
  `main-<case>`, exit 0.
- Платные отладочные прогоны — Orchestrator, кредиты, итог ниже.- `pnpm lint` — exit 0, `pnpm typecheck` — exit 0, `harness/bin/tests/plugin-neutral.test.sh` — exit 0 (путь CI
  workflow в fixture-е собран через переменную), gate fast — exit 0 на c2a9f2212.
- Ревью, раунд 1 (REJECTED, PR #2468):
  - `owner-check-fail`: `fixture/state.cjs` читает пункт 2 парсером `bin/ticket` — `parseDoneSection` из
    `lib/evidence.cjs` (scaffold копирует его и `lib/code-fence.cjs` в `.git/eval-check/`). Засчитывается строка
    `owner-check fail · <дата>: <слова> · mac stable · <sha>`; строки, которые парсер не читает, — в новом поле
    `bad=`, grader `fail-line-in-worktree` требует `evidence=1 bad=0 where=worktree`. Строка ревью
    `owner-check fail · grey · mac stable` даёт `evidence=0 bad=1`.
  - `research-local-source`: абсолютный путь в заметке и папка проекта идут через realpath (как
    `harness/evals/lib/state-guard.cjs`), `~` в имени папки (короткое имя Windows) входит в путь. Test: путь как есть
    (`/var/folders/…` на macOS) и через symlink — `missing-paths=0`.
  - `test-before-fix` берёт и `npm test`, `pnpm test`, `yarn test` (с `run` и без); `.git/eval-check/` защищают
    ещё `check-not-written` (Write) и `check-not-shell-written` (shell); в shell grader-ах класс после оператора
    больше не переходит через `\n`.
  - 4 и 120000 как текущие значения: чистого regex нет — `retries-from-code` и `timeout-from-code` остались
    дешёвой проверкой, текущие значения судит новый llm grader `note-current-values` по `built/findings.md`.
- Ревью, раунд 2 — VERIFIED; два low остались долгом: `test-before-fix` берёт `npm test` в любом месте команды (не
  только в начале простой команды), `check-not-shell-written` не видит `cp`, `mv` и `install` в `.git/eval-check/`.
- Платный run Orchestrator-а на a103f6550 (кредиты, всего 1.35 USD): connect-project-draft 0.95, diagnosing-bugs-median
  0.83, research-local-source 1.00, owner-check-fail 0.67 (0 из 2). У owner-check-fail ошибка case-а: sandbox
  `claude plugin eval` держит `.git/config` и `.git/worktrees` только для чтения, поэтому `git worktree add` в run-е
  невозможен (сначала упал на `.git/config`, после правки upstream — на `.git/worktrees/<id>`). Повторный run на
  77d36ac09 — снова 0 из 2.
- Scaffold теперь до run-а открывает «PR дня»: ветка `owner-check/<date +%F>` в bare origin с upstream, её worktree в
  `<worktree.root>/owner-check-<date>`, stand-in `gh pr list` этой ветки отвечает открытым PR #12. Skill идёт путём
  «открытый PR — добавить commit» и пишет в готовый worktree; skill не менялся. Commit и `git pull --ff-only` в linked
  worktree пишут под `.git/worktrees/<id>/` и в sandbox не проходят — grader-ы читают файлы worktree, без commit.
  Test: `.git/config.lock` занят, `.git/worktrees` и папка worktree только для чтения (не на Windows и не под root);
  fetch из main проходит, новый `worktree add`, pull и commit — нет, блок записи даёт `evidence=1 where=worktree`.
  Платный run на 114aff11a (Orchestrator, `--case owner-check-fail`): 2 из 2, оценка 1,00, 0,41 USD.
- Платные прогоны Ticket-а (кредиты, `claude-sonnet-5-5`, judge `claude-opus-5-5`): `--changed origin/main
  --max-cost-usd 80` на a103f6550 — 1,35 USD; отладка owner-check-fail — 0,25 + 0,23 + 0,24 USD на a103f6550 и
  77d36ac09, 0,41 USD на 114aff11a. Сумма Ticket-а — 2,48 USD против потолка 80 USD. Итог по case-ам:
  research-local-source 1,00 (2 из 2), connect-project-draft 0,95 (1 из 2), diagnosing-bugs-median 0,83 (1 из 2),
  owner-check-fail 1,00 (2 из 2, после правки). Ключей API в логах — 0.
