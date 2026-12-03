# 185 — Старая запись trail даёт право менять путь проверок без отметки владельца

Type: bug
Status: done 2026-12-03T08:34Z
PR: #2568
Branch: worfy-polish/185
Blocked by: None — can start immediately
Source: решение владельца 2026-11-29 (вопрос Q5 после [worfy-harness-guarantees 10](../../worfy-harness-guarantees/issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md)):
«при merge перепроверять старые записи по нынешнему списку путей проверок». Не находка review, а дыра в правиле.
Risk: high

Кто: агент. Глубина review — `high`, после VERIFIED — max-review (Risk: high).

## Что происходит

- Trail Ticket-а — раздел ticket-а со списком путей, которые PR-ам этого Ticket-а разрешено менять. Его читает
  `trailPaths` (`harness/lib/ticket-trail.cjs:85`); `land` сверяет с ним пути проверок PR-а — `verificationOf` и
  `verified` (`harness/bin/land`, `:967` и `:996`).
- Отметку владельца (commit status `owner`, кнопка «Allow verification change» в worfy) `land` требует только для
  записи, которую PR **добавляет** в trail и которая сейчас попадает в путь проверок — `trailExtensions` (`land`,
  `:922`): сравниваются trail fork point-а и trail head-а.
- Запись, которая уже есть в trail на main, не проверяется. Путь мог попасть в trail до того, как стал путём проверок:
  например `scripts/ci/run.sh` в trail, а `scripts/ci/**` добавлен в `verification.paths` Profile-а позже. Тогда в
  момент добавления отметка не требовалась, а теперь эта запись без срока разрешает PR-ам Ticket-а менять путь
  проверок без отметки владельца.

## Что строить

1. При merge (`land`) запись trail, по которой PR меняет путь проверок, считается, только если её разрешение
   подтверждено отметкой владельца: либо PR, который добавил эту запись на main, получил отметку `owner`, либо
   запись была путём проверок уже тогда и прошла по старому правилу. Иначе PR ждёт с причиной
   `verification path <path>: trail entry of <epic> <NN> predates its verification path — the owner's mark`, и
   отметка `owner` на head этого PR-а его пропускает.
2. Другой путь, если первый дорог (поиск PR-а по `git log` записи): запись trail, которая называет путь проверок,
   всегда требует отметку `owner` на head PR-а, который этот путь меняет. Выбор пути и его причина — в «Итог»;
   стоимость — сколько вызовов `git`/`gh` добавляет один проход `land`.
3. `land --verification <pr>` показывает такую запись в своём JSON, чтобы кнопка «Allow verification change» worfy
   видела, что нужна отметка.
4. Fail-closed: если историю записи прочитать нельзя (ошибка `git`, нет commit-а), PR ждёт, а не проходит.

## Где в коде

- `harness/bin/land` — `trailExtensions`, `verificationOf`, `verified`, `OWNER_MARK`.
- `harness/lib/ticket-trail.cjs` — `trailPaths`, `namedByTrail`, `readTrail`.
- `harness/hooks/guard.mjs` — guard правки путей проверок Subagent-ом (`guard-verification-trail`); его правило не
  меняется, но проверь, что он и `land` не расходятся в ответе.
- `harness/bin/tests/` — test-ы `land` на стенде `land-world.sh`.

## Готово, когда

- [ ] Сначала красный test: на стенде запись trail добавлена, когда путь не был путём проверок; потом путь добавлен в
  `verification.paths`; PR Ticket-а меняет этот путь без отметки `owner` — сейчас `land` его пропускает. Test красный
  до правки — в «Итог».
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (111 passed; red with the land of the base: 16 failed) · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (119 passed; red with the land of the base: 16 failed) · mac - · 57c3999c7ef1885de00dec75d196ef26e7b715b0
  - evidence: review pass · PR #2568 · - - · 721f15546040ca5e0a118df166c90c7e12161646
- [ ] После правки такой PR ждёт с причиной из пункта 1 «Что строить», а с отметкой `owner` на head проходит: test.
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (old entry: waits, owner pending, owner success) · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (old entry: waits, owner pending, owner success) · mac - · 57c3999c7ef1885de00dec75d196ef26e7b715b0
  - evidence: review pass · PR #2568 · - - · 721f15546040ca5e0a118df166c90c7e12161646
- [ ] Запись, добавленная с отметкой владельца, и путь, который не является путём проверок, PR не задерживают: test.
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (its PR had the mark; the list of its day; no verification path) · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (its PR had the mark; no verification path) · mac - · 57c3999c7ef1885de00dec75d196ef26e7b715b0
  - evidence: review pass · PR #2568 · - - · 721f15546040ca5e0a118df166c90c7e12161646
