# 185 — Старая запись trail даёт право менять путь проверок без отметки владельца

Type: bug
Status: claimed 2026-12-03T06:01Z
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
- [ ] После правки такой PR ждёт с причиной из пункта 1 «Что строить», а с отметкой `owner` на head проходит: test.
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (old entry: waits, owner pending, owner success) · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
- [ ] Запись, добавленная с отметкой владельца, и путь, который не является путём проверок, PR не задерживают: test.
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (its PR had the mark; the list of its day; no verification path) · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
- [ ] Ошибка чтения истории записи — PR ждёт: test.
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0, `node scripts/vitest-electron.mjs test/unit/ticket-trail.test.ts` exit 0 · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
- [ ] `land --verification` показывает такую запись: test.
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (old entry: land --verification) · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf
- [ ] Все unit и contract test-ы `harness/bin/tests/` модуля `land` и `ticket-trail` — exit 0; `ci-ok` зелёный на
  head PR.
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh`, `land-stage`, `land-story`, `land-epic-story`, `land-docs-hold`, `land-docs-queue`, `land-verification` exit 0; `node scripts/vitest-electron.mjs test/unit/ticket-trail.test.ts` exit 0 · mac - · c6ac1af3f68c166ee890bc18d4708567a73647bf

## Итог

Запись trail разрешает путь проверок, только если её разрешение подтверждено. Иначе PR ждёт с причиной
`verification path <paths>: trail entry of <epic> <NN> predates its verification path — the owner's mark`, и отметка `owner`
на head этого PR-а его пропускает. Взят путь 1 «Что строить»: он не дорог (числа ниже), а путь 2 остановил бы каждый PR, который меняет
guard или `land` по своему trail-у.

**Как решается.** `trailAdded` (`harness/lib/ticket-trail.cjs`) находит по истории файла Ticket-а на base branch (`git log
--first-parent`) последний commit, который внёс запись в trail. `predating` (`harness/bin/land`) считает запись подтверждённой, если:
1. путь уже был путём проверок в тот день: `verification.paths` берётся из git-истории `profile.json` в Harness home (`profile-set`
   делает там commit на каждую запись), newest commit не позже commit-а записи. GitHub для этого не спрашивается;
2. или PR, который внёс запись (`commits/<sha>/pulls`, слитый в эту base branch), получил `owner` success на своём head.

