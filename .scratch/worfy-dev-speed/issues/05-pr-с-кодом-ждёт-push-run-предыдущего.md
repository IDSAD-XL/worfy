# 05: Следующий PR с кодом ждёт, пока push run предыдущего пройдёт `lint-typecheck` и `linux-tests`

Type: task
Status: done 2026-11-30T06:57Z
PR: #2418
Branch: worfy-dev-speed/05
Blocked by: нет — плюс вне Epic-а worfy-harness-guarantees 05 (PR #2398 — epic-status его не проверяет: Orchestrator сверяет перед claim)
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 11 (Q2 (б)); «Откуда», «Красный `main`»; «Ticket-ы», 05;
«Риски» («Пауза на push run режет число merge-ей»)

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: `land`). Платформенный PR (скрипт Harness): Windows
verdict до merge. Общий файл `harness/bin/land` с Ticket-ом 04: Wave после него.

## Что сделать

55 эпизодов красного `main` за месяц, около 15 % времени; красный виден через 0,5–2,5 h, потому что push-run с кодом
идёт медиану 37 min. За это время вливаются следующие PR: 2026-11-28 — 5 merge-ей с кодом за 40 min, все красные.
`land` сейчас держит PR с кодом, только пока последний push-run с вердиктом красный; run в работе он пропускает
(шапка `harness/bin/land`: «A run still queued or in progress is passed over (no merge waits the length of a push
run)»).

1. **Стадия unit + contract.** Push-run с кодом на `main` в работе: `land` читает его job-ы (`gh api
   repos/{owner}/{repo}/actions/runs/<id>/jobs`). Пока `lint-typecheck` и все `linux-tests (<i>/4)` не закончились, PR
   с кодом ждёт с причиной `<branch> push run <URL> of #<PR> has not passed lint-typecheck and linux-tests yet`; оба
   зелёные — PR вливается, остальные job-ы (macOS, Windows) run-а не ждутся; один из них красный — как красный `main`
   сейчас (виноватый PR, 1 h на исправление, потом revert).
2. Какие job-ы составляют стадию — поле Profile-а `workflow.main_stage_jobs` (для worfy: `lint-typecheck`, префикс
   `linux-tests`); без поля — прежнее поведение. Поле — в `harness/profiles/README.md` и `draft.schema.json`;
   Profile worfy (вне репозитория) — Orchestrator после merge.
3. Не ждут: PR только с документами (`docs_only`), PR с `main_fix` (исправление красного `main` или revert виноватого),
   push-run коммита только с документами.
4. `--watch` повторяет проверку каждые `POLL_S` секунд, пока стадия идёт; предел ожидания одной стадии — 30 min, потом
   `waits (unverified): stage did not finish in 30 min`.
5. Тексты: шапка `land`, skill `epic-wave`, раздел 4 («Merge with land», абзац о красном `main`); feature page о `land`
   (`docs/features/gate-and-github.md`); Amendment ADR-0083 — пауза до стадии unit + contract (бриф называет его).

## Где в коде

- `harness/bin/land` (шапка `:1-205`, `mainGreen` `:626`, `mainAllows` `:706`, `markMain` `:597`)
- `harness/bin/tests/land.test.sh`, `land-world.sh`
- `harness/profiles/README.md`, `harness/profiles/draft.schema.json`
- `harness/skills/epic-wave/SKILL.md` (раздел 4 `:1260`, `:1644`)
- `docs/features/gate-and-github.md`, `docs/adr/0083-ci-ok-on-every-pr-is-the-merge-condition.md` (Amendment)
- `harness/lib/profile-rules.cjs` (правило поля `workflow.main_stage_jobs`; review round 1)
- `harness/bin/tests/profile.test.sh`

## Готово, когда

- [ ] `land.test.sh`: push-run в работе, `linux-tests (2/4)` ещё идёт → PR с кодом ждёт с причиной п. 1; стадия
      зелёная, macOS ещё идёт → PR вливается; `linux-tests` красный → причина красного `main` с виноватым PR —
      красный на старом `land`, exit 0 после.
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0 · mac - · c44f58b1847b695a37b935f588c8fa3b87a42f80
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0 · mac - · c1798f53a95970435d8f7756751afef77bf03d94
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0 · mac - · 5bd0d2a52dc170f5301436a834808f7f74f126a5
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0 · mac - · 36b380e64f473f70993d12fda1557eeb9d932a49
  - evidence: review pass · PR #2418 · - - · f20b8c0e706e3eaf44c5a9b904fdc85e63093008
