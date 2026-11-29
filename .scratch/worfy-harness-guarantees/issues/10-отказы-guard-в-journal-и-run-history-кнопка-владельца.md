# 10: Отказы guard в Journal и Run history; кнопка владельца

Type: task
Status: done 2026-11-29T01:50Z
PR: #2391
Branch: worfy-harness-guarantees/10
Blocked by: 04
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Набросок функции» (шаги 3 и 6, блок Guard, вид PR); «Решения по
реализации» («`land`: пути проверок, draft, `land --check`» — отметка `owner`; «Отказы guard в Journal и Run history»);
«Риски» («Отметка владельца на GitHub»); «Вопросы владельцу», Q3 (а); «Волны», Wave 3;
[critic 2026-11-28](../../../docs/product/critic/worfy-harness-guarantees-2026-11-28.md), возражение 1 и «Alternative»

Кто: агент. Глубина ревью — `high`: вторая запись main-процесса на GitHub, кроме ответов на review.

Платформенный PR (ADR-0056, пункт 2): правка `harness/bin/land` — скрипт Harness; до merge нужен Windows verdict.

## Что происходит

- Отказ guard-а сегодня видит только агент: Journal Run-а и Run history о нём молчат.
- По Q3 (а) PR, который дописывает путь проверки в trail Ticket-а, ждёт отметки владельца. Ticket 04 такой PR только
  называет в строке `land`: требование отметки перенесено сюда, к кнопке, которая её пишет (решение владельца
  2026-11-28, critic, возражение 1).
- Строку отказа пишет `deny()` guard-а в файл из `WORFY_GUARD_LOG` (Ticket 03, та же Wave): время, id правила, агент,
  Ticket, сокращённая команда. Формат — в spec-е («Один helper отказа»); этот Ticket читает его по fixture-у, а Ticket 03
  пишет его в шапку `guard.mjs`. Какой из двух PR сольётся вторым, тот сверяет fixture с шапкой.

## Что строить

- `WORFY_GUARD_LOG` — файл в данных Run-а — в окружении Session-ов, которые запускает worfy: Claude (`sessionEnv`,
  `src/main/vendors/claude/options.ts:780`) и Codex (окружение Run-а, `src/main/vendors/codex/session.ts:962`).
- Строки файла переносятся в Journal Run-а новым видом `guard-deny` (список видов
  `src/shared/autopilot/journal.ts:476`, как `auto-approval` — `:656`).
- Run history (`src/renderer/flight-recorder/RunHistoryView.tsx`, `DetailPanel.tsx`): блок Guard и строка в конце Run-а.

  ```text
  Guard · 2 refused
    10:14  impl-07        verification path outside the trail   Write .github/workflows/ci.yml
    10:31  Orchestrator   merge outside land                    gh pr merge 1851 --admin
  ```

- Кнопка Allow verification change в виде PR (PR inbox, правая панель — `docs/features/pr-inbox.md:88-96`,
  `src/renderer/pr-inbox/PrInboxView.tsx`) у PR, который дописывает путь проверки в trail:

  ```text
  #1852  Docs: trail of worfy-x 07                       CI ✓   Review ✓
  Verification paths: adds .github/workflows/ci.yml to the trail of worfy-x 07
  [Allow verification change]
  ```

  По щелчку main-процесс пишет commit status `owner` на head PR. Код записи — один модуль в `src/main/github/`, как у
  ответа на review (`src/main/github/pr-reply-send.ts`, ADR-0105 `:51-52`) и у отправки review
  (`src/main/github/pr-review-submit.ts`, ADR-0112): ничего не пишется без щелчка.
- `land` (`harness/bin/land`, `ready()` `:755-764`, `statuses` `:359`): PR, который расширяет trail на путь проверки,
  ждёт commit status `owner` на head — `waits — the owner's mark: verification paths added to the trail of <epic> <NN>`.
- Тексты UI — на английском (ADR-0074).

## Где в коде

- `src/main/vendors/claude/options.ts` — `sessionEnv` `:780`
- `src/main/vendors/codex/session.ts` — окружение Run-а `:962`
- `src/shared/autopilot/journal.ts` — виды `:476`, событие `auto-approval` `:656` как образец
- `src/main/autopilot/` — перенос строк `WORFY_GUARD_LOG` в Journal (файл — по месту, где Run пишет Journal)
- `src/renderer/flight-recorder/RunHistoryView.tsx`, `src/renderer/flight-recorder/DetailPanel.tsx`
- `src/renderer/pr-inbox/PrInboxView.tsx` — кнопка Allow verification change
- `src/main/github/owner-mark.ts` (новый, имя — предложение) — запись commit status `owner`
- `src/main/ipc/pr-inbox.ts` — канал щелчка
- `harness/bin/land` — требование `owner`; `harness/bin/tests/land.test.sh`
- `test/fixtures/guard-log/` (новый fixture строк отказа, имя — предложение)
- `test/unit/` — Journal `guard-deny`, блок Guard, запись `owner` только по щелчку (новые файлы, имена — предложение)
- `test/e2e/flight-recorder.spec.ts` — блок Guard в Run history
- Только читать: `docs/adr/0105-pr-reply-only-on-the-users-click.md`, `docs/adr/0112-pr-review-submit-only-on-the-users-click.md`