- [ ] Ошибка чтения истории записи — PR ждёт: test.
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0, `node scripts/vitest-electron.mjs test/unit/ticket-trail.test.ts` exit 0 · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (shallow, missing version, gh 502), `node scripts/vitest-electron.mjs test/unit/ticket-trail.test.ts` exit 0 · mac - · 57c3999c7ef1885de00dec75d196ef26e7b715b0
  - evidence: review pass · PR #2568 · - - · 721f15546040ca5e0a118df166c90c7e12161646
- [ ] `land --verification` показывает такую запись: test.
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (old entry: land --verification) · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (land --verification), `node scripts/vitest-electron.mjs test/unit/owner-mark.test.ts test/unit/pr-inbox-verification.test.tsx` exit 0 · mac - · 57c3999c7ef1885de00dec75d196ef26e7b715b0
  - evidence: review pass · PR #2568 · - - · 721f15546040ca5e0a118df166c90c7e12161646
- [ ] Все unit и contract test-ы `harness/bin/tests/` модуля `land` и `ticket-trail` — exit 0; `ci-ok` зелёный на
  head PR.
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh`, `land-stage`, `land-story`, `land-epic-story`, `land-docs-hold`, `land-docs-queue`, `land-verification` exit 0; `node scripts/vitest-electron.mjs test/unit/ticket-trail.test.ts` exit 0 · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh`, `land-stage`, `land-story`, `land-epic-story`, `land-docs-hold`, `land-docs-queue`, `land-verification` exit 0; `node scripts/vitest-electron.mjs test/unit/ticket-trail.test.ts` exit 0 · mac - · 57c3999c7ef1885de00dec75d196ef26e7b715b0
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47064440607/job/144116916318 · ci - · 721f15546040ca5e0a118df166c90c7e12161646

## Итог

Запись trail разрешает путь проверок, только если PR, который внёс её на base branch, имел отметку `owner`. Иначе PR ждёт с причиной
`verification path <paths>: trail entry of <epic> <NN> predates its verification path — the owner's mark`, и отметка `owner`
на head этого PR-а его пропускает. Взят путь 1 «Что строить»: он не дорог (числа ниже), а путь 2 останавливал бы каждый PR, который меняет
guard или `land` по своему trail-у.