- [ ] `land.test.sh`: PR только с документами и PR с `main_fix` не ждут; без `workflow.main_stage_jobs` — прежнее
      поведение; стадия дольше 30 min → `waits (unverified)` — exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0 · mac - · c44f58b1847b695a37b935f588c8fa3b87a42f80
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0 · mac - · c1798f53a95970435d8f7756751afef77bf03d94
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0 · mac - · 5bd0d2a52dc170f5301436a834808f7f74f126a5
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0 · mac - · 36b380e64f473f70993d12fda1557eeb9d932a49
  - evidence: review pass · PR #2418 · - - · f20b8c0e706e3eaf44c5a9b904fdc85e63093008
- [ ] Mutation testing reviewer-а: снятие проверки стадии и снятие исключения `main_fix` краснят test.
  - evidence: review pass · PR #2418 · - - · f20b8c0e706e3eaf44c5a9b904fdc85e63093008
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.
  - evidence: gate pass · `gate fast` exit 0 · mac - · c44f58b1847b695a37b935f588c8fa3b87a42f80
  - evidence: gate pass · `gate fast` exit 0 · mac - · c1798f53a95970435d8f7756751afef77bf03d94
  - evidence: gate pass · `gate fast` exit 0 · mac - · 5bd0d2a52dc170f5301436a834808f7f74f126a5
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46368079202/job/141683443978 · ci - · f20b8c0e706e3eaf44c5a9b904fdc85e63093008
- [ ] Часы красного `main` и merge-и поверх красного push-run-а после merge — Ticket 10.
  - evidence: review pass · PR #2418 · - - · f20b8c0e706e3eaf44c5a9b904fdc85e63093008
- [ ] (вручную, владелец) В Profile worfy записано `workflow.main_stage_jobs: ["lint-typecheck", "linux-tests"]`
      (Orchestrator после merge); `bin/profile --field workflow.main_stage_jobs` печатает этот список.

## Итог

`land` читает поле Profile-а `workflow.main_stage_jobs` (список имён job-ов; job входит в стадию по имени или по имени с
суффиксом matrix, `linux-tests (2/4)`; matrix, пропущенная целиком, приходит под голым именем). Для каждого push-run-а
с кодом в работе, от нового к старому, `mainGreen` читает job-ы (`gh api …/actions/runs/<id>/jobs?per_page=100`,
`stageOf`): job стадии красный — run считается красным вердиктом с момента конца этого job-а (виноватый PR, час,
маркер `main-red`); вся стадия зелёная или skipped — более старые run-ы в работе не читаются; иначе самый новый такой
run держит PR с кодом с причиной `main push run <URL> of #<PR> has not passed lint-typecheck and linux-tests yet`
(kind `ci`, `--watch` повторяет через `POLL_S`). Через `LAND_STAGE_S` (1800 s) после создания run-а — `stage did not
finish in 30 min … unverified` (kind `waits`, `--watch` больше не ждёт). Ожидание — `mainWait`, поэтому `main_fix` и PR
только с документами его не замечают, как красный `main`; push-run коммита только с документами не читается. gh не
отдал job-ы или поле не список имён — PR ждёт (unverified). Без поля — прежнее поведение, job-ы не читаются.
`land --check` идёт через тот же `mainAllows`.

Красный test первым: 16 новых случаев `stage:` в `land.test.sh` на `land` до правки — 9 FAIL (open, red, docs, older,
watch, stuck, gh fail, bad field, check); после — `passed 157, failed 0`. Stand-in gh (`land-world.sh`) отдаёт
`jobs-<id>` и `jobs-fail`.

Тексты: шапка `land`, `harness/profiles/README.md` и `draft.schema.json` (поле), skill `epic-wave` раздел 4 (условие
merge и «A red push run on the main branch»), `docs/features/gate-and-github.md`, Amendment ADR-0083 от 2026-11-29.
Profile worfy (вне репозитория) — `workflow.main_stage_jobs: ["lint-typecheck", "linux-tests"]` ставит Orchestrator
после merge: до этого поведение прежнее.

