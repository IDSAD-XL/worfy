# 14: Push run-ы `main` не занимают все macOS runner-ы — PR не ждёт macOS в очереди, красный `main` виден за минуты

Type: task
Status: done 2026-12-13T08:09Z
PR: #2933
Blocked by: —
Source: [Ticket 10](10-повторный-замер.md), «Итог», метрики «Доля code run-ов PR, где macOS job — critical path» (39.5 %
при цели ≤ 20 %), «Merge-и с кодом поверх красного push-run-а, больше всего в одном эпизоде» (15 при цели ≤ 1) и «Часы
красного `main` в неделю» (14.52 h); [spec.md](../spec.md), «Цель и числа», «Риски» («macOS-регрессия видна только
после merge»)

Кто: агент. Глубина review — `medium`. Платформенный PR (workflow CI): Windows verdict до merge (ADR-0056). Общий файл
`.github/workflows/ci.yml` с Ticket-ом 13: Wave после него или вместе по правилу общих файлов.

## Что сделать

Бесплатный план GitHub даёт 5 macOS job-ов одновременно; push в `main` просит 8 macOS job-ов (3 `macos-tests`, 3
`macos-e2e`, `macos-package`, macOS-часть `harness-standalone` — шапка `ci.yml`). В окне Ticket-а 10 (2026-11-30 …
12-07) влито около 183 PR с кодом (364 merged PR, из них 49.7 % — documents PR), то есть около 1460 macOS job-ов только на
push. Очередь видна в run-ах:

- push run 47429696673 создан 2026-12-04 21:33Z, его `macos-e2e (1/3)` стартовал в 01:50Z — 4 h 17 min в очереди — и
  кончился красным в 02:14Z; шесть push run-ов подряд (до 47511646109) кончились красным `macos-e2e`, а с 22:10Z до
  14:42Z следующего дня влито 37 PR с кодом (`git log --first-parent`): `land` ждёт только стадию `lint-typecheck` и
  `linux-tests` (Ticket 05), а она проходит за минуты;
- PR run 47104083425 (2026-12-03): `macos-tests (1/1)` ждал runner 15 min, `macos-e2e (3/3)` — 18 min; run кончился на
  50-й минуте, Windows и Linux — к 16-й.

1. **Push в `main` просит macOS не на каждый commit.** Вариант (а): macOS job-ы push-а — в группе `concurrency` без
   `cancel-in-progress`, так что идёт один набор и ждёт только самый новый commit (GitHub заменяет ждущий run новым);
   вердикт нового commit-а покрывает пропущенные. Вариант (б): полный macOS e2e на `main` — по расписанию или раз на
   N commit-ов. В обоих — как `land` находит виновника (`harness/bin/land`, «the culprit»): диапазон commit-ов вместо
   одного, и что видит строка `main red since …`. Выбор, его цена (насколько позже приходит macOS-вердикт одного
   commit-а) — в «Итог».
2. Contract test на новое условие; шапка `ci.yml`; Amendment ADR-0083 (номер и форму называет бриф); feature page о
   job-ах CI.
3. **Замер через 7 дней после merge**: `node scripts/dev-speed.mjs` за неделю — доля macOS как critical path, медиана
   ожидания macOS job-а push-а до старта, merge-и с кодом поверх красного push-run-а (наибольшее в одном эпизоде), часы
   красного `main`. Если merge-ей поверх красного всё ещё больше 1 на эпизод — в «Итог» вопрос владельцу: добавить
   `macos-e2e` в `workflow.main_stage_jobs` (`land` уже читает любой список job-ов; цена — темп merge-ей с кодом не
   выше одного на полный macOS e2e push-а); это меняет решение владельца 2026-11-29, 11 (Q2 (б)).

## Где в коде

- `.github/workflows/ci.yml` (`concurrency`, `macos-tests`, `macos-e2e`, `macos-package`, `harness-standalone`, `ci-ok`;
  шапка)
- `scripts/ci-scope.mjs`, `scripts/ci-ok.mjs`
- `harness/bin/land` (чтение push run-ов и виновника), `harness/bin/tests/land-stage.test.sh`
- `test/contract/ci-workflow.test.ts`
- `docs/adr/0083-ci-ok-on-every-pr-is-the-merge-condition.md`, `docs/features/gate-and-github.md`

## Готово, когда

