# 471 — Ссылка в Evidence не открывает PR чужого репозитория

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/469
Blocked by: 469 (общая страница `docs/features/epic-overview.md`)
Source: остатки ticket-а 436, 2026-12-25, перечитаны в коде 053d5a4f8; test-ов ещё нет

Кто: агент. Глубина review — `low`.

## Что происходит и что делаем

Project из нескольких репозиториев, корень которого сам — один из них. У Ticket-а стоит `Repo: lib`, в Evidence — `PR #12` и SHA. Щелчок открывает PR 12 репозитория корня: другой PR, который человек принимает за доказательство и по которому нажимает Pass в Acceptance. 436 исправил это для кнопки Open PR, а ссылки Evidence остались прежними.

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **`PR #N` и SHA в Evidence.** `src/renderer/canvas/nodes/EvidenceMatrix.tsx:53-55`, `:69`, `:179`: адрес строится от `repoUrl` корня, каким бы ни был `Repo:` Ticket-а. Ссылка остаётся, только когда репозиторий Ticket-а — это репозиторий корня (правило `ticketPrsOf` и `prUrl`, `src/shared/workflow/types.ts:135`, `src/renderer/workflow/pr-url.ts:14`). Иначе показывать текст с именем репозитория в подсказке. Адрес другого репозитория не угадывать.
2. **Два места, где матрица рисуется.** `EvidenceMatrix.tsx:281` (карточка Ticket-а) и `src/renderer/acceptance/AcceptanceView.tsx:323` (Acceptance) передают один `repoUrl`. Передавать адрес, уже решённый для Ticket-а. Ticket с несколькими `Repo:` — текст: из строки не видно, чей это PR. Пока main не ответил, сколько в Project-е репозиториев, у Ticket-а с `Repo:` ссылки нет.
3. **Вкладка Work обзора Epic-а.** `src/renderer/epic-overview/WorkTab.tsx:65` зовёт `prUrl` без Project-а и сравнивает имя из Profile с именем на GitHub. Папка названа иначе — у своего PR нет ссылки; имя другого клона совпало с именем на GitHub — ссылка ведёт не туда. Передать репозитории, как делает Acceptance (`AcceptanceView.tsx:309`).

В Project-е из одного репозитория ничего не меняется.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления: один репозиторий; `Repo:` корня; `Repo:` другого; два `Repo:`; папка с другим именем.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/evidence-matrix.test.tsx test/unit/acceptance-view.test.tsx test/unit/epic-overview-work.test.tsx` exit 0 · mac - · 303775637096cb3bf73d5f775a754a6cbe839621
- [x] Прежние test-ы Evidence, Acceptance и обзора Epic-а зелёные, mutant-ы красные. `docs/features/evidence.md` и `docs/features/epic-overview.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview test/unit/acceptance test/unit/evidence` exit 0 · mac - · 303775637096cb3bf73d5f775a754a6cbe839621
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3472 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/renderer/canvas/nodes/EvidenceMatrix.tsx`, `src/renderer/acceptance/AcceptanceView.tsx`, `src/renderer/epic-overview/WorkTab.tsx`, `src/renderer/workflow/pr-url.ts`
- `test/unit/evidence-matrix.test.tsx`

## Итог

Все три пункта подтвердились: без исправления новые test-ы красные (7 штук).

1. **`PR #N` и SHA** — ссылки, только когда репозиторий Ticket-а — это репозиторий корня. Иначе это текст, и подсказка
   называет репозиторий: «PR #12 of repository lib». Адрес, который дан в строке целиком (`https://…`), не изменился.
2. **Карточка Ticket-а и Acceptance** берут адрес из одной функции, `evidenceRepoOf`. Ticket с несколькими `Repo:` —
   текст. Пока main не ответил, какие в Project-е репозитории, у Ticket-а с `Repo:` ссылки нет.
3. **Вкладка Work** узнаёт свой репозиторий по папке, как Acceptance: у своего PR ссылка есть и при другом имени папки, а
   клон с именем репозитория на GitHub ссылки не получает.

Что стоит знать:

- Ticket без `Repo:` в Project-е из нескольких репозиториев, как и раньше, считается Ticket-ом корня: то же правило у
  `prUrl`.
- В Acceptance нет ссылок и тогда, когда модель не держит Ticket, а репозиториев несколько: чей он, неизвестно.
- Вкладка Work теперь зовёт `checks.repos` (имена и папки репозиториев, без GitHub), один раз на Project. Пока ответа нет,
  PR с именем репозитория — текст. Два прежних test-а этой вкладки поправлены под это.
- 10 mutant-ов, все красные. e2e, Electron и gate fast локально не запускались.