Нет ответа в истории Profile-а (нет git, нет такого старого commit-а, папка Profile-а неизвестна) — решает отметка PR-а; нет и
её — PR ждёт. Путь из defaults Harness своей истории не имеет, его решает только отметка. С 2026-11-29 (PR #2391) `land` требует
отметку у каждой добавленной записи, которая тогда была путём проверок, поэтому обычные Ticket-ы проходят по пункту 1 или 2. Если
путь подтверждает хотя бы одна из записей, которые его называют, он подтверждён.

**Сколько Ticket-ов это задержит сегодня** (только git, без GitHub, base dab484189): из 55 незакрытых Ticket-ов записи о существующих путях
проверок есть у 7. У `worfy-polish` 185 они подтверждены днём (2026-11-29 18:16). Старше своего пути записи шести: `worfy-dev-speed` 09 и 12,
`worfy-neutral` 08, `worfy-polish` 47, `worfy-schedules` 05 и 08 (`scripts/e2e-specs.table.json`, 2026-11-28; список путей в Profile
worfy появился 2026-11-29 15:40). Если PR-ы этих записей не имели отметки, PR-у с таким путём нужен один щелчок владельца.

**Стоимость одного прохода `land`** (стенд, git через обёртку-счётчик, gh по журналу stub-а; проход с merge читает условие дважды):
- PR без пути проверок: было 24 git и 22 gh, стало столько же;
- путь был в списке в день записи: git 31 → 37 (+6), gh 22 → 22;
- подтверждает отметка PR-а записи: git 31 → 37 (+6), gh 22 → 24 (+2 на commit записи, ответ «да» хранится до конца run-а);
- каждая лишняя версия файла Ticket-а до нужного commit-а — ещё один `git cat-file` на чтение. Один `git log` на 2574 commit-ах
  `origin/main` — 0,03 s.

Отметка `owner` уже есть на head PR-а — история не читается.

**Случаи** (test на каждый):
- строка перенесена, переформатирована, `./` перед путём — commit прежний; запись убрали и вернули — последний commit; запись
  была read only и стала обычной — commit, где стала;
- файл Ticket-а переименован или удалён и написан снова — каждая запись внесена заново, как её и видит `trailExtensions` в PR-е
  переименования;
- Ticket пришёл вместе с trail-ом, documents PR, squash — это один и тот же commit base branch; merge commit — сам merge (первый
  parent), а не commit ветки;
- shallow clone, нет версии файла, git не ответил, запись не нашлась — `the trail entries of <epic> <NN> cannot be dated: …`, gh не
  ответил — `the PR of <sha>: gh exit …`: PR ждёт, `land --check` — код 2. Запись, внесённая после границы shallow clone, читается;
- Ticket-ы вне репозитория (Silent mode) и Project из нескольких репозиториев — ответ прежний. Symbolic link, которую trail называет,
  а список нет, — ответ прежний: правило о link-ах не список, дня у него нет.

Guard правки (`guard-verification-trail`) не изменён и читает trail тем же `readTrail`. Ответы не спорят: guard разрешает
Subagent-у правку по trail-у, `land` перед merge может дополнительно попросить отметку; merge guard спрашивает у `land --check`, и тот
отвечает «ждёт».

Выбор там, где ticket молчит:
- `land --verification` получил поле `predates` (`{file, ticket, paths}` или `null`), `needsOwner` с ним `true`. Приложение поле не
  читает: кнопка Allow verification change появится, но строки «что разрешает отметка» у неё нет — `src/main/github/owner-mark.ts` вне
  trail-а. Это названо и в `docs/features/pr-inbox.md`;
- причина ожидания одна для «точно старше» и для «неизвестно»; commit и день записи — в журнале `land`;
- отметка PR-а записи засчитывается целиком, даже если щелчок был о другой записи того же PR-а: так сказано в ticket-е, а список
  того дня для прочих записей неизвестен;
- запись пути из тогдашнего списка, слитая мимо `land` без отметки, считается подтверждённой («прошла по старому правилу»);
- правка `profile.json` руками считается с commit-а, в котором она лежит (`shortcut:` у `globsAt`);
- `land-world.sh`: stub gh получил `pulls-fail`. В прежнем case-е «extended trail» путь — default, поэтому его PR теперь с отметкой;
- страницы `docs/features/gate-and-github.md` и `pr-inbox.md` (английские) — новое правило; ADR-0115 (пункт 3) и тексты
  `harness/skills/epic-wave/SKILL.md` о причинах ожидания не тронуты: вне trail-а.

Проверки:
- красный test до правки: `bash harness/bin/tests/land-verification.test.sh` — exit 1, 94 passed, 16 failed (`old entry`: `#1 merged …`);
- после: `bash harness/bin/tests/land-verification.test.sh` — exit 0, 111 passed; `land` (131), `land-stage` (60), `land-story` (63),
  `land-epic-story` (32), `land-docs-hold` (35), `land-docs-queue` (32), `plugin-neutral` (37), `agents-text` (660), hook-и
  `guard-verification` (201), `guard-merge` (244) — exit 0 (после них менялся один комментарий test-а; `plugin-neutral` и
  `land-verification` — на последнем коде);
- `node scripts/vitest-electron.mjs` на 9 файлах (`ticket-trail`, `verification-paths`, `owner-mark`, `pr-inbox-verification`,
  `gate-state`, `dev-speed`, `assistant-duties`, contract `ci-workflow`, `harness-evals-run`) — exit 0, 772 passed; `pnpm lint`,
  `pnpm typecheck` — exit 0;
- 13 мутантов `land` и `ticket-trail.cjs` на `land-verification.test.sh` красные: список нынешний, а не того дня; base branch PR-а записи не
  проверена; `merged_at` не проверен; `owner` не спрошен; нужны все записи; несколько репозиториев спрошены; Ticket-ы вне репозитория
  спрошены; link спрошен; путь вне trail-а спрошен; `needsOwner` без `predates`; непрочитанная история проходит; shallow не проверен; нет
  версии — пустой trail. На `ticket-trail.test.ts` красные 4: без first parent; `log.follow` владельца; запись, которой нет на вершине;
  первый commit вместо последнего. Зелёный один: без `log.showSignature=false` (нужен подписанный commit; без флага PR ждал бы, а не
  прошёл). Ещё три зелёных (`--no-color`, `--no-renames`, проверка пустого списка) — лишний код, он убран;
- `land-verification.test.sh` вырос с 47 до 66–74 s на загруженном Mac;
- не запускались: gate fast и `pnpm test` целиком (слово брифа), `harness-scripts-1..4` (их shell test-ы прогнаны по одному),
  настоящий GitHub (слово брифа): поля `merged_at`, `base.ref`, `head.sha` ответа `commits/<sha>/pulls` взяты по его документации. Windows —
  чтением: пути идут git-у как есть, папка Profile-а — `cwd`.
