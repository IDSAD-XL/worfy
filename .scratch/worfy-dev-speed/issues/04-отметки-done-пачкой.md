# 04: Отметки done пачкой — один documents PR на Wave или раз в час

Type: task
Status: done 2026-11-29T14:31Z
PR: #2409
Branch: worfy-dev-speed/04
Blocked by: нет — плюс вне Epic-а worfy-harness-guarantees 05 (PR #2398 — epic-status его не проверяет: Orchestrator сверяет перед claim)
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 5; «Откуда», «Documents PR»; «Ticket-ы», 04; «Риски»
(«Отметка done приходит позже»)

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: `land`). Платформенный PR (скрипт Harness): Windows
verdict до merge.

## Что сделать

`land` открывает один documents PR на свой запуск (`harness/bin/land:95-117`): Evidence из `prs[].evidence`,
`ticket done`, шаг review Code story, файлы `prs[].files`, проверка privacy, commit, push, `gh pr create`. Orchestrator
запускает `land` на каждый PR отдельным state-файлом, и documents PR выходит на каждый merge: 366 PR `land-docs/` за
месяц, 47 % всех merged PR — документы.

1. **Очередь отметок.** После merge `land` кладёт запись documents PR (то, что сейчас собирает `docsEntry`,
   `:1086-1100`) в общую очередь машины — файл в папке состояния gate-а рядом с `main-red-<key>.json` (`markMain`),
   `docs-queue-<key>.json`, под тем же замком main branch, что держит `land`. Documents PR в этом запуске не
   открывается; строка вывода `docs queued: #N (<epic> NN); pending N, oldest M min`.
2. **Сброс.** `land --docs-flush [-C <repo>]` — один documents PR на все записи очереди, тем же путём, что сейчас
   (worktree `<state>.docs`, ветка `land-docs/<time>`, Evidence, `ticket done`, шаг review Code story, файлы, privacy
   check, `story-check`), merge по `ci_check`. Записи уходят из очереди только после merge documents PR; закрытый без
   merge PR возвращает их в очередь (как сейчас «gets a new branch and a new PR»).
3. **Когда сбрасывать.** `--watch` сам вызывает сброс, когда самой старой записи ≥ 60 min. Skill `epic-wave`, раздел 4
   «Merge with land» и раздел 5: Orchestrator сбрасывает очередь в конце Wave и до расчёта следующей Wave (раздел 1),
   чтобы `Blocked by` следующей Wave читал `done`. Флаг `--docs now` — прежнее поведение для одного запуска (main-fix,
   срочный Ticket).
4. **Видимость между merge и сбросом.** `harness/bin/epic-status` читает очередь и показывает Ticket как
   `merged (done pending #N)`, в `--json` — поле `donePending`. Проверка «Ticket stayed claimed» Autopilot-а
   (`src/shared/autopilot/continuation.ts`) не считает такой Ticket застрявшим.
5. Silent mode и `tickets_root` null — без изменений: documents PR там нет.
6. Тексты: шапка `land`, `harness/bin/TICKETS.md` (если описывает момент `ticket done`), skill `epic-wave`; feature page
   о `land` (`docs/features/gate-and-github.md`, найти при claim).

## Где в коде

- `harness/bin/land` (шапка `:1-205`, `docsEntry` `:1086`, `openDocsPr` `:1394`, `landDocs` `:1468`, `markMain` `:597`)
- `harness/bin/tests/land.test.sh`, `land-story.test.sh`, `land-world.sh`
- `harness/bin/epic-status`, `harness/bin/tests/epic-status.test.sh`
- `src/shared/autopilot/continuation.ts` и его test
- `harness/skills/epic-wave/SKILL.md` (раздел 1, раздел 4 «Merge with land» `:1260`, раздел 5 `:1951`)
- `docs/features/gate-and-github.md`

## Готово, когда

- [ ] `land.test.sh`: два запуска `land` по одному PR — ни одного documents PR, в очереди две записи; `--docs-flush` —
      один documents PR с Evidence, `ticket done` и шагом review Code story обоих Ticket-ов — красный на старом
      `land`, exit 0 после.
  - evidence: test-run pass · `bash harness/bin/tests/land-docs-queue.test.sh` exit 0 · mac - · 954d9abd77f48c19878a0c9776db0c8cd00b4292
  - evidence: review pass · PR #2409 · - - · 5224d0aa227c32533a9d3d3c607cc11f4eaed88c