## Test-ы

- Unit: строки fixture-а `WORFY_GUARD_LOG` дают записи Journal `guard-deny`; блок Guard рисует их по времени и агенту.
- Unit: commit status `owner` пишется только по щелчку; ни чтение, ни открытый вид PR записи не делают.
- `land.test.sh`: PR, который расширяет trail на путь проверки, без `owner` ждёт; с `owner` на head — проходит.
- E2e: блок Guard в Run history (агент — `WORFY_AGENT=fake`).
- Сначала падающий test: красный на старом поведении, это пишется в «Итог».
- Без моделей и без сети: gh stand-in.

## Готово, когда

- [ ] worfy задаёт `WORFY_GUARD_LOG` Session-ам Claude и Codex; отказы guard-а попадают в Journal Run-а видом
      `guard-deny`.
  - evidence: test-run pass · `pnpm test test/unit/guard-deny.test.ts test/unit/autopilot-run.test.ts test/unit/autopilot-journal.test.ts test/contract/autopilot-journal.test.ts test/unit/agent-options.test.ts test/contract/codex-session.test.ts` exit 0 · mac - · 4889d51aeac190ca59a10005c1772fd65786d3d6
  - evidence: test-run pass · `pnpm test test/contract/app-registry-guard-log.test.ts test/unit/agent-query-factory.test.ts test/unit/autopilot-run.test.ts test/unit/guard-deny.test.ts` exit 0 · mac - · ba79bdceff31e22a1fe1b09f2277d3b9d28b81f8
  - evidence: review pass · PR #2391 · - - · ed9e368a25e79fb089c72e7a73b26cd5bdf9bf2f
- [ ] Run history показывает блок Guard (время, агент, правило, команда) и строку в конце Run-а.
  - evidence: test-run pass · `pnpm test test/unit/flight-recorder-detail.test.tsx test/unit/flight-recorder-view.test.tsx test/unit/flight-recorder-journal.test.ts test/contract/flight-recorder-service.test.ts` exit 0 · mac - · 4889d51aeac190ca59a10005c1772fd65786d3d6
  - evidence: test-run pass · `pnpm test test/contract/flight-recorder-service.test.ts test/unit/flight-recorder-detail.test.tsx` exit 0 · mac - · ba79bdceff31e22a1fe1b09f2277d3b9d28b81f8
  - evidence: review pass · PR #2391 · - - · ed9e368a25e79fb089c72e7a73b26cd5bdf9bf2f
- [ ] Вид PR, который дописывает путь проверки в trail, показывает Allow verification change; щелчок пишет commit status
      `owner` на head, без щелчка записи нет.
  - evidence: test-run pass · `pnpm test test/unit/owner-mark.test.ts test/unit/pr-inbox-verification.test.tsx test/unit/pr-inbox-view.test.tsx test/contract/pr-inbox.test.ts` exit 0 · mac - · 4889d51aeac190ca59a10005c1772fd65786d3d6
  - evidence: test-run pass · `pnpm test test/unit/owner-mark.test.ts test/unit/pr-inbox-verification.test.tsx test/unit/pr-inbox-view.test.tsx test/contract/pr-inbox.test.ts` exit 0 · mac - · ed296dd16c0421930f73eaf657abb474563e7ffc
  - evidence: test-run pass · `pnpm test test/unit/owner-mark.test.ts test/unit/pr-inbox-verification.test.tsx test/unit/pr-inbox-view.test.tsx` exit 0 · mac - · ba79bdceff31e22a1fe1b09f2277d3b9d28b81f8
  - evidence: test-run pass · `pnpm test test/unit/owner-mark.test.ts test/unit/pr-inbox-verification.test.tsx test/unit/verification-paths.test.ts` exit 0 · mac - · a7ff48d933f4d5687714f94b8069ea58938ab7ab
  - evidence: review pass · PR #2391 · - - · ed9e368a25e79fb089c72e7a73b26cd5bdf9bf2f