- [ ] `test/contract/ci-workflow.test.ts`: условие п. 1 (группа `concurrency` macOS-части push-а или расписание) — красный
      до правки, exit 0 после.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts test/contract/ci-scope-e2e.test.ts` exit 0 (red before the change: 7 failed) · mac - · b351318a86f0de2d4dbfd1d4332066f50dbccb92
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` exit 0 (round 2: 359 passed; red before the change: 24 failed) · mac - · d77a157d7a8577f272177a07186281ed80498ea8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` exit 0 (round 3: 363 passed; red before the change: 2 failed) · mac - · 56098b4acfcf769566d3b97d8b2ab76f66892faa
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` exit 0 (round 4: 364 passed; the YAML check red before the change on the run line) · mac - · 6685f00e87e1bca81f3b90401d756c93c405934b
  - evidence: review pass · PR #2933 · - - · f1349d10198366ef246d15641107dfdf6c6c8649
- [ ] Shell test `land` на новый вид push run-а (пропущенный или отменённый commit между двумя run-ами) — виновник и
      строка `main red since …` верные — exit 0, если правка трогает `land`.
  - evidence: test-run pass · `bash harness/bin/tests/land-stage.test.sh` exit 0 (passed 63; red before the change: 2 failed) · mac - · b351318a86f0de2d4dbfd1d4332066f50dbccb92
  - evidence: test-run pass · `bash harness/bin/tests/land-stage.test.sh` exit 0 (round 2: passed 64; the case red A, cancelled B, red C fails on the mutant of cancelledBelow) · mac - · d77a157d7a8577f272177a07186281ed80498ea8
  - evidence: review pass · PR #2933 · - - · f1349d10198366ef246d15641107dfdf6c6c8649
- [ ] Замер п. 3 в «Итог»: доля macOS как critical path ≤ 20 %; медиана ожидания macOS job-а push-а — число; merge-и
      поверх красного push-run-а и часы красного `main` — числа.
  - evidence: review pass · PR #2933 · - - · f1349d10198366ef246d15641107dfdf6c6c8649
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49080779083/job/150989794747 · ci - · f1349d10198366ef246d15641107dfdf6c6c8649

## Итог

**Выбор — вариант (а).** У каждого macOS job-а push-а своя группа `concurrency` на все push-и в `main`, по shard-у:
`macos-tests (1/3)` … `(3/3)`, `macos-e2e (1/3)` … `(3/3)`, `macos-package` и macOS-часть `harness-standalone`, без
`cancel-in-progress` (`.github/workflows/ci.yml`, шапка «The macOS jobs of a push»). В каждой группе идёт один job до своего
вердикта, ждёт job самого нового push-а, а более старый ждущий GitHub отменяет при следующем push-е. Linux, Windows и lint
по-прежнему идут на каждый push. PR, ручной запуск и повтор упавшего job-а (`run_attempt` > 1) получают группу своего run-а
и никого не ждут, так что повтор не отменит ждущий job нового push-а. Вариант (б) (расписание или раз на N commit-ов) не
взят: он требует, чтобы `land` читал run-ы с другим событием, а contract test запрещает workflow по таймеру.

**Как это видят `ci-ok` и `land`.** У отменённого так job-а результат `cancelled`. `ci-ok` push-а засчитывает его как
«superseded», если `main` уже ушёл дальше этого commit-а: шаг `The tip of main now` читает `git ls-remote origin
refs/heads/main`, а `scripts/ci-ok.mjs` сравнивает с `github.sha`. Тогда run кончается `cancelled`, и `land` не берёт его
как вердикт. Когда следующий run краснеет не в стадии `lint-typecheck`/`linux-tests`, `land` называет виновника
диапазоном: `main red since <sha> (#44, <time>; or #42 and #43 before it, whose push runs were cancelled) — code PRs wait;
fix forward until <time + 1 h>, then revert the culprit among #42, #43 and #44` (функция `untestedBefore` в
`harness/bin/land`). Красный job стадии — по-прежнему один виновник: стадия отменённых run-ов прошла. Marker
`main-red-<key>.json` хранит PR красного run-а, как раньше.

**Цена.** macOS-вердикт одного commit-а приходит с ближайшим набором, который реально запустился: самое позднее через
длину job-а, идущего сейчас, плюс длину своего. Замер 2026-12-13, 4 code push run-а `main` (49043718111, 49047277635,
49048318453, 49050384542; 5 вызовов `gh`, кэш в `test-results/ds14/`): самый долгий macOS job — `macos-e2e` 21–35 min,
`macos-tests` 7–23 min. Значит, вердикт — до ~70 min после merge, если оба job-а самые долгие. В тех же run-ах сейчас
macOS job ждёт runner 0–67 min, а 2026-12-04 ждал 4 h 17 min. Commit, чей job отменён, своего macOS-вердикта не получает:
его покрывает вердикт более нового commit-а, код которого содержит его код.