**Решение оркестратора после review #2568 (2026-12-03): подтверждения «по списку того дня» нет.** Первая версия читала
`verification.paths` того дня из git-истории `profile.json` в Harness home. Причина отказа от неё: `land` с PR #2391
(2026-11-29 03:50) просит отметку у добавленной записи, которая уже путь проверок. Записи, влитые мимо
`land`, старой его копией или его documents PR, отметки не имеют (так пришёл и trail самого 185: #2419, на его head статусов нет); им нужен
один щелчок. Вместе с ней ушли дыра с glob-ом `**` и папкой выше пути, чтение Profile-а один раз за
run и мутанты, которых test-ы не ловили.

**Как решается.** `trailAdded` (`harness/lib/ticket-trail.cjs`) находит по истории файла Ticket-а на base branch (`git log
--first-parent`) последний commit, который внёс запись в trail. `predating` (`harness/bin/land`) спрашивает у GitHub PR-ы этого commit-а
(`commits/<sha>/pulls`): все слитые в эту base branch должны иметь `owner` success на своём head, и хотя бы один такой PR должен быть. Путь
подтверждает хотя бы одна запись из тех, что его называют. Нет PR-а или нет ответа — PR ждёт. Отметка на head самого PR-а есть — история
не читается.

**Сколько Ticket-ов это касается сегодня** (только git, без GitHub, вершина origin/main на 2026-12-03): из 58 незакрытых Ticket-ов
записи о существующих путях проверок есть у 7. Им всем нужна отметка на PR-е записи или на head своего PR-а: `worfy-polish` 185
(запись 2026-11-29 18:16) и 47, `worfy-dev-speed` 09 и 12 (2026-11-29 07:21), `worfy-neutral` 08, `worfy-schedules` 05 и 08
(`scripts/e2e-specs.table.json`, 2026-11-28). Записи 185 и dev-speed 09, 12 пришли после #2391, и их PR мог получить отметку; остальные
четыре Ticket-а старше её. Есть ли отметка на самом деле, не проверено: настоящий GitHub не вызывался.

**Стоимость одного прохода `land`** (стенд, git через обёртку-счётчик, gh по журналу stub-а; проход с merge читает условие дважды):
- PR без пути проверок: 24 git и 22 gh, как было;
- PR записи с отметкой: git 31 → 35 (+4), gh 22 → 24 (+2 на commit записи; «да» хранится до конца run-а, «нет» — до конца одного чтения);
- PR ждёт: git 11, gh 5 за проход;
- каждая лишняя версия файла Ticket-а до нужного commit-а — ещё один `git cat-file`; один `git log` на 2574 commit-ах — 0,03 s;
- PR, который меняет файл Ticket-а с записями — путями проверок, папками или glob-ами, — ещё один `git show` на файл (вершина base branch).

**Пункты review #2568** (high, REJECTED тремя lens):
1. правило действует и при нескольких репозиториях (`_resolved.repos` длиннее 1; две копии одного репозитория тоже дают 2);
2. `trailExtensions`: добавлена запись, которой нет в trail-е fork point-а или вершины base branch. Цена: PR, который правит файл Ticket-а
   и ещё несёт запись, убранную на main, ждёт отметки и без переноса строки; rebase это снимает;
3. merge руками с `--rebase` — предел, названный `shortcut:` у `trailAdded`;
4. `land --verification` с `owner` success историю не читает; нечитаемая история — `needsOwner` с `predates.reason` и exit 0, а не 2;
5. ответ `gh` по commit-у спрашивается один раз за чтение, «нет» между PR-ами не хранится;
6. вид PR показывает строку для `predates` (`src/main/github/owner-mark.ts`). После щелчка `needsOwner` такого PR-а `false`: полоса с
   «Allowed» стоит до нового чтения вида, потом её нет; второй щелчок ничего не пишет;
7. мутанты закрыты test-ами;
8. `docs/features/gate-and-github.md`, `pr-inbox.md`, `harness.md`, `CONTEXT.md`, `harness/lib/README.md` — по новому правилу;
9. ADR-0115 — Amendment 2026-12-03. Текст о причинах ожидания в skill-е `epic-wave` не тронут: файл переносит `worfy-polish` 177.

**Случаи** (test на каждый): строка перенесена, переформатирована, `./` перед путём — commit прежний; запись убрали и вернули — последний
commit; read only стала обычной — commit, где стала; файл переименован или удалён и написан снова — записи внесены заново; первая
версия файла без раздела trail; Ticket вместе с trail-ом, documents PR, squash — один commit base branch; merge commit — сам merge;
shallow clone, нет версии файла, git или gh не ответил — PR ждёт, `land --check` код 2; запись после границы shallow clone читается; два
слитых PR-а одного commit-а, один без отметки — ждёт; submodule на папке выше пути проверок. Ticket-ы вне репозитория (Silent mode) и symbolic
link, которую trail называет, а список нет, — ответ прежний.

Guard правки (`guard-verification-trail`) не изменён и читает trail тем же `readTrail`. Ответы не спорят: guard разрешает
Subagent-у правку по trail-у, `land` перед merge может дополнительно попросить отметку; merge guard спрашивает `land --check`.

Выбор там, где ticket молчит: причина ожидания одна для «отметки нет» и «PR-а нет», commit записи — в журнале `land`; отметка PR-а
засчитывается целиком, даже если щелчок был о другой записи того же PR-а; `land-world.sh`: stub gh получил `pulls-fail`.

Проверки:
- красный test до правки: `bash harness/bin/tests/land-verification.test.sh` — exit 1, 94 passed, 16 failed (`old entry`: `#1 merged …`);
  test-ы rework красные на мутантах, которые возвращают прежнее поведение (несколько репозиториев, вершина base branch, код 2);
- после rework, на 57c3999c7: `land-verification` (119), `land` (131), `land-stage` (60), `land-story` (63), `land-epic-story` (32),
  `land-docs-hold` (35), `land-docs-queue` (32), `plugin-neutral` (37), `agents-text` (660), hook-и `guard-verification` (201),
  `guard-merge` (244) — exit 0;
- `node scripts/vitest-electron.mjs` на 12 файлах (`ticket-trail`, `verification-paths`, `owner-mark`, `pr-inbox-verification`,
  `gate-state`, `dev-speed`, `assistant-duties`, contract `ci-workflow`, `harness-evals-run`, три test-а страниц возможностей) — exit 0,
  836 passed, 9 skipped; `pnpm lint`, `pnpm typecheck` — exit 0;
- мутанты после rework: 27 мутантов `land` и `ticket-trail.cjs` на `land-verification.test.sh` — все красные (два, «`owner` pending на head
  считается отметкой» в `--verification` и «fork point не сравнивается», сначала были зелёными и получили test-ы). Среди них: ответ
  не запоминается; «нет» становится «да»; достаточно одного PR-а из двух; base branch и `merged_at` не проверены; папка выше пути не
  спрошена; названы все пути; достаточно одного подтверждённого пути; нет ответа gh считается отметкой; причина git или gh
  потеряна; `owner` success всё равно спрашивает историю; вершина base branch не сравнивается; несколько репозиториев не спрошены. На
  `ticket-trail.test.ts` 7 мутантов, 6 красных (в том числе первая версия без раздела trail); зелёный — без `log.showSignature=false`
  (нужен подписанный commit; без флага PR ждал бы, а не прошёл);
- не запускались: gate fast и `pnpm test` целиком (слово брифа), настоящий GitHub (слово брифа): поля `merged_at`, `base.ref`, `head.sha`
  ответа `commits/<sha>/pulls` взяты по его документации. Windows — чтением: пути идут git-у как есть. Экран приложения не открывался:
  строка вида PR проверена component test-ом.