- [ ] `land` ждёт отметки `owner` у PR, который расширяет trail на путь проверки (shell test).
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 · mac - · 4889d51aeac190ca59a10005c1772fd65786d3d6
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 · mac - · ba79bdceff31e22a1fe1b09f2277d3b9d28b81f8
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 · mac - · a7ff48d933f4d5687714f94b8069ea58938ab7ab
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 · mac - · e607c3177b589bfed09aff7bb200ca6391b27805
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 · mac - · d5c45c68dd53292fd5263b678b23670ea5ce4328
  - evidence: review pass · PR #2391 · - - · ed9e368a25e79fb089c72e7a73b26cd5bdf9bf2f
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.
  - evidence: gate pass · `gate fast` exit 0 · mac - · ba79bdceff31e22a1fe1b09f2277d3b9d28b81f8
  - evidence: gate pass · `gate fast` exit 0 · mac - · a7ff48d933f4d5687714f94b8069ea58938ab7ab
  - evidence: gate pass · `gate fast` exit 0 · mac - · e607c3177b589bfed09aff7bb200ca6391b27805
  - evidence: gate pass · `gate fast` exit 0 · mac - · d5c45c68dd53292fd5263b678b23670ea5ce4328
  - evidence: gate pass · `gate fast` exit 0 · mac - · e1b06dad7e3038d54b84e68d04ec2191489e76eb
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46211147863/job/141190348384 · ci - · ed9e368a25e79fb089c72e7a73b26cd5bdf9bf2f

## Итог

- Сначала падающий test: новый `harness/bin/tests/land-verification.test.sh` на `land` из main дал 10 падений
  (EXIT=1) — PR, который дописывает путь проверки в trail, сливался сразу. На новом `land` — 52 passed, EXIT=0.
- `land` ждёт commit status `owner` success на head у PR, который дописывает путь проверки в trail
  (`waits: the owner's mark: verification paths added to the trail of <epic> <NN>`). Та же отметка пропускает PR без
  Ticket-а, который меняет путь проверки (пробел Ticket-а 04: раньше он ждал владельца без кнопки). Путь вне trail-а
  своего Ticket-а отметка не пропускает. Отметка на другом commit-е не считается; `land` её никогда не пишет.
- Новый режим `land --verification <N> [-C <dir>]`: одна строка JSON (head, state, `owner`, `needsOwner`, `added`,
  `noTicket`), exit 0; ошибка — `{pr, error}`, exit 2. Ничего не пишет. Приложение читает правило через него, второй
  копии правила в приложении нет. Режим делает `git fetch` base branch в папке Project-а.
- Кнопка Allow verification change в виде PR (`src/renderer/pr-inbox/VerificationChange.tsx`). Запись —
  `src/main/github/owner-mark.ts`: по щелчку, заново читает `land --verification`, отказ при закрытом PR, сдвинутом
  head-е или без `github.account`; `already` при `owner` success; иначе один `POST repos/{o}/{r}/statuses/{head}`
  (`context=owner`). Один щелчок за раз на PR, ошибку не повторяет сам. Каналы `local`.
- `WORFY_GUARD_LOG`: один файл на Session — `<данные worfy>/guard-log/<id>.jsonl`; Claude (`sessionEnv`) и Codex
  (окружение Run-а). Run Autopilot читает файл своей Session на `result`, `background_tasks` и при отпускании Session
  и пишет в Journal `guard-deny` отказы с момента, когда взял Session.
- Run history: блок Guard под панелью (Time, Who, Rule, Command; `Orchestrator` у main Session) и строка
  `Guard · N refused` в шапке Run-а после причины остановки — так прочитано «строка в конце Run-а».
- Fixture — `test/fixtures/guard-log/refusals.jsonl`; test `guard-deny.test.ts` также запускает настоящий
  `harness/hooks/guard.mjs` с `WORFY_GUARD_LOG` и разбирает его строку, так что fixture сверен с шапкой guard-а.
- Не сделано здесь: e2e `test/e2e/flight-recorder.spec.ts` дописан, локально не запускался (решит CI); файлы
  `guard-log/` не чистятся.