- [ ] `land.test.sh`: documents PR закрыт без merge — записи снова в очереди; `--watch` со сдвинутыми часами (запись
      старше 60 min) сбрасывает сам; `--docs now` — прежнее поведение — exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/land-docs-queue.test.sh` exit 0 · mac - · 954d9abd77f48c19878a0c9776db0c8cd00b4292
  - evidence: review pass · PR #2409 · - - · 5224d0aa227c32533a9d3d3c607cc11f4eaed88c
- [ ] `epic-status.test.sh`: Ticket из очереди — `merged (done pending #N)`, `--json` даёт `donePending` — exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/epic-status.test.sh` exit 0 · mac - · 954d9abd77f48c19878a0c9776db0c8cd00b4292
  - evidence: review pass · PR #2409 · - - · 5224d0aa227c32533a9d3d3c607cc11f4eaed88c
- [ ] Test `continuation.ts`: Ticket с `donePending` не считается застрявшим — `pnpm test -- <файл>` exit 0.
  - evidence: test-run pass · `pnpm exec vitest run test/unit/autopilot-cycle.test.ts` exit 0 · mac - · 954d9abd77f48c19878a0c9776db0c8cd00b4292
  - evidence: review pass · PR #2409 · - - · 5224d0aa227c32533a9d3d3c607cc11f4eaed88c
- [ ] `agents-text.test.sh`: `epic-wave` велит сбрасывать очередь в конце Wave и до расчёта следующей — exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 954d9abd77f48c19878a0c9776db0c8cd00b4292
  - evidence: review pass · PR #2409 · - - · 5224d0aa227c32533a9d3d3c607cc11f4eaed88c
- [ ] Mutation testing reviewer-а: снятие сброса по возрасту и возврата записей при закрытом PR краснит test.
  - evidence: review pass · PR #2409 · - - · 5224d0aa227c32533a9d3d3c607cc11f4eaed88c
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46270681401/job/141378215278 · ci - · 5224d0aa227c32533a9d3d3c607cc11f4eaed88c
- [ ] Доля documents PR после merge — Ticket 10 (цель ≤ 20 %, база 47 %).
  - evidence: review pass · PR #2409 · - - · 5224d0aa227c32533a9d3d3c607cc11f4eaed88c

## Итог

Сделано в `worfy-dev-speed/04`.

- `land` после merge кладёт documents PR-а (Evidence, `ticket done`, шаг review Code story, extra-файлы) в очередь
  машины `<gate state>/docs-queue-<key>.json` под замком main branch и печатает `docs queued: #N (<epic> NN); pending N,
  oldest M min`. Запись хранит текст verdict-а и байты extra-файлов, прочитанные при постановке в очередь.
- `land --docs-flush [-C <repo>] [--watch]` — один documents PR на все записи, merge по `ci_check`; весь сброс под
  замком main branch. Записи уходят только после merge (или когда коммитить нечего). PR, ни разу не открытый, забирает
  записи, пришедшие после; закрытый без merge PR возвращает записи в очередь, и новый PR открывает следующий сброс
  (не тот же: так владелец, закрывший PR, видит строку о нём до повтора).
- `--watch` сбрасывает сам, когда самой старой записи ≥ 60 min (`LAND_DOCS_AGE_S`), и ведёт свой documents PR до merge.
  `--docs now` — прежний documents PR одного запуска. Чекаут без ключа реестра gate — тоже прежний путь, со строкой
  `docs queue: the gate registry has no key …`. Silent mode — без изменений.
- `epic-status`: Ticket из очереди — `merged (done pending #N)`, в `--json` — `"donePending": N` (ключ есть только у
  такого Ticket-а, остальные объекты байт в байт прежние). Очередь своего репозитория — по git common dir.
- Autopilot: `inWork` (`src/shared/workflow/waves.ts`) не считает Ticket с `donePending` в работе; поле несут
  `src/shared/workflow/types.ts` и `src/main/workflow/reader.ts`.
- Skill `epic-wave`: раздел 1 — сброс до preflight-а и расчёта Wave, раздел 4 «Merge with land» — очередь, оба сброса и
  `--docs now`, раздел 5 — сброс до таблицы отчёта. Feature pages: `gate-and-github.md` (абзац «Done marks in a batch»),
  строка `land` в `harness.md`, абзац Epic story в `code-stories.md`. `harness/bin/TICKETS.md` не менялся: момента
  `ticket done` у `land` он не описывает.

Отступления от следа Ticket-а:
- Test-ы очереди — в новом `harness/bin/tests/land-docs-queue.test.sh`, не в `land.test.sh`: тот идёт 292 s на Windows
  при пределе файла 300 s (`test/harness-shell-tests.ts`). Прежние запуски в `land.test.sh` и `land-story.test.sh`
  получили `--docs now`: они проверяют прежний documents PR.
- Проверка «Ticket stayed claimed» живёт не в `continuation.ts` (там только тексты), а в `inWork`, которую зовёт
  `src/shared/autopilot/cycle.ts`; test — в `test/unit/autopilot-cycle.test.ts`.

Красный test первым: `land-docs-queue.test.sh` на `land` из `origin/main` — 24 FAIL из 28; `epic-status.test.sh` на
старом `epic-status` — 4 FAIL; `agents-text.test.sh` на старом skill — 4 FAIL; test цикла — FAIL на мутанте `inWork`.

Mutation testing (копии `harness/` и `src/` внутри worktree, по одной замене): все 20 убиты.
- L1 нет сброса по возрасту в `--watch` — убит («watch old»); L2 сброс всегда — убит («watch young»);
- L3 закрытый PR удаляет записи — убит («closed»); L4 записи уходят при открытии PR — убит («closed wait»);
- L5 очередь не используется — убит; L6 PR ставится в очередь повторно — убит («queue rerun»);
- L7 `--docs now` берёт PR из очереди — убит; L8 неоткрытый PR не забирает новые записи — убит («retry»);
- L9 запись очереди без замка — убит («lock»); L10 verdict не хранится в записи — убит («flush»);
- L11 байты extra-файла не хранятся — убит; L12 ожидания очереди не входят в `LAND=` — убит («broken queue»);
- L13 `--watch` не ждёт CI своего documents PR — убит («watch ci»); L14 закрытый PR переоткрывается тем же сбросом — убит;
- E1 нет `merged (done pending #N)` в строке — убит; E2 нет `donePending` в `--json` — убит; E3 очередь чужого
  репозитория — убит; E4 `donePending` у done-Ticket-а — убит; E5 очередь не читается — убит;
- W1 `inWork` без условия `donePending` — убит (`autopilot-cycle.test.ts`).

Round 2 (review round 1 PR #2409 — REJECTED, 6 пунктов Act on):
1. `land --epic-story`: Ticket с `donePending` считается закрытым (`openCodeTickets`) — Epic story последней Wave
   пишется, когда другой Ticket этой Wave уже в очереди.
2. Красная запись очереди больше не держит остальные: ожидание, помеченное номером записи (её `ticket`, Code story,
   extra-файлы), придерживает только её (`held` с причиной, строка `docs of #N (<epic> NN) held: …`), documents PR
   собирается из остальных. Каждый сброс пробует её снова, `--watch` ради неё одной не сбрасывает, запуск `land` на её
   state-файле собирает запись заново из файла (возраст прежний). Новая команда `land --docs-drop <N> [-C <dir>]` —
   убрать запись (exit 1, если её нет или она в уже открытом documents PR). Красные `docs_check` и `evidence-check`
   записи не называют и держат весь сброс, как раньше.
3. В режиме очереди `land` сначала ведёт documents PR, который state-файл уже держит (`driveDocs`), — после
   `--docs now` повторный запуск без флага доводит его до merge.
4. Autopilot: Ticket с `donePending` закрывает своих dependants в `readyWave` и `waveNumbers`; если готового нет, а
   отметка Epic-а ещё в очереди, run ждёт в `settling`, а не стоп `no-ready-wave`. `inWorkOf` и `epicInWork` берут
   `inWork`. Исключение названо в `docs/features/autopilot.md`.
5. Skill `ship-ticket`, шаг 9: после `land` одиночного Ticket-а — `land --docs-flush -C <repo> --watch`, закреплено в
   `agents-text.test.sh`.
6. Default-путь очереди покрыт: новые случаи в `land-docs-queue.test.sh` и новый файл `land-docs-hold.test.sh`
   (разделён, чтобы каждый файл укладывался в предел времени на Windows), `epic-status --json` читает очередь, которую
   записал `land`; путь JSON → schema → reader → `inWork` — `test/unit/done-pending-path.test.ts`.
Также: шапка `land` (смысл `LAND=green`, строки очереди, `prs[].queued`, `held`, `--docs-drop`), без номеров Ticket-ов в
комментариях `land`; оба файла test-ов в `MEASURED_SECONDS` (только Mac, Windows не измерен).

Красный test первым (round 2): новые случаи на `land` round 1 — 19 FAIL; test-ы цикла — 2 FAIL до правки `cycle.ts`.

Mutation testing round 2 (замена в файле на месте, восстановление из копии в `.mutants/` внутри worktree): все 35 убиты.
- M1 `openCodeTickets` без `donePending`; M2 ожидание без номера записи; M3 без придержки; M5 `flushDue` считает
  придержанные; M6 без пересборки; M7 пересборка сбрасывает возраст; M8 drop записи из открытого PR; M9 drop оставляет
  номер в documents PR; M10 `held` не снимается в PR; M11 (= A31) нет `driveDocs`; M12 `pending` без `held`; M13 drop
  без очереди;
- A34 неслитый PR в очереди; A35 PR без epic/ticket в очереди; A20 открытый PR забирает новые записи;
- `--docs-flush --watch` (A4b, A5, A7, A9b, A10, A14, A15 восстановлены по описанию verdict-а): F1 цикл без `--watch`;
  F2 не видит ожидание CI; F3 без deadline; F4 коды выхода red/unverified перепутаны; F5 `-C` игнорируется; F6
  неизвестный аргумент принят; F7 лог без `--watch`; F8 нет паузы между проходами;
- E6 ключ очереди без epic; E9 папка состояния по умолчанию; S1 шаг 9 без сброса; S2 раздел 4 без `--docs-drop`;
- R1 reader теряет `donePending`; T1 schema теряет его; W2 `inWork` без `donePending`; W3 `closed` без `donePending`;
- C1 нет `settling` на отметке; C1b `settling` на отметке чужого Epic-а; C2 `inWorkOf` по `state`; C3 `epicInWork` по
  `state`.

Round 3 (review round 2 PR #2409 — REJECTED, 2 пункта Act on и 5 Consider):
1. Находка `evidence-check` (privacy check) теперь привязана к своей записи. `findingOwners` читает файл каждой
   находки: файл Ticket-а `<root>/<epic>/issues/<NN>…`, его Code story или extra-файл из `prs[].files`. Если все
   находки лежат в файлах записей, придерживаются только эти записи (строка `docs of #N … held: evidence-check found …`),
   и documents PR собирается из остальных. Находка в файле, которого не писала ни одна запись, держит весь сброс, как
   раньше. После исправления файла запуск `land` на state-файле собирает запись заново, и следующий сброс закрывает
   Ticket вместе с его строками Evidence (случаи `leak` в `land-docs-hold.test.sh`).
2. Windows: причина в том, как test строил ожидаемый путь, а не в `land`. `land` склеивает путь очереди через
   `path.join`, и на win32 получается `D:\a\_temp\…\docs-queue-land-test.json` с обратными слешами. Test сравнивал его с
   `tn "$Q"`, то есть с формой `D:/a/_temp/…` с прямыми слешами. Так падали оба файла, на обеих попытках:
   `land-docs-hold` в случае «drop no queue» и `land-docs-queue` в случае «queue: file» (сравнение `prs[].queued.queue`;
   его verdict не назвал, но он есть в том же CI run 46256045826). Теперь оба сравнения идут через `nat`, путь в форме
   node (`path.resolve`). На Mac проверено, что `path.win32.join` и `path.win32.resolve` дают одну строку; вердикт по
   Windows — CI job-ы.
Consider:
- `epic-status`: «waits for» считает блокер с `donePending` сделанным — то же правило, что `waves.ts:67`. Skill
  `epic-wave`, раздел 1, говорит то же.
- `cycle.ts`: `settling` ради `donePending` убрано. Он ничего не делал готовым и кончался `wave-unfinished`. Вместо
  этого `namedDone` считает `donePending` сделанным, и run по названным Ticket-ам кончается `tickets-done`.
- `land` `--watch`: лишнее условие `|| flushed.results.some(waits)` убрано. Записи открытого documents PR остаются в
  очереди до merge, поэтому сброс и так «due».
- `src/main/update/wave-boundary.ts`: `epicInWork` берёт `inWork` — Ticket из очереди не держит Stable update «at a
  Wave boundary».
- Skill `epic-wave`, раздел 4: вместо «drop the entry from `files`» — убрать файл из state-файла и снова запустить
  `land`; находка `evidence-check` в файле записи придерживает запись.

Красный test первым (round 3): случаи `leak` на `land` round 2 — 3 FAIL. epic-status «waits for» — FAIL. Test-ы цикла и
wave-boundary — 2 FAIL.

Mutation testing round 3 (замена на месте, восстановление из копии): все 12 убиты.
- P1 нет владельцев находок; P2 владельцы не на ожидании; P3 находка вне записей пропускается; P4 extra-файлы без
  владельца; P5 файл находки не читается; P6 придерживается только первая запись;
- E10 «waits for» без `donePending`; C4 `namedDone` без `donePending`; C5 `settling` возвращён; B1 `epicInWork` по `state`;
- S3 раздел 1 «dependant ждёт сброса»; S4 раздел 4 «drop the entry from `files`».

Round 4 (review round 3 PR #2409 — REJECTED, 2 пункта [med]; узкий round с согласия владельца):
1. `land --watch` вёл documents PR только пока сброс «due». Случай: в очереди #1 (90 min, находка privacy-проверки в
   его extra-файле) и #2 этого запуска. Сброс придерживал #1 и открывал #900 для #2; #900 ждал CI. В следующем
   проходе `flushDue` видел только молодую #2 (придержанные он пропускает) и давал false, так что #900 больше никто не
   смотрел до конца `--watch`. Теперь `--watch` сбрасывает и тогда, когда в `q.docs` есть открытый documents PR
   (`docsPrOpen`). Комментарий у условия исправлен. Test «watch held» в `land-docs-hold.test.sh`: на старом `land`
   — FAIL (ни одного merge #900, poll до конца `LAND_WATCH_S`), теперь один poll и `#900 merged`.
2. Windows CI (run 46261434773, «drop no queue»): `land` здесь прав. Exit 1 и строка
   `land: --docs-drop: #2 is not in the docs queue D:\a\_temp\…\docs-queue-land-test.json` — ожидаемый ответ: test сам
   убирает файл очереди перед вызовом. Остальные случаи `--docs-drop` на Windows прошли, то есть запись находится.
   Падало сравнение в test-е: `land-docs-hold.test.sh:97` передавал путь `$(nat "$Q")` в `grep -qx` как регулярное
   выражение. В пути Windows обратные слеши (`\a`, `\_`, `\t`), а в регулярном выражении это escape-последовательности, а не
   буквальный `\`, поэтому строка не совпадала. Теперь `grep -qxF` (фиксированная строка). Проверено на Mac: та же строка
   с `D:\a\_temp\…` через `grep -qx` — не совпадает (ugrep: invalid escape), через `grep -qxF` — exit 0;
   `path.win32.join` пути очереди равен `path.win32.resolve` того же пути. Объяснение round 3 было неполным: `nat`
   исправил форму пути, но не regex. `land-docs-queue` сравнивает через `=`, его это не касалось.
Дешёвые low:
- `findingOwners` сравнивает файл находки и как есть, и после `privacy.maskText`: `evidence-check` маскирует и путь.
  Test «leak masked»: extra-файл `e/qzdenyword-notes.md`, слово в deny list временного `HARNESS_HOME`.
- Случаи для мутантов M2 (находка в Code story записи) и M3 (Ticket 016 против 0169).

Mutation testing round 4 (замена на месте, восстановление из копии): все 7 убиты.
- W1 условие `--watch` без `docsPrOpen`; W2 `docsPrOpen` всегда false; K1 `forms` без маски; K2 extra-файл без маски;
- M2 только `issues`; M2b только `stories`; M3 без границы номера Ticket-а.