**Чего правка не даёт.** Один набор push-а — всё ещё 8 macOS job-ов при 5 runner-ах. Очередь из десятков наборов
исчезает, но PR может ждать runner до длины одного macOS job-а push-а. Ограничить ширину набора (`max-parallel`) — следующий
шаг, если замер п. 3 покажет долю macOS как critical path выше 20 %. (Предел первого раунда — job, отменённый по своему
`timeout-minutes`, тоже читался как «superseded» — снят во втором раунде, см. ниже.)

**Не сделано в этом PR.**
- Amendment ADR-0083: бриф не назвал ни номер, ни форму, а implementer пишет Amendment только по брифу. Текст для
  Orchestrator-а — абзац «Выбор» и «Цена» выше.
- Замер п. 3 — через 7 дней после merge (`node scripts/dev-speed.mjs` за неделю: доля macOS как critical path, медиана
  ожидания macOS job-а push-а, merge-и поверх красного push-run-а в одном эпизоде, часы красного `main`). Если merge-ей
  поверх красного всё ещё больше 1 на эпизод — вопрос владельцу: добавить `macos-e2e` в `workflow.main_stage_jobs`
  (цена — не больше одного merge-а с кодом на полный macOS e2e push-а), это меняет его решение 2026-11-29, 11 (Q2 (б)).
- Run-конклюзия `cancelled` для run-а, где `ci-ok` зелёный, а один job отменён группой `concurrency`, — поведение
  GitHub, локально не проверить; первый такой push run на `main` его покажет.

**Раунд 2 (review PR #2933: REJECTED).** Review нашёл, что job, упёршийся в `timeout-minutes`, тоже кончается `cancelled`
и читался как «superseded»: зависание macOS-job-а на `main` никогда не делало run красным, пока идут merge-и. Теперь
«superseded» — только отмена job-а, который не начинался. Job `ci-ok` (и только он) получил `permissions: actions: read`;
на push-е шаг `The jobs of this run` читает `gh api …/actions/runs/<run>/jobs?filter=latest&per_page=100` в файл, а
`scripts/ci-ok.mjs` смотрит каждую часть отменённого job-а: часть успешна или отменена без runner-а (`runner_name` и
`runner_id` пусты) и без шагов — тогда «superseded»; часть, которую runner взял, отменённая (timeout или вручную), упавшая,
и любая ошибка чтения (нет файла, не JSON, ответ-ошибка API, `total_count` больше списка, нет полей runner-а) — красный.
`started_at` не используется: GitHub заполняет его и у ждущего job-а. У `harness-standalone` «superseded» может быть только
часть `harness-standalone (macos-latest)`: упавшая или отменённая часть Linux или Windows — красный, при любом общем
`needs`-результате. Contract test-ы — в `test/contract/ci-workflow.test.ts` (красные до правки: 24); четыре mutant-а
`scripts/ci-ok.mjs` убиты. В `land-stage.test.sh` добавлен случай «красный A, отменённый B, красный C»: виновник — A, строка
без «or #B» (mutant `cancelledBelow = []` → `void 0` теперь убит). Marker `main-red-<key>.json`: `pr` — только виновник,
список кандидатов — только в `line` (комментарий в `harness/bin/land` и `docs/features/gate-and-github.md`). Не проверено
локально: что GitHub отдаёт у job-а, отменённого группой `concurrency` до старта, пустые `runner_name`/`runner_id` и
`steps: []`; если нет — отмена остаётся красной (как до тикета), а не ложно зелёной.

**Раунд 3.** Часть считается не начавшейся, только если поля `runner_name` и `runner_id` есть в ответе и оба пусты (`null`,
`''`, `0`), а `steps` — пустой массив; отсутствующее поле — «начался», красный (раньше `?? ''`/`?? 0` делали его пустым);
новые случаи в `test/contract/ci-workflow.test.ts`, mutant `noRunner` → `true` убит.

**Раунд 4 (ci.yml не принят GitHub-ом).** Причина: строка `run:` шага `The jobs of this run` без кавычек YAML содержала
`: ` (`|| echo '… cannot be read: a cancelled …'`) — это не валидный YAML, и GitHub отклонял файл до старта job-ов (run
`failure` без job-ов). Текст исправлен на `cannot be read, so a cancelled …`; файл читается js-yaml (10 job-ов). Новый
contract test ищет `: ` в значениях без кавычек. Группы `concurrency` по shard-у остаются: схема GitHub
(`job-concurrency`) разрешает в них контексты `github`, `needs`, `strategy`, `matrix`. Head раунда 1 (`63fe30832`) этой
строки не имел и читается js-yaml без ошибки; почему его run тоже кончился без job-ов, локально не найдено.