- Review round 1 (REJECTED), исправления:
  - high: `land` считает расширением trail-а любую добавленную запись, под которую попадает путь проверки — сам путь,
    папка или glob над ним (`.github/`, `.github/*/ci.yml`, `**/*.yml`); запись `src/` отметки не требует. Новые случаи
    `land-verification.test.sh` красные на `land` раунда 1 (mutant: 3 FAIL).
  - med: `land --verification` больше ничего не fetch-ит — ни base branch, ни head PR, ни `refs/pull`: читает checkout
    как его оставил периодический fetch приложения (ADR-0107). Head не в checkout — ответ `unknown`, вид пишет
    «Verification paths: not known yet — …» без кнопки, щелчок ничего не пишет. Test-ы: land (refs, объекты и
    FETCH_HEAD не меняются), `owner-mark.test.ts`, `pr-inbox-verification.test.tsx`.
  - med: проводка `WORFY_GUARD_LOG` в приложении покрыта: `test/contract/app-registry-guard-log.test.ts` (папка
    реестра Session-ов) и `test/unit/agent-query-factory.test.ts` (env Claude Code); оба mutant-а красные.
  - med: `harness/skills/epic-wave/SKILL.md` — documents PR с путём проверки в trail ждёт щелчка владельца; строка
    `land` и строка отчёта Wave про `the owner's mark`.
  - med: папка `guard-log/` и срок её хранения (не чистится) — в `docs/features/storage-and-diagnostics.md` и в
    «What is kept» `docs/features/flight-recorder.md`.
  - low: `view.guard` проверяется в `flight-recorder-service.test.ts`; чтение на `result` — в `autopilot-run.test.ts`
    (mutant красный). Правило guard-а против своего `gh api …/statuses` агента названо будущим: в `owner-mark.ts` — с
    Ticket-ом 05, в `land` — без номера (`plugin-neutral.test.sh` не пускает номера Ticket-ов в Harness); шапка `guard.mjs` говорит, что worfy задаёт `WORFY_GUARD_LOG`. Папка без Profile-а —
    `needsOwner: false`, без строки ошибки. `docs/features/pr-inbox.md` — как в коде, когда отметка больше не нужна.
    `ticketOfFile` в `land` идёт через `ticketPattern` из `harness/lib/ticket-trail.cjs`.
- Review round 2 (REJECTED), исправления:
  - high: `globsMeet` в `land` раскрывает фигурные скобки по всему glob-у до разбиения на сегменты — новой функцией
    `expandBraces` из `harness/lib/verification-paths.cjs`, тем же разбором, что у `isVerificationPath` и
    `namedByTrail`. Записи `{src,.github/workflows}/ci.yml`, `{.github/**,src}` и путь Profile-а `{tools,scripts/ci}/**`
    против записи `scripts/` ждут отметки; на `land` раунда 2 эти 3 случая красные.
  - low: Profile без `github.account` — вид пишет «Verification paths could not be read: …» без кнопки (look больше не
    зовёт land без account-а); `docs/features/pr-inbox.md` говорит так же.
- Review round 3 (REJECTED) и решение владельца 2026-11-29 — правило fail-closed вместо сравнения glob-ов:
  - Добавленная запись trail-а — буквальный путь файла (без `*`, `?`, `[`, `{`, не папка) — ждёт отметки `owner`,
    только если это путь проверки (`isVerificationPath` из `harness/lib/verification-paths.cjs`, как у guard-а).
    Любая другая запись — папка, glob, фигурные скобки — ждёт отметки всегда.
  - `globsMeet` и разбор скобок и сегментов из `land` убраны; `expandBraces` раунда 2 и его test-ы убраны из
    `harness/lib/verification-paths.cjs` — больше ничто его не зовёт.
  - `land-verification.test.sh`: ждут `.github/`, `.github/*/ci.yml`, `**/*.yml`, `{src,.github/workflows}/ci.yml`,
    `{.github/**,src}`, `.github{**,}`, `{**,x}.yml`, `src/`, `.github/actions/setup/action.yml`; сливаются `docs/x.md` и
    `src/a.ts`. На `land` раунда 3 красные `.github{**,}`, `{**,x}.yml` и `src/`.
  - Страницы `docs/features/pr-inbox.md`, `docs/features/gate-and-github.md` и `harness/skills/epic-wave/SKILL.md`
    описывают правило fail-closed.
- Review round 4 (REJECTED) — папка над путём проверки:
  - high: простой путь ждёт отметки и тогда, когда это папка над путём проверки (`isVerificationParent` из
    `harness/lib/verification-paths.cjs`, тот же helper, которым `land` ловит ссылку и submodule). Без этого запись
    `.claude` сливалась без отметки, а следующий PR делал `.claude` ссылкой и сливался по trail-у.
  - `land-verification.test.sh`: ждут `.claude`, `.github`, `.github/workflows`; цепочка «PR дописывает `.claude` в
    trail, следующий PR делает `.claude` ссылкой» и та же с submodule `.github` не сливается. На `land` раунда 4 красные.
  - med: страницы и `SKILL.md` говорят правило как в коде: папка или glob ждёт всегда, простой путь — когда это путь
    проверки или папка над ним.
  - low: условие `!entry.endsWith("/")` в `isLiteralPath` убрано: `trailPaths` пишет `x/` как `x/**`.