Review round 1 (REJECTED, 5 med): стадия без зелёного job-а у элемента (`linux-tests` пропущен целиком, упавший
`changes`) больше не «прошла»: `stageOf` отдаёт `none` — run вердикта не даёт и старые run-ы не покрывает. Коммит с кодом
на `main` без push-run-а (merge этого же прохода или чужой) держит следующий PR с кодом: `runlessCode` делает fetch `main`
и идёт по first parent до первого коммита с кодом, у которого run есть; причина `main push run of #1 (<sha>) has not
started yet`, через 30 min после коммита — unverified. Час красного `main` для законченного красного run-а — тоже от
`completed_at` первого красного job-а стадии (и в работе — первого по времени, не по списку). Плохое поле и сбой чтения
job-ов — `mainUnread` (`main: true`): PR только с документами вливается. Правило поля — в `harness/lib/profile-rules.cjs`
(`bin/profile` exit 1), случаи в `profile.test.sh`. Ручной пункт владельца — запись поля в Profile worfy.

Красные test-ы первыми: на `land` round 1 — 10 FAIL в новых случаях (`none red`, `none red check`, `none open`, `red`,
`red finished`, `docs jobs-fail`, `docs bad-field`, `two`, `no run`, `no run old`); `profile.test.sh` на старом
`profile-rules.cjs` — 4 FAIL. После: `land.test.sh` — 173 passed, `profile.test.sh` (временный HOME) — 77 passed.
Mutation testing (своё, урезанная копия случаев `stage:`): 12 мутантов — none→passed, без `runlessCode`, без часа по
job-у, `unread` вместо `mainUnread` (job-ы и поле), без `js.length === 0`, `open` из любого run-а, `cancelled` проходит,
первый красный job по списку, без `stageOf`, пустой список и пробелы в имени — все убиты.

Review round 2 (REJECTED, 1 med): правило стадии теперь и для законченного run-а — зелёный run с полем считается
вердиктом, только если его стадия прошла (`passed`); стадия пропущена целиком или job-ов стадии нет — вердикта нет, run
пропускается. Так `land` и `land --check` (у которого `docs_only: null`: правило документов проекта есть только в
state-файле Orchestrator-а, в Profile его нет — дать его `--check` дёшево нельзя) согласны над HANDOFF.md-коммитом.
Если job-ы зелёного run-а под красным не читаются — он только ограничивает поиск виноватого (строка в log). Lows:
`culpritPr` не запоминает «нет PR» и берёт номер из `mergedBy` — маркер `main-red` под `--watch` называет #1; фраза о
плохом поле в feature page, шапке `land` и README исправлена: настоящий `bin/profile` такой Profile отвергает (exit 1),
и ждут все PR. Новые случаи: законченный skipped/без job-ов run над красным (`land` и `--check`), job-ы законченного
красного run-а не читаются, документный коммит с run-ом и без над коммитом с кодом без run-а, коммит без run-а старше
списка, коммит с run-ом над коммитом без run-а, `--watch` с PR, который GitHub называет позже, `--watch` с merge-ем #1.
Красные первыми: на `land` round 2 — 5 FAIL. После: `land.test.sh` — 184 passed. Мутанты round 3 (11 + 2): все убиты,
включая выживших в round 2 на строках `runlessCode` и часа законченного run-а (кроме git-сбоя в `runlessCode` — случая
нет).

Max review (REJECTED, 1 med + 4 low): `runlessCode` проходит и коммит, чей законченный зелёный run не дал вердикта по
стадии (`silent`, его заполняет `mainGreen`), — `land` и `land --check` доходят до коммита C5 без run-а под коммитом
только с `HANDOFF.md`, чей run пропустил `linux-tests`, и оба ждут. Lows: run в работе со стадией `none` (упал
`changes`) держит PR с кодом до своего вердикта (kind `ci`); законченный `cancelled` run с полем читается как run в
работе — стадия не прошла, PR с кодом ждёт unverified с причиной `was cancelled before lint-typecheck and linux-tests
passed — unverified, rerun it`; run, давший красный вердикт, не ставит `running` — `--watch` выходит с причиной
красного `main` (kind `waits`), а не спит до `WATCH_S`; сбой чтения job-ов более старого run-а под красным пишет строку
в log и не отменяет красный вердикт. Фраза feature page «`land --check` answers by the same rule» заменена: без
`docs_only` `--check` считает коммит с одним `HANDOFF.md` кодом, и над красным run-ом ответы могут расходиться, если
стадия такого коммита прошла. Красные первыми: 5 FAIL новых случаев на `land` round 3; после — `land.test.sh` 190
passed. Stand-in gh — `jobs-fail-<id>`. Мутанты новых веток (8: без `silent` в `runlessCode`, без `silent.add`,
`cancelled` мимо, `none` не держит, без `running = before`, сбой чтения под красным бросает, сбой чтения без красного
не бросает, `cancelled` ждёт как `ci`) — все убиты.
